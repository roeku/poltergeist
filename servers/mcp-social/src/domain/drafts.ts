import { randomBytes } from 'node:crypto';
import { ToolError, type Db } from '@poltergeist/shared';
import { contentHash } from './hash.ts';
import { validateLimits, type LimitConfig, type Platform } from './limits.ts';
import { nextState, type Actor, type DraftEvent, type DraftState } from './state.ts';
import { initialOptions, mergeOptions, type DraftOptions } from './options.ts';

export interface DraftRow {
  id: string;
  clip_id: string;
  clip_path: string;
  clip_sha256: string;
  platform: Platform;
  account_id: string;
  caption: string;
  hashtags: string[];
  title: string | null;
  privacy: 'public' | 'unlisted' | 'private';
  /** Platform post settings chosen on the card (TikTok). */
  options: DraftOptions;
  state: DraftState;
  rev: number;
  content_hash: string;
  idempotency_key: string;
  created_at: number;
  updated_at: number;
}

export function rowToDraft(r: Record<string, unknown>): DraftRow {
  let options: DraftOptions = {};
  try {
    const o = JSON.parse(String(r.options ?? '{}')) as unknown;
    if (o && typeof o === 'object' && !Array.isArray(o)) options = o as DraftOptions;
  } catch {
    options = {};
  }
  return { ...(r as unknown as DraftRow), hashtags: JSON.parse(String(r.hashtags)) as string[], options };
}

export function getDraft(db: Db, id: string): DraftRow | undefined {
  const r = db.prepare('SELECT * FROM drafts WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  return r ? rowToDraft(r) : undefined;
}

export function requireDraft(db: Db, id: string): DraftRow {
  const d = getDraft(db, id);
  if (!d) throw new ToolError('NOT_FOUND', `Draft ${id} not found`);
  return d;
}

export function audit(
  db: Db,
  draftId: string,
  from: DraftState | null,
  to: DraftState | null,
  actor: Actor,
  event: string,
  detail?: unknown,
  now = Date.now(),
): void {
  db.prepare('INSERT INTO draft_audit (draft_id, from_state, to_state, actor, event, detail, at) VALUES (?,?,?,?,?,?,?)').run(
    draftId, from, to, actor, event, detail === undefined ? null : JSON.stringify(detail), now,
  );
}

export function limitError(issues: ReturnType<typeof validateLimits>): ToolError {
  const first = issues[0]!;
  return new ToolError('LIMIT_EXCEEDED', `${first.field} exceeds the limit of ${first.limit} (got ${first.actual})`, { issues });
}

export interface NewDraft {
  clip_id: string;
  clip_path: string;
  clip_sha256: string;
  platform: Platform;
  account_id: string;
  caption: string;
  hashtags: string[];
  title: string | null;
  privacy: 'public' | 'unlisted' | 'private';
}

export function insertDraft(db: Db, n: NewDraft, limits: LimitConfig, actor: Actor, now = Date.now()): DraftRow {
  const issues = validateLimits(n.platform, n, limits);
  if (issues.length) throw limitError(issues);
  const id = `d_${randomBytes(5).toString('hex')}`;
  const options = initialOptions(n.platform);
  const hash = contentHash({ ...n, options });
  db.transaction(() => {
    db.prepare(
      `INSERT INTO drafts (id, clip_id, clip_path, clip_sha256, platform, account_id, caption, hashtags, title, privacy, options,
        state, rev, content_hash, idempotency_key, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,'PENDING_APPROVAL',1,?,?,?,?)`,
    ).run(id, n.clip_id, n.clip_path, n.clip_sha256, n.platform, n.account_id, n.caption, JSON.stringify(n.hashtags), n.title, n.privacy, JSON.stringify(options),
      hash, `idem_${randomBytes(12).toString('hex')}`, now, now);
    audit(db, id, null, 'PENDING_APPROVAL', actor, 'create', undefined, now);
  }).immediate();
  return requireDraft(db, id);
}

export interface DraftPatch {
  caption?: string;
  hashtags?: string[];
  title?: string | null;
  privacy?: 'public' | 'unlisted' | 'private';
  /** A change to the platform post settings (TikTok), merged into the current ones. */
  options?: Record<string, unknown>;
}
/** Edits content, bumps rev, recomputes the hash, and returns an APPROVED draft to PENDING_APPROVAL. */
export function editDraft(db: Db, id: string, patch: DraftPatch, limits: LimitConfig, actor: Actor, now = Date.now()): DraftRow {
  return db.transaction(() => {
    const d = requireDraft(db, id);
    const to = nextState(d.state, 'edit');
    if (!to) throw new ToolError('INVALID_TRANSITION', `Draft ${id} is ${d.state} and can no longer be edited`);
    const next = {
      ...d,
      caption: patch.caption ?? d.caption,
      hashtags: patch.hashtags ?? d.hashtags,
      title: patch.title === undefined ? d.title : patch.title,
      privacy: patch.privacy ?? d.privacy,
      options: patch.options ? mergeOptions(d.platform, d.options, patch.options) : d.options,
    };
    const issues = validateLimits(next.platform, next, limits);
    if (issues.length) throw limitError(issues);
    const hash = contentHash(next);
    const res = db
      .prepare('UPDATE drafts SET caption=?, hashtags=?, title=?, privacy=?, options=?, content_hash=?, state=?, rev=rev+1, updated_at=? WHERE id=? AND state=? AND rev=?')
      .run(next.caption, JSON.stringify(next.hashtags), next.title, next.privacy, JSON.stringify(next.options), hash, to, now, id, d.state, d.rev);
    if (res.changes !== 1) throw new ToolError('INVALID_TRANSITION', `Draft ${id} changed concurrently`);
    audit(db, id, d.state, to, actor, 'edit', { fields: Object.keys(patch) }, now);
    return requireDraft(db, id);
  }).immediate();
}

/**
 * Applies approve or publish with compare-and-swap on state (and rev when given). Content edits go through editDraft.
 * Does not bump rev: rev counts content revisions only.
 */
export function transition(
  db: Db,
  id: string,
  event: Exclude<DraftEvent, 'edit'>,
  actor: Actor,
  opts: { expectedRev?: number; detail?: unknown; now?: number } = {},
): DraftRow {
  const now = opts.now ?? Date.now();
  return db.transaction(() => {
    const d = requireDraft(db, id);
    const to = nextState(d.state, event);
    if (!to) throw new ToolError('INVALID_TRANSITION', `Cannot ${event} a draft in state ${d.state}`, { state: d.state, event });
    const res =
      opts.expectedRev === undefined
        ? db.prepare('UPDATE drafts SET state=?, updated_at=? WHERE id=? AND state=?').run(to, now, id, d.state)
        : db.prepare('UPDATE drafts SET state=?, updated_at=? WHERE id=? AND state=? AND rev=?').run(to, now, id, d.state, opts.expectedRev);
    if (res.changes !== 1) throw new ToolError('INVALID_TRANSITION', `Draft ${id} changed concurrently`, { state: d.state, event });
    audit(db, id, d.state, to, actor, event, opts.detail, now);
    return requireDraft(db, id);
  }).immediate();
}

export function listDrafts(db: Db, f: { state?: DraftState; platform?: Platform; limit: number }): DraftRow[] {
  const where: string[] = [];
  const args: unknown[] = [];
  if (f.state) { where.push('state = ?'); args.push(f.state); }
  if (f.platform) { where.push('platform = ?'); args.push(f.platform); }
  const sql = `SELECT * FROM drafts ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC, id LIMIT ?`;
  return (db.prepare(sql).all(...args, f.limit) as Record<string, unknown>[]).map(rowToDraft);
}
