/** Brand kit (item 1): owner-only edits, workspace isolation, file checks, what the model sees, and the kit reaching the render job. */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
const steps = vi.hoisted(() => ({ started: [] as Record<string, unknown>[], brand: { ok: true, brand: { caption: { font_size: 80 } } } as { ok: boolean; brand?: unknown } }));
vi.mock('../agent/lib/job-steps.ts', () => ({
  startJobStep: async (_s: unknown, _t: string, args: Record<string, unknown>) => {
    steps.started.push(args);
    return { ok: true, job: { job_id: 'job_' + '1'.repeat(16), kind: 'render', state: 'done', pct: 1, stage: null, result: { type: 'clip' }, error: null } };
  },
  pollJobStep: async () => ({ ok: false, error: { code: 'X', message: 'x' } }),
  brandStep: async () => steps.brand,
}));
vi.mock('eve/workflow', () => ({ sleep: async () => undefined }));
process.env.POLTERGEIST_PG = 'memory';
process.env.BETTER_AUTH_URL = 'http://127.0.0.1:3000';
const SECRET = 'test-secret-0123456789abcdef0123456789abcdef';
const { auth } = await import('../src/lib/auth.ts');
const { getDb, resetDbForTests } = await import('../src/lib/db/client.ts');
const { getViewer } = await import('../src/lib/viewer.ts');
const ws = await import('../src/lib/workspaces.ts');
const { asset } = await import('../src/lib/db/schema.ts');
const brand = await import('../src/lib/brand.ts');
const channelsRoute = await import('../src/app/api/channels/route.ts');
const brandRoute = await import('../src/app/api/channels/[id]/brand/route.ts');
const filesRoute = await import('../src/app/api/channels/[id]/brand/files/route.ts');
const fileRoute = await import('../src/app/api/channels/[id]/brand/files/[fileId]/route.ts');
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
  const res = await auth.handler(
    new Request('http://127.0.0.1:3000/api/auth/sign-up/email', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:3000', 'x-forwarded-for': `10.7.0.${++ip}` },
      body: JSON.stringify({ email, password: 'a-long-enough-password', name: email.split('@')[0] }),
    }),
  );
  const cookie = (res.headers.get('set-cookie') ?? '').split(';')[0]!;
  return { cookie, id: (await getViewer(new Headers({ cookie })))!.id };
}
const headers = (cookie: string, workspace: string, extra: Record<string, string> = {}) => ({ host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000', 'x-poltergeist': '1', cookie: `${cookie}; ${ws.WORKSPACE_COOKIE}=${workspace}`, ...extra });
const json = (path: string, method: string, cookie: string, workspace: string, body?: unknown) =>
  new Request(`http://127.0.0.1:3000${path}`, { method, headers: headers(cookie, workspace, { 'content-type': 'application/json' }), body: body === undefined ? undefined : JSON.stringify(body) });
const params = (id: string, fileId?: string) => ({ params: Promise.resolve({ id, fileId: fileId ?? '' }) });
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 6, 7, 8]);
const TTF = new Uint8Array([0, 1, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8]);
const upload = (cid: string, kind: string, name: string, cookie: string, workspace: string, bytes: Uint8Array) =>
  filesRoute.POST(new Request(`http://127.0.0.1:3000/api/channels/${cid}/brand/files?kind=${kind}&name=${encodeURIComponent(name)}`, { method: 'POST', headers: headers(cookie, workspace), body: bytes as BodyInit }), params(cid));
