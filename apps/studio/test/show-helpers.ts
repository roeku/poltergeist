/** Shared setup for the show-tool tests: two workspaces with members of every role, and the internal route called the way the agent calls it. */
import { randomBytes } from 'node:crypto';
import { expect } from 'vitest';
export const INTERNAL_TOKEN = randomBytes(24).toString('hex');
process.env.POLTERGEIST_PG = 'memory';
process.env.POLTERGEIST_INTERNAL_TOKEN = INTERNAL_TOKEN;
const { getDb } = await import('../src/lib/db/client.ts');
const schema = await import('../src/lib/db/schema.ts');
export const WS_A = 'wsA';
export const WS_B = 'wsB';
export const USERS = { viewer: 'u-viewer', editor: 'u-editor', publisher: 'u-publisher', owner: 'u-owner', outsider: 'u-outsider' } as const;
export async function seedWorkspaces(): Promise<void> {
  const db = await getDb();
  await db.insert(schema.user).values(Object.values(USERS).map((id) => ({ id, name: id, email: `${id}@x.test` }))).onConflictDoNothing();
  await db.insert(schema.workspace).values([{ id: WS_A, name: 'A' }, { id: WS_B, name: 'B' }]).onConflictDoNothing();
  await db
    .insert(schema.workspaceMember)
    .values([
      { workspaceId: WS_A, userId: USERS.viewer, role: 'viewer' },
      { workspaceId: WS_A, userId: USERS.editor, role: 'editor' },
      { workspaceId: WS_A, userId: USERS.publisher, role: 'publisher' },
      { workspaceId: WS_A, userId: USERS.owner, role: 'owner' },
      { workspaceId: WS_B, userId: USERS.outsider, role: 'owner' },
    ])
    .onConflictDoNothing();
}
/** A request as the agent's tool sends it: bearer token, and the workspace and user the turn runs as. */
export function internalRequest(path: string, who: { user: string; workspace: string; channel?: string }, auth = true): Request {
  return new Request(`http://127.0.0.1:3000${path}`, {
    headers: {
      host: '127.0.0.1:3000',
      'x-poltergeist-user': who.user,
      'x-poltergeist-workspace': who.workspace,
      ...(who.channel ? { 'x-poltergeist-channel': who.channel } : {}),
      ...(auth ? { authorization: `Bearer ${INTERNAL_TOKEN}` } : {}),
    },
  });
}
/** Nothing that looks like a credential may appear anywhere in what a show tool returns. */
export function expectNoSecrets(value: unknown): void {
  const text = JSON.stringify(value);
  for (const bad of [/client_?secret/i, /access_?token/i, /refresh_?token/i, /authorization/i, /bearer\s/i, /redirect_?uri/i, /client_?id_?hint/i, /api[_-]?key/i, /"token"/i, /secret/i]) {
    expect(text, String(bad)).not.toMatch(bad);
  }
}
