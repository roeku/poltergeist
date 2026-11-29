import * as z from 'zod/v4';
import { callerFor } from '@/lib/hosted/mcp';
import { jsonError, jsonOk, route } from '@/lib/security/http';
type Ctx = { params: Promise<{ what: string }> };
const vid = z.string().regex(/^[0-9a-f]{16}$/);
const num = z.coerce.number().finite().min(0);
const GETS = {
  /** Waveform peaks of a whole video, for the range editor. */
  peaks: { tool: 'get_waveform_peaks', schema: z.object({ video_id: vid, samples: z.coerce.number().int().min(100).max(20000).default(2000) }).strict() },
  /** Signal values for a range, from an analysis this workspace made. The neural lane is a prediction, not measured retention. */
  signals: { tool: 'get_signal_window', schema: z.object({ analysis_id: z.string().regex(/^sg_[0-9a-f]{16}$/), start_s: num, end_s: num.refine((v) => v > 0) }).strict() },
  /** Transcript words in a range, for the transcript picker. */
  transcript: { tool: 'get_transcript_segment', schema: z.object({ transcript_id: z.string().regex(/^tr_[0-9a-f]{16}$/), start_s: num, end_s: num.refine((v) => v > 0) }).strict() },
} as const;
const POSTS = {
  /** One still frame for the reframe editor. Served afterwards from /api/clips/frames/<name>.jpg. */
  frame: { tool: 'extract_frame', schema: z.object({ video_id: vid, t_s: num, width: z.number().int().min(160).max(1920).default(960) }).strict() },
  /** Crop keyframes from the face track for a range. */
  reframe: { tool: 'suggest_reframe', schema: z.object({ video_id: vid, start_s: num, end_s: num.refine((v) => v > 0) }).strict() },
} as const;
const problems = (e: z.ZodError) => e.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ');
/** Data the editors draw. Every call goes to the viewer's own workspace on the media server, so another workspace's ids simply are not found. */
export async function GET(req: Request, ctx: Ctx) {
  const { what } = await ctx.params;
  return route(req, async ({ viewer }) => {
    const spec = (GETS as Record<string, (typeof GETS)[keyof typeof GETS]>)[what];
    if (!spec) return jsonError(404, 'NOT_FOUND', 'Unknown data.');
    const p = spec.schema.safeParse(Object.fromEntries(new URL(req.url).searchParams));
    if (!p.success) return jsonError(400, 'INVALID_INPUT', problems(p.error));
    const r = await callerFor(viewer.workspace.id).call('media', spec.tool, p.data as Record<string, unknown>, { timeoutMs: 60_000 });
    return r.ok ? jsonOk(r.data) : jsonError(r.error.code === 'NOT_FOUND' ? 404 : 502, r.error.code, r.error.message);
  });
}
export async function POST(req: Request, ctx: Ctx) {
  const { what } = await ctx.params;
  return route(
    req,
    async ({ body, viewer }) => {
      const spec = (POSTS as Record<string, (typeof POSTS)[keyof typeof POSTS]>)[what];
      if (!spec) return jsonError(404, 'NOT_FOUND', 'Unknown action.');
      const p = spec.schema.safeParse(body);
      if (!p.success) return jsonError(400, 'INVALID_INPUT', problems(p.error));
      const r = await callerFor(viewer.workspace.id).call('media', spec.tool, p.data as Record<string, unknown>, { timeoutMs: 120_000 });
      return r.ok ? jsonOk(r.data) : jsonError(r.error.code === 'NOT_FOUND' ? 404 : 502, r.error.code, r.error.message);
    },
    { maxBytes: 2_000 },
  );
}
