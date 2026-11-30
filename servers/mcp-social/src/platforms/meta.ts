import { readFile, stat } from 'node:fs/promises';
import { ToolError } from '@poltergeist/shared';
import { accountFor, upsertAccount, type Account } from '../auth/accounts.ts';
import type { ConnectedAccount } from '../auth/oauth.ts';
import type { Provider } from '../auth/providers.ts';
import { TokenEndpointError, getAccessToken, markNeedsReauth, storeTokens, tokenRequest } from '../auth/tokens.ts';
import type { AppContext } from '../context.ts';
import type { DraftRow } from '../domain/drafts.ts';
import { composeMetaCaption } from '../domain/limits.ts';
import { metaOptions } from '../domain/options.ts';
import { META_GRAPH_VERSION } from './endpoints.ts';
import { sleep } from './http.ts';
import { PublishFailure, type PostRef, type PublishCtx, type Publisher } from './types.ts';

/** Reels files are sent whole in one request. Clips from this studio are far smaller than this. */
const MAX_UPLOAD_BYTES = 1024 * 1024 * 1024;

interface GraphError {
  message?: string;
  code?: number;
  error_subcode?: number;
  type?: string;
}

const REEL_PROBLEMS: [RegExp, string][] = [
  [/aspect ratio/i, 'reel_aspect_ratio_must_be_9x16'],
  [/resolution/i, 'reel_resolution_below_540x960'],
  [/duration/i, 'reel_duration_must_be_3_to_90_seconds'],
  [/frame ?rate/i, 'reel_frame_rate_must_be_24_to_60'],
];
const SUBCODES: Record<number, string> = {
  1363040: 'reel_aspect_ratio_must_be_9x16',
  1363127: 'reel_resolution_below_540x960',
  1363128: 'reel_duration_must_be_3_to_90_seconds',
  1363129: 'reel_frame_rate_must_be_24_to_60',
};
/** A short category from free text that may say what is wrong with the video. Raw text never leaves this function. */
export function reelProblem(text: string | undefined): string | undefined {
  if (!text) return undefined;
  return REEL_PROBLEMS.find(([re]) => re.test(text))?.[1];
}

/** Maps a Graph API error to a PublishFailure. Only a short category leaves this function, never the message body. */
export function metaFailure(status: number, err: GraphError | undefined): PublishFailure {
  const code = err?.code;
  const sub = err?.error_subcode;
  if (sub !== undefined && SUBCODES[sub]) return new PublishFailure('platform', SUBCODES[sub]!, SUBCODES[sub]!);
  if (status === 401 || code === 190 || code === 102 || code === 463 || code === 467) return new PublishFailure('auth', 'token_invalid', 'token_invalid');
  if (code === 10 || code === 200 || code === 283 || (typeof code === 'number' && code >= 200 && code < 300)) return new PublishFailure('auth', 'permission_denied', 'permission_denied');
  if (code === 4 || code === 17 || code === 32 || code === 613 || (typeof code === 'number' && code >= 80000 && code <= 80014) || status === 429) {
    return new PublishFailure('rate_limited', `meta_${code ?? 'rate_limit'}`, 'rate limited', 900);
  }
  const problem = reelProblem(err?.message);
  if (problem) return new PublishFailure('platform', problem, problem);
  if (code === 368) return new PublishFailure('platform', 'temporarily_blocked', 'temporarily_blocked');
  return new PublishFailure('platform', `meta_${typeof code === 'number' ? code : `http_${status}`}`, `meta ${code ?? status}`);
}

