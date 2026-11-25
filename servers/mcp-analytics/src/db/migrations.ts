import type { Migration } from '@poltergeist/shared';

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    sql: `
CREATE TABLE snapshots (
  id INTEGER PRIMARY KEY,
  draft_id TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('x','youtube')),
  taken_at INTEGER NOT NULL,
  -- Hours since publication that this data represents. Real elapsed time for live data, simulated for synthetic data.
  age_hours REAL NOT NULL,
  -- NULL means "the platform did not provide this", never zero.
  views INTEGER, likes INTEGER, replies INTEGER, shares INTEGER,
  avg_view_duration_s REAL, avg_view_pct REAL,
  synthetic INTEGER NOT NULL DEFAULT 0 CHECK (synthetic IN (0,1)),
  source TEXT NOT NULL
);
CREATE INDEX snapshots_by_post ON snapshots(draft_id, taken_at);
CREATE TABLE clip_features (
  clip_id TEXT PRIMARY KEY,
  hook_json TEXT NOT NULL,
  signals_json TEXT NOT NULL,
  duration_s REAL,
  created_at INTEGER NOT NULL
);
CREATE TABLE seances (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  window_days INTEGER NOT NULL,
  rank_by TEXT NOT NULL,
  report_json TEXT NOT NULL
);
CREATE INDEX seances_by_time ON seances(created_at DESC);
`,
  },
  {
    // TikTok posts (Req 29.2): widen the platform check with SQLite's rebuild procedure. No foreign keys point here.
    version: 2,
    sql: `
CREATE TABLE snapshots_v2 (
  id INTEGER PRIMARY KEY,
  draft_id TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('x','youtube','tiktok','instagram','facebook')),
  taken_at INTEGER NOT NULL,
  age_hours REAL NOT NULL,
  views INTEGER, likes INTEGER, replies INTEGER, shares INTEGER,
  avg_view_duration_s REAL, avg_view_pct REAL,
  synthetic INTEGER NOT NULL DEFAULT 0 CHECK (synthetic IN (0,1)),
  source TEXT NOT NULL
);
INSERT INTO snapshots_v2 SELECT * FROM snapshots;
DROP TABLE snapshots;
ALTER TABLE snapshots_v2 RENAME TO snapshots;
CREATE INDEX snapshots_by_post ON snapshots(draft_id, taken_at);
`,
  },
];
