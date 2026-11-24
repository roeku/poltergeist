/**
 * Invitations and invite-only sign-up (design 15.1, Req 28.3).
 *
 * - An invitation stores a SHA-256 of a random token; only the emailed link carries the token.
 * - It expires after 7 days, works once, and only for the email it was sent to.
 * - With sign-up set to invite-only, an account can be created only for an email with a pending invitation or listed in
 *   POLTERGEIST_OWNER_EMAILS. A new account joins every workspace that invited its email.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { and, desc, eq, gt, isNull } from 'drizzle-orm';
import { authConfigured } from './auth-config.ts';
import { getDb } from './db/client.ts';
import { invitation, workspace, type Role } from './db/schema.ts';
import { addMember, membership, roleAtLeast } from './workspaces.ts';

export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const hash = (token: string) => createHash('sha256').update(token).digest('hex');
export const normalizeEmail = (email: string) => email.trim().toLowerCase();

export type SignupMode = 'open' | 'invite';
/** Invite-only wherever sign-in is configured, unless POLTERGEIST_SIGNUP=open. Local development has no sign-up. */
export function signupMode(env: NodeJS.ProcessEnv = process.env): SignupMode {
  if (env.POLTERGEIST_SIGNUP === 'open') return 'open';
  if (env.POLTERGEIST_SIGNUP === 'invite') return 'invite';
  return authConfigured() ? 'invite' : 'open';
}
export function ownerEmails(env: NodeJS.ProcessEnv = process.env): Set<string> {
  return new Set((env.POLTERGEIST_OWNER_EMAILS ?? '').split(',').map(normalizeEmail).filter(Boolean));
}

async function pendingFor(email: string) {
  const db = await getDb();
  return db
    .select()
    .from(invitation)
    .where(and(eq(invitation.email, normalizeEmail(email)), isNull(invitation.acceptedAt), gt(invitation.expiresAt, new Date())));
}

/** Whether this email may create an account. */
export async function mayRegister(email: string): Promise<boolean> {
  if (signupMode() === 'open') return true;
  if (ownerEmails().has(normalizeEmail(email))) return true;
  return (await pendingFor(email)).length > 0;
}

export interface CreatedInvitation {
  id: string;
  email: string;
  role: Role;
  expiresAt: number;
  /** The raw token, for the email link only. It is not stored. */
  token: string;
}
export async function createInvitation(workspaceId: string, email: string, role: Role, invitedBy: string, now = Date.now()): Promise<CreatedInvitation> {
  const token = randomBytes(32).toString('base64url');
  const row = { id: `inv_${randomUUID().replace(/-/g, '').slice(0, 20)}`, workspaceId, email: normalizeEmail(email), role, tokenHash: hash(token), invitedBy, expiresAt: new Date(now + INVITE_TTL_MS) };
  const db = await getDb();
  await db.insert(invitation).values(row);
  return { id: row.id, email: row.email, role, expiresAt: row.expiresAt.getTime(), token };
}

export interface PendingInvitation {
  id: string;
  email: string;
  role: Role;
  expiresAt: number;
  createdAt: number;
}
export async function listPending(workspaceId: string, now = Date.now()): Promise<PendingInvitation[]> {
  const db = await getDb();
  const rows = await db
    .select({ id: invitation.id, email: invitation.email, role: invitation.role, expiresAt: invitation.expiresAt, createdAt: invitation.createdAt })
    .from(invitation)
    .where(and(eq(invitation.workspaceId, workspaceId), isNull(invitation.acceptedAt), gt(invitation.expiresAt, new Date(now))))
    .orderBy(desc(invitation.createdAt));
  return rows.map((r) => ({ ...r, expiresAt: r.expiresAt.getTime(), createdAt: r.createdAt.getTime() }));
}
export async function revokeInvitation(workspaceId: string, id: string): Promise<boolean> {
  const db = await getDb();
  const gone = await db.delete(invitation).where(and(eq(invitation.id, id), eq(invitation.workspaceId, workspaceId), isNull(invitation.acceptedAt))).returning({ id: invitation.id });
  return gone.length > 0;
}

/** What the invite page shows before accepting: the workspace and the invited email. No token in the result. */
export async function describeInvitation(token: string, now = Date.now()): Promise<{ workspaceName: string; email: string; role: Role; valid: boolean } | null> {
  const db = await getDb();
  const [row] = await db
    .select({ email: invitation.email, role: invitation.role, expiresAt: invitation.expiresAt, acceptedAt: invitation.acceptedAt, workspaceName: workspace.name })
    .from(invitation)
    .innerJoin(workspace, eq(workspace.id, invitation.workspaceId))
    .where(eq(invitation.tokenHash, hash(token)))
    .limit(1);
  if (!row) return null;
  return { workspaceName: row.workspaceName, email: row.email, role: row.role, valid: !row.acceptedAt && row.expiresAt.getTime() > now };
}

/** Joins the workspace (never lowering a role the user already has) and marks the invitation used. */
async function join(inv: typeof invitation.$inferSelect, userId: string): Promise<void> {
  const existing = await membership(userId, inv.workspaceId);
  if (!existing || !roleAtLeast(existing.role, inv.role)) await addMember(inv.workspaceId, userId, inv.role);
  const db = await getDb();
  await db.update(invitation).set({ acceptedAt: new Date(), acceptedBy: userId }).where(and(eq(invitation.id, inv.id), isNull(invitation.acceptedAt)));
}

export type AcceptResult = { ok: true; workspaceId: string } | { ok: false; code: 'NOT_FOUND' | 'EXPIRED' | 'USED' | 'WRONG_EMAIL'; message: string };
export async function acceptInvitation(token: string, signedIn: { id: string; email: string }, now = Date.now()): Promise<AcceptResult> {
  const db = await getDb();
  const [inv] = await db.select().from(invitation).where(eq(invitation.tokenHash, hash(token))).limit(1);
  if (!inv) return { ok: false, code: 'NOT_FOUND', message: 'This invitation link is not valid.' };
  if (inv.acceptedAt) return { ok: false, code: 'USED', message: 'This invitation was already used.' };
  if (inv.expiresAt.getTime() <= now) return { ok: false, code: 'EXPIRED', message: 'This invitation has expired. Ask for a new one.' };
  if (inv.email !== normalizeEmail(signedIn.email)) return { ok: false, code: 'WRONG_EMAIL', message: `This invitation is for ${inv.email}. Sign in with that address.` };
  await join(inv, signedIn.id);
  return { ok: true, workspaceId: inv.workspaceId };
}

/** After sign-up: join every workspace that has a pending invitation for this email. */
export async function acceptPendingFor(userId: string, email: string): Promise<void> {
  for (const inv of await pendingFor(email)) await join(inv, userId);
}