async function readJson(res: Response): Promise<Record<string, unknown> & { error?: GraphError }> {
  try {
    const v = (await res.json()) as unknown;
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

async function graph(ctx: AppContext, method: 'GET' | 'POST', path: string, token: string, signal: AbortSignal | undefined, body?: Record<string, unknown>): Promise<Record<string, unknown>> {
  const res = await ctx.fetch(`${ctx.endpoints.metaGraph}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal,
  });
  const j = await readJson(res);
  if (!res.ok || j.error) throw metaFailure(res.status, j.error);
  return j;
}

const str = (v: unknown, d = ''): string => (typeof v === 'string' ? v : d);
const ID_RE = /^[0-9]{5,30}$/;

interface PageRow {
  id?: string;
  name?: string;
  access_token?: string;
  tasks?: string[];
  instagram_business_account?: { id?: string; username?: string };
}

/**
 * Finishes the Facebook Login for Business sign-in: trades the code for a long-lived user token, lists the Pages the
 * person can create content on and the Instagram professional accounts linked to them, and stores each one as its own
 * account with its Page token (which does not expire when it comes from a long-lived user token).
 */
export async function connectMeta(ctx: AppContext, provider: Provider, code: string, redirectUri: string, signal?: AbortSignal): Promise<ConnectedAccount[]> {
  let userToken: string;
  try {
    const short = await tokenRequest(ctx, provider, { code, redirect_uri: redirectUri }, signal);
    const long = await tokenRequest(ctx, provider, { grant_type: 'fb_exchange_token', fb_exchange_token: short.access_token }, signal);
    userToken = long.access_token;
  } catch (e) {
    if (e instanceof TokenEndpointError) throw new ToolError('AUTH_REQUIRED', `Meta rejected the sign-in (${e.status}). Start again.`, { platform: 'facebook', status: e.status });
    throw e;
  }
  const pages: PageRow[] = [];
  let url: string | undefined = `${ctx.endpoints.metaGraph}/me/accounts?fields=${encodeURIComponent('id,name,access_token,tasks,instagram_business_account{id,username}')}&limit=100`;
  const origin = new URL(ctx.endpoints.metaGraph).origin;
  for (let i = 0; url && i < 5; i++) {
    const res: Response = await ctx.fetch(url, { headers: { authorization: `Bearer ${userToken}`, accept: 'application/json' }, signal });
    const j = (await readJson(res)) as { data?: PageRow[]; paging?: { next?: string } };
    if (!res.ok) throw new ToolError('PLATFORM_ERROR', `Could not list your Facebook Pages (${res.status})`);
    pages.push(...(Array.isArray(j.data) ? j.data : []));
    const next: string | undefined = j.paging?.next;
    url = next && new URL(next).origin === origin ? next : undefined;
  }
  const out: ConnectedAccount[] = [];
  for (const p of pages) {
    if (!p.id || !ID_RE.test(p.id) || !p.access_token) continue;
    // Reels need the CREATE_CONTENT task on the Page. When Meta lists tasks, skip Pages without it.
    if (Array.isArray(p.tasks) && !p.tasks.includes('CREATE_CONTENT')) continue;
    const page = upsertAccount(ctx, 'facebook', p.id, p.name?.slice(0, 120) || `Page ${p.id}`);
    storeTokens(ctx, page.id, { access_token: p.access_token, scope: provider.scopes.join(',') || undefined });
    out.push({ platform: 'facebook', handle: page.handle ?? p.id, accountId: page.id });
    const ig = p.instagram_business_account;
    if (ig?.id && ID_RE.test(ig.id)) {
      const igAcct = upsertAccount(ctx, 'instagram', ig.id, ig.username ? `@${ig.username.slice(0, 60)}` : `Instagram ${ig.id}`);
      storeTokens(ctx, igAcct.id, { access_token: p.access_token });
      out.push({ platform: 'instagram', handle: igAcct.handle ?? ig.id, accountId: igAcct.id });
    }
  }
  if (!out.length) {
    throw new ToolError('PLATFORM_ERROR', 'Meta listed no Facebook Page you can post to. Pick at least one Page (and its Instagram account) in the sign-in, and make sure you can create content on it.', { reason: 'no_pages' });
  }
  return out;
}

export interface MetaPublisherOptions {
  pollMs?: number;
  pollTimeoutMs?: number;
}

export class MetaPublisher implements Publisher {
  readonly platform: 'instagram' | 'facebook';
  readonly dryRun = false;
  private readonly ctx: AppContext;
  private readonly pollMs: number;
  private readonly pollTimeoutMs: number;
  constructor(ctx: AppContext, platform: 'instagram' | 'facebook', opts: MetaPublisherOptions = {}) {
    this.ctx = ctx;
    this.platform = platform;
    this.pollMs = opts.pollMs ?? 5000;
    this.pollTimeoutMs = opts.pollTimeoutMs ?? 180_000;
  }
  private accountOf(d: DraftRow): Account {
    const a = accountFor(this.ctx, this.platform, d.account_id);
    if (!a) throw new PublishFailure('auth', 'account_missing', 'The account this draft posts to is no longer connected. Reconnect it, or change the draft.');
    return a;
  }
  async publish(d: DraftRow, c: PublishCtx): Promise<PostRef> {
    const acct = this.accountOf(d);
    const token = await getAccessToken(this.ctx, acct.id, c.signal);
    try {
      return this.platform === 'facebook' ? await this.publishFacebook(d, c, acct, token) : await this.publishInstagram(d, c, acct, token);
    } catch (e) {
      // A rejected token means the person must sign in again; say so on the connections card.
      if (e instanceof PublishFailure && e.kind === 'auth') markNeedsReauth(this.ctx, acct.id);
      throw e;
    }
  }

  private async file(d: DraftRow): Promise<{ bytes: Uint8Array; size: number }> {
    const size = (await stat(d.clip_path)).size;
    if (size > MAX_UPLOAD_BYTES) throw new ToolError('INVALID_INPUT', 'This clip is larger than 1 GB, which is more than a Reel can be.', { fields: [{ field: 'clip', reason: 'too large' }] });
    return { bytes: new Uint8Array(await readFile(d.clip_path)), size };
  }

  /** Sends the bytes to Meta's upload host. `offset` resumes an interrupted upload. */
  private async upload(path: string, token: string, file: { bytes: Uint8Array; size: number }, offset: number, signal: AbortSignal): Promise<void> {
    const res = await this.ctx.fetch(`${this.ctx.endpoints.metaUpload}${path}`, {
      method: 'POST',
      headers: { authorization: `OAuth ${token}`, offset: String(offset), file_size: String(file.size), 'content-type': 'application/octet-stream' },
      body: new Uint8Array(file.bytes.subarray(offset)),
      signal,
    });
    const j = await readJson(res);
    if (!res.ok || j.success === false || j.error) {
      const err = j.error ?? (typeof (j.debug_info as { message?: unknown } | undefined)?.message === 'string' ? { message: (j.debug_info as { message: string }).message } : undefined);
      throw res.status === 401 ? metaFailure(401, undefined) : metaFailure(res.status, err as GraphError | undefined).category.startsWith('meta_http') ? new PublishFailure('platform', 'upload_failed', 'upload_failed') : metaFailure(res.status, err as GraphError | undefined);
    }
  }

  // --- Facebook Page Reels: start, upload, finish, poll ---
  private async publishFacebook(d: DraftRow, c: PublishCtx, acct: Account, token: string): Promise<PostRef> {
    const cp = { ...c.checkpoint } as Record<string, unknown>;
    const page = acct.externalId;
    const opts = metaOptions(d.options);
    if (cp.finished === true && typeof cp.video_id === 'string') return this.pollFacebook(cp.video_id, token, c.signal);
    const file = await this.file(d);
    if (typeof cp.video_id !== 'string') {
      const start = await graph(this.ctx, 'POST', `/${page}/video_reels`, token, c.signal, { upload_phase: 'start' });
      const id = str(start.video_id);
      if (!ID_RE.test(id)) throw new PublishFailure('platform', 'no_video_id', 'Facebook returned no video id');
      cp.video_id = id;
      cp.uploaded = false;
      c.save(cp);
    }
    const videoId = cp.video_id as string;
    if (cp.uploaded !== true) {
      // Ask how much arrived on an earlier try, so an interrupted upload continues instead of starting over.
      let offset = 0;
      try {
        const st = await graph(this.ctx, 'GET', `/${videoId}?fields=status`, token, c.signal);
        const sent = ((st.status as { uploading_phase?: { bytes_transfered?: unknown } } | undefined)?.uploading_phase?.bytes_transfered);
        if (typeof sent === 'number' && sent > 0 && sent <= file.size) offset = sent;
      } catch (e) {
        if (e instanceof PublishFailure && e.kind === 'auth') throw e;
      }
      if (offset < file.size) await this.upload(`/video-upload/${META_GRAPH_VERSION}/${videoId}`, token, file, offset, c.signal);
      await c.progress(file.size, file.size, 'uploaded to Facebook');
      cp.uploaded = true;
      c.save(cp);
    }
    await graph(this.ctx, 'POST', `/${page}/video_reels`, token, c.signal, {
      video_id: videoId,
      upload_phase: 'finish',
      video_state: 'PUBLISHED',
      description: composeMetaCaption(d.caption, d.hashtags),
      ...(opts.ai_generated ? { is_ai_generated: true } : {}),
    });
    cp.finished = true; // From here the reel exists: a retry only asks how it went, so it cannot post twice.
    c.save(cp);
    return this.pollFacebook(videoId, token, c.signal);
  }

  private async pollFacebook(videoId: string, token: string, signal: AbortSignal): Promise<PostRef> {
    const ref: PostRef = { platformPostId: videoId, url: `https://www.facebook.com/reel/${videoId}`, dryRun: false };
    const until = this.ctx.now() + this.pollTimeoutMs;
    for (;;) {
      const j = await graph(this.ctx, 'GET', `/${videoId}?fields=status`, token, signal);
      const s = (j.status ?? {}) as { video_status?: string; processing_phase?: { status?: string; error?: { message?: string } }; publishing_phase?: { status?: string; publish_status?: string; error?: { message?: string } } };
      const done = (v?: string) => v === 'complete' || v === 'completed';
      if (s.publishing_phase?.publish_status === 'published' || (done(s.publishing_phase?.status) && s.video_status !== 'error')) return ref;
      if (s.video_status === 'error' || s.processing_phase?.status === 'error' || s.publishing_phase?.status === 'error') {
        const problem = reelProblem(s.processing_phase?.error?.message) ?? reelProblem(s.publishing_phase?.error?.message);
        throw new PublishFailure('platform', problem ?? 'processing_failed', problem ?? 'processing_failed');
      }
      // Still processing when the wait ends: the reel is with Facebook, which finishes on its side.
      if (this.ctx.now() + this.pollMs > until) return ref;
      await sleep(this.pollMs, signal);
    }
  }

  // --- Instagram Reels: container with resumable upload, upload, wait for FINISHED, publish ---
  private async publishInstagram(d: DraftRow, c: PublishCtx, acct: Account, token: string): Promise<PostRef> {
    const cp = { ...c.checkpoint } as Record<string, unknown>;
    const ig = acct.externalId;
    const opts = metaOptions(d.options);
    // The media exists on Instagram already: only look up its address.
    if (typeof cp.published_id === 'string') return this.igRef(cp.published_id, token, c.signal);
    if (typeof cp.container_id !== 'string') {
      const file = await this.file(d);
      const made = await graph(this.ctx, 'POST', `/${ig}/media`, token, c.signal, {
        media_type: 'REELS',
        upload_type: 'resumable',
        caption: composeMetaCaption(d.caption, d.hashtags),
        share_to_feed: true,
        ...(opts.ai_generated ? { is_ai_generated: true } : {}),
      });
      const id = str(made.id);
      if (!ID_RE.test(id)) throw new PublishFailure('platform', 'no_container_id', 'Instagram returned no container id');
      cp.container_id = id;
      cp.uploaded = false;
      c.save(cp);
      await this.upload(`/ig-api-upload/${META_GRAPH_VERSION}/${id}`, token, file, 0, c.signal);
      await c.progress(file.size, file.size, 'uploaded to Instagram');
      cp.uploaded = true;
      c.save(cp);
    } else if (cp.uploaded !== true) {
      const file = await this.file(d);
      await this.upload(`/ig-api-upload/${META_GRAPH_VERSION}/${cp.container_id as string}`, token, file, 0, c.signal);
      cp.uploaded = true;
      c.save(cp);
    }
    const container = cp.container_id as string;
    const until = this.ctx.now() + this.pollTimeoutMs;
    for (;;) {
      const st = await graph(this.ctx, 'GET', `/${container}?fields=status_code`, token, c.signal);
      const code = str(st.status_code);
      if (code === 'FINISHED') break;
      if (code === 'ERROR' || code === 'EXPIRED') {
        c.save({}); // that container is over: the next try starts again from the beginning
        throw new PublishFailure('platform', code === 'EXPIRED' ? 'container_expired' : 'processing_failed', code.toLowerCase());
      }
      if (this.ctx.now() + this.pollMs > until) throw new PublishFailure('platform', 'still_processing_try_again_in_a_minute', 'still processing');
      await sleep(this.pollMs, c.signal);
    }
    const pub = await graph(this.ctx, 'POST', `/${ig}/media_publish`, token, c.signal, { creation_id: container });
    const mediaId = str(pub.id);
    if (!ID_RE.test(mediaId)) throw new PublishFailure('platform', 'no_media_id', 'Instagram returned no media id');
    cp.published_id = mediaId; // saved at once: a retry from here only looks the post up
    c.save(cp);
    return this.igRef(mediaId, token, c.signal);
  }

  private async igRef(mediaId: string, token: string, signal: AbortSignal): Promise<PostRef> {
    let url = 'https://www.instagram.com/';
    try {
      const j = await graph(this.ctx, 'GET', `/${mediaId}?fields=permalink`, token, signal);
      const link = str(j.permalink);
      if (/^https:\/\/(www\.)?instagram\.com\//.test(link)) url = link;
    } catch (e) {
      if (e instanceof PublishFailure && e.kind === 'auth') throw e; // any other failure: the post is live, the link is just missing
    }
    return { platformPostId: mediaId, url, dryRun: false };
  }

  /** publish() resumes from the checkpoint itself, so there is nothing to do here. */
  async reconcile(): Promise<PostRef | null> {
    return null;
  }
}
