import { open } from 'node:fs/promises';
import { ToolError } from '@poltergeist/shared';
import { accountFor, type Account } from '../auth/accounts.ts';
import { getAccessToken } from '../auth/tokens.ts';
import type { AppContext } from '../context.ts';
import type { DraftRow } from '../domain/drafts.ts';
import { composeTikTokCaption } from '../domain/limits.ts';
import { tiktokOptions, type TikTokPrivacy } from '../domain/options.ts';
import { sleep } from './http.ts';
import { PublishFailure, type PostRef, type PublishCtx, type Publisher } from './types.ts';

/** Files up to 64 MB go in one request; larger ones in 32 MB chunks, the last one taking the remainder (TikTok media transfer rules). */
const WHOLE_MAX = 64 * 1024 * 1024;
const CHUNK = 32 * 1024 * 1024;
const CODE_RE = /^[a-z0-9_]{1,64}$/;

export interface CreatorInfo {
  nickname: string;
  username: string;
  avatarUrl: string | null;
  privacyOptions: TikTokPrivacy[];
  commentDisabled: boolean;
  duetDisabled: boolean;
  stitchDisabled: boolean;
  maxDurationS: number;
}

interface Envelope {
  data?: Record<string, unknown>;
  error?: { code?: string; message?: string };
}

export function chunkPlan(size: number): { chunkSize: number; count: number } {
  if (size <= WHOLE_MAX) return { chunkSize: size, count: 1 };
  return { chunkSize: CHUNK, count: Math.floor(size / CHUNK) };
}

/** Maps a TikTok API error to a PublishFailure. Only the short error code leaves this function, never a body. */
export function tiktokFailure(status: number, code: string | undefined): PublishFailure {
  const c = code && CODE_RE.test(code) ? code : `http_${status}`;
  if (status === 401 || c === 'access_token_invalid' || c === 'scope_not_authorized' || c === 'auth_removed') return new PublishFailure('auth', c, c);
  if (status === 429 || c === 'rate_limit_exceeded') return new PublishFailure('rate_limited', c, c, 60);
  // The creator's daily API post cap, or the app's daily cap on active posting users.
  if (c === 'spam_risk_too_many_posts' || c === 'reached_active_user_cap') return new PublishFailure('rate_limited', c, c, 6 * 3600);
  return new PublishFailure('platform', c, c);
}

