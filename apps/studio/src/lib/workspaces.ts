/**
 * Workspaces (design 15.1, Req 28.1, 28.2). Every user has a personal workspace with the user's own id, so data made before
 * workspaces existed belongs to it without rewriting ids. Team workspaces get a random id.
 */
import { randomUUID } from 'node:crypto';
import { and, asc, count, desc, eq, isNotNull } from 'drizzle-orm';
import { getDb } from './db/client.ts';
import { invitation, ROLES, user, workspace, workspaceMember, type Role } from './db/schema.ts';

export type { Role };
export const LOCAL_USER_ID = 'local';
/** The cookie that remembers which workspace the browser is in. It names a workspace; membership is checked on every request. */
export const WORKSPACE_COOKIE = 'poltergeist_ws';
export const WORKSPACE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export interface WorkspaceRef {
  id: string;
  name: string;
  personal: boolean;
  role: Role;
}

const RANK: Record<Role, number> = Object.fromEntries(ROLES.map((r, i) => [r, i])) as Record<Role, number>;
/** Roles are ordered viewer < editor < publisher < owner. */
export const roleAtLeast = (role: Role, min: Role): boolean => RANK[role] >= RANK[min];
export const isRole = (v: unknown): v is Role => typeof v === 'string' && (ROLES as readonly string[]).includes(v);

/** Creates the user's personal workspace and owner membership if they are missing. Safe to call repeatedly. */
export async function ensurePersonalWorkspace(userId: string): Promise<void> {
  const db = await getDb();
  await db.insert(workspace).values({ id: userId, name: 'Personal', personal: true, createdBy: userId }).onConflictDoNothing();
  await db.insert(workspaceMember).values({ workspaceId: userId, userId, role: 'owner' }).onConflictDoNothing();
}

/** Local development without sign-in runs as one user, created on first use with its personal workspace. */
export async function ensureLocalUser(userId: string): Promise<void> {
  if (userId !== LOCAL_USER_ID) return;
  const db = await getDb();
  await db.insert(user).values({ id: LOCAL_USER_ID, name: 'You', email: 'local@poltergeist.invalid', emailVerified: true }).onConflictDoNothing();
  await ensurePersonalWorkspace(LOCAL_USER_ID);
}

/** The user's role in a workspace, with its name, or null when they are not a member. */
export async function membership(userId: string, workspaceId: string): Promise<WorkspaceRef | null> {
  if (!WORKSPACE_ID_RE.test(workspaceId)) return null;
  const db = await getDb();
  const rows = await db
    .select({ id: workspace.id, name: workspace.name, personal: workspace.personal, role: workspaceMember.role })
    .from(workspaceMember)
    .innerJoin(workspace, eq(workspace.id, workspaceMember.workspaceId))
    .where(and(eq(workspaceMember.userId, userId), eq(workspaceMember.workspaceId, workspaceId)))
    .limit(1);
  return rows[0] ?? null;
}

/** Every workspace the user belongs to: personal first, then by name. */
export async function listWorkspaces(userId: string): Promise<WorkspaceRef[]> {
  const db = await getDb();
  const rows = await db
    .select({ id: workspace.id, name: workspace.name, personal: workspace.personal, role: workspaceMember.role })
    .from(workspaceMember)
    .innerJoin(workspace, eq(workspace.id, workspaceMember.workspaceId))
    .where(eq(workspaceMember.userId, userId))
    .orderBy(asc(workspace.name));
  return [...rows.filter((r) => r.personal), ...rows.filter((r) => !r.personal)];
}

/**
 * The workspace a request acts in: the one the cookie names if the user is a member, otherwise their personal workspace
 * (created if missing). Never trusts the cookie beyond choosing among the user's own memberships.
 */
export async function currentWorkspace(userId: string, cookieValue: string | undefined): Promise<WorkspaceRef> {
  if (cookieValue) {
    const m = await membership(userId, cookieValue);
    if (m) return m;
  }
  // No choice made yet: a person who joined by invitation lands in the workspace that invited them, not in an empty Personal one.
  // Choosing a workspace sets the cookie, which takes over from here.
  const invited = await invitedWorkspace(userId);
  if (invited) return invited;
  let personal = await membership(userId, userId);
  if (!personal) {
    await ensurePersonalWorkspace(userId);
    personal = await membership(userId, userId);
  }
  return personal!;
}

