/**
 * Studio Postgres schema (design 14.13). Neon in production, PGlite for local development and tests.
 * The Better Auth tables follow its Drizzle adapter's expected shape (same as eve's chat template).
 */
import { sql } from 'drizzle-orm';
import { bigint, boolean, index, integer, jsonb, pgTable, primaryKey, real, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';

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

// ----- Workspaces (design 15.1, Req 28.1 to 28.3). A user's personal workspace has the user's id.
export const ROLES = ['viewer', 'editor', 'publisher', 'owner'] as const;
export type Role = (typeof ROLES)[number];
export const workspace = pgTable('workspace', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  personal: boolean('personal').notNull().default(false),
  createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});
export const workspaceMember = pgTable(
  'workspace_member',
  {
    workspaceId: text('workspace_id').notNull().references(() => workspace.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
    role: text('role', { enum: ROLES }).notNull(),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.userId] }), index('idx_member_user').on(t.userId)],
);
/** An invitation stores only a hash of its token; the link in the email carries the token. */
export const invitation = pgTable(
  'invitation',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull().references(() => workspace.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    role: text('role', { enum: ROLES }).notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    invitedBy: text('invited_by').references(() => user.id, { onDelete: 'set null' }),
    expiresAt: timestamp('expires_at').notNull(),
    acceptedAt: timestamp('accepted_at'),
    acceptedBy: text('accepted_by').references(() => user.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [index('idx_invitation_email').on(t.email), index('idx_invitation_workspace').on(t.workspaceId)],
);
// ----- Channels (design 15.3, Req 28.5): a brand or purpose inside a workspace.
export const CHANNEL_PURPOSES = ['mix', 'publish_ready', 'from_scratch'] as const;
export type ChannelPurpose = (typeof CHANNEL_PURPOSES)[number];
export const OUTPUT_SHAPES = ['9:16', '16:9', '1:1'] as const;
export type OutputShape = (typeof OUTPUT_SHAPES)[number];
export const channel = pgTable(
  'channel',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull().references(() => workspace.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    purpose: text('purpose', { enum: CHANNEL_PURPOSES }).notNull().default('mix'),
    styleGuide: text('style_guide').notNull().default(''),
    bannedWords: jsonb('banned_words').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    outputShapes: jsonb('output_shapes').$type<OutputShape[]>().notNull().default(sql`'["9:16"]'::jsonb`),
    createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('idx_channel_workspace_name').on(t.workspaceId, t.name)],
);
/** The accounts a channel posts to (an account id from the social server, task 39.1). */
export const channelAccount = pgTable(
  'channel_account',
  {
    channelId: text('channel_id').notNull().references(() => channel.id, { onDelete: 'cascade' }),
    platform: text('platform').notNull(),
    accountId: text('account_id').notNull(),
    label: text('label').notNull().default(''),
  },
  (t) => [primaryKey({ columns: [t.channelId, t.platform, t.accountId] })],
);
// ----- Chats (eve sessions and their events, written in stream order). user_id is who started the chat.
export const chat = pgTable(
  'chat',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull().references(() => workspace.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
    /** Null means unsorted. */
    channelId: text('channel_id').references(() => channel.id, { onDelete: 'set null' }),
    title: text('title').notNull().default('New séance'),
    eveSession: jsonb('eve_session'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => [index('idx_chat_user_updated').on(t.userId, t.updatedAt), index('idx_chat_workspace_updated').on(t.workspaceId, t.updatedAt)],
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
    workspaceId: text('workspace_id').notNull().references(() => workspace.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
    chatId: text('chat_id').references(() => chat.id, { onDelete: 'set null' }),
    spec: jsonb('spec').notNull(),
    author: text('author', { enum: ['agent', 'user'] }).notNull(),
    /** The revision this one was made from, so undo walks back along the edits that led here. Null for the first. */
    parentRev: integer('parent_rev'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.clipId, t.rev] }), index('idx_clip_specs_user').on(t.userId, t.createdAt)],
);

// ----- Scheduled posts (design 15.4, Req 29.4). A cron route publishes due rows whose draft is still the approved text.
export const SCHEDULE_STATES = ['scheduled', 'running', 'published', 'cancelled', 'failed'] as const;
export type ScheduleState = (typeof SCHEDULE_STATES)[number];
export const scheduledPost = pgTable(
  'scheduled_post',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull().references(() => workspace.id, { onDelete: 'cascade' }),
    draftId: text('draft_id').notNull(),
    platform: text('platform').notNull(),
    /** What was approved: the draft's revision and content hash when it was scheduled. */
    rev: integer('rev').notNull(),
    contentHash: text('content_hash').notNull(),
    publishAt: timestamp('publish_at', { withTimezone: true }).notNull(),
    state: text('state', { enum: SCHEDULE_STATES }).notNull().default('scheduled'),
    attempts: integer('attempts').notNull().default(0),
    leaseUntil: timestamp('lease_until', { withTimezone: true }),
    lastError: text('last_error'),
    postUrl: text('post_url'),
    createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => [index('idx_scheduled_due').on(t.state, t.publishAt), index('idx_scheduled_draft').on(t.workspaceId, t.draftId)],
);
// ----- Jobs on the server host (design 14.6). Updated by signed callbacks and polling.
export const jobs = pgTable(
  'jobs',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull().references(() => workspace.id, { onDelete: 'cascade' }),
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

// ----- Formats (design 15.5, Req 28.8): a named way of making a video, with the owners' instructions for the agent.
export const FORMAT_ASPECTS = ['9:16', '16:9', '1:1'] as const;
export type FormatAspect = (typeof FORMAT_ASPECTS)[number];
export const FORMAT_TEMPLATES = ['split_screen'] as const;
export type FormatTemplate = (typeof FORMAT_TEMPLATES)[number];
export const format = pgTable(
  'format',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull().references(() => workspace.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    instructions: text('instructions').notNull().default(''),
    aspect: text('aspect', { enum: FORMAT_ASPECTS }).notNull().default('9:16'),
    minLengthS: integer('min_length_s').notNull().default(15),
    maxLengthS: integer('max_length_s').notNull().default(60),
    captions: boolean('captions').notNull().default(true),
    template: text('template', { enum: FORMAT_TEMPLATES }),
    /** Ships with Poltergeist: its instructions are refreshed from code and cannot be edited or deleted. */
    builtin: boolean('builtin').notNull().default(false),
    createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('idx_format_workspace_slug').on(t.workspaceId, t.slug)],
);
export const channelFormat = pgTable(
  'channel_format',
  {
    channelId: text('channel_id').notNull().references(() => channel.id, { onDelete: 'cascade' }),
    formatId: text('format_id').notNull().references(() => format.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.channelId, t.formatId] })],
);
// ----- Brand kit (item 1): one per channel. Files (logo, fonts) are kept per workspace; the kit points at them by id.
export const brandKit = pgTable('brand_kit', {
  channelId: text('channel_id').primaryKey().references(() => channel.id, { onDelete: 'cascade' }),
  workspaceId: text('workspace_id').notNull().references(() => workspace.id, { onDelete: 'cascade' }),
  kit: jsonb('kit').notNull(),
  updatedBy: text('updated_by').references(() => user.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});
export const BRAND_FILE_KINDS = ['logo', 'font'] as const;
export type BrandFileKind = (typeof BRAND_FILE_KINDS)[number];
export const brandFile = pgTable(
  'brand_file',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull().references(() => workspace.id, { onDelete: 'cascade' }),
    channelId: text('channel_id').notNull().references(() => channel.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: BRAND_FILE_KINDS }).notNull(),
    name: text('name').notNull(),
    mime: text('mime').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    sha256: text('sha256').notNull(),
    /** Where the bytes are: a private Blob URL (hosted) or a path in the local data folder. Never shown to the model or the browser. */
    storageRef: text('storage_ref').notNull(),
    createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [index('idx_brand_file_channel').on(t.workspaceId, t.channelId)],
);
// ----- Library (design 15.5, Req 28.7): every upload, import and render in a workspace, shared by all its channels.
export const ASSET_KINDS = ['video', 'audio', 'image', 'render', 'other'] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];
export const ASSET_ORIGINS = ['upload', 'import', 'render', 'other'] as const;
export type AssetOrigin = (typeof ASSET_ORIGINS)[number];
export const asset = pgTable(
  'asset',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull().references(() => workspace.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ASSET_KINDS }).notNull(),
    origin: text('origin', { enum: ASSET_ORIGINS }).notNull().default('other'),
    name: text('name').notNull(),
    tags: jsonb('tags').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    /** The id the media server knows it by: a video id for sources, a clip id for renders. */
    mediaRef: text('media_ref').notNull(),
    /** Asset ids this one was made from (a render lists its source videos). */
    derivedFrom: jsonb('derived_from').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    durationS: real('duration_s'),
    sizeBytes: bigint('size_bytes', { mode: 'number' }),
    /** False once the media server no longer has the file (removed by cleanup, or moved). */
    available: boolean('available').notNull().default(true),
    createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('idx_asset_workspace_ref').on(t.workspaceId, t.kind, t.mediaRef), index('idx_asset_workspace_created').on(t.workspaceId, t.createdAt)],
);
// ----- Email notifications (item 13). A row in notification_optout means the user turned that kind off.
export const NOTIFY_KINDS = ['draft_waiting', 'schedule_failed', 'account_reconnect'] as const;
export type NotifyKind = (typeof NOTIFY_KINDS)[number];
export const notificationOptout = pgTable(
  'notification_optout',
  {
    userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: NOTIFY_KINDS }).notNull(),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.kind] })],
);
/** What was already announced, so each draft, failure or broken account is emailed once. */
export const notificationSent = pgTable(
  'notification_sent',
  {
    workspaceId: text('workspace_id').notNull().references(() => workspace.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: NOTIFY_KINDS }).notNull(),
    ref: text('ref').notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.kind, t.ref] })],
);
// ----- Server host alerts (item 8). One row, id 'host': whether the last check found the servers down, and when the owners were last emailed.
export const hostAlert = pgTable('host_alert', {
  id: text('id').primaryKey(),
  down: boolean('down').notNull().default(false),
  /** How many checks in a row found a server down. An email goes out only after two, so one slow answer does not page anyone. */
  failures: integer('failures').notNull().default(0),
  downSince: timestamp('down_since', { withTimezone: true }),
  lastAlertAt: timestamp('last_alert_at', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
export const schema = { user, session, account, verification, workspace, workspaceMember, invitation, channel, channelAccount, scheduledPost, hostAlert, notificationOptout, notificationSent, asset, brandKit, brandFile, format, channelFormat, chat, chatEvent, userSettings, clipSpecs, jobs };
export type Chat = typeof chat.$inferSelect;
export type JobRow = typeof jobs.$inferSelect;
export type ClipSpecRow = typeof clipSpecs.$inferSelect;
