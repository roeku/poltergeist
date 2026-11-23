import { randomBytes } from 'node:crypto';
import type { Db } from '@poltergeist/shared/db';
import type { PoltergeistUIMessage } from '../ui-types.ts';

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
export const isValidChatId = (id: unknown): id is string => typeof id === 'string' && ID_RE.test(id);
export const newChatId = (): string => `c_${randomBytes(8).toString('hex')}`;

export interface ChatSummary {
  id: string;
  title: string;
  updatedAt: number;
}

export function createChat(db: Db, id: string = newChatId(), now = Date.now()): string {
  db.prepare('INSERT OR IGNORE INTO chats (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)').run(id, 'New séance', now, now);
  return id;
}

export function chatExists(db: Db, id: string): boolean {
  return db.prepare('SELECT 1 FROM chats WHERE id = ?').get(id) !== undefined;
}

export function listChats(db: Db, limit = 30): ChatSummary[] {
  return (db.prepare('SELECT id, title, updated_at FROM chats ORDER BY updated_at DESC, id LIMIT ?').all(limit) as { id: string; title: string; updated_at: number }[]).map(
    (r) => ({ id: r.id, title: r.title, updatedAt: r.updated_at }),
  );
}

export function latestChatId(db: Db): string | undefined {
  return (db.prepare('SELECT id FROM chats ORDER BY updated_at DESC, id LIMIT 1').get() as { id: string } | undefined)?.id;
}

export function loadMessages(db: Db, chatId: string): PoltergeistUIMessage[] {
  const rows = db.prepare('SELECT message_json FROM messages WHERE chat_id = ? ORDER BY seq').all(chatId) as { message_json: string }[];
  return rows.map((r) => JSON.parse(r.message_json) as PoltergeistUIMessage);
}

function titleFrom(messages: PoltergeistUIMessage[]): string | undefined {
  const first = messages.find((m) => m.role === 'user');
  const text = first?.parts.find((p) => p.type === 'text');
  const t = text && 'text' in text ? text.text.replace(/\s+/g, ' ').trim() : '';
  return t ? [...t].slice(0, 60).join('') : undefined;
}

/** Replaces the whole transcript in one transaction. The route always has the full list, so this is simple and cannot drift. */
export function saveMessages(db: Db, chatId: string, messages: PoltergeistUIMessage[], now = Date.now()): void {
  db.transaction(() => {
    createChat(db, chatId, now);
    db.prepare('DELETE FROM messages WHERE chat_id = ?').run(chatId);
    const ins = db.prepare('INSERT INTO messages (chat_id, id, seq, role, message_json) VALUES (?, ?, ?, ?, ?)');
    messages.forEach((m, i) => ins.run(chatId, m.id, i, m.role, JSON.stringify(m)));
    const title = titleFrom(messages);
    if (title) db.prepare('UPDATE chats SET title = ?, updated_at = ? WHERE id = ?').run(title, now, chatId);
    else db.prepare('UPDATE chats SET updated_at = ? WHERE id = ?').run(now, chatId);
  }).immediate();
}

export function deleteChat(db: Db, id: string): void {
  db.prepare('DELETE FROM chats WHERE id = ?').run(id);
}
