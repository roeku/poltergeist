import type { Db } from '@poltergeist/shared';
import type { MetricSet, Platform } from './platforms/types.ts';

export interface Snapshot extends MetricSet {
  id: number;
  draft_id: string;
  platform: Platform;
  taken_at: number;
  age_hours: number;
  synthetic: boolean;
  source: string;
}

const toSnap = (r: Record<string, unknown>): Snapshot => ({ ...(r as unknown as Snapshot), synthetic: Number(r.synthetic) === 1 });

export function latestSnapshot(db: Db, draftId: string): Snapshot | undefined {
  const r = db.prepare('SELECT * FROM snapshots WHERE draft_id=? ORDER BY taken_at DESC, id DESC LIMIT 1').get(draftId) as Record<string, unknown> | undefined;
  return r ? toSnap(r) : undefined;
}

export function insertSnapshot(
  db: Db,
  s: { draft_id: string; platform: Platform; taken_at: number; age_hours: number; metrics: MetricSet; synthetic: boolean; source: string },
): Snapshot {
  const m = s.metrics;
  const id = Number(
    db
      .prepare(
        `INSERT INTO snapshots (draft_id, platform, taken_at, age_hours, views, likes, replies, shares, avg_view_duration_s, avg_view_pct, synthetic, source)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(s.draft_id, s.platform, s.taken_at, s.age_hours, m.views, m.likes, m.replies, m.shares, m.avg_view_duration_s, m.avg_view_pct, s.synthetic ? 1 : 0, s.source).lastInsertRowid,
  );
  return toSnap(db.prepare('SELECT * FROM snapshots WHERE id=?').get(id) as Record<string, unknown>);
}

export function timeseries(db: Db, draftId: string, limit = 500): Snapshot[] {
  return (db.prepare('SELECT * FROM snapshots WHERE draft_id=? ORDER BY taken_at ASC, id ASC LIMIT ?').all(draftId, limit) as Record<string, unknown>[]).map(toSnap);
}

export const metricsOf = (s: Snapshot | undefined): MetricSet => ({
  views: s?.views ?? null,
  likes: s?.likes ?? null,
  replies: s?.replies ?? null,
  shares: s?.shares ?? null,
  avg_view_duration_s: s?.avg_view_duration_s ?? null,
  avg_view_pct: s?.avg_view_pct ?? null,
});
