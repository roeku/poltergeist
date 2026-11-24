/**
 * Connected accounts (Req 29.1): many per platform. `id` is Poltergeist's own id (acct_...), used by the Studio and the
 * agent; `externalId` is the platform's account id, which drafts record and stored tokens are bound to.
 */
import { randomBytes } from 'node:crypto';
import { ToolError } from '@poltergeist/shared';
import type { AppContext } from '../context.ts';
import type { Platform } from '../domain/limits.ts';

export const ACCOUNT_ID_RE = /^acct_[0-9a-f]{16}$/;
export type AccountState = 'connected' | 'NEEDS_REAUTH';
export interface Account {
  id: string;
  platform: Platform;
  externalId: string;
  handle: string | null;
  state: AccountState;
}
interface Row {
  id: string;
  platform: Platform;
  external_id: string;
  handle: string | null;
  state: AccountState;
}
const toAccount = (r: Row): Account => ({ id: r.id, platform: r.platform, externalId: r.external_id, handle: r.handle, state: r.state });

export function listAccounts(ctx: AppContext, platform?: Platform): Account[] {
  const rows = (platform
    ? ctx.db.prepare('SELECT id, platform, external_id, handle, state FROM accounts WHERE platform = ? ORDER BY created_at, id').all(platform)
    : ctx.db.prepare('SELECT id, platform, external_id, handle, state FROM accounts ORDER BY platform, created_at, id').all()) as Row[];
  return rows.map(toAccount);
}

export function getAccount(ctx: AppContext, id: string): Account | undefined {
  if (!ACCOUNT_ID_RE.test(id)) return undefined;
  const r = ctx.db.prepare('SELECT id, platform, external_id, handle, state FROM accounts WHERE id = ?').get(id) as Row | undefined;
  return r ? toAccount(r) : undefined;
}

/** The account a draft posts as: drafts record the platform's account id. */
export function accountFor(ctx: AppContext, platform: Platform, externalId: string): Account | undefined {
  const r = ctx.db.prepare('SELECT id, platform, external_id, handle, state FROM accounts WHERE platform = ? AND external_id = ?').get(platform, externalId) as Row | undefined;
  return r ? toAccount(r) : undefined;
}

/** After a sign-in: the existing account for this platform identity (reconnected), or a new one. */
export function upsertAccount(ctx: AppContext, platform: Platform, externalId: string, handle: string | null): Account {
  const now = ctx.now();
  ctx.db
    .prepare(
      `INSERT INTO accounts (id, platform, external_id, handle, state, created_at, updated_at) VALUES (?,?,?,?,'connected',?,?)
       ON CONFLICT(platform, external_id) DO UPDATE SET handle = excluded.handle, state = 'connected', updated_at = excluded.updated_at`,
    )
    .run(`acct_${randomBytes(8).toString('hex')}`, platform, externalId, handle, now, now);
  return accountFor(ctx, platform, externalId)!;
}

export function requireAccount(ctx: AppContext, id: string): Account {
  const a = getAccount(ctx, id);
  if (!a) throw new ToolError('NOT_FOUND', 'Unknown account', { account_id: id });
  return a;
}

export const accountLabel = (a: Account): string => `${a.handle ?? a.externalId} (${a.id})`;
