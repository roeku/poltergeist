/**
 * Clip_Spec revisions (design 14.7, Req 24.7, 24.9, 25.4). Every change is a new revision: edits from the agent and from the
 * visual editors go through `applyOps`, which checks the result, and a stale `base_rev` is refused instead of overwriting
 * someone else's edit. Undo makes a new revision equal to the one the current one was made from. Every query carries the
 * workspace id from the session.
 */
import { randomBytes } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import { applyOps, checkSpec, clipSpecSchema, newClipSpec, type ClipSpec, type Problem } from '@poltergeist/clip-spec';
import { getDb } from './db/client.ts';
import { clipSpecs } from './db/schema.ts';
import { ensureLocalUser } from './workspaces.ts';
export const SPEC_ID_RE = /^cs_[0-9a-f]{16}$/;
export const isSpecId = (v: unknown): v is string => typeof v === 'string' && SPEC_ID_RE.test(v);
export type Author = 'agent' | 'user';
export interface Revision {
  rev: number;
  author: Author;
  parentRev: number | null;
  createdAt: string;
}
export type SpecResult =
  | { ok: true; spec: ClipSpec; revisions: Revision[] }
  | { ok: false; code: 'NOT_FOUND' }
  | { ok: false; code: 'CONFLICT'; currentRev: number; message: string }
  | { ok: false; code: 'INVALID_INPUT'; message: string; problems: Problem[] };
