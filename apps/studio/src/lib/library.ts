/**
 * The workspace library (design 15.5, Req 28.7): every upload, import and render, with tags and which renders came from
 * which sources. The media server is the source of truth for what files exist (`list_library`); this table adds names,
 * tags and relations, and is filled by `syncLibrary`, which runs whenever the library is read, searched or a render
 * finishes. Every query is scoped to the workspace, and a library item is usable by every channel in it.
 */
import { randomBytes } from 'node:crypto';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import * as z from 'zod/v4';
import { getDb } from './db/client.ts';
import { asset, ASSET_KINDS, type AssetKind, type AssetOrigin } from './db/schema.ts';
import type { Caller } from './hosted/mcp.ts';

type Call = Pick<Caller, 'call'>;

export const ASSET_ID_RE = /^ast_[0-9a-f]{20}$/;
const newId = () => `ast_${randomBytes(10).toString('hex')}`;

export const tagSchema = z
  .string()
  .trim()
  .min(1)
  .max(32)
  .regex(/^[\p{L}\p{N}][\p{L}\p{N} _-]*$/u, 'Tags use letters, numbers, spaces, - and _')
  .transform((t) => t.toLowerCase());
export const assetPatch = z
  .object({ name: z.string().trim().min(1).max(120).optional(), tags: z.array(tagSchema).max(12).optional() })
  .strict()
  .refine((p) => p.name !== undefined || p.tags !== undefined, 'Nothing to change');