async function setup() {
  const owner = await user(`brand-owner-${++ip}@example.com`);
  const editor = await user(`brand-editor-${ip}@example.com`);
  const team = await ws.createWorkspace('Brands', owner.id);
  await ws.addMember(team.id, editor.id, 'editor');
  const made = await channelsRoute.POST(json('/api/channels', 'POST', owner.cookie, team.id, { name: 'Case Files' }));
  const { channel } = (await made.json()) as { channel: { id: string } };
  return { owner, editor, team, cid: channel.id };
}
describe('brand kit', () => {
  it('is read by every member and changed only by owners', async () => {
    const { owner, editor, team, cid } = await setup();
    const kit = { caption: { fontSizePx: 90, outline: 'box', textColor: '#ffffff' }, fonts: { caption: { kind: 'builtin', family: 'Georgia' } } };
    expect((await brandRoute.PUT(json(`/api/channels/${cid}/brand`, 'PUT', editor.cookie, team.id, kit), params(cid))).status).toBe(403);
    expect((await upload(cid, 'logo', 'l.png', editor.cookie, team.id, PNG)).status).toBe(403);
    const saved = await brandRoute.PUT(json(`/api/channels/${cid}/brand`, 'PUT', owner.cookie, team.id, kit), params(cid));
    expect(saved.status).toBe(200);
    const seen = (await (await brandRoute.GET(json(`/api/channels/${cid}/brand`, 'GET', editor.cookie, team.id), params(cid))).json()) as { kit: { caption: { fontSizePx: number; outline: string } } };
    expect(seen.kit.caption).toMatchObject({ fontSizePx: 90, outline: 'box' });
  });
  it('refuses unknown fields, unsafe fonts, bad colours and references to files that are not in the channel', async () => {
    const { owner, team, cid } = await setup();
    const put = (b: unknown) => brandRoute.PUT(json(`/api/channels/${cid}/brand`, 'PUT', owner.cookie, team.id, b), params(cid));
    expect((await put({ surprise: 1 })).status).toBe(400);
    expect((await put({ fonts: { caption: { kind: 'builtin', family: 'Arial", evil' } } })).status).toBe(400);
    expect((await put({ caption: { textColor: 'url(javascript:1)' } })).status).toBe(400);
    expect((await put({ logo: { fileId: 'bf_' + '0'.repeat(16) } })).status).toBe(400);
    expect((await put({ intro: { assetId: 'ast_' + '0'.repeat(20) } })).status).toBe(400);
  });
  it('checks uploads by their bytes, not their name', async () => {
    const { owner, team, cid } = await setup();
    expect((await upload(cid, 'logo', 'logo.png', owner.cookie, team.id, new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]))).status).toBe(400);
    expect((await upload(cid, 'font', 'f.ttf', owner.cookie, team.id, PNG)).status).toBe(400);
    expect((await upload(cid, 'logo', 'x.png', owner.cookie, team.id, new Uint8Array(0))).status).toBe(400);
    expect((await upload(cid, 'sound', 'x.png', owner.cookie, team.id, PNG)).status).toBe(400);
    const big = new Uint8Array(brand.MAX_LOGO_BYTES + 1);
    big.set(PNG);
    expect((await upload(cid, 'logo', 'big.png', owner.cookie, team.id, big)).status).toBe(400);
    const ok = await upload(cid, 'logo', '../../etc/<b>logo</b>.png', owner.cookie, team.id, PNG);
    expect(ok.status).toBe(201);
    const { file } = (await ok.json()) as { file: { name: string; id: string } };
    expect(file.name).toMatch(/^[A-Za-z0-9._ -]+\.png$/); // the name is reduced to safe characters
    expect(file.name).not.toMatch(/[<>/]/);
  });
  it('keeps each workspace and channel apart', async () => {
    const a = await setup();
    const b = await setup();
    const up = await upload(a.cid, 'logo', 'a.png', a.owner.cookie, a.team.id, PNG);
    const { file } = (await up.json()) as { file: { id: string } };
    const use = { logo: { fileId: file.id, position: 'top-left' } };
    // another workspace cannot read, save into, upload to or delete from channel A, even with a valid session of its own
    expect((await brandRoute.GET(json(`/api/channels/${a.cid}/brand`, 'GET', b.owner.cookie, b.team.id), params(a.cid))).status).toBe(404);
    expect((await brandRoute.PUT(json(`/api/channels/${a.cid}/brand`, 'PUT', b.owner.cookie, b.team.id, use), params(a.cid))).status).toBe(404);
    expect((await upload(a.cid, 'logo', 'x.png', b.owner.cookie, b.team.id, PNG)).status).toBe(404);
    expect((await fileRoute.DELETE(json(`/api/channels/${a.cid}/brand/files/${file.id}`, 'DELETE', b.owner.cookie, b.team.id), params(a.cid, file.id))).status).toBe(404);
    // a file of channel A cannot be named by channel B's kit
    expect((await brandRoute.PUT(json(`/api/channels/${b.cid}/brand`, 'PUT', b.owner.cookie, b.team.id, use), params(b.cid))).status).toBe(400);
    expect(await brand.mediaBrandFor(b.team.id, a.cid)).toBeNull();
    expect((await brand.listFiles(b.team.id, a.cid)).length).toBe(0);
    // and the owner's own save works
    expect((await brandRoute.PUT(json(`/api/channels/${a.cid}/brand`, 'PUT', a.owner.cookie, a.team.id, use), params(a.cid))).status).toBe(200);
  });
  it('lets only videos of this workspace library be intro or outro', async () => {
    const a = await setup();
    const b = await setup();
    const db = await getDb();
    const mk = (workspaceId: string, id: string, ref: string) => db.insert(asset).values({ id, workspaceId, kind: 'video', origin: 'upload', name: 'Intro', mediaRef: ref, durationS: 5, sizeBytes: 10, available: true });
    const idA = 'ast_' + 'a'.repeat(20);
    await mk(a.team.id, idA, 'a'.repeat(16));
    await mk(b.team.id, 'ast_' + 'b'.repeat(20), 'b'.repeat(16));
    expect((await brandRoute.PUT(json(`/api/channels/${a.cid}/brand`, 'PUT', a.owner.cookie, a.team.id, { intro: { assetId: 'ast_' + 'b'.repeat(20) } }), params(a.cid))).status).toBe(400);
    expect((await brandRoute.PUT(json(`/api/channels/${a.cid}/brand`, 'PUT', a.owner.cookie, a.team.id, { intro: { assetId: idA } }), params(a.cid))).status).toBe(200);
    expect(await brand.mediaBrandFor(a.team.id, a.cid)).toMatchObject({ intro_video_id: 'a'.repeat(16) });
  });
  it('gives the render the kit with file locations, and the model only names and settings', async () => {
    const { owner, team, cid } = await setup();
    const font = (await (await upload(cid, 'font', 'Acme.ttf', owner.cookie, team.id, TTF)).json()) as { file: { id: string } };
    const logo = (await (await upload(cid, 'logo', 'logo.png', owner.cookie, team.id, PNG)).json()) as { file: { id: string } };
    await brandRoute.PUT(json(`/api/channels/${cid}/brand`, 'PUT', owner.cookie, team.id, { fonts: { caption: { kind: 'upload', fileId: font.file.id } }, logo: { fileId: logo.file.id, position: 'bottom-right', opacity: 0.5 }, caption: { highlightSpokenWord: false } }), params(cid));
    const media = (await brand.mediaBrandFor(team.id, cid))!;
    expect(media.caption.font_ref).toBeTruthy();
    expect(media.logo).toMatchObject({ position: 'bottom-right', opacity: 0.5 });
    expect(media.caption.highlight_word).toBe(false);
    const model = JSON.stringify(await brand.brandForAgent(team.id, cid));
    expect(model).toContain('Acme.ttf');
    expect(model).not.toContain(media.logo!.ref);
    expect(model).not.toContain('workspaces');
    // deleting a file takes it out of the kit
    expect((await fileRoute.DELETE(json(`/api/channels/${cid}/brand/files/${logo.file.id}`, 'DELETE', owner.cookie, team.id), params(cid, logo.file.id))).status).toBe(200);
    expect((await brand.mediaBrandFor(team.id, cid))!.logo).toBeUndefined();
  });
});
describe('the render job uses the channel kit', () => {
  const ctx = (channel: string | null) => ({
    toolName: 'render_clip',
    abortSignal: new AbortController().signal,
    session: { auth: { current: { principalId: 'u1', principalType: 'user', attributes: { workspaceId: 'ws_1', ...(channel ? { channelId: channel } : {}) } }, initiator: null } },
  });
  async function run(input: Record<string, unknown>, channel: string | null) {
    const { runMediaJob } = await import('../agent/lib/job-workflow.ts');
    steps.started.length = 0;
    const gen = runMediaJob(input, ctx(channel) as never);
    for (;;) if ((await gen.next()).done) break;
    return steps.started[0]!;
  }
  const chan = 'ch_' + '1'.repeat(20);
  it('adds the kit in a channel, and nothing the model sent as "brand" survives', async () => {
    const args = await run({ video_id: 'a'.repeat(16), brand: 'channel' }, chan);
    expect(args.brand).toEqual({ caption: { font_size: 80 } });
    const noChannel = await run({ video_id: 'a'.repeat(16), brand: 'channel' }, null);
    expect(noChannel).not.toHaveProperty('brand');
  });
  it('renders without the kit when the person asked for that', async () => {
    expect(await run({ video_id: 'a'.repeat(16), brand: 'none' }, chan)).not.toHaveProperty('brand');
  });
  it('goes ahead without the kit when the Studio cannot be reached', async () => {
    steps.brand = { ok: false };
    expect(await run({ video_id: 'a'.repeat(16), brand: 'channel' }, chan)).not.toHaveProperty('brand');
    steps.brand = { ok: true, brand: null };
    expect(await run({ video_id: 'a'.repeat(16), brand: 'channel' }, chan)).not.toHaveProperty('brand');
  });
});