const toRevision = (r: typeof clipSpecs.$inferSelect): Revision => ({ rev: r.rev, author: r.author, parentRev: r.parentRev, createdAt: r.createdAt.toISOString() });
async function rows(workspaceId: string, clipId: string) {
  const db = await getDb();
  return db.select().from(clipSpecs).where(and(eq(clipSpecs.workspaceId, workspaceId), eq(clipSpecs.clipId, clipId))).orderBy(desc(clipSpecs.rev));
}
const parse = (row: typeof clipSpecs.$inferSelect): ClipSpec | null => {
  const p = clipSpecSchema.safeParse(row.spec);
  return p.success ? p.data : null;
};
export async function getSpec(workspaceId: string, clipId: string, rev?: number): Promise<SpecResult> {
  if (!isSpecId(clipId)) return { ok: false, code: 'NOT_FOUND' };
  const all = await rows(workspaceId, clipId);
  const row = rev === undefined ? all[0] : all.find((r) => r.rev === rev);
  const spec = row ? parse(row) : null;
  return row && spec ? { ok: true, spec, revisions: all.map(toRevision).reverse() } : { ok: false, code: 'NOT_FOUND' };
}
export const newSpecId = () => `cs_${randomBytes(8).toString('hex')}`;
/** Saves revision 1. The caller has built the input from the media server's own answers (video info, transcript words). */
export async function createSpec(workspaceId: string, userId: string, input: Omit<Parameters<typeof newClipSpec>[0], 'clipId'>, author: Author, chatId?: string, style?: Partial<ClipSpec['captions']['style']>): Promise<SpecResult> {
  let made = newClipSpec({ ...input, clipId: newSpecId() });
  // A channel's brand kit sets the caption look the clip starts with; edits after that are the person's.
  if (made.ok && style) made = newClipSpecWithStyle(made.spec, style);
  if (!made.ok) return { ok: false, code: 'INVALID_INPUT', message: made.problems.map((p) => `${p.field}: ${p.reason}`).join('; '), problems: made.problems };
  const db = await getDb();
  await ensureLocalUser(userId);
  await db.insert(clipSpecs).values({ clipId: made.spec.clipId, rev: 1, workspaceId, userId, chatId: chatId ?? null, spec: made.spec, author, parentRev: null });
  return { ok: true, spec: made.spec, revisions: (await rows(workspaceId, made.spec.clipId)).map(toRevision).reverse() };
}
function newClipSpecWithStyle(spec: ClipSpec, style: Partial<ClipSpec['captions']['style']>): ReturnType<typeof newClipSpec> {
  const next = { ...spec, captions: { ...spec.captions, style: { ...spec.captions.style, ...style } } };
  const r = clipSpecSchema.safeParse(next);
  if (!r.success) return { ok: false, code: 'INVALID_INPUT', problems: r.error.issues.map((i) => ({ field: i.path.join('.'), reason: i.message })) };
  const problems = checkSpec(r.data);
  return problems.length ? { ok: false, code: 'INVALID_INPUT', problems } : { ok: true, spec: r.data };
}
const isRace = (e: unknown) => /clip_specs_clip_id_rev_pk|duplicate key|unique/i.test(String((e as { cause?: unknown })?.cause ?? e));
/** Applies edit ops to `baseRev`, which must still be the current revision. The ops come from the model or the browser: `applyOps` checks them. */
export async function editSpec(workspaceId: string, userId: string, clipId: string, baseRev: number, ops: unknown, author: Author, chatId?: string): Promise<SpecResult> {
  const cur = await getSpec(workspaceId, clipId);
  if (!cur.ok) return cur;
  const head = cur.revisions[cur.revisions.length - 1]!.rev;
  if (baseRev !== head) return { ok: false, code: 'CONFLICT', currentRev: head, message: `The clip changed since revision ${baseRev}: it is at revision ${head} now. Read it again and redo the change.` };
  const r = applyOps({ ...cur.spec, rev: head }, ops);
  if (!r.ok) return { ok: false, code: 'INVALID_INPUT', message: r.problems.map((p) => `${p.field}: ${p.reason}`).join('; '), problems: r.problems };
  return save(workspaceId, userId, r.spec, head, author, chatId);
}
async function save(workspaceId: string, userId: string, spec: ClipSpec, parent: number, author: Author, chatId?: string, parentRev: number | null = parent): Promise<SpecResult> {
  const db = await getDb();
  try {
    await db.insert(clipSpecs).values({ clipId: spec.clipId, rev: spec.rev, workspaceId, userId, chatId: chatId ?? null, spec, author, parentRev });
  } catch (e) {
    if (isRace(e)) {
      const now = await getSpec(workspaceId, spec.clipId);
      return { ok: false, code: 'CONFLICT', currentRev: now.ok ? now.revisions[now.revisions.length - 1]!.rev : parent, message: 'The clip was changed at the same moment. Read it again and redo the change.' };
    }
    throw e;
  }
  const after = await rows(workspaceId, spec.clipId);
  return { ok: true, spec, revisions: after.map(toRevision).reverse() };
}
/** Undo: a new revision with the content of the one the current revision was made from. Another undo goes one step further back. */
export async function undoSpec(workspaceId: string, userId: string, clipId: string, baseRev: number, author: Author, chatId?: string): Promise<SpecResult> {
  if (!isSpecId(clipId)) return { ok: false, code: 'NOT_FOUND' };
  const all = await rows(workspaceId, clipId);
  const head = all[0];
  if (!head) return { ok: false, code: 'NOT_FOUND' };
  if (baseRev !== head.rev) return { ok: false, code: 'CONFLICT', currentRev: head.rev, message: `The clip is at revision ${head.rev} now, not ${baseRev}.` };
  const target = head.parentRev === null ? undefined : all.find((r) => r.rev === head.parentRev);
  const spec = target ? parse(target) : null;
  if (!target || !spec) return { ok: false, code: 'INVALID_INPUT', message: 'There is nothing to undo: this is the first revision.', problems: [{ field: 'rev', reason: 'first revision' }] };
  const restored: ClipSpec = { ...spec, rev: head.rev + 1 };
  const problems = checkSpec(restored);
  if (problems.length) return { ok: false, code: 'INVALID_INPUT', message: 'That earlier revision no longer passes the checks.', problems };
  return save(workspaceId, userId, restored, head.rev, author, chatId, target.parentRev);
}
