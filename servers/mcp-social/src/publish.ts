import { ToolError, type Db } from '@poltergeist/shared';
import type { AppContext } from './context.ts';
import { resolveClipPath } from './context.ts';
import { audit, requireDraft, transition, type DraftRow } from './domain/drafts.ts';
import { sha256File } from './domain/hash.ts';
import { PublishFailure, type PostRef } from './platforms/types.ts';

const LEASE_MS = 15 * 60 * 1000;

export interface PublishResult {
  draft: DraftRow;
  post: { platformPostId: string; url: string; publishedAt: number; dryRun: boolean };
  alreadyPublished: boolean;
}

function storedPost(db: Db, draftId: string) {
  const r = db.prepare('SELECT platform_post_id, url, published_at, dry_run FROM posts WHERE draft_id = ?').get(draftId) as
    | { platform_post_id: string; url: string; published_at: number; dry_run: number }
    | undefined;
  return r ? { platformPostId: r.platform_post_id, url: r.url, publishedAt: r.published_at, dryRun: r.dry_run === 1 } : undefined;
}

function finalize(ctx: AppContext, d: DraftRow, ref: PostRef, attemptId: number): PublishResult {
  const now = ctx.now();
  let draft: DraftRow;
  try {
    draft = finalizeTx(ctx, d, ref, attemptId, now);
  } catch (e) {
    if (!(e instanceof ToolError) || e.code !== 'INVALID_TRANSITION') throw e;
    // The draft was edited while uploading. The post exists on the platform, so record it anyway.
    ctx.db.prepare('INSERT OR IGNORE INTO posts (draft_id, platform, platform_post_id, url, published_at, dry_run) VALUES (?,?,?,?,?,?)')
      .run(d.id, d.platform, ref.platformPostId, ref.url, now, ref.dryRun ? 1 : 0);
    ctx.db.prepare("UPDATE publish_attempts SET status='done', finished_at=? WHERE id=?").run(now, attemptId);
    audit(ctx.db, d.id, null, null, 'system', 'published_but_draft_changed', { post: ref.platformPostId }, now);
    draft = requireDraft(ctx.db, d.id);
  }
  return { draft, post: { platformPostId: ref.platformPostId, url: ref.url, publishedAt: now, dryRun: ref.dryRun }, alreadyPublished: false };
}

function finalizeTx(ctx: AppContext, d: DraftRow, ref: PostRef, attemptId: number, now: number): DraftRow {
  return ctx.db.transaction(() => {
    ctx.db.prepare('INSERT INTO posts (draft_id, platform, platform_post_id, url, published_at, dry_run) VALUES (?,?,?,?,?,?)')
      .run(d.id, d.platform, ref.platformPostId, ref.url, now, ref.dryRun ? 1 : 0);
    // State-only CAS: the post exists on the platform even if the draft was edited during upload.
    const updated = transition(ctx.db, d.id, 'publish', 'system', { detail: { post: ref.platformPostId, dry_run: ref.dryRun }, now });
    ctx.db.prepare("UPDATE publish_attempts SET status='done', finished_at=? WHERE id=?").run(now, attemptId);
    return updated;
  }).immediate();
}

/**
 * Posts each platform allows per account in a rolling 24 hours through its API (Req 29.5). Only platforms that
 * document a number are listed. Simulated posts do not count.
 */
export const DAILY_POST_LIMITS: Partial<Record<string, number>> = { instagram: 100, facebook: 30 };
const DAY_MS = 24 * 3600_000;
function checkDailyLimit(db: Db, d: DraftRow, now: number): void {
  const limit = DAILY_POST_LIMITS[d.platform];
  if (!limit) return;
  const recent = db
    .prepare('SELECT p.published_at FROM posts p JOIN drafts x ON x.id = p.draft_id WHERE x.platform = ? AND x.account_id = ? AND p.dry_run = 0 AND p.published_at > ? ORDER BY p.published_at')
    .all(d.platform, d.account_id, now - DAY_MS) as { published_at: number }[];
  if (recent.length < limit) return;
  const retryAfterS = Math.ceil((recent[0]!.published_at + DAY_MS - now) / 1000);
  throw new ToolError('RATE_LIMITED', `This account already published ${recent.length} posts in the last 24 hours, the most ${d.platform} allows through its API. It can post again in about ${Math.ceil(retryAfterS / 3600)} h.`, { retry_after_s: retryAfterS, limit });
}

