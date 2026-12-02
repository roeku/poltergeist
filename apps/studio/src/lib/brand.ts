/**
 * Brand kit per channel (item 1). The kit and its files are scoped to the workspace and the channel; every query carries
 * the workspace id that came from the session. Uploaded bytes are checked here (size, file signature) and again by the
 * media server before they are used.
 */
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { and, eq, inArray } from 'drizzle-orm';
import { brandKitSchema, DEFAULT_BRAND_KIT, describeKit, explainerLook, narrationVoiceFor, toMediaBrand, type BrandKit, type MediaBrand } from '@poltergeist/clip-spec/brand';
import { getDb } from './db/client.ts';
import { asset, brandFile, brandKit, type BrandFileKind } from './db/schema.ts';
import { getChannel } from './channels.ts';
import { dataDir } from './paths.ts';
export const MAX_LOGO_BYTES = 2 * 1024 * 1024;
export const MAX_FONT_BYTES = 3 * 1024 * 1024;
export const MAX_FILES_PER_CHANNEL = 20;
export interface BrandFileInfo {
  id: string;
  kind: BrandFileKind;
  name: string;
  mime: string;
  sizeBytes: number;
}
export function sniffImage(b: Uint8Array): { mime: string; ext: string } | null {
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return { mime: 'image/png', ext: '.png' };
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: 'image/jpeg', ext: '.jpg' };
  if (b.length > 12 && String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WEBP') return { mime: 'image/webp', ext: '.webp' };
  return null;
}
export function sniffFont(b: Uint8Array): { mime: string; ext: string } | null {
  const tag = b.length >= 4 ? String.fromCharCode(...b.slice(0, 4)) : '';
  if ((b[0] === 0 && b[1] === 1 && b[2] === 0 && b[3] === 0) || tag === 'true') return { mime: 'font/ttf', ext: '.ttf' };
  if (tag === 'OTTO') return { mime: 'font/otf', ext: '.otf' };
  return null;
}
const safeName = (raw: string, ext: string) => (raw.replace(/\.[A-Za-z0-9]+$/, '').replace(/[^A-Za-z0-9._ -]+/g, '_').replace(/^[._ ]+/, '').slice(0, 60) || 'file') + ext;
const fileId = () => `bf_${randomBytes(8).toString('hex')}`;
export async function getKit(workspaceId: string, channelId: string): Promise<BrandKit> {
  const db = await getDb();
  const [row] = await db.select().from(brandKit).where(and(eq(brandKit.channelId, channelId), eq(brandKit.workspaceId, workspaceId))).limit(1);
  if (!row) return DEFAULT_BRAND_KIT;
  const parsed = brandKitSchema.safeParse(row.kit);
  return parsed.success ? parsed.data : DEFAULT_BRAND_KIT;
}
export async function listFiles(workspaceId: string, channelId: string): Promise<BrandFileInfo[]> {
  const db = await getDb();
  const rows = await db.select().from(brandFile).where(and(eq(brandFile.workspaceId, workspaceId), eq(brandFile.channelId, channelId)));
  return rows.map((r) => ({ id: r.id, kind: r.kind, name: r.name, mime: r.mime, sizeBytes: r.sizeBytes }));
}
/** Videos of this workspace the kit may use as intro or outro: id, name and length. */
export async function introOutroChoices(workspaceId: string) {
  const db = await getDb();
  const rows = await db.select().from(asset).where(and(eq(asset.workspaceId, workspaceId), eq(asset.kind, 'video'), eq(asset.available, true)));
  return rows.map((a) => ({ id: a.id, name: a.name, durationS: a.durationS ?? 0, mediaRef: a.mediaRef }));
}
export type KitResult = { ok: true; kit: BrandKit } | { ok: false; code: 'INVALID_INPUT' | 'NOT_FOUND'; message: string; problems?: { field: string; reason: string }[] };
/** Validates and saves a kit. Files and library videos it names must belong to this workspace (and the files to this channel). */
export async function saveKit(workspaceId: string, channelId: string, input: unknown, userId: string): Promise<KitResult> {
  if (!(await getChannel(workspaceId, channelId))) return { ok: false, code: 'NOT_FOUND', message: 'Unknown channel.' };
  const parsed = brandKitSchema.safeParse(input);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => ({ field: i.path.join('.') || 'kit', reason: i.message }));
    return { ok: false, code: 'INVALID_INPUT', message: problems.map((p) => `${p.field}: ${p.reason}`).join('; '), problems };
  }
  const kit = parsed.data;
  const problems: { field: string; reason: string }[] = [];
  const files = new Map((await listFiles(workspaceId, channelId)).map((f) => [f.id, f]));
  const need = (id: string | undefined, kind: BrandFileKind, field: string) => {
    if (!id) return;
    const f = files.get(id);
    if (!f || f.kind !== kind) problems.push({ field, reason: `no ${kind} file with that id in this channel` });
  };
  for (const [slot, f] of Object.entries(kit.fonts)) if (f?.kind === 'upload') need(f.fileId, 'font', `fonts.${slot}`);
  need(kit.logo?.fileId, 'logo', 'logo.fileId');
  const assetIds = [kit.intro?.assetId, kit.outro?.assetId].filter((x): x is string => !!x);
  if (assetIds.length) {
    const db = await getDb();
    const found = new Set((await db.select({ id: asset.id }).from(asset).where(and(eq(asset.workspaceId, workspaceId), eq(asset.kind, 'video'), inArray(asset.id, assetIds)))).map((r) => r.id));
    if (kit.intro && !found.has(kit.intro.assetId)) problems.push({ field: 'intro.assetId', reason: 'not a video in this workspace library' });
    if (kit.outro && !found.has(kit.outro.assetId)) problems.push({ field: 'outro.assetId', reason: 'not a video in this workspace library' });
  }
  if (problems.length) return { ok: false, code: 'INVALID_INPUT', message: problems.map((p) => `${p.field}: ${p.reason}`).join('; '), problems };
  const db = await getDb();
  await db
    .insert(brandKit)
    .values({ channelId, workspaceId, kit, updatedBy: userId })
    .onConflictDoUpdate({ target: brandKit.channelId, set: { kit, updatedBy: userId, updatedAt: new Date() } });
  return { ok: true, kit };
}
export type FileResult = { ok: true; file: BrandFileInfo } | { ok: false; code: 'INVALID_INPUT' | 'NOT_FOUND' | 'LIMIT' | 'NOT_CONFIGURED'; message: string };
/** Stores one uploaded logo or font. The bytes are checked by their signature, not by the name or content type the browser sent. */
export async function addFile(workspaceId: string, channelId: string, kind: BrandFileKind, rawName: string, bytes: Uint8Array, userId: string): Promise<FileResult> {
  if (!(await getChannel(workspaceId, channelId))) return { ok: false, code: 'NOT_FOUND', message: 'Unknown channel.' };
  const limit = kind === 'logo' ? MAX_LOGO_BYTES : MAX_FONT_BYTES;
  if (bytes.length === 0 || bytes.length > limit) return { ok: false, code: 'INVALID_INPUT', message: `A ${kind} file is up to ${limit / 1024 / 1024} MB.` };
  const type = kind === 'logo' ? sniffImage(bytes) : sniffFont(bytes);
  if (!type) return { ok: false, code: 'INVALID_INPUT', message: kind === 'logo' ? 'The logo must be a PNG, JPEG or WebP image.' : 'The font must be a TrueType (.ttf) or OpenType (.otf) file.' };
  if ((await listFiles(workspaceId, channelId)).length >= MAX_FILES_PER_CHANNEL) return { ok: false, code: 'LIMIT', message: `A channel keeps up to ${MAX_FILES_PER_CHANNEL} brand files. Delete one first.` };
  const id = fileId();
  const name = safeName(rawName, type.ext);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  let storageRef: string;
  if (process.env.BLOB_READ_WRITE_TOKEN) {
    const { put } = await import('@vercel/blob');
    const blob = await put(`brand/${workspaceId}/${channelId}/${name}`, Buffer.from(bytes), { access: 'private', addRandomSuffix: true, contentType: type.mime });
    storageRef = blob.url;
  } else {
    const dir = join(dataDir(), 'workspaces', workspaceId, 'brand', channelId);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    storageRef = join(dir, `${id}${type.ext}`);
    await writeFile(storageRef, bytes, { mode: 0o600 });
  }
  const db = await getDb();
  await db.insert(brandFile).values({ id, workspaceId, channelId, kind, name, mime: type.mime, sizeBytes: bytes.length, sha256, storageRef, createdBy: userId });
  return { ok: true, file: { id, kind, name, mime: type.mime, sizeBytes: bytes.length } };
}
/** Deletes a file and takes it out of the kit, so a render never points at a file that is gone. */
export async function removeFile(workspaceId: string, channelId: string, id: string): Promise<boolean> {
  const db = await getDb();
  const [row] = await db.select().from(brandFile).where(and(eq(brandFile.id, id), eq(brandFile.workspaceId, workspaceId), eq(brandFile.channelId, channelId))).limit(1);
  if (!row) return false;
  await db.delete(brandFile).where(eq(brandFile.id, id));
  const kit = await getKit(workspaceId, channelId);
  const next: BrandKit = {
    ...kit,
    logo: kit.logo?.fileId === id ? null : kit.logo,
    fonts: { caption: kit.fonts.caption?.kind === 'upload' && kit.fonts.caption.fileId === id ? null : kit.fonts.caption, title: kit.fonts.title?.kind === 'upload' && kit.fonts.title.fileId === id ? null : kit.fonts.title },
  };
  await db.insert(brandKit).values({ channelId, workspaceId, kit: next }).onConflictDoUpdate({ target: brandKit.channelId, set: { kit: next, updatedAt: new Date() } });
  try {
    if (/^https:\/\//.test(row.storageRef)) await (await import('@vercel/blob')).del(row.storageRef);
    else await rm(row.storageRef, { force: true });
  } catch {
    // The row is gone, so nothing will use the bytes; a failed delete is retried by the store's own cleanup.
  }
  return true;
}
/** Everything the page needs: the kit, its files and what can be picked for intro and outro. Never the storage references. */
export async function brandView(workspaceId: string, channelId: string) {
  return { kit: await getKit(workspaceId, channelId), files: await listFiles(workspaceId, channelId), videos: (await introOutroChoices(workspaceId)).map((v) => ({ id: v.id, name: v.name, durationS: v.durationS })) };
}
/** The kit as the media server takes it, with storage references and video ids filled in. Null when the channel has no saved kit. */
export async function mediaBrandFor(workspaceId: string, channelId: string): Promise<MediaBrand | null> {
  const db = await getDb();
  const [saved] = await db.select({ c: brandKit.channelId }).from(brandKit).where(and(eq(brandKit.channelId, channelId), eq(brandKit.workspaceId, workspaceId))).limit(1);
  if (!saved) return null;
  const kit = await getKit(workspaceId, channelId);
  const wantFiles = [kit.logo?.fileId, kit.fonts.caption?.kind === 'upload' ? kit.fonts.caption.fileId : undefined].filter((x): x is string => !!x);
  const files: Record<string, string> = {};
  if (wantFiles.length) {
    const rows = await db.select().from(brandFile).where(and(eq(brandFile.workspaceId, workspaceId), eq(brandFile.channelId, channelId), inArray(brandFile.id, wantFiles)));
    for (const r of rows) files[r.id] = r.storageRef;
  }
  const videos: Record<string, string> = {};
  const ids = [kit.intro?.assetId, kit.outro?.assetId].filter((x): x is string => !!x);
  if (ids.length) {
    const rows = await db.select().from(asset).where(and(eq(asset.workspaceId, workspaceId), eq(asset.kind, 'video'), eq(asset.available, true), inArray(asset.id, ids)));
    for (const r of rows) videos[r.id] = r.mediaRef;
  }
  return toMediaBrand(kit, { files, videos });
}
/** The channel's colours and font as an explainer's look. Null when the channel has no saved kit. */
export async function explainerLookFor(workspaceId: string, channelId: string) {
  const db = await getDb();
  const [saved] = await db.select({ c: brandKit.channelId }).from(brandKit).where(and(eq(brandKit.channelId, channelId), eq(brandKit.workspaceId, workspaceId))).limit(1);
  return saved ? explainerLook(await getKit(workspaceId, channelId)) : null;
}
/** This channel's ElevenLabs voice id for narrated story videos (design 14.17). Null when the channel has no kit, or
 * the kit has no voice set yet: the agent's workflow step reports that as a gap instead of guessing a voice. */
export async function narrationVoiceForChannel(workspaceId: string, channelId: string): Promise<string | null> {
  return narrationVoiceFor(await getKit(workspaceId, channelId));
}
/** What `get_channel` shows the model (Req 28.6): settings and names, no storage references. */
export async function brandForAgent(workspaceId: string, channelId: string) {
  const db = await getDb();
  const [saved] = await db.select({ c: brandKit.channelId }).from(brandKit).where(and(eq(brandKit.channelId, channelId), eq(brandKit.workspaceId, workspaceId))).limit(1);
  if (!saved) return null;
  const kit = await getKit(workspaceId, channelId);
  const files = Object.fromEntries((await listFiles(workspaceId, channelId)).map((f) => [f.id, f.name]));
  const assets = Object.fromEntries((await introOutroChoices(workspaceId)).map((a) => [a.id, a.name]));
  return describeKit(kit, { files, assets });
}
