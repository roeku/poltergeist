import type { Migration } from '@poltergeist/shared';

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    sql: `
CREATE TABLE connections (
  platform TEXT PRIMARY KEY CHECK (platform IN ('x','youtube')),
  account_id TEXT, handle TEXT,
  state TEXT NOT NULL CHECK (state IN ('connected','NEEDS_REAUTH')),
  access_token_enc BLOB, refresh_token_enc BLOB, expires_at INTEGER, scopes TEXT,
  updated_at INTEGER NOT NULL
);
CREATE TABLE oauth_pending (
  state TEXT PRIMARY KEY, platform TEXT NOT NULL, verifier_enc BLOB NOT NULL,
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
);
CREATE TABLE drafts (
  id TEXT PRIMARY KEY,
  clip_id TEXT NOT NULL, clip_path TEXT NOT NULL, clip_sha256 TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('x','youtube')),
  account_id TEXT NOT NULL,
  caption TEXT NOT NULL, hashtags TEXT NOT NULL,
  title TEXT, privacy TEXT NOT NULL DEFAULT 'private' CHECK (privacy IN ('public','unlisted','private')),
  state TEXT NOT NULL CHECK (state IN ('PENDING_APPROVAL','APPROVED','PUBLISHED')),
  rev INTEGER NOT NULL DEFAULT 1,
  content_hash TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX drafts_by_state ON drafts(state, platform);
CREATE TABLE draft_audit (
  id INTEGER PRIMARY KEY,
  draft_id TEXT NOT NULL REFERENCES drafts(id),
  from_state TEXT, to_state TEXT,
  actor TEXT NOT NULL CHECK (actor IN ('user','system','agent')),
  event TEXT NOT NULL, detail TEXT, at INTEGER NOT NULL
);
CREATE INDEX audit_by_draft ON draft_audit(draft_id, id);
CREATE TABLE used_tokens (jti TEXT PRIMARY KEY, draft_id TEXT NOT NULL, used_at INTEGER NOT NULL);
CREATE TABLE publish_attempts (
  id INTEGER PRIMARY KEY,
  draft_id TEXT NOT NULL REFERENCES drafts(id),
  lease_until INTEGER, status TEXT NOT NULL CHECK (status IN ('running','failed','done')),
  checkpoint TEXT, error_code TEXT, started_at INTEGER NOT NULL, finished_at INTEGER
);
CREATE INDEX attempts_by_draft ON publish_attempts(draft_id, id);
CREATE TABLE posts (
  draft_id TEXT PRIMARY KEY REFERENCES drafts(id),
  platform TEXT NOT NULL, platform_post_id TEXT NOT NULL, url TEXT NOT NULL,
  published_at INTEGER NOT NULL, dry_run INTEGER NOT NULL DEFAULT 0
);
CREATE VIEW v_published_posts_v1 AS
  SELECT p.draft_id, p.platform, p.platform_post_id, p.url, p.published_at, p.dry_run,
         d.clip_id, d.caption, d.hashtags, d.title
  FROM posts p JOIN drafts d ON d.id = p.draft_id;
CREATE VIEW v_connections_v1 AS
  SELECT platform, account_id, handle, state, access_token_enc, expires_at FROM connections;
`,
  },
  {
    // Client credentials saved from the Studio's connections card, and the person's choice to keep simulating a connected platform.
    version: 2,
    sql: `
CREATE TABLE platform_setup (
  platform TEXT PRIMARY KEY CHECK (platform IN ('x','youtube')),
  client_id TEXT,
  client_secret_enc BLOB,
  simulate INTEGER NOT NULL DEFAULT 0 CHECK (simulate IN (0,1)),
  updated_at INTEGER NOT NULL
);
`,
  },
  {
    // Many accounts per platform (Req 29.1), and room for TikTok, Instagram and Facebook (Req 29.2).
    // - accounts replaces connections. external_id is the platform's own account id, which stored tokens are bound to
    //   (AAD), so existing tokens keep decrypting. id is Poltergeist's own id for the account.
    // - drafts keeps account_id as the platform's account id, so content hashes and pending approvals are unchanged.
    // - drafts and platform_setup are rebuilt to widen their platform checks, with SQLite's documented procedure: new
    //   table, copy, drop the old one, rename. Foreign keys are off meanwhile and checked before the commit.
    version: 3,
    foreignKeysOff: true,
    sql: `
CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL CHECK (platform IN ('x','youtube','tiktok','instagram','facebook')),
  external_id TEXT NOT NULL,
  handle TEXT,
  state TEXT NOT NULL CHECK (state IN ('connected','NEEDS_REAUTH')),
  access_token_enc BLOB, refresh_token_enc BLOB, expires_at INTEGER, scopes TEXT,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  UNIQUE (platform, external_id)
);
INSERT INTO accounts (id, platform, external_id, handle, state, access_token_enc, refresh_token_enc, expires_at, scopes, created_at, updated_at)
  SELECT 'acct_' || lower(hex(randomblob(8))), platform, account_id, handle, state, access_token_enc, refresh_token_enc, expires_at, scopes, updated_at, updated_at
  FROM connections WHERE account_id IS NOT NULL;
ALTER TABLE oauth_pending ADD COLUMN account_id TEXT;
DROP VIEW v_connections_v1;
DROP VIEW v_published_posts_v1;
DROP TABLE connections;
CREATE TABLE drafts_v3 (
  id TEXT PRIMARY KEY,
  clip_id TEXT NOT NULL, clip_path TEXT NOT NULL, clip_sha256 TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('x','youtube','tiktok','instagram','facebook')),
  account_id TEXT NOT NULL,
  caption TEXT NOT NULL, hashtags TEXT NOT NULL,
  title TEXT, privacy TEXT NOT NULL DEFAULT 'private' CHECK (privacy IN ('public','unlisted','private')),
  state TEXT NOT NULL CHECK (state IN ('PENDING_APPROVAL','APPROVED','PUBLISHED')),
  rev INTEGER NOT NULL DEFAULT 1,
  content_hash TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
INSERT INTO drafts_v3 SELECT * FROM drafts;
DROP TABLE drafts;
ALTER TABLE drafts_v3 RENAME TO drafts;
CREATE INDEX drafts_by_state ON drafts(state, platform);
CREATE TABLE platform_setup_v3 (
  platform TEXT PRIMARY KEY CHECK (platform IN ('x','youtube','tiktok','instagram','facebook')),
  client_id TEXT,
  client_secret_enc BLOB,
  simulate INTEGER NOT NULL DEFAULT 0 CHECK (simulate IN (0,1)),
  updated_at INTEGER NOT NULL
);
INSERT INTO platform_setup_v3 SELECT * FROM platform_setup;
DROP TABLE platform_setup;
ALTER TABLE platform_setup_v3 RENAME TO platform_setup;
CREATE VIEW v_published_posts_v1 AS
  SELECT p.draft_id, p.platform, p.platform_post_id, p.url, p.published_at, p.dry_run,
         d.clip_id, d.caption, d.hashtags, d.title, d.account_id
  FROM posts p JOIN drafts d ON d.id = p.draft_id;
CREATE VIEW v_connections_v1 AS
  SELECT platform, external_id AS account_id, handle, state, access_token_enc, expires_at, id FROM accounts;
`,
  },
  {
    // Per-platform post settings the person chooses on the draft card (TikTok: privacy level, interactions,
    // disclosure, direct post or inbox). JSON; part of the content hash once set.
    version: 4,
    sql: `ALTER TABLE drafts ADD COLUMN options TEXT NOT NULL DEFAULT '{}';`,
  },
];
