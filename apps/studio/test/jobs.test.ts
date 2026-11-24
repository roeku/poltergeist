/**
 * The Studio side of jobs (Req 26): signatures that match the server host's, the signed callback route, the agent's
 * internal record route, and per-user reads.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

process.env.POLTERGEIST_PG = 'memory';

const { getDb, resetDbForTests } = await import('../src/lib/db/client.ts');
const { user } = await import('../src/lib/db/schema.ts');
const { ensurePersonalWorkspace } = await import('../src/lib/workspaces.ts');
const { signJobBody, verifyJobSignature } = await import('../src/lib/jobs/sign.ts');
const { jobForWorkspace } = await import('../src/lib/jobs/store.ts');
const callback = await import('../src/app/api/jobs/callback/route.ts');
const internalJobs = await import('../src/app/api/internal/jobs/route.ts');

const KEY = 'k'.repeat(40);
const TOKEN = 't'.repeat(48);
const JOB = 'job_0123456789abcdef';

beforeAll(async () => {
  const db = await getDb();
  await db.insert(user).values([
    { id: 'alice', name: 'a', email: 'a@example.com', emailVerified: true },
    { id: 'bob', name: 'b', email: 'b@example.com', emailVerified: true },
  ]);
  for (const id of ['alice', 'bob']) await ensurePersonalWorkspace(id);
});
afterEach(() => vi.unstubAllEnvs());
afterAll(async () => resetDbForTests());

describe('signatures', () => {
  it('match the server host (value computed by mcp_media.jobs.sign)', () => {
    expect(signJobBody(KEY, JOB, '{"a":1}')).toBe('sha256=45ae5917e7b4b9af5096afc3d823d70ac8b2bb022a88d668a28d707b69bd6e46');
  });
  it('depend on the job id and the exact body', () => {
    const s = signJobBody(KEY, JOB, '{"a":1}');
    expect(verifyJobSignature(KEY, JOB, '{"a":1}', s)).toBe(true);
    expect(verifyJobSignature(KEY, 'job_ffffffffffffffff', '{"a":1}', s)).toBe(false);
    expect(verifyJobSignature(KEY, JOB, '{"a":2}', s)).toBe(false);
    expect(verifyJobSignature('x'.repeat(40), JOB, '{"a":1}', s)).toBe(false);
  });
});

const record = (userId: string, body: unknown) =>
  internalJobs.POST(new Request('http://127.0.0.1:3000/api/internal/jobs', { method: 'POST', headers: { host: '127.0.0.1:3000', authorization: `Bearer ${TOKEN}`, 'x-poltergeist-user': userId, 'content-type': 'application/json' }, body: JSON.stringify(body) }));

function update(seq: number, over: Record<string, unknown> = {}) {
  return { type: 'job', job_id: JOB, event: 'progress', state: 'running', pct: 0.4, stage: 'transcribing (12s)', result: null, error: null, seq, created_at: 1, updated_at: 2, kind: 'transcription', sent_at: 3, ...over };
}

const post = (body: unknown, headers: Record<string, string> = {}) => {
  const raw = JSON.stringify(body);
  return callback.POST(new Request('http://127.0.0.1:3000/api/jobs/callback', { method: 'POST', headers: { 'content-type': 'application/json', 'x-poltergeist-job': JOB, 'x-poltergeist-signature': signJobBody(KEY, JOB, raw), ...headers }, body: raw }));
};

describe('job records and callbacks', () => {
  it('records a job for the agent, only with the internal token', async () => {
    vi.stubEnv('POLTERGEIST_INTERNAL_TOKEN', TOKEN);
    expect((await record('alice', { id: JOB, server: 'media', kind: 'transcription' })).status).toBe(204);
    const noToken = await internalJobs.POST(new Request('http://127.0.0.1:3000/api/internal/jobs', { method: 'POST', headers: { host: '127.0.0.1:3000', 'x-poltergeist-user': 'alice' }, body: '{}' }));
    expect(noToken.status).toBe(401);
    expect((await record('alice', { id: 'job_nothex', server: 'media', kind: 'x' })).status).toBe(400);
    expect((await jobForWorkspace('alice', JOB))?.state).toBe('queued');
    expect(await jobForWorkspace('bob', JOB)).toBeNull();
  });

  it('refuses unsigned, wrongly signed and mismatched updates', async () => {
    vi.stubEnv('POLTERGEIST_CALLBACK_KEY', KEY);
    expect((await post(update(1), { 'x-poltergeist-signature': '' })).status).toBe(401);
    expect((await post(update(1), { 'x-poltergeist-signature': 'sha256=' + '0'.repeat(64) })).status).toBe(401);
    const other = 'job_ffffffffffffffff';
    const raw = JSON.stringify(update(1, { job_id: other }));
    const res = await callback.POST(new Request('http://x/api/jobs/callback', { method: 'POST', headers: { 'x-poltergeist-job': JOB, 'x-poltergeist-signature': signJobBody(KEY, JOB, raw) }, body: raw }));
    expect(res.status).toBe(400);
    expect((await jobForWorkspace('alice', JOB))?.state).toBe('queued');
  });

  it('applies signed updates in order and ignores old or repeated ones', async () => {
    vi.stubEnv('POLTERGEIST_CALLBACK_KEY', KEY);
    expect((await post(update(2))).status).toBe(204);
    expect(await jobForWorkspace('alice', JOB)).toMatchObject({ state: 'running', pct: 0.4, lastSeq: 2 });
    expect((await post(update(1, { pct: 0.1 }))).status).toBe(204); // late delivery of an older update
    expect((await jobForWorkspace('alice', JOB))?.pct).toBe(0.4);
    expect((await post(update(3, { event: 'done', state: 'done', pct: 1, result: { type: 'transcript', transcript_id: 'tr_0123456789abcdef' } }))).status).toBe(204);
    expect(await jobForWorkspace('alice', JOB)).toMatchObject({ state: 'done', pct: 1, result: { transcript_id: 'tr_0123456789abcdef' } });
  });

  it('answers 404 for a job the Studio never recorded, and 503 without a key', async () => {
    vi.stubEnv('POLTERGEIST_CALLBACK_KEY', KEY);
    const raw = JSON.stringify(update(1, { job_id: 'job_aaaaaaaaaaaaaaaa' }));
    const res = await callback.POST(new Request('http://x/api/jobs/callback', { method: 'POST', headers: { 'x-poltergeist-job': 'job_aaaaaaaaaaaaaaaa', 'x-poltergeist-signature': signJobBody(KEY, 'job_aaaaaaaaaaaaaaaa', raw) }, body: raw }));
    expect(res.status).toBe(404);
    vi.stubEnv('POLTERGEIST_CALLBACK_KEY', '');
    expect((await post(update(9))).status).toBe(503);
  });
});
