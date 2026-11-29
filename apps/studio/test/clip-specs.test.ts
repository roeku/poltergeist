/** Clip_Spec revisions (task 33.4): edits, stale revisions, undo, who may do what, and the render job built from a spec. */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
const jobSteps = vi.hoisted(() => ({ started: [] as { tool: string; args: Record<string, unknown>; server: string }[], prepared: null as unknown }));
vi.mock('../agent/lib/job-steps.ts', () => ({
  startJobStep: async (_s: unknown, tool: string, args: Record<string, unknown>, _sig: unknown, server = 'media') => {
    jobSteps.started.push({ tool, args, server });
    return { ok: true, job: { job_id: 'job_' + '1'.repeat(16), kind: 'render', state: 'done', pct: 1, stage: null, result: { type: 'clip', clip_id: 'clip_x' }, error: null } };
  },
  pollJobStep: async () => ({ ok: false, error: { code: 'X', message: 'x' } }),
  brandStep: async () => ({ ok: true, brand: null }),
  prepareSpecRenderStep: async () => jobSteps.prepared,
}));
vi.mock('eve/workflow', () => ({ sleep: async () => undefined }));
process.env.POLTERGEIST_PG = 'memory';
process.env.BETTER_AUTH_URL = 'http://127.0.0.1:3000';
const SECRET = 'test-secret-0123456789abcdef0123456789abcdef';
const { auth } = await import('../src/lib/auth.ts');
const { getDb, resetDbForTests } = await import('../src/lib/db/client.ts');
const { getViewer } = await import('../src/lib/viewer.ts');
const ws = await import('../src/lib/workspaces.ts');
const cs = await import('../src/lib/clip-specs.ts');
const specRoute = await import('../src/app/api/clips/[id]/spec/route.ts');
const undoRoute = await import('../src/app/api/clips/[id]/spec/undo/route.ts');
const internal = await import('../src/app/api/internal/clip-spec/route.ts');
const { fastArgs, hyperframesArgs, positionOf } = await import('../agent/lib/spec-render.ts');
beforeAll(async () => {
  await getDb();
});
afterEach(() => vi.unstubAllEnvs());
afterAll(async () => resetDbForTests());
let ip = 0;
async function user(email: string) {
  vi.stubEnv('BETTER_AUTH_SECRET', SECRET);
  vi.stubEnv('DATABASE_URL', 'postgres://unused.example/db');
  vi.stubEnv('POLTERGEIST_SIGNUP', 'open');
  const res = await auth.handler(new Request('http://127.0.0.1:3000/api/auth/sign-up/email', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:3000', 'x-forwarded-for': `10.9.0.${++ip}` }, body: JSON.stringify({ email, password: 'a-long-enough-password', name: email.split('@')[0] }) }));
  const cookie = (res.headers.get('set-cookie') ?? '').split(';')[0]!;
  return { cookie, id: (await getViewer(new Headers({ cookie })))!.id };
}
const req = (path: string, method: string, cookie: string, workspace: string, body?: unknown) =>
  new Request(`http://127.0.0.1:3000${path}`, { method, headers: { host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000', 'x-poltergeist': '1', 'content-type': 'application/json', cookie: `${cookie}; ${ws.WORKSPACE_COOKIE}=${workspace}` }, body: body === undefined ? undefined : JSON.stringify(body) });
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const input = { source: { videoId: 'a'.repeat(16), durationS: 120, width: 1920, height: 1080 }, range: { startS: 10, endS: 30 }, words: Array.from({ length: 20 }, (_, i) => ({ text: `w${i}`, start: 10 + i, end: 10.8 + i })) };
async function setup() {
  const owner = await user(`spec-owner-${++ip}@example.com`);
  const viewer = await user(`spec-viewer-${ip}@example.com`);
  const team = await ws.createWorkspace('Specs', owner.id);
  await ws.addMember(team.id, viewer.id, 'viewer');
  return { owner, viewer, team };
}
describe('revisions', () => {
  it('start at revision 1, apply ops as new revisions, and refuse a stale base_rev without changing anything', async () => {
    const { owner, team } = await setup();
    const made = await cs.createSpec(team.id, owner.id, input, 'agent');
    expect(made).toMatchObject({ ok: true, spec: { rev: 1 } });
    const id = made.ok ? made.spec.clipId : '';
    const e1 = await cs.editSpec(team.id, owner.id, id, 1, [{ op: 'set_range', startS: 12, endS: 28 }], 'user');
    expect(e1).toMatchObject({ ok: true, spec: { rev: 2, range: { startS: 12, endS: 28 } } });
    const stale = await cs.editSpec(team.id, owner.id, id, 1, [{ op: 'set_title', title: 'Late' }], 'agent');
    expect(stale).toMatchObject({ ok: false, code: 'CONFLICT', currentRev: 2 });
    expect((await cs.getSpec(team.id, id)).ok && (await cs.getSpec(team.id, id) as { spec: { title?: string } }).spec.title).toBeFalsy();
    const bad = await cs.editSpec(team.id, owner.id, id, 2, [{ op: 'set_range', startS: 0, endS: 500 }], 'agent');
    expect(bad).toMatchObject({ ok: false, code: 'INVALID_INPUT' });
    const unknown = await cs.editSpec(team.id, owner.id, id, 2, [{ op: 'run_shell' }], 'agent');
    expect(unknown).toMatchObject({ ok: false, code: 'INVALID_INPUT' });
    const final = await cs.getSpec(team.id, id);
    expect(final.ok && final.revisions.map((r) => [r.rev, r.author, r.parentRev])).toEqual([[1, 'agent', null], [2, 'user', 1]]);
  });
  it('undo makes a new revision with the earlier content, step by step, and cannot undo the first revision', async () => {
    const { owner, team } = await setup();
    const made = await cs.createSpec(team.id, owner.id, input, 'agent');
    const id = made.ok ? made.spec.clipId : '';
    await cs.editSpec(team.id, owner.id, id, 1, [{ op: 'set_title', title: 'One' }], 'user');
    await cs.editSpec(team.id, owner.id, id, 2, [{ op: 'set_title', title: 'Two' }], 'user');
    const u1 = await cs.undoSpec(team.id, owner.id, id, 3, 'user');
    expect(u1).toMatchObject({ ok: true, spec: { rev: 4, title: 'One' } });
    const u2 = await cs.undoSpec(team.id, owner.id, id, 4, 'user');
    expect(u2).toMatchObject({ ok: true, spec: { rev: 5 } });
    expect(u2.ok && u2.spec.title).toBeUndefined();
    expect(await cs.undoSpec(team.id, owner.id, id, 5, 'user')).toMatchObject({ ok: false, code: 'INVALID_INPUT' });
    expect(await cs.undoSpec(team.id, owner.id, id, 2, 'user')).toMatchObject({ ok: false, code: 'CONFLICT' });
    // history keeps every revision
    const all = await cs.getSpec(team.id, id);
    expect(all.ok && all.revisions.length).toBe(5);
    const old = await cs.getSpec(team.id, id, 2);
    expect(old).toMatchObject({ ok: true, spec: { title: 'One' } });
  });
  it('two edits at the same revision: one wins, the other is told to read again', async () => {
    const { owner, team } = await setup();
    const id = (await cs.createSpec(team.id, owner.id, input, 'agent') as { spec: { clipId: string } }).spec.clipId;
    const [a, b] = await Promise.all([cs.editSpec(team.id, owner.id, id, 1, [{ op: 'set_title', title: 'A' }], 'user'), cs.editSpec(team.id, owner.id, id, 1, [{ op: 'set_title', title: 'B' }], 'agent')]);
    expect([a.ok, b.ok].sort()).toEqual([false, true]);
    expect([a, b].find((r) => !r.ok)).toMatchObject({ code: 'CONFLICT' });
  });
});
describe('routes', () => {
  it('let members read, editors edit, and keep workspaces apart', async () => {
    const { owner, viewer, team } = await setup();
    const other = await setup();
    const id = (await cs.createSpec(team.id, owner.id, input, 'agent') as { spec: { clipId: string } }).spec.clipId;
    const get = (u: { cookie: string }, w: string) => specRoute.GET(req(`/api/clips/${id}/spec`, 'GET', u.cookie, w), params(id));
    expect((await get(viewer, team.id)).status).toBe(200);
    expect((await get(other.owner, other.team.id)).status).toBe(404); // another workspace cannot see it
    const patch = (u: { cookie: string }, w: string, body: unknown) => specRoute.PATCH(req(`/api/clips/${id}/spec`, 'PATCH', u.cookie, w, body), params(id));
    expect((await patch(viewer, team.id, { base_rev: 1, ops: [{ op: 'set_title', title: 'x' }] })).status).toBe(403);
    expect((await patch(other.owner, other.team.id, { base_rev: 1, ops: [{ op: 'set_title', title: 'x' }] })).status).toBe(404);
    const ok = await patch(owner, team.id, { base_rev: 1, ops: [{ op: 'set_range', startS: 11, endS: 29 }] });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { spec: { rev: number } }).spec.rev).toBe(2);
    const stale = await patch(owner, team.id, { base_rev: 1, ops: [{ op: 'set_title', title: 'x' }] });
    expect(stale.status).toBe(409);
    expect(((await stale.json()) as { error: { currentRev: number } }).error.currentRev).toBe(2);
    const bad = await patch(owner, team.id, { base_rev: 2, ops: [{ op: 'set_caption_style', style: { bottomPx: 100 } }] });
    expect(bad.status).toBe(400);
    expect(JSON.stringify(await bad.json())).toContain('style.bottomPx');
    for (const body of [{}, { base_rev: 0, ops: [] }, { base_rev: 2, ops: [{ op: 'set_title', title: 'x' }], extra: 1 }, { base_rev: 2, ops: 'drop table' }]) expect((await patch(owner, team.id, body)).status, JSON.stringify(body)).toBe(400);
    const undo = await undoRoute.POST(req(`/api/clips/${id}/spec/undo`, 'POST', owner.cookie, team.id, { base_rev: 2 }), params(id));
    expect(undo.status).toBe(200);
    expect(((await undo.json()) as { spec: { rev: number; range: { startS: number } } }).spec).toMatchObject({ rev: 3, range: { startS: 10 } });
    expect((await undoRoute.POST(req(`/api/clips/${id}/spec/undo`, 'POST', viewer.cookie, team.id, { base_rev: 3 }), params(id))).status).toBe(403);
    expect((await specRoute.GET(req('/api/clips/nope/spec', 'GET', owner.cookie, team.id), params('nope'))).status).toBe(404);
  });
  it('the agent route needs the internal token, an editor role and a member of the workspace, and never takes identity from the body', async () => {
    const { owner, viewer, team } = await setup();
    const outsider = await user(`spec-out-${++ip}@example.com`);
    vi.stubEnv('POLTERGEIST_INTERNAL_TOKEN', 'i'.repeat(40));
    const call = (userId: string, workspace: string, body: unknown, token = 'i'.repeat(40)) =>
      internal.POST(new Request('http://127.0.0.1:3000/api/internal/clip-spec', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'x-poltergeist-user': userId, 'x-poltergeist-workspace': workspace, 'content-type': 'application/json' }, body: JSON.stringify(body) }));
    const id = (await cs.createSpec(team.id, owner.id, input, 'agent') as { spec: { clipId: string } }).spec.clipId;
    expect((await call(owner.id, team.id, { action: 'get', clip_id: id }, 'wrong'.padEnd(40, 'x'))).status).toBe(401);
    expect((await call(outsider.id, team.id, { action: 'get', clip_id: id })).status).toBe(403);
    expect((await call(viewer.id, team.id, { action: 'get', clip_id: id })).status).toBe(403); // viewers cannot drive edits
    const got = await call(owner.id, team.id, { action: 'get', clip_id: id });
    expect(got.status).toBe(200);
    expect(((await got.json()) as { current_rev: number }).current_rev).toBe(1);
    const edit = await call(owner.id, team.id, { action: 'edit', clip_id: id, base_rev: 1, ops: [{ op: 'set_title', title: 'From the agent' }] });
    expect(edit.status).toBe(200);
    expect((await call(owner.id, team.id, { action: 'edit', clip_id: id, base_rev: 1, ops: [{ op: 'set_title', title: 'again' }] })).status).toBe(409);
    expect((await call(owner.id, team.id, { action: 'edit', clip_id: id, base_rev: 2, ops: [{ op: 'set_range', startS: 5, endS: 4 }] })).status).toBe(400);
    expect((await call(owner.id, team.id, { action: 'edit', clip_id: id, base_rev: 2, ops: [{ op: 'set_title', title: 'x' }], workspace: 'other', user: 'x' })).status).toBe(400); // extra fields refused
    // another workspace's clip is not there for this one
    const other = await setup();
    expect((await call(other.owner.id, other.team.id, { action: 'get', clip_id: id })).status).toBe(404);
    const history = await cs.getSpec(team.id, id);
    expect(history.ok && history.revisions.map((r) => r.author)).toEqual(['agent', 'agent']);
  });
});
describe('render arguments from a spec', () => {
  it('maps the range, crop, edited caption words and basic style for the fast render, and says what it leaves out', async () => {
    const { newClipSpec, applyOps } = await import('@poltergeist/clip-spec');
    const r = newClipSpec({ clipId: 'cs_' + '4'.repeat(16), source: input.source, range: input.range, words: input.words, mode: 'face', keyframes: [{ t: 10, x: 0.1, y: 0, w: 0.3164, h: 1 }, { t: 20, x: 0.5, y: 0, w: 0.3164, h: 1 }] });
    if (!r.ok) throw new Error('spec');
    const e = applyOps(r.spec, [{ op: 'set_word_override', wordId: 'w1', override: { text: 'EDITED', color: '#ff0000' } }, { op: 'set_caption_style', style: { fontSizePx: 90, highlightColor: '#00ff00', bottomPx: 1000, uppercase: true } }, { op: 'set_title', title: 'T' }, { op: 'set_overlay', index: 0, overlay: { kind: 'title', text: 'Hi', startS: 0, endS: 2 } }]);
    if (!e.ok) throw new Error(JSON.stringify(e.problems));
    const f = fastArgs(e.spec);
    expect(f.args).toMatchObject({ video_id: input.source.videoId, start_s: 10, end_s: 30, reframe: 'face', captions: true, title: 'T', caption_style: { font_size: 90, position: 'middle', highlight_color: '#00FF00' } });
    expect((f.args.caption_words as { w: string }[])[1]!.w).toBe('EDITED');
    expect(f.args.reframe_keyframes).toHaveLength(2);
    expect(f.notes.join(' ')).toMatch(/overlays/);
    expect(f.notes.join(' ')).toMatch(/Per-word colours/);
    expect(f.notes.join(' ')).toMatch(/Upper-case/);
    expect(positionOf(760)).toBe('bottom');
    expect(positionOf(1600)).toBe('top');
    const off = applyOps(r.spec, [{ op: 'set_captions_enabled', enabled: false }]);
    if (!off.ok) throw new Error('off');
    expect(fastArgs(off.spec).args).toMatchObject({ captions: false });
    expect(fastArgs(off.spec).args).not.toHaveProperty('caption_words');
    expect(hyperframesArgs(r.spec, 'proxy_' + 'a'.repeat(16), 'draft', 'Georgia')).toMatchObject({ proxy_id: 'proxy_' + 'a'.repeat(16), quality: 'draft', caption_font: 'Georgia' });
  });
  const ctx = (channel: string | null) => ({ toolName: 'render_clip_spec', abortSignal: new AbortController().signal, session: { auth: { current: { principalId: 'u1', principalType: 'user', attributes: { workspaceId: 'ws_1', ...(channel ? { channelId: channel } : {}) } }, initiator: null } } });
  async function run(input: Record<string, unknown>) {
    const { runMediaJob } = await import('../agent/lib/job-workflow.ts');
    jobSteps.started.length = 0;
    const gen = runMediaJob(input, ctx(null) as never);
    let last: unknown;
    for (;;) {
      const n = await gen.next();
      if (n.done) {
        last = n.value;
        break;
      }
    }
    return last;
  }
  it('starts the job on the server the prepared render names, and reports a refusal as an error', async () => {
    jobSteps.prepared = { ok: true, server: 'render', args: { spec: {}, proxy_id: 'p', quality: 'draft' }, notes: [] };
    expect(await run({ clip_id: 'cs_' + '1'.repeat(16), quality: 'draft', brand: 'channel' })).toMatchObject({ type: 'clip' });
    expect(jobSteps.started[0]).toMatchObject({ tool: 'start_render', server: 'render' });
    jobSteps.prepared = { ok: true, server: 'media', args: { video_id: 'a'.repeat(16) }, notes: [] };
    await run({ clip_id: 'cs_' + '1'.repeat(16), quality: 'fast', brand: 'channel' });
    expect(jobSteps.started[0]).toMatchObject({ tool: 'start_render', server: 'media' });
    jobSteps.prepared = { ok: false, error: { code: 'NOT_FOUND', message: 'Unknown clip spec.' } };
    expect(await run({ clip_id: 'cs_' + '1'.repeat(16), quality: 'fast', brand: 'channel' })).toMatchObject({ type: 'error', error: { code: 'NOT_FOUND' } });
    expect(jobSteps.started).toHaveLength(0);
  });
});