export async function publishDraft(
  ctx: AppContext,
  draftId: string,
  tool: { signal: AbortSignal; progress(done: number, total?: number, message?: string): Promise<void> },
): Promise<PublishResult> {
  const db = ctx.db;
  let d = requireDraft(db, draftId);

  // A recorded post always wins, even if the draft was edited while the upload was running.
  const existing = storedPost(db, d.id);
  if (existing) return { draft: d, post: existing, alreadyPublished: true };
  // Nothing below this line may run unless the draft is APPROVED.
  if (d.state !== 'APPROVED') throw new ToolError('NOT_APPROVED', `Draft ${d.id} is ${d.state}. The user must approve it on the draft card first.`);

  const clip = resolveClipPath(ctx.outputDir, d.clip_path);
  if ((await sha256File(clip)) !== d.clip_sha256) {
    throw new ToolError('FILE_NOT_FOUND', 'The clip file changed since the draft was created. Create a new draft.', { reason: 'clip_changed' });
  }
  d = requireDraft(db, draftId); // re-read after the async hash
  if (d.state !== 'APPROVED') throw new ToolError('NOT_APPROVED', `Draft ${d.id} is ${d.state}.`);

  const publisher = ctx.selectPublisher(d.platform, d.account_id);
  const now = ctx.now();
  if (!publisher.dryRun) checkDailyLimit(db, d, now);

  // Lease: refuse a concurrent publish, reconcile a crashed one.
  const running = db.prepare("SELECT id, lease_until, checkpoint FROM publish_attempts WHERE draft_id=? AND status='running' ORDER BY id DESC LIMIT 1")
    .get(d.id) as { id: number; lease_until: number; checkpoint: string | null } | undefined;
  let checkpoint: Record<string, unknown> = {};
  if (running) {
    if (running.lease_until > now) throw new ToolError('PLATFORM_ERROR', 'A publish for this draft is already in progress', { reason: 'in_progress' });
    checkpoint = running.checkpoint ? (JSON.parse(running.checkpoint) as Record<string, unknown>) : {};
    db.prepare("UPDATE publish_attempts SET status='failed', error_code='LEASE_EXPIRED', finished_at=? WHERE id=?").run(now, running.id);
  } else {
    const last = db.prepare("SELECT checkpoint FROM publish_attempts WHERE draft_id=? AND status='failed' ORDER BY id DESC LIMIT 1")
      .get(d.id) as { checkpoint: string | null } | undefined;
    if (last?.checkpoint) checkpoint = JSON.parse(last.checkpoint) as Record<string, unknown>;
  }
  const attemptId = Number(
    db.prepare("INSERT INTO publish_attempts (draft_id, lease_until, status, checkpoint, started_at) VALUES (?,?, 'running', ?, ?)")
      .run(d.id, now + LEASE_MS, JSON.stringify(checkpoint), now).lastInsertRowid,
  );

  const fail = (code: string, detail: unknown) => {
    db.prepare("UPDATE publish_attempts SET status='failed', error_code=?, finished_at=? WHERE id=?").run(code, ctx.now(), attemptId);
    audit(db, d.id, 'APPROVED', 'APPROVED', 'system', 'publish_failed', detail, ctx.now());
  };

  try {
    if (Object.keys(checkpoint).length > 0) {
      const existing = await publisher.reconcile(d, checkpoint);
      if (existing) return finalize(ctx, d, existing, attemptId);
    }
    const ref = await publisher.publish(d, {
      signal: tool.signal,
      checkpoint,
      progress: tool.progress,
      save: (cp) => db.prepare('UPDATE publish_attempts SET checkpoint=?, lease_until=? WHERE id=?').run(JSON.stringify(cp), ctx.now() + LEASE_MS, attemptId),
    });
    return finalize(ctx, d, ref, attemptId);
  } catch (e) {
    if (e instanceof ToolError) {
      fail(e.code, { message: e.message });
      throw e;
    }
    if (e instanceof PublishFailure) {
      fail(e.kind, { category: e.category, retry_after_s: e.retryAfterS });
      if (e.kind === 'rate_limited') throw new ToolError('RATE_LIMITED', 'The platform rate limit was reached', { retry_after_s: e.retryAfterS ?? null });
      if (e.kind === 'auth') throw new ToolError('AUTH_REQUIRED', 'Reconnect the account in the connections view', { platform: d.platform });
      throw new ToolError('PLATFORM_ERROR', `The platform rejected the post (${e.category})`, { category: e.category });
    }
    if (tool.signal.aborted) {
      fail('CANCELLED', {});
      throw e;
    }
    fail('INTERNAL', {});
    throw e;
  }
}
