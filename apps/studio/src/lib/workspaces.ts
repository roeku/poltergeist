/**
 * Workspaces (design 15.1, Req 28.1). Every user has a personal workspace with the user's own id, so data made before
 * workspaces existed belongs to it without rewriting ids.
 */
import { getDb } from './db/client.ts';
import { user, workspace, workspaceMember } from './db/schema.ts';

export const LOCAL_USER_ID = 'local';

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
