import * as z from 'zod/v4';
import { createFromVideo, createInput, proxyFor } from '@/lib/clip-spec-create';
import { editSpec, getSpec, undoSpec, type SpecResult } from '@/lib/clip-specs';
import { getKit } from '@/lib/brand';
import { getChannel, isChannelId } from '@/lib/channels';
import { kitCaptionStyle } from '@poltergeist/clip-spec/brand';
import { callerFor } from '@/lib/hosted/mcp';
import { jsonError, jsonOk } from '@/lib/security/http';
import { requireInternal } from '@/lib/security/internal';
import { membership, roleAtLeast, WORKSPACE_ID_RE } from '@/lib/workspaces';
/**
 * For the agent's Clip_Spec tools. The workspace is the turn's (the caller must be an editor in it) and the identity is the
 * turn's user: neither comes from the request body. Every edit goes through `applyOps`, like an editor's Apply.
 */
const ids = { clip_id: z.string().regex(/^cs_[0-9a-f]{16}$/) };
const body = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create'), ...createInput.shape }).strict(),
  z.object({ action: z.literal('get'), ...ids, rev: z.number().int().min(1).optional() }).strict(),
  z.object({ action: z.literal('edit'), ...ids, base_rev: z.number().int().min(1), ops: z.array(z.record(z.string(), z.unknown())).min(1).max(50) }).strict(),
  z.object({ action: z.literal('undo'), ...ids, base_rev: z.number().int().min(1) }).strict(),
  z.object({ action: z.literal('proxy'), ...ids }).strict(),
]);
function out(r: SpecResult | { ok: false; code: 'MEDIA_ERROR'; mediaCode: string; message: string }): Response {
  if (r.ok) return jsonOk({ type: 'clip_spec', spec: r.spec, revisions: r.revisions.map((x) => x.rev), current_rev: r.spec.rev });
  if (r.code === 'NOT_FOUND') return jsonError(404, 'NOT_FOUND', 'Unknown clip spec.');
  if (r.code === 'MEDIA_ERROR') return jsonError(400, r.mediaCode, r.message);
  if (r.code === 'CONFLICT') return Response.json({ error: { code: 'CONFLICT', message: r.message, details: { current_rev: r.currentRev } } }, { status: 409 });
  return Response.json({ error: { code: 'INVALID_INPUT', message: r.message, details: { problems: r.problems } } }, { status: 400 });
}
export async function POST(req: Request): Promise<Response> {
  const caller = requireInternal(req);
  if (caller instanceof Response) return caller;
  const workspaceId = req.headers.get('x-poltergeist-workspace') ?? '';
  const m = WORKSPACE_ID_RE.test(workspaceId) ? await membership(caller.userId, workspaceId) : null;
  if (!m) return jsonError(403, 'FORBIDDEN', 'Not a member of that workspace.');
  if (!roleAtLeast(m.role, 'editor')) return jsonError(403, 'FORBIDDEN', `Editing clips needs the editor role in ${m.name}.`);
  const text = await req.text();
  if (text.length > 400_000) return jsonError(413, 'TOO_LARGE', 'Too large.');
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return jsonError(400, 'BAD_REQUEST', 'Not JSON.');
  }
  const p = body.safeParse(raw);
  if (!p.success) return Response.json({ error: { code: 'INVALID_INPUT', message: 'Invalid input', details: { fields: p.error.issues.map((i) => ({ field: i.path.join('.') || '(root)', reason: i.message })) } } }, { status: 400 });
  const a = p.data;
  switch (a.action) {
    case 'create': {
      const { action, ...input } = a;
      void action;
      // In a channel with a brand kit the clip starts with the kit's caption look.
      const channelId = req.headers.get('x-poltergeist-channel') ?? '';
      const style = isChannelId(channelId) && (await getChannel(workspaceId, channelId)) ? kitCaptionStyle(await getKit(workspaceId, channelId)) : undefined;
      return out(await createFromVideo(callerFor(workspaceId), workspaceId, caller.userId, input, 'agent', undefined, style));
    }
    case 'get':
      return out(await getSpec(workspaceId, a.clip_id, a.rev));
    case 'edit':
      return out(await editSpec(workspaceId, caller.userId, a.clip_id, a.base_rev, a.ops, 'agent'));
    case 'undo':
      return out(await undoSpec(workspaceId, caller.userId, a.clip_id, a.base_rev, 'agent'));
    case 'proxy': {
      const cur = await getSpec(workspaceId, a.clip_id);
      if (!cur.ok) return out(cur);
      const px = await proxyFor(callerFor(workspaceId), cur.spec.source.videoId, cur.spec.range.startS, cur.spec.range.endS);
      return px.ok ? jsonOk({ type: 'clip_proxy', spec: cur.spec, proxy: px.proxy }) : jsonError(502, px.code, px.message);
    }
  }
}
