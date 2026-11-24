/** Migration 0001 moves data made before workspaces into each user's personal workspace (Req 28.1). */
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
const sqlOf = (name: string) => readFileSync(new URL(`../drizzle/${name}.sql`, import.meta.url), 'utf8').split('--> statement-breakpoint').map((x) => x.trim()).filter(Boolean);
async function run(db: PGlite, name: string) {
  for (const stmt of sqlOf(name)) await db.exec(stmt);
}
describe('migration 0001_workspaces', () => {
  it('back-fills a database that already has users, chats and jobs', async () => {
    const db = new PGlite();
    await run(db, '0000_init');
    await db.exec(`insert into "user" (id, name, email, email_verified) values ('u1', 'Ann', 'ann@example.com', true), ('local', 'You', 'local@poltergeist.invalid', true)`);
    await db.exec(`insert into chat (id, user_id, title) values ('c_1', 'u1', 'a'), ('c_2', 'local', 'b')`);
    await db.exec(`insert into jobs (id, user_id, server, kind, state) values ('job_1', 'u1', 'media', 'render', 'done')`);
    await run(db, '0001_workspaces');
    const ws = await db.query<{ id: string; personal: boolean; role: string }>(`select w.id, w.personal, m.role from workspace w join workspace_member m on m.workspace_id = w.id order by w.id`);
    expect(ws.rows).toEqual([
      { id: 'local', personal: true, role: 'owner' },
      { id: 'u1', personal: true, role: 'owner' },
    ]);
    expect((await db.query(`select id, workspace_id from chat order by id`)).rows).toEqual([
      { id: 'c_1', workspace_id: 'u1' },
      { id: 'c_2', workspace_id: 'local' },
    ]);
    expect((await db.query(`select workspace_id from jobs`)).rows).toEqual([{ workspace_id: 'u1' }]);
    await expect(db.exec(`insert into chat (id, user_id, title) values ('c_3', 'u1', 'no workspace')`)).rejects.toThrow(/workspace_id/);
    await db.close();
  });
});