/** The workspace of the user's latest accepted invitation, if they are still a member of it. */
export async function invitedWorkspace(userId: string): Promise<WorkspaceRef | null> {
  const db = await getDb();
  const rows = await db
    .select({ workspaceId: invitation.workspaceId })
    .from(invitation)
    .where(and(eq(invitation.acceptedBy, userId), isNotNull(invitation.acceptedAt)))
    .orderBy(desc(invitation.acceptedAt))
    .limit(5);
  for (const r of rows) {
    const m = await membership(userId, r.workspaceId);
    if (m && !m.personal) return m;
  }
  return null;
}
export async function createWorkspace(name: string, ownerId: string): Promise<WorkspaceRef> {
  const db = await getDb();
  const id = `ws_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
  await db.insert(workspace).values({ id, name, personal: false, createdBy: ownerId });
  await db.insert(workspaceMember).values({ workspaceId: id, userId: ownerId, role: 'owner' });
  return { id, name, personal: false, role: 'owner' };
}

export interface MemberRow {
  userId: string;
  name: string;
  email: string;
  role: Role;
  since: number;
}
export async function listMembers(workspaceId: string): Promise<MemberRow[]> {
  const db = await getDb();
  const rows = await db
    .select({ userId: user.id, name: user.name, email: user.email, role: workspaceMember.role, since: workspaceMember.createdAt })
    .from(workspaceMember)
    .innerJoin(user, eq(user.id, workspaceMember.userId))
    .where(eq(workspaceMember.workspaceId, workspaceId))
    .orderBy(asc(user.name));
  return rows.map((r) => ({ ...r, since: r.since.getTime() }));
}

async function ownerCount(workspaceId: string): Promise<number> {
  const db = await getDb();
  const [row] = await db.select({ n: count() }).from(workspaceMember).where(and(eq(workspaceMember.workspaceId, workspaceId), eq(workspaceMember.role, 'owner')));
  return Number(row?.n ?? 0);
}

export type MemberChange = { ok: true } | { ok: false; code: 'NOT_FOUND' | 'LAST_OWNER' | 'PERSONAL'; message: string };
/** Changes a member's role. A workspace always keeps at least one owner, and a personal workspace has only its owner. */
export async function setMemberRole(workspaceId: string, userId: string, role: Role): Promise<MemberChange> {
  const m = await membership(userId, workspaceId);
  if (!m) return { ok: false, code: 'NOT_FOUND', message: 'That person is not a member of this workspace.' };
  if (m.personal) return { ok: false, code: 'PERSONAL', message: 'A personal workspace has only its owner.' };
  if (m.role === 'owner' && role !== 'owner' && (await ownerCount(workspaceId)) <= 1) return { ok: false, code: 'LAST_OWNER', message: 'A workspace needs at least one owner. Make someone else an owner first.' };
  const db = await getDb();
  await db.update(workspaceMember).set({ role }).where(and(eq(workspaceMember.workspaceId, workspaceId), eq(workspaceMember.userId, userId)));
  return { ok: true };
}
export async function removeMember(workspaceId: string, userId: string): Promise<MemberChange> {
  const m = await membership(userId, workspaceId);
  if (!m) return { ok: false, code: 'NOT_FOUND', message: 'That person is not a member of this workspace.' };
  if (m.personal) return { ok: false, code: 'PERSONAL', message: 'A personal workspace cannot lose its owner.' };
  if (m.role === 'owner' && (await ownerCount(workspaceId)) <= 1) return { ok: false, code: 'LAST_OWNER', message: 'A workspace needs at least one owner. Make someone else an owner first.' };
  const db = await getDb();
  await db.delete(workspaceMember).where(and(eq(workspaceMember.workspaceId, workspaceId), eq(workspaceMember.userId, userId)));
  return { ok: true };
}
export async function addMember(workspaceId: string, userId: string, role: Role): Promise<void> {
  const db = await getDb();
  await db.insert(workspaceMember).values({ workspaceId, userId, role }).onConflictDoUpdate({ target: [workspaceMember.workspaceId, workspaceMember.userId], set: { role } });
}
