/**
 * Studio Postgres schema (design 14.13). Neon in production, PGlite for local development and tests.
 * The Better Auth tables follow its Drizzle adapter's expected shape (same as eve's chat template).
 */
import { sql } from 'drizzle-orm';
import { boolean, index, integer, jsonb, pgTable, primaryKey, real, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';

// ----- Better Auth
export const user = pgTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

export const session = pgTable('session', {
  id: text('id').primaryKey(),
  expiresAt: timestamp('expires_at').notNull(),
  token: text('token').notNull().unique(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
});

export const account = pgTable('account', {
  id: text('id').primaryKey(),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: timestamp('access_token_expires_at'),
  refreshTokenExpiresAt: timestamp('refresh_token_expires_at'),
  scope: text('scope'),
  password: text('password'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

export const verification = pgTable('verification', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: timestamp('expires_at').notNull(),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

// ----- Chats (eve sessions and their events, written in stream order)
export const chat = pgTable(
  'chat',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
    title: text('title').notNull().default('New séance'),
    eveSession: jsonb('eve_session'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => [index('idx_chat_user_updated').on(t.userId, t.updatedAt)],
);

export const chatEvent = pgTable(
  'chat_event',
  {
    id: text('id').primaryKey(),
    chatId: text('chat_id').notNull().references(() => chat.id, { onDelete: 'cascade' }),
    eventIndex: integer('event_index').notNull(),
    event: jsonb('event').notNull().default(sql`'{}'::jsonb`),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('idx_chat_event_chat_index').on(t.chatId, t.eventIndex)],
);

// ----- Per-user settings (values encrypted with the crypto helper, AAD user:<id>:<key>)
export const userSettings = pgTable(
  'user_settings',
  {
    userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    valueEnc: text('value_enc').notNull(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.key] })],
);

// ----- Clip_Spec revisions (design 14.7). The highest rev per clip is current.
export const clipSpecs = pgTable(
  'clip_specs',
  {
    clipId: text('clip_id').notNull(),
    rev: integer('rev').notNull(),
    userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
    chatId: text('chat_id').references(() => chat.id, { onDelete: 'set null' }),
    spec: jsonb('spec').notNull(),
    author: text('author', { enum: ['agent', 'user'] }).notNull(),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.clipId, t.rev] }), index('idx_clip_specs_user').on(t.userId, t.createdAt)],
);

// ----- Jobs on the server host (design 14.6). Updated by signed callbacks and polling.
export const jobs = pgTable(
  'jobs',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
    chatId: text('chat_id').references(() => chat.id, { onDelete: 'set null' }),
    server: text('server', { enum: ['media', 'render'] }).notNull(),
    kind: text('kind').notNull(),
    state: text('state', { enum: ['queued', 'running', 'done', 'failed', 'cancelled'] }).notNull(),
    pct: real('pct').notNull().default(0),
    stage: text('stage'),
    result: jsonb('result'),
    error: jsonb('error'),
    lastSeq: integer('last_seq').notNull().default(0),
    hookToken: text('hook_token'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => [index('idx_jobs_user').on(t.userId, t.updatedAt)],
);

export const schema = { user, session, account, verification, chat, chatEvent, userSettings, clipSpecs, jobs };
export type Chat = typeof chat.$inferSelect;
export type JobRow = typeof jobs.$inferSelect;
export type ClipSpecRow = typeof clipSpecs.$inferSelect;
