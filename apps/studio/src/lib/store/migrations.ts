import type { Migration } from '@poltergeist/shared/db';

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    sql: `
CREATE TABLE chats (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE messages (
  chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user','assistant','system')),
  message_json TEXT NOT NULL,
  PRIMARY KEY (chat_id, id)
);
CREATE INDEX messages_by_chat ON messages(chat_id, seq);
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value_enc BLOB NOT NULL,
  updated_at INTEGER NOT NULL
);
`,
  },
];
