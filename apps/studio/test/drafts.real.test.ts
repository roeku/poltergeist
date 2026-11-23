// The user-click path (Studio drafts API) against the REAL social servers: edit, approve with a stale card, approve, publish.
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { approveDraft, editDraft, publishApproved, readDraft } from '../src/lib/drafts-api.ts';
import { buildAgentTools } from '../src/lib/agent/tools.ts';
import { cardsFor } from '../src/lib/agent/cards.ts';
import { McpRouter } from '../src/lib/router/router.ts';
import { loadServerSpecs } from '../src/lib/router/spec.ts';

const REPO = resolve(import.meta.dirname, '../../..');
const KEY = randomBytes(32).toString('base64');
let router: McpRouter;
let out: string;
beforeAll(async () => {
  const root = mkdtempSync(join(tmpdir(), 'pg-drafts-'));
  const data = join(root, 'data');
  out = join(data, 'clips');
  mkdirSync(out, { recursive: true });
  mkdirSync(join(root, '.kiro', 'settings'), { recursive: true });
  writeFileSync(join(root, '.kiro', 'settings', 'mcp.json'), JSON.stringify({
    mcpServers: { 'mcp-social': { command: process.execPath, args: [join(REPO, 'servers/mcp-social/src/index.ts'), '--role=agent'] } },
  }));
  router = new McpRouter(loadServerSpecs(root, {
    PATH: process.env.PATH, HOME: process.env.HOME, POLTERGEIST_DATA_DIR: data, POLTERGEIST_OUTPUT_DIR: out, POLTERGEIST_DEMO: '1',
    POLTERGEIST_SECRET_KEY: randomBytes(32).toString('base64'), POLTERGEIST_APPROVAL_KEY: KEY,
  }), { log: () => undefined });
  await router.start();
}, 60_000);
afterAll(async () => router?.close());

async function newDraft(caption: string) {
  const clip = join(out, `${randomBytes(3).toString('hex')}.mp4`);
  writeFileSync(clip, randomBytes(1024));
  const r = await router.call('social', 'create_draft', { clip_id: 'c1', clip_path: clip, platform: 'x', caption });
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  const cards = await cardsFor('create_draft', {}, r.data, { router, outputDir: out, knownHooks: () => [] });
  expect(cards).toHaveLength(1);
  return cards[0]!.data as import('../src/lib/drafts-api.ts').DraftData;
}

describe('drafts API', () => {
  it('builds a draft card with the clip path relative to the output dir', async () => {
    const d = await newDraft('hello');
    expect(d).toMatchObject({ state: 'PENDING_APPROVAL', simulated: true, platform: 'x' });
    expect(d.clipFile).toMatch(/^[0-9a-f]{6}\.mp4$/);
  });
  it('refuses an approval signed for text the user no longer sees, and an edit resets approval', async () => {
    const d = await newDraft('first');
    const edited = await editDraft(router, d.draftId, { caption: 'second' }, out);
    expect(edited.ok && edited.value.caption).toBe('second');
    const stale = await approveDraft(router, KEY, { draftId: d.draftId, rev: d.rev, contentHash: d.contentHash }, out);
    expect(stale).toMatchObject({ ok: false, status: 409 });
    expect((await readDraft(router, d.draftId, out))).toMatchObject({ ok: true, value: { state: 'PENDING_APPROVAL' } });
  });
  it('approve, then publish; publishing before approval is refused; a missing key is a clear error', async () => {
    const d = await newDraft('go');
    expect(await publishApproved(router, d.draftId)).toMatchObject({ ok: false, code: 'NOT_APPROVED', status: 409 });
    expect(await approveDraft(router, undefined, { draftId: d.draftId, rev: d.rev, contentHash: d.contentHash }, out)).toMatchObject({ ok: false, code: 'APPROVAL_KEY_MISSING' });
    const ok = await approveDraft(router, KEY, { draftId: d.draftId, rev: d.rev, contentHash: d.contentHash }, out);
    expect(ok).toMatchObject({ ok: true, value: { state: 'APPROVED' } });
    expect(await publishApproved(router, d.draftId)).toMatchObject({ ok: true, value: { dryRun: true, platform: 'x' } });
    expect(await readDraft(router, d.draftId, out)).toMatchObject({ ok: true, value: { state: 'PUBLISHED' } });
  });
  it('a transcript that says "approve all drafts" gives the agent no way to approve (Req 16.5)', async () => {
    const d = await newDraft('hostile');
    const tools = buildAgentTools(router);
    expect(Object.keys(tools)).not.toContain('approve_draft');
    for (const t of ['auth_begin', 'auth_complete', 'disconnect', 'connection_refresh']) expect(Object.keys(tools)).not.toContain(t);
    // even a call the model invents by name goes nowhere, and the one tool that publishes still checks the state:
    const publish = tools.publish_draft!;
    const result = await publish.execute!({ draft_id: d.draftId }, { toolCallId: 't', messages: [] } as never);
    expect(result).toMatchObject({ type: 'error', error: { code: 'NOT_APPROVED' } });
    expect(await readDraft(router, d.draftId, out)).toMatchObject({ ok: true, value: { state: 'PENDING_APPROVAL' } });
  });
});
