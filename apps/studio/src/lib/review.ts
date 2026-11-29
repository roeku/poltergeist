/**
 * The review queue (item 11): every draft in the workspace that waits for a person to approve it, across channels.
 * It only lists. Approving is the draft card's own button, one draft at a time: there is no bulk approval anywhere.
 */
import { eq, inArray } from 'drizzle-orm';
import { draftCard } from './agent/cards.ts';
import { getDb } from './db/client.ts';
import { channel, channelAccount } from './db/schema.ts';
import type { Caller } from './hosted/mcp.ts';
import type { PoltergeistDataParts } from './ui-types.ts';

type Call = Pick<Caller, 'call'>;
export type QueueDraft = PoltergeistDataParts['draftCard'];

export interface QueueItem {
  draft: QueueDraft;
  /** The connected account the draft posts to, when it is one. */
  account: { id: string; handle: string | null; state: string } | null;
  channels: { id: string; name: string }[];
  createdAt: string;
}

export type QueueResult = { ok: true; items: QueueItem[]; truncated: boolean } | { ok: false; code: string; message: string };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const LIMIT = 100;

export async function reviewQueue(caller: Call, workspaceId: string): Promise<QueueResult> {
  const r = await caller.call('social', 'list_drafts', { state: 'PENDING_APPROVAL', limit: LIMIT }, { exact: true });
  if (!r.ok) return { ok: false, code: r.error.code, message: r.error.message };
  const raw = (Array.isArray(r.data.drafts) ? r.data.drafts : []).filter(isObj);
  const db = await getDb();
  const links = await db
    .select({ accountId: channelAccount.accountId, channelId: channel.id, name: channel.name })
    .from(channelAccount)
    .innerJoin(channel, eq(channel.id, channelAccount.channelId))
    .where(eq(channel.workspaceId, workspaceId));
  const items: QueueItem[] = [];
  for (const d of raw) {
    const card = draftCard(d);
    if (!card) continue;
    const acct = isObj(d.account) && typeof d.account.id === 'string' ? { id: d.account.id, handle: typeof d.account.handle === 'string' ? d.account.handle : null, state: String(d.account.state ?? '') } : null;
    const seen = new Set<string>();
    const channels = links.filter((l) => acct && l.accountId === acct.id && !seen.has(l.channelId) && seen.add(l.channelId)).map((l) => ({ id: l.channelId, name: l.name }));
    items.push({ draft: card.data, account: acct, channels, createdAt: typeof d.created_at === 'string' ? d.created_at : '' });
  }
  // Oldest first: the draft that has waited longest is at the top.
  items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return { ok: true, items, truncated: raw.length >= LIMIT };
}

/** Channel names of the workspace, for the "no channel" group and filters. */
export async function channelNames(workspaceId: string, ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const db = await getDb();
  const rows = await db.select({ id: channel.id, name: channel.name }).from(channel).where(inArray(channel.id, ids));
  return new Map(rows.map((r) => [r.id, r.name]));
}
