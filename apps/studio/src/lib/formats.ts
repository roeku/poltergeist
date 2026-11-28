/**
 * Formats (design 15.5, Req 28.8): named ways of making a video, with the owners' instructions for the agent, shared by
 * a workspace and switched on per channel. Built-in formats are copied into each workspace the first time its formats
 * are read and refreshed from code afterwards. Every query is scoped to the workspace.
 */
import { randomBytes } from 'node:crypto';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { BUILTIN_FORMATS } from './builtin-formats.ts';
import { getDb } from './db/client.ts';
import { channel, channelFormat, format, type FormatAspect, type FormatTemplate } from './db/schema.ts';
import { slugify, type FormatInput } from './formats-md.ts';

export const FORMAT_ID_RE = /^fmt_[0-9a-f]{20}$/;
const newId = () => `fmt_${randomBytes(10).toString('hex')}`;

export interface Format {
  id: string;
  name: string;
  slug: string;
  instructions: string;
  aspect: FormatAspect;
  minLengthS: number;
  maxLengthS: number;
  captions: boolean;
  template: FormatTemplate | null;
  builtin: boolean;
  /** Channels of the workspace that use this format. */
  channelIds: string[];
}

const toFormat = (r: typeof format.$inferSelect, channelIds: string[]): Format => ({
  id: r.id,
  name: r.name,
  slug: r.slug,
  instructions: r.instructions,
  aspect: r.aspect,
  minLengthS: r.minLengthS,
  maxLengthS: r.maxLengthS,
  captions: r.captions,
  template: r.template,
  builtin: r.builtin,
  channelIds,
});

/** Copies the built-in formats into the workspace, and refreshes their text when the code changed. */
export async function ensureBuiltins(workspaceId: string): Promise<void> {
  const db = await getDb();
  for (const b of BUILTIN_FORMATS) {
    const { slug, ...f } = b;
    await db
      .insert(format)
      .values({ id: newId(), workspaceId, slug, builtin: true, ...f })
      .onConflictDoUpdate({
        target: [format.workspaceId, format.slug],
        // A user's own format that took the same slug first is left alone.
        set: { instructions: f.instructions, aspect: f.aspect, minLengthS: f.minLengthS, maxLengthS: f.maxLengthS, captions: f.captions, template: f.template, updatedAt: new Date() },
        setWhere: eq(format.builtin, true),
      });
  }
}

export async function listFormats(workspaceId: string): Promise<Format[]> {
  await ensureBuiltins(workspaceId);
  const db = await getDb();
  const rows = await db.select().from(format).where(eq(format.workspaceId, workspaceId)).orderBy(asc(format.name));
  const links = rows.length ? await db.select().from(channelFormat).where(inArray(channelFormat.formatId, rows.map((r) => r.id))) : [];
  return rows.map((r) => toFormat(r, links.filter((l) => l.formatId === r.id).map((l) => l.channelId)));
}

export async function getFormat(workspaceId: string, id: string): Promise<Format | null> {
  if (!FORMAT_ID_RE.test(id)) return null;
  return (await listFormats(workspaceId)).find((f) => f.id === id) ?? null;
}

export type SaveResult = { ok: true; format: Format } | { ok: false; code: 'NOT_FOUND' | 'DUPLICATE' | 'BUILTIN'; message: string };

export async function createFormat(workspaceId: string, input: FormatInput, userId: string | null): Promise<SaveResult> {
  const db = await getDb();
  const slug = slugify(input.name);
  await ensureBuiltins(workspaceId);
  const [clash] = await db.select({ id: format.id }).from(format).where(and(eq(format.workspaceId, workspaceId), eq(format.slug, slug))).limit(1);
  if (clash) return { ok: false, code: 'DUPLICATE', message: 'A format with that name already exists.' };
  const id = newId();
  await db.insert(format).values({ id, workspaceId, slug, name: input.name, instructions: input.instructions, aspect: input.aspect, minLengthS: input.minLengthS, maxLengthS: input.maxLengthS, captions: input.captions, template: input.template, createdBy: userId });
  return { ok: true, format: (await getFormat(workspaceId, id))! };
}

