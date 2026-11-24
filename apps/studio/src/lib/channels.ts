/**
 * Channels (design 15.3, Req 28.5, 28.6): a brand or purpose inside a workspace, with its style guide, banned words,
 * output shapes and the accounts it posts to. Every query is scoped to the workspace.
 */
import { randomUUID } from 'node:crypto';
import { and, asc, eq, inArray } from 'drizzle-orm';
import * as z from 'zod/v4';
import { getDb } from './db/client.ts';
import { CHANNEL_PURPOSES, channel, channelAccount, OUTPUT_SHAPES, type ChannelPurpose, type OutputShape } from './db/schema.ts';

export const CHANNEL_ID_RE = /^ch_[0-9a-f]{20}$/;
export const isChannelId = (v: unknown): v is string => typeof v === 'string' && CHANNEL_ID_RE.test(v);

export const channelInput = z
  .object({
    name: z.string().trim().min(1).max(60),
    purpose: z.enum(CHANNEL_PURPOSES).default('mix'),
    styleGuide: z.string().max(20_000).default(''),
    bannedWords: z.array(z.string().trim().min(1).max(60)).max(200).default([]),
    outputShapes: z.array(z.enum(OUTPUT_SHAPES)).min(1).max(3).default(['9:16']),
  })
  .strict();
export const channelPatch = channelInput.partial().strict();
export type ChannelInput = z.infer<typeof channelInput>;

export interface ChannelAccountRef {
  platform: string;
  accountId: string;
  label: string;
}
export interface Channel {
  id: string;
  name: string;
  purpose: ChannelPurpose;
  styleGuide: string;
  bannedWords: string[];
  outputShapes: OutputShape[];
  accounts: ChannelAccountRef[];
  updatedAt: number;
}

const uniq = (words: string[]) => [...new Map(words.map((w) => [w.toLowerCase(), w])).values()];

async function accountsOf(channelIds: string[]): Promise<Map<string, ChannelAccountRef[]>> {
  const out = new Map<string, ChannelAccountRef[]>();
  if (!channelIds.length) return out;
  const db = await getDb();
  const rows = await db.select().from(channelAccount).where(inArray(channelAccount.channelId, channelIds));
  for (const r of rows) out.set(r.channelId, [...(out.get(r.channelId) ?? []), { platform: r.platform, accountId: r.accountId, label: r.label }]);
  return out;
}
function toChannel(r: typeof channel.$inferSelect, accounts: ChannelAccountRef[] = []): Channel {
  return { id: r.id, name: r.name, purpose: r.purpose, styleGuide: r.styleGuide, bannedWords: r.bannedWords, outputShapes: r.outputShapes, accounts, updatedAt: r.updatedAt.getTime() };
}

export async function listChannels(workspaceId: string): Promise<Channel[]> {
  const db = await getDb();
  const rows = await db.select().from(channel).where(eq(channel.workspaceId, workspaceId)).orderBy(asc(channel.name));
  const accounts = await accountsOf(rows.map((r) => r.id));
  return rows.map((r) => toChannel(r, accounts.get(r.id)));
}

export async function getChannel(workspaceId: string, id: string): Promise<Channel | null> {
  if (!isChannelId(id)) return null;
  const db = await getDb();
  const [row] = await db.select().from(channel).where(and(eq(channel.id, id), eq(channel.workspaceId, workspaceId))).limit(1);
  if (!row) return null;
  return toChannel(row, (await accountsOf([row.id])).get(row.id));
}

export type ChannelResult = { ok: true; channel: Channel } | { ok: false; code: 'NAME_TAKEN' | 'NOT_FOUND'; message: string };
const nameTaken = (e: unknown) => /idx_channel_workspace_name|unique/i.test(String((e as { cause?: unknown })?.cause ?? e));

export async function createChannel(workspaceId: string, input: ChannelInput, createdBy: string): Promise<ChannelResult> {
  const db = await getDb();
  const id = `ch_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
  try {
    await db.insert(channel).values({ id, workspaceId, ...input, bannedWords: uniq(input.bannedWords), createdBy });
  } catch (e) {
    if (nameTaken(e)) return { ok: false, code: 'NAME_TAKEN', message: `There is already a channel called ${input.name}.` };
    throw e;
  }
  return { ok: true, channel: (await getChannel(workspaceId, id))! };
}

export async function updateChannel(workspaceId: string, id: string, patch: z.infer<typeof channelPatch>): Promise<ChannelResult> {
  if (!isChannelId(id)) return { ok: false, code: 'NOT_FOUND', message: 'Unknown channel.' };
  const db = await getDb();
  try {
    const r = await db
      .update(channel)
      .set({ ...patch, ...(patch.bannedWords ? { bannedWords: uniq(patch.bannedWords) } : {}), updatedAt: new Date() })
      .where(and(eq(channel.id, id), eq(channel.workspaceId, workspaceId)))
      .returning({ id: channel.id });
    if (!r.length) return { ok: false, code: 'NOT_FOUND', message: 'Unknown channel.' };
  } catch (e) {
    if (nameTaken(e)) return { ok: false, code: 'NAME_TAKEN', message: `There is already a channel called ${patch.name}.` };
    throw e;
  }
  return { ok: true, channel: (await getChannel(workspaceId, id))! };
}

/** Deleting a channel keeps its séances; they become unsorted. */
export async function deleteChannel(workspaceId: string, id: string): Promise<boolean> {
  if (!isChannelId(id)) return false;
  const db = await getDb();
  const r = await db.delete(channel).where(and(eq(channel.id, id), eq(channel.workspaceId, workspaceId))).returning({ id: channel.id });
  return r.length > 0;
}

/** Replaces the accounts a channel posts to. The caller has checked each account is connected in this workspace. */
export async function setChannelAccounts(workspaceId: string, id: string, accounts: ChannelAccountRef[]): Promise<boolean> {
  if (!(await getChannel(workspaceId, id))) return false;
  const db = await getDb();
  await db.delete(channelAccount).where(eq(channelAccount.channelId, id));
  if (accounts.length) await db.insert(channelAccount).values(accounts.map((a) => ({ channelId: id, platform: a.platform, accountId: a.accountId, label: a.label.slice(0, 120) })));
  return true;
}
