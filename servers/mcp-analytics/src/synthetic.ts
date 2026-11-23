import { createHash } from 'node:crypto';
import { EMPTY_METRICS, type MetricSet, type Platform } from './platforms/types.ts';

const seed = (draftId: string) => [...createHash('sha256').update(`poltergeist-synthetic:${draftId}`).digest()].map((b) => b / 255);

/**
 * Deterministic made-up metrics for demo mode and simulated posts. Same draft and age always give the same numbers,
 * and counts never decrease as age grows. Not derived from clip content, so it cannot "rig" a demo insight.
 */
export function syntheticMetrics(draftId: string, platform: Platform, ageHours: number): MetricSet {
  const s = seed(draftId);
  const b = (i: number) => s[i] ?? 0;
  const quality = 0.4 + b(0) * 1.6;
  const base = (500 + b(1) * 9000) * quality;
  const tau = 12 + b(2) * 36;
  const views = Math.round(base * (1 - Math.exp(-Math.max(0, ageHours) / tau)));
  const likes = Math.round(views * (0.03 + b(3) * 0.09));
  const replies = Math.round(likes * (0.05 + b(4) * 0.15));
  const shares = Math.round(likes * (0.08 + b(5) * 0.2));
  return {
    ...EMPTY_METRICS,
    views,
    likes,
    replies,
    shares,
    // X does not report these, so synthetic X data leaves them null too.
    avg_view_duration_s: platform === 'youtube' ? Math.round((6 + b(6) * 20) * 10) / 10 : null,
    avg_view_pct: platform === 'youtube' ? Math.round((30 + b(7) * 60) * 10) / 10 : null,
  };
}

/** Simulated age: a seeded head start (6 to 48 h) plus real elapsed time sped up by `scale` (default 60: one real minute is one hour). */
export function syntheticAgeHours(draftId: string, realElapsedHours: number, scale: number): number {
  const s = seed(draftId);
  return 6 + Math.floor((s[8] ?? 0) * 42) + Math.max(0, realElapsedHours) * scale;
}
