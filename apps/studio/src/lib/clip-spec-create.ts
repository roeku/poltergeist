/** Builds a first Clip_Spec from what the media server knows about a video and its transcript, and makes the proxy the preview and the renderer read. */
import * as z from 'zod/v4';
import type { Caller } from './hosted/mcp.ts';
import { createSpec, type Author, type SpecResult } from './clip-specs.ts';
export const createInput = z
  .object({
    video_id: z.string().regex(/^[0-9a-f]{16}$/),
    start_s: z.number().min(0),
    end_s: z.number().positive(),
    transcript_id: z.string().regex(/^tr_[0-9a-f]{16}$/).optional(),
    reframe: z.enum(['face', 'center', 'blur']).default('center'),
    profile: z.enum(['default', 'x']).default('default'),
    title: z.string().max(120).optional(),
    hook_id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional(),
  })
  .strict();
export type CreateInput = z.infer<typeof createInput>;
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export type CreateResult = SpecResult | { ok: false; code: 'MEDIA_ERROR'; mediaCode: string; message: string };
export async function createFromVideo(caller: Pick<Caller, 'call'>, workspaceId: string, userId: string, input: CreateInput, author: Author, chatId?: string, style?: Parameters<typeof createSpec>[5]): Promise<CreateResult> {
  const info = await caller.call('media', 'get_video_info', { video_id: input.video_id });
  if (!info.ok) return { ok: false, code: 'MEDIA_ERROR', mediaCode: info.error.code, message: info.error.message };
  const d = info.data;
  if (d.has_video === false || d.is_image === true) return { ok: false, code: 'MEDIA_ERROR', mediaCode: 'INVALID_INPUT', message: 'That file has no moving picture to cut a clip from.' };
  let words: { text: string; start: number; end: number }[] = [];
  if (input.transcript_id) {
    const t = await caller.call('media', 'get_transcript_segment', { transcript_id: input.transcript_id, start_s: input.start_s, end_s: input.end_s });
    if (!t.ok) return { ok: false, code: 'MEDIA_ERROR', mediaCode: t.error.code, message: t.error.message };
    if (t.data.video_id !== input.video_id) return { ok: false, code: 'MEDIA_ERROR', mediaCode: 'INVALID_INPUT', message: 'That transcript belongs to a different video.' };
    words = (Array.isArray(t.data.words) ? t.data.words : []).filter(isObj).map((w) => ({ text: String(w.w ?? ''), start: num(w.start), end: num(w.end) }));
  }
  let keyframes: { t: number; x: number; y: number; w: number; h: number }[] | undefined;
  let mode: 'face' | 'center' | 'blur' = input.reframe;
  if (input.reframe === 'face') {
    const s = await caller.call('media', 'suggest_reframe', { video_id: input.video_id, start_s: input.start_s, end_s: input.end_s }, { timeoutMs: 120_000 });
    if (s.ok && s.data.mode === 'face' && Array.isArray(s.data.keyframes)) keyframes = s.data.keyframes.filter(isObj).map((k) => ({ t: num(k.t), x: num(k.x), y: num(k.y), w: num(k.w), h: num(k.h) }));
    else mode = 'center';
  }
  return createSpec(
    workspaceId,
    userId,
    {
      source: { videoId: input.video_id, durationS: num(d.duration_s), width: Math.round(num(d.width)), height: Math.round(num(d.height)) },
      range: { startS: input.start_s, endS: input.end_s },
      words,
      ...(keyframes ? { keyframes } : {}),
      mode,
      profile: input.profile,
      ...(input.hook_id ? { hookId: input.hook_id } : {}),
    },
    author,
    chatId,
    style,
  );
}
/** The proxy for the spec's range: footage with a keyframe every 12 frames, which the preview and HyperFrames read. */
export async function proxyFor(caller: Pick<Caller, 'call'>, videoId: string, startS: number, endS: number) {
  const r = await caller.call('media', 'make_proxy', { video_id: videoId, start_s: startS, end_s: endS }, { timeoutMs: 120_000 });
  if (!r.ok) return { ok: false as const, code: r.error.code, message: r.error.message };
  const d = r.data;
  return { ok: true as const, proxy: { proxyId: String(d.proxy_id), relativePath: String(d.relative_path), mediaStartS: num(d.media_start_s), sourceStartS: num(d.source_start_s), sourceEndS: num(d.source_end_s) } };
}