/** Post ids are int64 numbers, which JSON.parse would round. Quote every long run of digits first. */
export function parseEnvelope(text: string): Envelope {
  try {
    const v = JSON.parse(text.replace(/([:[,]\s*)(-?\d{16,})(?=\s*[,\]}])/g, '$1"$2"')) as unknown;
    return v && typeof v === 'object' ? (v as Envelope) : {};
  } catch {
    return {};
  }
}
async function call(ctx: AppContext, path: string, token: string, body: unknown, signal: AbortSignal): Promise<Record<string, unknown>> {
  const res = await ctx.fetch(`${ctx.endpoints.tiktokApi}${path}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json; charset=UTF-8', accept: 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });
  const j = parseEnvelope(await res.text().catch(() => ''));
  const code = j.error?.code;
  if (!res.ok || (code && code !== 'ok')) throw tiktokFailure(res.status, code);
  return j.data ?? {};
}

const str = (v: unknown, d = ''): string => (typeof v === 'string' ? v : d);
const PRIVACY = new Set<string>(['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'FOLLOWER_OF_CREATOR', 'SELF_ONLY']);

export async function fetchCreatorInfo(ctx: AppContext, token: string, signal: AbortSignal): Promise<CreatorInfo> {
  const d = await call(ctx, '/v2/post/publish/creator_info/query/', token, undefined, signal);
  const avatar = str(d.creator_avatar_url);
  return {
    nickname: str(d.creator_nickname, 'TikTok account'),
    username: str(d.creator_username),
    avatarUrl: /^https:\/\//.test(avatar) ? avatar : null,
    privacyOptions: (Array.isArray(d.privacy_level_options) ? d.privacy_level_options : []).filter((p): p is TikTokPrivacy => typeof p === 'string' && PRIVACY.has(p)),
    commentDisabled: d.comment_disabled === true,
    duetDisabled: d.duet_disabled === true,
    stitchDisabled: d.stitch_disabled === true,
    maxDurationS: typeof d.max_video_post_duration_sec === 'number' ? d.max_video_post_duration_sec : 180,
  };
}

/** What the draft card shows before approval. A simulated draft gets the options a public account has. */
export async function creatorInfoFor(ctx: AppContext, d: DraftRow, signal: AbortSignal): Promise<CreatorInfo & { simulated: boolean }> {
  const publisher = ctx.selectPublisher('tiktok', d.account_id);
  const acct = accountFor(ctx, 'tiktok', d.account_id);
  if (publisher.dryRun || !acct) {
    return {
      nickname: acct?.handle ?? 'Simulated TikTok account',
      username: '',
      avatarUrl: null,
      privacyOptions: ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'SELF_ONLY'],
      commentDisabled: false,
      duetDisabled: false,
      stitchDisabled: false,
      maxDurationS: 600,
      simulated: true,
    };
  }
  const token = await getAccessToken(ctx, acct.id, signal);
  try {
    return { ...(await fetchCreatorInfo(ctx, token, signal)), simulated: false };
  } catch (e) {
    if (!(e instanceof PublishFailure)) throw e;
    if (e.kind === 'auth') throw new ToolError('AUTH_REQUIRED', 'Reconnect this TikTok account from the connections card (type /connections in a séance).', { platform: 'tiktok' });
    if (e.kind === 'rate_limited') throw new ToolError('RATE_LIMITED', e.category === 'rate_limit_exceeded' ? 'TikTok asked us to slow down. Try again in a minute.' : 'This TikTok account cannot post more through the API today. Post from the TikTok app, or try tomorrow.', { retry_after_s: e.retryAfterS ?? 60 });
    throw new ToolError('PLATFORM_ERROR', `TikTok did not answer (${e.category})`, { category: e.category });
  }
}

export class TikTokPublisher implements Publisher {
  readonly platform = 'tiktok' as const;
  readonly dryRun = false;
  private readonly ctx: AppContext;
  private readonly pollMs: number;
  private readonly pollTimeoutMs: number;
  constructor(ctx: AppContext, opts: { pollMs?: number; pollTimeoutMs?: number } = {}) {
    this.ctx = ctx;
    this.pollMs = opts.pollMs ?? 5000;
    this.pollTimeoutMs = opts.pollTimeoutMs ?? 90_000;
  }
  private accountOf(d: DraftRow): Account {
    const a = accountFor(this.ctx, 'tiktok', d.account_id);
    if (!a) throw new PublishFailure('auth', 'account_missing', 'The account this draft posts to is no longer connected. Reconnect it, or change the draft.');
    return a;
  }
  private ref(cp: Record<string, unknown>, postId?: string): PostRef {
    const user = str(cp.username);
    const profile = user ? `https://www.tiktok.com/@${encodeURIComponent(user)}` : 'https://www.tiktok.com/';
    return postId ? { platformPostId: postId, url: user ? `${profile}/video/${postId}` : profile, dryRun: false } : { platformPostId: str(cp.publish_id), url: profile, dryRun: false };
  }
  async publish(d: DraftRow, c: PublishCtx): Promise<PostRef> {
    const cp = { ...c.checkpoint } as Record<string, unknown>;
    const token = await getAccessToken(this.ctx, this.accountOf(d).id, c.signal);
    // The bytes reached TikTok on an earlier attempt: only ask how it went. Starting again could post twice.
    if (typeof cp.publish_id === 'string' && cp.uploaded === true) return this.poll(cp, token, c.signal, c.save);
    const o = tiktokOptions(d.options);
    const info = await fetchCreatorInfo(this.ctx, token, c.signal);
    cp.username = info.username;
    const fh = await open(d.clip_path, 'r');
    try {
      const size = (await fh.stat()).size;
      const plan = chunkPlan(size);
      const source_info = { source: 'FILE_UPLOAD', video_size: size, chunk_size: plan.chunkSize, total_chunk_count: plan.count };
      let init: Record<string, unknown>;
      if (o.mode === 'inbox') {
        init = await call(this.ctx, '/v2/post/publish/inbox/video/init/', token, { source_info }, c.signal);
      } else {
        if (!o.privacy_level || !info.privacyOptions.includes(o.privacy_level)) {
          throw new ToolError('INVALID_INPUT', 'This TikTok account no longer offers the privacy level on the draft. Edit the draft, choose again and approve it.', { fields: [{ field: 'options.privacy_level', reason: 'not offered by the account' }] });
        }
        init = await call(this.ctx, '/v2/post/publish/video/init/', token, {
          post_info: {
            title: composeTikTokCaption(d.caption, d.hashtags),
            privacy_level: o.privacy_level,
            disable_comment: !o.allow_comment || info.commentDisabled,
            disable_duet: !o.allow_duet || info.duetDisabled,
            disable_stitch: !o.allow_stitch || info.stitchDisabled,
            brand_content_toggle: o.brand_content,
            brand_organic_toggle: o.brand_organic,
            is_aigc: o.is_aigc,
          },
          source_info,
        }, c.signal);
      }
      const publishId = str(init.publish_id);
      const uploadUrl = str(init.upload_url);
      if (!publishId || !/^(https:\/\/|http:\/\/127\.0\.0\.1:)/.test(uploadUrl)) throw new PublishFailure('platform', 'no_upload_url', 'TikTok returned no upload address');
      cp.publish_id = publishId;
      cp.uploaded = false;
      c.save(cp); // the upload URL is a credential and is not stored
      for (let i = 0; i < plan.count; i++) {
        c.signal.throwIfAborted();
        const start = i * plan.chunkSize;
        const end = i === plan.count - 1 ? size : start + plan.chunkSize;
        const buf = Buffer.alloc(end - start);
        await fh.read(buf, 0, buf.length, start);
        const res = await this.ctx.fetch(uploadUrl, {
          method: 'PUT',
          headers: { 'content-type': 'video/mp4', 'content-range': `bytes ${start}-${end - 1}/${size}` },
          body: new Uint8Array(buf),
          signal: c.signal,
        });
        if (res.status !== 201 && res.status !== 206) throw tiktokFailure(res.status, res.status === 403 ? 'upload_url_expired' : `upload_${res.status}`);
        await c.progress(end, size, 'uploading to TikTok');
      }
      cp.uploaded = true;
      c.save(cp);
    } finally {
      await fh.close();
    }
    return this.poll(cp, token, c.signal, c.save);
  }
  /**
   * Waits for TikTok to finish. A post that is still processing when the wait ends counts as published: the video is
   * with TikTok, which finishes moderation on its side.
   */
  private async poll(cp: Record<string, unknown>, token: string, signal: AbortSignal, save?: (cp: Record<string, unknown>) => void): Promise<PostRef> {
    const until = this.ctx.now() + this.pollTimeoutMs;
    for (;;) {
      const s = await call(this.ctx, '/v2/post/publish/status/fetch/', token, { publish_id: cp.publish_id }, signal);
      const status = str(s.status);
      if (status === 'PUBLISH_COMPLETE') {
        const ids = Array.isArray(s.publicaly_available_post_id) ? s.publicaly_available_post_id : [];
        return this.ref(cp, ids.length ? String(ids[0]) : undefined);
      }
      if (status === 'SEND_TO_USER_INBOX') return this.ref(cp);
      if (status === 'FAILED') {
        // That publish is over. Forget it, so a retry uploads again instead of asking about it forever.
        save?.({ username: cp.username });
        throw tiktokFailure(200, str(s.fail_reason, 'failed'));
      }
      if (this.ctx.now() + this.pollMs > until) return this.ref(cp);
      await sleep(this.pollMs, signal);
    }
  }
  /** publish() resumes from the checkpoint itself (it can also clear a failed one), so there is nothing to do here. */
  async reconcile(): Promise<PostRef | null> {
    return null;
  }
}
