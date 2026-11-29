// The visual editor in a real browser (task 34.6): open it from the chat, drag the range, Apply, and the agent renders the new
// revision. The servers are real (media over HTTP, the social and analytics servers, the render worker with a stand-in for HyperFrames),
// the model is scripted, and the Studio runs in local mode with its own data folder.
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { expect, test } from '@playwright/test';
import { FakeOpenAI } from '../apps/studio/test/helpers.ts';
import { editorModel } from './clip-editor-script.ts';
const REPO = resolve(import.meta.dirname, '..');
const PORT = 3102;
const BASE = `http://127.0.0.1:${PORT}`;
const PORTS = 7951;
const FFMPEG = process.env.FFMPEG_BIN || '/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg';
test.use({ baseURL: BASE });
let fake: FakeOpenAI;
let clipId = '';
let tokens = { POLTERGEIST_AGENT_TOKEN: '', POLTERGEIST_STUDIO_TOKEN: '', POLTERGEIST_INTERNAL_TOKEN: '' };
const children: ChildProcess[] = [];
let log = '';
test.beforeAll(async () => {
  fake = await new FakeOpenAI().start();
  fake.chat = editorModel;
  const root = mkdtempSync(join(tmpdir(), 'pg-e2e-editor-'));
  const data = join(root, 'data');
  mkdirSync(join(data, 'clips'), { recursive: true });
  mkdirSync(join(root, '.kiro', 'settings'), { recursive: true });
  symlinkSync(join(REPO, 'fixtures'), join(root, 'fixtures'));
  writeFileSync(join(root, '.kiro', 'settings', 'mcp.json'), '{"mcpServers":{}}');
  mkdirSync(join(root, 'apps', 'studio'), { recursive: true });
  symlinkSync(join(REPO, 'apps/studio/drizzle'), join(root, 'apps/studio/drizzle')); // the Studio's migrations are found from the root
  tokens = { POLTERGEIST_AGENT_TOKEN: randomBytes(24).toString('hex'), POLTERGEIST_STUDIO_TOKEN: randomBytes(24).toString('hex'), POLTERGEIST_INTERNAL_TOKEN: randomBytes(24).toString('hex') };
  const secrets = { POLTERGEIST_CALLBACK_KEY: randomBytes(32).toString('hex'), POLTERGEIST_CALLBACK_HOSTS: '127.0.0.1,localhost', POLTERGEIST_SECRET_KEY: randomBytes(32).toString('base64'), POLTERGEIST_APPROVAL_KEY: randomBytes(32).toString('base64') };
  // Nothing from the owner's .env.local may reach this run: model keys are emptied, and the servers get only what they need.
  const emptyKeys = { ANTHROPIC_API_KEY: '', OPENAI_API_KEY: '', GOOGLE_GENERATIVE_AI_API_KEY: '', OPENAI_COMPATIBLE_API_KEY: '', X_CLIENT_ID: '', X_CLIENT_SECRET: '', GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '', DATABASE_URL: '', BLOB_READ_WRITE_TOKEN: '', POLTERGEIST_SERVER_ORIGIN: '', VERCEL_OIDC_TOKEN: '' };
  const base = {
    PATH: process.env.PATH, HOME: process.env.HOME, ...emptyKeys, ...tokens, ...secrets,
    POLTERGEIST_DATA_DIR: data, POLTERGEIST_OUTPUT_DIR: join(data, 'clips'), POLTERGEIST_ALLOWED_ROOTS: join(REPO, 'fixtures'), POLTERGEIST_DEMO: '1',
    POLTERGEIST_DEV_PORT_BASE: String(PORTS), POLTERGEIST_STUDIO_INTERNAL_URL: BASE, POLTERGEIST_PUBLIC_ORIGIN: BASE, BETTER_AUTH_URL: BASE, FFMPEG_BIN: FFMPEG, FFPROBE_BIN: join(FFMPEG, '..', 'ffprobe'), POLTERGEIST_MODELS_DIR: join(REPO, 'data', 'cache'),
    HYPERFRAMES_BIN: join(REPO, 'servers/render-worker/test/fake-hyperframes.mjs'),
  } as Record<string, string>;
  const run = (cmd: string, args: string[], env: Record<string, string>, cwd = REPO) => {
    const c = spawn(cmd, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    c.stdout?.on('data', (d) => (log += String(d)));
    c.stderr?.on('data', (d) => (log += String(d)));
    children.push(c);
  };
  run('uv', ['run', '--project', 'servers/mcp-media', 'mcp-media', '--transport=http', `--port=${PORTS}`], base);
  run(process.execPath, ['servers/mcp-social/src/index.ts', '--role=agent', '--transport=http', `--port=${PORTS + 1}`], base);
  run(process.execPath, ['servers/mcp-social/src/index.ts', '--role=studio', '--transport=http', `--port=${PORTS + 2}`], base);
  run(process.execPath, ['servers/mcp-analytics/src/index.ts', '--transport=http', `--port=${PORTS + 3}`], base);
  run(process.execPath, ['servers/render-worker/src/index.ts', '--transport=http', `--port=${PORTS + 4}`], base);
  run('npx', ['next', 'dev', '-H', '127.0.0.1', '-p', String(PORT)], { ...base, NODE_ENV: 'development', POLTERGEIST_ROOT: root, POLTERGEIST_DIST_DIR: '.next-e2e-editor', POLTERGEIST_OAUTH_REDIRECT_BASE: BASE }, join(REPO, 'apps/studio'));
  const deadline = Date.now() + 120_000;
  for (;;) {
    try {
      const ok = await Promise.all([fetch(`${BASE}/api/status`).then((r) => r.ok), ...[0, 4].map((i) => fetch(`http://127.0.0.1:${PORTS + i}/healthz`).then((r) => r.ok))]);
      if (ok.every(Boolean)) break;
    } catch {
      // not up yet
    }
    if (Date.now() > deadline) throw new Error(`The servers did not start:\n${log.slice(-3000)}`);
    await new Promise((r) => setTimeout(r, 500));
  }
  // The clip to edit: register the sample on the media server as the local user, then make its first Clip_Spec through the Studio, as the agent's tool does.
  const mcp = new Client({ name: 'e2e', version: '0' });
  await mcp.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${PORTS}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.POLTERGEIST_AGENT_TOKEN}`, 'x-poltergeist-workspace': 'local', 'x-poltergeist-user': 'local' } } }));
  const info = (await mcp.callTool({ name: 'inspect_video', arguments: { path: join(REPO, 'fixtures/sample.mp4') } })) as { structuredContent?: { video_id: string } };
  await mcp.close();
  const made = await fetch(`${BASE}/api/internal/clip-spec`, {
    method: 'POST',
    headers: { authorization: `Bearer ${tokens.POLTERGEIST_INTERNAL_TOKEN}`, 'x-poltergeist-user': 'local', 'x-poltergeist-workspace': 'local', 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'create', video_id: info.structuredContent!.video_id, start_s: 2, end_s: 14, reframe: 'center' }),
  });
  expect(made.status, await made.clone().text()).toBe(200);
  clipId = ((await made.json()) as { spec: { clipId: string } }).spec.clipId;
});
test.afterAll(() => {
  for (const c of children) c.kill('SIGTERM');
  fake?.stop();
});
test('open the editor, drag the range, apply, and the agent renders the new revision', async ({ page }) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message.slice(0, 300)}`));
  // Set up the model through Settings, like a person would.
  await page.goto('/');
  await expect(page).toHaveURL(/\/welcome$/);
  await page.getByRole('radio', { name: /Local or custom/ }).click();
  await page.getByLabel('Server address').fill(fake.base);
  await page.getByRole('button', { name: 'List models from the provider' }).click();
  await page.getByRole('button', { name: 'alpha', exact: true }).click();
  await page.getByRole('combobox', { name: 'Model' }).fill('scripted');
  await page.getByRole('button', { name: 'Save and check' }).click();
  await expect(page.getByText(/Summoned\. scripted answered/)).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: /continue/i }).click();
  await page.getByRole('button', { name: 'Skip for now' }).click();
  await page.getByRole('button', { name: 'Try the sample video' }).click();
  await expect(page).toHaveURL(/\/\?c=/);
  const box = page.getByRole('textbox', { name: 'Message' });
  // The first starter message is the demo's; the scripted model answers it with Ok. Then ask for the editor.
  await expect(page.getByText('Ok.', { exact: true })).toBeVisible({ timeout: 120_000 });
  await expect(page.getByRole('button', { name: 'Send' })).toBeDisabled();
  await box.fill(`Open the editor for clip ${clipId}.`);
  await page.getByRole('button', { name: 'Send' }).click();
  const editor = page.getByRole('region', { name: 'Clip editor' });
  await expect(editor).toBeVisible({ timeout: 60_000 }).catch((e) => {
    process.stderr.write(`--- server log ---\n${log.replace(/\x1b\[[0-9;]*m/g, '').split('\n').filter((l) => !/GET \/api\/(status|chats|library)/.test(l)).slice(-60).join('\n')}\n`);
    throw e;
  });
  await expect(editor.getByTestId('clip-editor')).toBeVisible();
  await expect(editor).toContainText('Revision 1');
  // V13: the preview is a <hyperframes-player> whose srcdoc is replaced on the same element.
  const player = editor.locator('hyperframes-player');
  await expect(player).toBeVisible({ timeout: 120_000 });
  await player.evaluate((el) => ((window as unknown as { __player: Element }).__player = el));
  const srcdoc1 = await player.getAttribute('srcdoc');
  // Drag the end of the range: the region's right handle is inside wavesurfer's shadow DOM.
  const wave = editor.getByTestId('waveform');
  await expect(wave.locator('[part~="region"]')).toBeVisible({ timeout: 30_000 }).catch(async (e) => {
    process.stderr.write(`--- waveform ---\n${await wave.evaluate((el) => [...el.querySelectorAll('*')].map((n) => (n.shadowRoot ? n.shadowRoot.innerHTML : '')).join('\n').slice(0, 3000))}\n`);
    throw e;
  });
  const before = await editor.getByText(/to \d+:\d\d\.\d/).first().innerText();
  const handle = wave.locator('[part~="region-handle-right"]');
  const hb = (await handle.boundingBox())!;
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb.x + hb.width / 2 - 25, hb.y + hb.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(editor.getByRole('button', { name: /Apply \(1 change\)/ })).toBeEnabled({ timeout: 10_000 });
  expect(await editor.getByText(/to \d+:\d\d\.\d/).first().innerText()).not.toBe(before);
  // The preview follows the edit without being rebuilt: same element, new srcdoc.
  await expect.poll(async () => (await player.getAttribute('srcdoc')) !== srcdoc1, { timeout: 15_000 }).toBe(true);
  expect(await player.evaluate((el) => (window as unknown as { __player: Element }).__player === el)).toBe(true);
  await editor.getByRole('button', { name: /Apply/ }).click();
  await expect(editor).toContainText('Revision 2', { timeout: 30_000 });
  // The chat carries what changed, and the agent renders that revision.
  await expect(page.getByText(/I changed clip cs_[0-9a-f]{16}: range/)).toBeVisible({ timeout: 30_000 });
  const clip = page.getByRole('region', { name: 'Rendered clip' });
  await expect(clip).toBeVisible({ timeout: 240_000 });
  await expect(clip).toContainText('Rendering revision 2');
  await expect(clip).toContainText(/From 0:02 to 0:1[23] of the source/); // the dragged range, not the first one (0:02 to 0:14)
  expect(problems).toEqual([]);
});