export async function updateFormat(workspaceId: string, id: string, input: FormatInput): Promise<SaveResult> {
  const cur = await getFormat(workspaceId, id);
  if (!cur) return { ok: false, code: 'NOT_FOUND', message: 'No such format.' };
  if (cur.builtin) return { ok: false, code: 'BUILTIN', message: 'Built-in formats cannot be changed. Make a copy with its own name.' };
  const slug = slugify(input.name);
  const db = await getDb();
  if (slug !== cur.slug) {
    const [clash] = await db.select({ id: format.id }).from(format).where(and(eq(format.workspaceId, workspaceId), eq(format.slug, slug))).limit(1);
    if (clash) return { ok: false, code: 'DUPLICATE', message: 'A format with that name already exists.' };
  }
  await db
    .update(format)
    .set({ name: input.name, slug, instructions: input.instructions, aspect: input.aspect, minLengthS: input.minLengthS, maxLengthS: input.maxLengthS, captions: input.captions, template: input.template, updatedAt: new Date() })
    .where(and(eq(format.workspaceId, workspaceId), eq(format.id, id)));
  return { ok: true, format: (await getFormat(workspaceId, id))! };
}

export async function deleteFormat(workspaceId: string, id: string): Promise<{ ok: true } | { ok: false; code: 'NOT_FOUND' | 'BUILTIN'; message: string }> {
  const cur = await getFormat(workspaceId, id);
  if (!cur) return { ok: false, code: 'NOT_FOUND', message: 'No such format.' };
  if (cur.builtin) return { ok: false, code: 'BUILTIN', message: 'Built-in formats cannot be deleted. Take it off the channels that use it instead.' };
  const db = await getDb();
  await db.delete(format).where(and(eq(format.workspaceId, workspaceId), eq(format.id, id)));
  return { ok: true };
}

/** Sets which channels of the workspace use a format. Channel ids from another workspace are ignored. */
export async function setFormatChannels(workspaceId: string, id: string, channelIds: string[]): Promise<{ ok: true; format: Format } | { ok: false; code: 'NOT_FOUND' }> {
  const cur = await getFormat(workspaceId, id);
  if (!cur) return { ok: false, code: 'NOT_FOUND' };
  const db = await getDb();
  const mine = channelIds.length ? await db.select({ id: channel.id }).from(channel).where(and(eq(channel.workspaceId, workspaceId), inArray(channel.id, channelIds))) : [];
  await db.delete(channelFormat).where(eq(channelFormat.formatId, id));
  if (mine.length) await db.insert(channelFormat).values(mine.map((c) => ({ channelId: c.id, formatId: id })));
  return { ok: true, format: (await getFormat(workspaceId, id))! };
}

/** The formats a channel uses (names and slugs only), for the agent's get_channel. */
export async function formatsOfChannel(workspaceId: string, channelId: string): Promise<{ slug: string; name: string }[]> {
  return (await listFormats(workspaceId)).filter((f) => f.channelIds.includes(channelId)).map((f) => ({ slug: f.slug, name: f.name }));
}

/** What the import script and the Studio's own import do: create the format, or replace the one with the same name. */
export async function upsertFormat(workspaceId: string, input: FormatInput, userId: string | null): Promise<{ action: 'created' | 'updated' } | { action: 'skipped'; reason: string }> {
  const slug = slugify(input.name);
  const existing = (await listFormats(workspaceId)).find((f) => f.slug === slug);
  if (!existing) {
    const r = await createFormat(workspaceId, input, userId);
    return r.ok ? { action: 'created' } : { action: 'skipped', reason: r.message };
  }
  const r = await updateFormat(workspaceId, existing.id, input);
  return r.ok ? { action: 'updated' } : { action: 'skipped', reason: r.message };
}
