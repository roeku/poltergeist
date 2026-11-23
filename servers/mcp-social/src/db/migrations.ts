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
    // Client credentials saved from the Studio's Connections page, and the person's choice to keep simulating a connected platform.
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
];
