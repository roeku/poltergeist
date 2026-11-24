import { open } from 'node:fs/promises';
import { accountFor, type Account } from '../auth/accounts.ts';
import { getAccessToken } from '../auth/tokens.ts';
import type { AppContext } from '../context.ts';
import type { DraftRow } from '../domain/drafts.ts';
import { composeYouTubeDescription } from '../domain/limits.ts';
import { ensureOk } from './http.ts';
import { PublishFailure, type PostRef, type PublishCtx, type Publisher } from './types.ts';

const CHUNK = 32 * 256 * 1024; // 8 MiB, a multiple of 256 KiB as the resumable protocol requires

type Status = { kind: 'complete'; videoId: string } | { kind: 'partial'; offset: number } | { kind: 'expired' };

export class YouTubePublisher implements Publisher {
  readonly platform = 'youtube' as const;
  readonly dryRun = false;
  private readonly ctx: AppContext;
  constructor(ctx: AppContext) {
    this.ctx = ctx;
  }

  /** The account the draft posts as. A draft records the platform's account id. */
  private accountOf(d: DraftRow): Account {
    const a = accountFor(this.ctx, d.platform, d.account_id);
    if (!a) throw new PublishFailure('auth', 'account_missing', 'The account this draft posts to is no longer connected. Reconnect it, or change the draft.');
    return a;
  }
  private ref(id: string): PostRef {
    return { platformPostId: id, url: `https://www.youtube.com/shorts/${id}`, dryRun: false };
  }

  private async initiate(d: DraftRow, total: number, token: string, signal: AbortSignal): Promise<string> {
    const res = await this.ctx.fetch(`${this.ctx.endpoints.googleUpload}/youtube/v3/videos?uploadType=resumable&part=snippet,status`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json; charset=UTF-8',
        'x-upload-content-length': String(total),
        'x-upload-content-type': 'video/mp4',
      },
      body: JSON.stringify({
        snippet: { title: d.title ?? d.caption.slice(0, 100), description: composeYouTubeDescription(d.caption, d.hashtags), categoryId: '22' },
        status: { privacyStatus: d.privacy, selfDeclaredMadeForKids: false, paidProductPlacementDetails: { hasPaidProductPlacement: false } },
      }),
      signal,
    });
    await ensureOk(res, this.ctx.now());
    const loc = res.headers.get('location');
    if (!loc) throw new PublishFailure('platform', 'no_session', 'YouTube returned no upload session');
    return loc;
  }

  private async queryStatus(session: string, total: number, token: string, signal: AbortSignal): Promise<Status> {
    const res = await this.ctx.fetch(session, { method: 'PUT', headers: { authorization: `Bearer ${token}`, 'content-range': `bytes */${total}`, 'content-length': '0' }, signal });
    if (res.status === 200 || res.status === 201) return { kind: 'complete', videoId: ((await res.json()) as { id: string }).id };
    if (res.status === 308) {
      const m = /bytes=0-(\d+)/.exec(res.headers.get('range') ?? '');
      return { kind: 'partial', offset: m ? Number(m[1]) + 1 : 0 };
    }
    if (res.status === 404 || res.status === 410) return { kind: 'expired' };
    throw await (await import('./http.ts')).failureFromResponse(res, this.ctx.now());
  }

  async publish(d: DraftRow, c: PublishCtx): Promise<PostRef> {
    const cp = { ...c.checkpoint } as Record<string, unknown>;
    if (typeof cp.video_id === 'string') return this.ref(cp.video_id);
    const token = await getAccessToken(this.ctx, this.accountOf(d).id, c.signal);
    const fh = await open(d.clip_path, 'r');
    try {
      const total = (await fh.stat()).size;
      let session = typeof cp.session_uri === 'string' ? cp.session_uri : undefined;
      let offset = 0;
      if (session) {
        const st = await this.queryStatus(session, total, token, c.signal);
        if (st.kind === 'complete') return this.finish(cp, c, st.videoId);
        if (st.kind === 'partial') offset = st.offset;
        else session = undefined;
      }
      if (!session) {
        session = await this.initiate(d, total, token, c.signal);
        cp.session_uri = session;
        c.save(cp);
      }
      const buf = Buffer.alloc(Math.min(CHUNK, Math.max(total, 1)));
      while (offset < total) {
        c.signal.throwIfAborted();
        const { bytesRead } = await fh.read(buf, 0, buf.length, offset);
        const end = offset + bytesRead - 1;
        const res = await this.ctx.fetch(session, {
          method: 'PUT',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'video/mp4', 'content-range': `bytes ${offset}-${end}/${total}` },
          body: new Uint8Array(buf.subarray(0, bytesRead)),
          signal: c.signal,
        });
        if (res.status === 200 || res.status === 201) return this.finish(cp, c, ((await res.json()) as { id: string }).id);
        if (res.status !== 308) throw await (await import('./http.ts')).failureFromResponse(res, this.ctx.now());
        const m = /bytes=0-(\d+)/.exec(res.headers.get('range') ?? '');
        offset = m ? Number(m[1]) + 1 : end + 1;
        await c.progress(offset, total, 'uploading to YouTube');
      }
      const st = await this.queryStatus(session, total, token, c.signal);
      if (st.kind === 'complete') return this.finish(cp, c, st.videoId);
      throw new PublishFailure('platform', 'incomplete_upload', 'YouTube did not confirm the upload');
    } finally {
      await fh.close();
    }
  }

  private finish(cp: Record<string, unknown>, c: PublishCtx, id: string): PostRef {
    cp.video_id = id;
    c.save(cp);
    return this.ref(id);
  }

  async reconcile(_d: DraftRow, cp: Record<string, unknown>): Promise<PostRef | null> {
    if (typeof cp.video_id === 'string') return this.ref(cp.video_id);
    if (typeof cp.session_uri !== 'string') return null;
    // Ask the session how far it got. A completed session returns the video resource.
    const token = await getAccessToken(this.ctx, this.accountOf(_d).id);
    const fh = await open(_d.clip_path, 'r');
    try {
      const total = (await fh.stat()).size;
      const st = await this.queryStatus(cp.session_uri, total, token, AbortSignal.timeout(30_000));
      return st.kind === 'complete' ? this.ref(st.videoId) : null;
    } finally {
      await fh.close();
    }
  }
}