export interface Asset {
  id: string;
  kind: AssetKind;
  origin: AssetOrigin;
  name: string;
  tags: string[];
  /** The id the media tools take: a video id for sources, a clip id for renders. */
  mediaRef: string;
  durationS: number | null;
  sizeBytes: number | null;
  available: boolean;
  createdAt: string;
  madeFrom: { id: string; name: string }[];
  /** Renders cut from this asset. */
  usedBy: { id: string; name: string }[];
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export type SyncResult = { ok: true; videos: number; renders: number } | { ok: false; code: string; message: string };

/** Brings the table in line with what the media server has. New files become assets; names and tags people set are kept. */
export async function syncLibrary(caller: Call, workspaceId: string, userId: string | null): Promise<SyncResult> {
  const r = await caller.call('media', 'list_library', {});
  if (!r.ok) return { ok: false, code: r.error.code, message: r.error.message };
  const videos = (Array.isArray(r.data.videos) ? r.data.videos : []).filter(isObj);
  const renders = (Array.isArray(r.data.renders) ? r.data.renders : []).filter(isObj);
  const db = await getDb();
  const now = new Date();
  const when = (sec: unknown) => (num(sec) > 0 ? new Date(num(sec) * 1000) : now);

  const videoRows = videos.flatMap((v) => {
    const ref = str(v.video_id);
    if (!/^[0-9a-f]{16}$/.test(ref)) return [];
    const kind: AssetKind = v.has_video === false ? 'audio' : v.is_image === true ? 'image' : 'video';
    const origin: AssetOrigin = v.origin === 'upload' || v.origin === 'import' ? v.origin : 'other';
    return [{ id: newId(), workspaceId, kind, origin, name: str(v.filename).slice(0, 120) || ref, mediaRef: ref, durationS: num(v.duration_s), sizeBytes: Math.round(num(v.size_bytes)), available: v.available === true, createdBy: userId, createdAt: when(v.modified) }];
  });
  for (let i = 0; i < videoRows.length; i += 200) {
    await db
      .insert(asset)
      .values(videoRows.slice(i, i + 200))
      .onConflictDoUpdate({ target: [asset.workspaceId, asset.kind, asset.mediaRef], set: { available: sql`excluded.available`, durationS: sql`excluded.duration_s`, sizeBytes: sql`excluded.size_bytes`, updatedAt: now } });
  }
  const idByRef = new Map<string, { id: string; name: string }>();
  const known = await db.select({ id: asset.id, name: asset.name, mediaRef: asset.mediaRef, kind: asset.kind }).from(asset).where(and(eq(asset.workspaceId, workspaceId), inArray(asset.kind, ['video', 'audio', 'image'])));
  for (const k of known) idByRef.set(k.mediaRef, { id: k.id, name: k.name });

  const renderRows = renders.flatMap((c) => {
    const ref = str(c.clip_id);
    if (!/^clip_[0-9a-f]{16}$/.test(ref)) return [];
    const parents = [str(c.video_id), str(c.second_video_id)].map((x) => idByRef.get(x)).filter((x): x is { id: string; name: string } => Boolean(x));
    const from = parents[0]?.name ? ` from ${parents[0].name}` : '';
    const name = `Clip ${mmss(num(c.start_s))}–${mmss(num(c.end_s))}${from}${c.layout === 'split' ? ' (split screen)' : ''}`.slice(0, 120);
    return [{ id: newId(), workspaceId, kind: 'render' as const, origin: 'render' as const, name, mediaRef: ref, derivedFrom: parents.map((p) => p.id), durationS: num(c.duration_s), sizeBytes: Math.round(num(c.size_bytes)), available: c.available === true, createdBy: userId, createdAt: when(c.modified) }];
  });
  for (let i = 0; i < renderRows.length; i += 200) {
    await db
      .insert(asset)
      .values(renderRows.slice(i, i + 200))
      .onConflictDoUpdate({ target: [asset.workspaceId, asset.kind, asset.mediaRef], set: { available: sql`excluded.available`, derivedFrom: sql`excluded.derived_from`, durationS: sql`excluded.duration_s`, sizeBytes: sql`excluded.size_bytes`, updatedAt: now } });
  }
  // Files the server no longer lists (cleanup removed them) stay in the library, marked as gone. The server lists at most 1000 of each.
  if (videos.length < 1000) {
    const refs = videoRows.map((v) => v.mediaRef);
    await db
      .update(asset)
      .set({ available: false, updatedAt: now })
      .where(and(eq(asset.workspaceId, workspaceId), inArray(asset.kind, ['video', 'audio', 'image']), refs.length ? sql`${asset.mediaRef} not in ${refs}` : sql`true`));
  }
  if (renders.length < 1000) {
    const refs = renderRows.map((v) => v.mediaRef);
    await db
      .update(asset)
      .set({ available: false, updatedAt: now })
      .where(and(eq(asset.workspaceId, workspaceId), eq(asset.kind, 'render'), refs.length ? sql`${asset.mediaRef} not in ${refs}` : sql`true`));
  }
  return { ok: true, videos: videoRows.length, renders: renderRows.length };
}

const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

export interface LibraryQuery {
  q?: string;
  kind?: AssetKind;
  tag?: string;
  limit?: number;
}

export async function listAssets(workspaceId: string, query: LibraryQuery = {}): Promise<Asset[]> {
  const db = await getDb();
  const conds = [eq(asset.workspaceId, workspaceId)];
  const q = query.q?.trim().slice(0, 100);
  if (q) {
    const pat = `%${likeEscape(q)}%`;
    conds.push(sql`(${asset.name} ilike ${pat} or ${asset.tags}::text ilike ${pat})`);
  }
  if (query.kind && (ASSET_KINDS as readonly string[]).includes(query.kind)) conds.push(eq(asset.kind, query.kind));
  if (query.tag) conds.push(sql`${asset.tags} @> ${JSON.stringify([query.tag.toLowerCase()])}::jsonb`);
  const rows = await db.select().from(asset).where(and(...conds)).orderBy(desc(asset.createdAt)).limit(Math.min(Math.max(query.limit ?? 100, 1), 200));
  if (!rows.length) return [];
  // Names of the sources each render came from, and the renders cut from each source, inside this workspace only.
  const parentIds = [...new Set(rows.flatMap((r) => r.derivedFrom))];
  const parents = parentIds.length ? await db.select({ id: asset.id, name: asset.name }).from(asset).where(and(eq(asset.workspaceId, workspaceId), inArray(asset.id, parentIds))) : [];
  const parentName = new Map(parents.map((p) => [p.id, p.name]));
  const renders = await db.select({ id: asset.id, name: asset.name, derivedFrom: asset.derivedFrom }).from(asset).where(and(eq(asset.workspaceId, workspaceId), eq(asset.kind, 'render')));
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    origin: r.origin,
    name: r.name,
    tags: r.tags,
    mediaRef: r.mediaRef,
    durationS: r.durationS,
    sizeBytes: r.sizeBytes,
    available: r.available,
    createdAt: r.createdAt.toISOString(),
    madeFrom: r.derivedFrom.flatMap((id) => (parentName.has(id) ? [{ id, name: parentName.get(id)! }] : [])),
    usedBy: renders.filter((c) => c.derivedFrom.includes(r.id)).map((c) => ({ id: c.id, name: c.name })),
  }));
}

export type PatchResult = { ok: true; asset: Asset } | { ok: false; code: 'NOT_FOUND' };

/** Renames an asset or replaces its tags. Only inside the workspace the caller is acting in. */
export async function patchAsset(workspaceId: string, id: string, patch: z.infer<typeof assetPatch>): Promise<PatchResult> {
  if (!ASSET_ID_RE.test(id)) return { ok: false, code: 'NOT_FOUND' };
  const db = await getDb();
  const tags = patch.tags ? [...new Set(patch.tags.map((t) => t.trim().toLowerCase()))] : undefined;
  const updated = await db
    .update(asset)
    .set({ ...(patch.name !== undefined ? { name: patch.name } : {}), ...(tags ? { tags } : {}), updatedAt: new Date() })
    .where(and(eq(asset.workspaceId, workspaceId), eq(asset.id, id)))
    .returning({ id: asset.id });
  if (!updated.length) return { ok: false, code: 'NOT_FOUND' };
  const [a] = (await listAssets(workspaceId, { limit: 200 })).filter((x) => x.id === id);
  return a ? { ok: true, asset: a } : { ok: false, code: 'NOT_FOUND' };
}
