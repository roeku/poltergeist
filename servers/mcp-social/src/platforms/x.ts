import { open } from 'node:fs/promises';
import { accountFor, type Account } from '../auth/accounts.ts';
import { getAccessToken } from '../auth/tokens.ts';
import type { AppContext } from '../context.ts';
import type { DraftRow } from '../domain/drafts.ts';
import { composeXText } from '../domain/limits.ts';
import { ensureOk, sleep } from './http.ts';
import { PublishFailure, type PostRef, type PublishCtx, type Publisher } from './types.ts';

const CHUNK = 5 * 1024 * 1024;

export class XPublisher implements Publisher {
  readonly platform = 'x' as const;
  readonly dryRun = false;
  private readonly ctx: AppContext;
  private readonly pollMs: number;
  constructor(ctx: AppContext, pollMs = 2000) {
    this.ctx = ctx;
    this.pollMs = pollMs;
  }

  /** The account the draft posts as. A draft records the platform's account id. */
  private accountOf(d: DraftRow): Account {
    const a = accountFor(this.ctx, d.platform, d.account_id);
    if (!a) throw new PublishFailure('auth', 'account_missing', 'The account this draft posts to is no longer connected. Reconnect it, or change the draft.');
    return a;
  }
  private url(path: string) {
    return `${this.ctx.endpoints.xApi}${path}`;
  }

  private async call(path: string, token: string, init: RequestInit & { signal: AbortSignal }): Promise<Response> {
    const res = await this.ctx.fetch(this.url(path), { ...init, headers: { authorization: `Bearer ${token}`, accept: 'application/json', ...(init.headers as Record<string, string> | undefined) } });
    return ensureOk(res, this.ctx.now());
  }

  private ref(d: DraftRow, id: string): PostRef {
    const handle = accountFor(this.ctx, 'x', d.account_id)?.handle?.replace(/^@/, '');
    return { platformPostId: id, url: `https://x.com/${handle ?? 'i'}/status/${id}`, dryRun: false };
  }

  async publish(d: DraftRow, c: PublishCtx): Promise<PostRef> {
    const cp = { ...c.checkpoint } as Record<string, unknown>;
    if (typeof cp.post_id === 'string') return this.ref(d, cp.post_id);
    const token = await getAccessToken(this.ctx, this.accountOf(d).id, c.signal);

    let mediaId = typeof cp.media_id === 'string' && cp.media_ready === true ? cp.media_id : undefined;
    if (!mediaId) {
      mediaId = await this.uploadVideo(d.clip_path, token, c, cp);
    }
    cp.posting_started_at = this.ctx.now();
    c.save(cp);
    const text = composeXText(d.caption, d.hashtags);
    const res = await this.call('/2/tweets', token, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text, media: { media_ids: [mediaId] } }),
      signal: c.signal,
    });
    const id = ((await res.json()) as { data?: { id?: string } }).data?.id;
    if (!id) throw new PublishFailure('platform', 'no_post_id', 'X returned no post id');
    cp.post_id = id;
    c.save(cp);
    return this.ref(d, id);
  }

  private async uploadVideo(path: string, token: string, c: PublishCtx, cp: Record<string, unknown>): Promise<string> {
    const fh = await open(path, 'r');
    try {
      const total = (await fh.stat()).size;
      const init = await this.call('/2/media/upload/initialize', token, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ media_type: 'video/mp4', total_bytes: total, media_category: 'tweet_video' }),
        signal: c.signal,
      });
      const id = ((await init.json()) as { data?: { id?: string } }).data?.id;
      if (!id) throw new PublishFailure('platform', 'no_media_id', 'X returned no media id');
      cp.media_id = id;
      cp.media_ready = false;
      c.save(cp);

      const buf = Buffer.alloc(Math.min(CHUNK, Math.max(total, 1)));
      let offset = 0;
      let index = 0;
      while (offset < total) {
        c.signal.throwIfAborted();
        const { bytesRead } = await fh.read(buf, 0, buf.length, offset);
        const form = new FormData();
        form.set('segment_index', String(index));
        form.set('media', new Blob([new Uint8Array(buf.subarray(0, bytesRead))], { type: 'application/octet-stream' }), 'chunk');
        await this.call(`/2/media/upload/${encodeURIComponent(id)}/append`, token, { method: 'POST', body: form, signal: c.signal });
        offset += bytesRead;
        index++;
        await c.progress(offset, total, 'uploading to X');
      }
      const fin = await this.call(`/2/media/upload/${encodeURIComponent(id)}/finalize`, token, { method: 'POST', signal: c.signal });
      let info = ((await fin.json()) as { data?: { processing_info?: { state: string; check_after_secs?: number } } }).data?.processing_info;
      const deadline = this.ctx.now() + 5 * 60 * 1000;
      while (info && (info.state === 'pending' || info.state === 'in_progress')) {
        if (this.ctx.now() > deadline) throw new PublishFailure('platform', 'processing_timeout', 'X media processing timed out');
        await sleep(this.pollMs > 0 ? (info.check_after_secs ?? 2) * 1000 : 0, c.signal);
        const st = await this.call(`/2/media/upload?command=STATUS&media_id=${encodeURIComponent(id)}`, token, { method: 'GET', signal: c.signal });
        info = ((await st.json()) as { data?: { processing_info?: typeof info } }).data?.processing_info;
      }
      if (info?.state === 'failed') throw new PublishFailure('platform', 'invalid_media', 'X rejected the video');
      cp.media_ready = true;
      c.save(cp);
      return id;
    } finally {
      await fh.close();
    }
  }

  async reconcile(d: DraftRow, cp: Record<string, unknown>): Promise<PostRef | null> {
    if (typeof cp.post_id === 'string') return this.ref(d, cp.post_id);
    if (typeof cp.posting_started_at !== 'number') return null;
    const token = await getAccessToken(this.ctx, this.accountOf(d).id);
    const res = await this.call(`/2/users/${encodeURIComponent(d.account_id)}/tweets?max_results=10&tweet.fields=created_at`, token, { method: 'GET', signal: AbortSignal.timeout(30_000) });
    const tweets = ((await res.json()) as { data?: { id: string; text: string; created_at: string }[] }).data ?? [];
    const want = composeXText(d.caption, d.hashtags);
    const hit = tweets.find((t) => Date.parse(t.created_at) >= (cp.posting_started_at as number) - 5000 && t.text.startsWith(want.slice(0, 40)));
    return hit ? this.ref(d, hit.id) : null;
  }
}
