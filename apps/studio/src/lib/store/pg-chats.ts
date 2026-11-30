/**
 * Chats in Postgres (design 14.5, Req 23.2), the eve chat template's model: the chat row holds the eve session cursor and
 * a title; `chat_event` holds the session's stream events in order. eve keeps the conversation itself; these rows let a
 * page render a chat at once and resume it. Every query is scoped to the workspace (Req 28.1); `user_id` records who started the chat.
 */
import { randomBytes } from 'node:crypto';
import { and, asc, desc, eq } from 'drizzle-orm';
import { getDb } from '../db/client.ts';
import { chat, chatEvent } from '../db/schema.ts';
import { ensureLocalUser } from '../workspaces.ts';

const ID_RE = /^c_[0-9a-f]{16}$/;
export const isChatId = (id: unknown): id is string => typeof id === 'string' && ID_RE.test(id);
export const MAX_EVENTS_PER_WRITE = 200;
export const MAX_EVENT_BYTES = 512_000;

export interface ChatSummary {
  id: string;
  title: string;
  /** Null when the séance is unsorted. */
  channelId: string | null;
  updatedAt: number;
}

/** `channelId` must belong to the workspace; the caller checks it (see getChannel). */
export async function createChat(workspaceId: string, userId: string, channelId: string | null = null): Promise<string> {
  await ensureLocalUser(userId);
  const id = `c_${randomBytes(8).toString('hex')}`;
  const db = await getDb();
  await db.insert(chat).values({ id, userId, workspaceId, channelId });
  return id;
}

export async function listChats(workspaceId: string, limit = 30): Promise<ChatSummary[]> {
  const db = await getDb();
  const rows = await db.select({ id: chat.id, title: chat.title, channelId: chat.channelId, updatedAt: chat.updatedAt }).from(chat).where(eq(chat.workspaceId, workspaceId)).orderBy(desc(chat.updatedAt)).limit(limit);
  return rows.map((r) => ({ id: r.id, title: r.title, channelId: r.channelId, updatedAt: r.updatedAt.getTime() }));
}

/** Whether the chat exists in this workspace, without reading its events. */
export async function chatInWorkspace(workspaceId: string, id: string): Promise<boolean> {
  if (!isChatId(id)) return false;
  const db = await getDb();
  const rows = await db.select({ id: chat.id }).from(chat).where(and(eq(chat.id, id), eq(chat.workspaceId, workspaceId))).limit(1);
  return rows.length > 0;
}
export async function getChat(workspaceId: string, id: string): Promise<{ id: string; title: string; channelId: string | null; session: unknown; events: unknown[] } | null> {
  if (!isChatId(id)) return null;
  const db = await getDb();
  const rows = await db.select().from(chat).where(and(eq(chat.id, id), eq(chat.workspaceId, workspaceId))).limit(1);
  const row = rows[0];
  if (!row) return null;
  const events = await db.select({ event: chatEvent.event }).from(chatEvent).where(eq(chatEvent.chatId, id)).orderBy(asc(chatEvent.eventIndex));
  return { id: row.id, title: row.title, channelId: row.channelId, session: row.eveSession ?? null, events: events.map((e) => e.event) };
}

/**
 * A sidebar title from the first message. The upload message names where the file sits (a server path or a Blob URL);
 * that stays out of the title, leaving "Uploaded sample.mp4" plus whatever the user wrote.
 */
export function chatTitle(text: string): string {
  const t = text
    .replace(/I uploaded a video \(([^)]*)\)\. (?:Upload URL|It is on the media server at): ?\S*/g, 'Uploaded $1.')
    .replace(/\s+/g, ' ')
    .trim();
  return t.slice(0, 80) || 'New séance';
}
export async function updateChat(workspaceId: string, id: string, patch: { session?: unknown; title?: string; channelId?: string | null }): Promise<boolean> {
  if (!isChatId(id)) return false;
  const db = await getDb();
  const set: Partial<typeof chat.$inferInsert> = { updatedAt: new Date() };
  if (patch.session !== undefined) set.eveSession = patch.session;
  if (patch.title !== undefined) set.title = chatTitle(patch.title);
  if (patch.channelId !== undefined) set.channelId = patch.channelId;
  const r = await db.update(chat).set(set).where(and(eq(chat.id, id), eq(chat.workspaceId, workspaceId))).returning({ id: chat.id });
  return r.length > 0;
}

/** Appends stream events at their positions. Re-sent positions are ignored, so a retried write is harmless. */
export async function appendEvents(workspaceId: string, id: string, events: { index: number; event: unknown }[]): Promise<boolean> {
  if (!isChatId(id)) return false;
  const db = await getDb();
  const owned = await db.select({ id: chat.id }).from(chat).where(and(eq(chat.id, id), eq(chat.workspaceId, workspaceId))).limit(1);
  if (!owned.length) return false;
  if (events.length) {
    await db
      .insert(chatEvent)
      .values(events.map((e) => ({ id: `${id}:${e.index}`, chatId: id, eventIndex: e.index, event: e.event })))
      .onConflictDoNothing();
    await db.update(chat).set({ updatedAt: new Date() }).where(eq(chat.id, id));
  }
  return true;
}

export async function deleteChat(workspaceId: string, id: string): Promise<void> {
  if (!isChatId(id)) return;
  const db = await getDb();
  await db.delete(chat).where(and(eq(chat.id, id), eq(chat.workspaceId, workspaceId)));
}
