import { existsSync } from 'node:fs';
import { openReadOnly, type Db } from '@poltergeist/shared';
import type { AppContext } from './context.ts';
import type { Platform } from './platforms/types.ts';

export interface SocialPost {
  draft_id: string;
  platform: Platform;
  platform_post_id: string;
  url: string;
  published_at: number;
  dry_run: boolean;
  clip_id: string;
  caption: string;
  hashtags: string[];
  title: string | null;
  /** The platform's account id the post was published as (several accounts per platform, Req 29.1). */
  account_id: string | null;
}

export interface SocialConnection {
  platform: Platform;
  account_id: string | null;
  state: 'connected' | 'NEEDS_REAUTH';
  access_token_enc: Buffer | null;
  expires_at: number | null;
}

/** Opens mcp-social's database read-only for the duration of `fn`. Passes null when it does not exist yet. */
export function withSocial<T>(ctx: AppContext, fn: (db: Db | null) => T): T {
  if (!existsSync(ctx.socialDbPath)) return fn(null);
  const db = openReadOnly(ctx.socialDbPath);
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

const toPost = (r: Record<string, unknown>): SocialPost => ({
  draft_id: String(r.draft_id),
  platform: r.platform as Platform,
  platform_post_id: String(r.platform_post_id),
  account_id: r.account_id === null || r.account_id === undefined ? null : String(r.account_id),
  url: String(r.url),
  published_at: Number(r.published_at),
  dry_run: Number(r.dry_run) === 1,
  clip_id: String(r.clip_id),
  caption: String(r.caption),
  hashtags: JSON.parse(String(r.hashtags)) as string[],
  title: r.title === null ? null : String(r.title),
});

export function listPosts(db: Db, f: { draftIds?: string[]; sinceMs?: number; limit: number }): SocialPost[] {
  const rows = f.draftIds?.length
    ? db.prepare(`SELECT * FROM v_published_posts_v1 WHERE draft_id IN (${f.draftIds.map(() => '?').join(',')}) ORDER BY published_at DESC, draft_id`).all(...f.draftIds)
    : db.prepare('SELECT * FROM v_published_posts_v1 WHERE published_at >= ? ORDER BY published_at DESC, draft_id LIMIT ?').all(f.sinceMs ?? 0, f.limit);
  return (rows as Record<string, unknown>[]).map(toPost);
}

/** Connections keyed by platform and the platform's account id (see connectionKey). */
export const connectionKey = (platform: Platform, accountId: string | null) => `${platform}:${accountId ?? ''}`;
export function readConnections(db: Db): Map<string, SocialConnection> {
  const rows = db.prepare('SELECT platform, account_id, state, access_token_enc, expires_at FROM v_connections_v1').all() as unknown as SocialConnection[];
  return new Map(rows.map((r) => [connectionKey(r.platform, r.account_id), r]));
}
