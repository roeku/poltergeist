// The demo conversation in a real browser, in demo mode, with a scripted model. No X or YouTube credentials, no LLM key.
// The servers are real: media (whisper, ffmpeg), social, analytics.
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { FakeOpenAI } from '../apps/studio/test/helpers.ts';
import { demoModel } from './script.ts';

const REPO = resolve(import.meta.dirname, '..');
const PORT = 3100;
const BASE = `http://127.0.0.1:${PORT}`;
const SHOTS = join(REPO, 'docs', 'screenshots');
let fake: FakeOpenAI;
let studio: ChildProcess;
let log = '';

test.beforeAll(async () => {
  fake = await new FakeOpenAI().start();
  fake.chat = demoModel;
  const root = mkdtempSync(join(tmpdir(), 'pg-e2e-'));
  const data = join(root, 'data');
  mkdirSync(join(data, 'clips'), { recursive: true });
  mkdirSync(join(root, '.kiro', 'settings'), { recursive: true });
  symlinkSync(join(REPO, 'fixtures'), join(root, 'fixtures')); // so the welcome offers the sample video
  mkdirSync(join(root, 'config'));
  writeFileSync(join(root, 'config', 'oauth-apps.json'), JSON.stringify({ youtube: { client_id: '424242-e2ebundled.apps.googleusercontent.com', client_secret: 'GOCSPX-e2e' } }));
  writeFileSync(join(root, '.kiro', 'settings', 'mcp.json'), JSON.stringify({
    mcpServers: {
      'mcp-media': { command: 'uv', args: ['run', '--project', join(REPO, 'servers/mcp-media'), 'mcp-media'] },
      'mcp-social': { command: process.execPath, args: [join(REPO, 'servers/mcp-social/src/index.ts'), '--role=agent'] },
      'mcp-analytics': { command: process.execPath, args: [join(REPO, 'servers/mcp-analytics/src/index.ts')] },
    },
  }));
  studio = spawn('npx', ['next', 'dev', '-H', '127.0.0.1', '-p', String(PORT)], {
    cwd: join(REPO, 'apps/studio'),
    env: {
      PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'development',
      POLTERGEIST_ROOT: root, POLTERGEIST_DATA_DIR: data, POLTERGEIST_OUTPUT_DIR: join(data, 'clips'), POLTERGEIST_DEMO: '1',
      POLTERGEIST_SECRET_KEY: randomBytes(32).toString('base64'), POLTERGEIST_APPROVAL_KEY: randomBytes(32).toString('base64'),
      POLTERGEIST_ALLOWED_ROOTS: join(REPO, 'fixtures'), POLTERGEIST_DIST_DIR: '.next-e2e',
      POLTERGEIST_OAUTH_REDIRECT_BASE: BASE, POLTERGEIST_OAUTH_APPS: join(root, 'config', 'oauth-apps.json'),
    },
  });
  studio.stdout?.on('data', (d) => (log += String(d)));
  studio.stderr?.on('data', (d) => (log += String(d)));
  const deadline = Date.now() + 90_000;
  for (;;) {
    try {
      if ((await fetch(`${BASE}/api/status`)).ok) break;
    } catch {
      // not up yet
    }
    if (Date.now() > deadline) throw new Error(`The Studio did not start:\n${log.slice(-2000)}`);
    await new Promise((r) => setTimeout(r, 500));
  }
});
/** Next's dev overlay shows a badge when it caught an error or warning. Fail with its text, so it can be fixed. */
async function expectNoDevIssues(page: Page) {
  const text = await page.evaluate(async () => {
    const root = document.querySelector('nextjs-portal')?.shadowRoot;
    const badge = root && [...root.querySelectorAll('button, [role=button]')].find((x) => /\d+ Issues?/.test(x.textContent || ''));
    if (!badge) return null;
    (badge as HTMLElement).click();
    await new Promise((r) => setTimeout(r, 1000));
    return (root!.textContent || '').replace(/\s+/g, ' ').slice(0, 2000);
  });
  expect(text, 'Next dev overlay reported an issue').toBeNull();
}
test.afterAll(() => {
  studio?.kill('SIGTERM');
  fake?.stop();
});

test('ingest, hooks, clip, draft, edit, approve, publish (simulated), séance', async ({ page, request }) => {
  void request;
  const problems: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') problems.push(`${m.type()}: ${m.text().replace(/\s+/g, ' ').slice(0, 400)}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message.slice(0, 400)}`));
  // A first visit with nothing set up lands on the welcome.
  await page.goto('/');
  await expect(page).toHaveURL(/\/welcome$/);
  await expect(page.getByRole('heading', { name: /Welcome to the haunted studio/ })).toBeVisible();
  await page.screenshot({ path: join(SHOTS, '0-welcome.png'), animations: 'disabled' });

  // Step 1: summon a model, through the form.
  await page.getByRole('radio', { name: /Local or custom/ }).click();
  await page.getByLabel('Server address').fill(fake.base);
  await page.getByRole('button', { name: 'List models from the provider' }).click();
  await page.getByRole('button', { name: 'alpha', exact: true }).click();
  await page.getByRole('combobox', { name: 'Model' }).fill('scripted');
  await page.getByRole('button', { name: 'Save and check' }).click();
  await expect(page.getByText(/Summoned\. scripted answered/)).toBeVisible({ timeout: 60_000 });

  // Step 2: the instruments, then on.
  await expect(page.getByRole('heading', { name: 'Check the instruments' })).toBeVisible();
  await expect(page.getByText('Burned-in captions (libass)')).toBeVisible({ timeout: 60_000 });
  await page.screenshot({ path: join(SHOTS, '0b-welcome-checks.png'), animations: 'disabled' });
  await page.getByRole('button', { name: /continue/i }).click();
  await expect(page.getByRole('heading', { name: 'Connect YouTube' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeEnabled(); // the built-in app: nothing to set up
  await page.screenshot({ path: join(SHOTS, '0c-welcome-youtube.png'), animations: 'disabled' });
  await expectNoDevIssues(page);
  await page.getByRole('button', { name: 'Skip for now' }).click();

  // Step 4: start on the sample video.
  await page.getByRole('button', { name: 'Try the sample video' }).click();
  await expect(page).toHaveURL(/\/\?c=/);
  const box = page.getByRole('textbox', { name: 'Message' });
  const send = async (msg: string) => {
    await box.fill(msg);
    await page.getByRole('button', { name: 'Send' }).click();
  };

  const hooks = page.getByRole('region', { name: 'Hook candidates' });
  await expect(hooks).toBeVisible({ timeout: 240_000 });
  await expect(hooks).toContainText('score 82');
  const answer = page.getByText('One strong moment');
  await expect(answer).toBeVisible({ timeout: 30_000 });
  await expect(answer).toBeInViewport(); // the chat follows the newest message
  await page.screenshot({ path: join(SHOTS, '1-hooks.png'), animations: 'disabled' });

  await hooks.getByRole('button', { name: 'Render this clip' }).click();
  const clip = page.getByRole('region', { name: 'Rendered clip' });
  await expect(clip).toBeVisible({ timeout: 240_000 });
  await expect(clip.locator('video')).toBeVisible();
  await expect(clip).toContainText('hook score');
  await expect(page.getByText('Rendered. Preview it')).toBeInViewport({ timeout: 30_000 });
  await page.screenshot({ path: join(SHOTS, '2-clip.png'), animations: 'disabled' });

  await expect(clip.getByRole('button', { name: 'Draft for X' })).toHaveCount(0); // X posting is off
  await clip.getByRole('button', { name: 'Draft for YouTube' }).click();
  const draft = page.getByRole('region', { name: 'YouTube Shorts draft' });
  await expect(draft).toBeVisible({ timeout: 60_000 });
  await expect(draft).toContainText('Waiting for your approval');
  await expect(draft).toContainText('simulation');
  await expect(draft.getByRole('button', { name: 'Publish (simulation)' })).toHaveCount(0); // not before approval
  const dock = page.getByRole('region', { name: 'Waiting for you' });
  await expect(dock).toContainText('Approve YouTube Shorts draft');
  await page.screenshot({ path: join(SHOTS, '3-draft.png'), animations: 'disabled' });

  await draft.getByRole('button', { name: 'Edit' }).click();
  await draft.getByLabel('Caption').fill('Most videos are wasted. This one is not.');
  await draft.getByRole('button', { name: 'Save' }).click();
  await expect(draft).toContainText('This one is not.');

  await dock.getByRole('button', { name: /Approve YouTube Shorts draft/ }).click();
  await draft.getByRole('button', { name: 'Approve this text' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('This one is not.'); // the exact text being approved
  await page.screenshot({ path: join(SHOTS, '4-approve-dialog.png'), animations: 'disabled' });
  await dialog.getByRole('button', { name: 'Approve' }).click();
  await expect(draft).toContainText('Approved, not published');
  await expect(dock).toContainText('Publish YouTube Shorts draft');
  await draft.getByRole('button', { name: 'Publish (simulation)' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Simulate post' }).click();
  await expect(draft).toContainText('Simulated post');
  await expect(draft).toContainText('Published');
  await expect(dock).toHaveCount(0); // nothing waits any more
  await page.screenshot({ path: join(SHOTS, '5-published.png'), animations: 'disabled' });

  await send('Run a séance on what I published.');
  const seance = page.getByRole('region', { name: 'Séance report' });
  await expect(seance).toBeVisible({ timeout: 120_000 });
  await expect(seance).toContainText('synthetic numbers');
  await expect(seance).toContainText('speculation');
  await expect(page.getByText('The séance is on the card.')).toBeInViewport({ timeout: 30_000 });
  await page.screenshot({ path: join(SHOTS, '6-seance.png'), animations: 'disabled' });

  // The cards survive a reload, and the published draft shows its real state.
  await page.reload();
  await expect(page.getByRole('region', { name: 'YouTube Shorts draft' })).toContainText('Published');

  // Small screens get the same studio behind a menu.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: join(SHOTS, '7-mobile.png'), animations: 'disabled' });
  await page.setViewportSize({ width: 1280, height: 900 });

  // Connections: one button signs in with the built-in Google app. X is shown as not available.
  await page.goto('/connections');
  await expect(page.getByRole('switch', { name: 'Demo mode' })).toBeChecked();
  const yt = page.getByRole('region', { name: 'YouTube' });
  await expect(yt).toContainText('Simulation');
  await expect(page.getByRole('region', { name: 'X', exact: true })).toContainText('not available yet');
  await page.screenshot({ path: join(SHOTS, '8-connections.png'), fullPage: true, animations: 'disabled' });
  let authorize: URL | null = null;
  await page.route('https://accounts.google.com/**', async (r) => {
    authorize = new URL(r.request().url());
    await r.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Google sign-in (stubbed)</h1>' });
  });
  await yt.getByRole('button', { name: 'Sign in with Google' }).click();
  await expect(page.getByRole('heading', { name: 'Google sign-in (stubbed)' })).toBeVisible();
  const q = (authorize as URL | null)!.searchParams;
  expect(q.get('client_id')).toBe('424242-e2ebundled.apps.googleusercontent.com');
  expect(q.get('redirect_uri')).toBe(BASE); // Desktop-app loopback: the bare origin
  expect(q.get('code_challenge_method')).toBe('S256');
  expect(q.get('scope')).toContain('youtube.upload');

  // Google returns to the bare origin. The home page hands it on, and a reply that does not match a sign-in this studio
  // started is refused.
  await page.goto('/?state=not-a-state-we-issued&code=forged-code');
  await expect(page).toHaveURL(/\/connections\?result=error/);
  await expect(page.getByRole('alert').filter({ hasText: 'could not be finished' })).toBeVisible();
  expect(log).not.toContain('forged-code'); // the dev server does not log the code

  // Advanced: someone can use their own Google app instead, and go back.
  await page.goto('/connections');
  await yt.getByRole('button', { name: /Advanced: use your own Google app/ }).click();
  await yt.getByLabel('Client ID').fill('5555-mine.apps.googleusercontent.com');
  await yt.getByLabel('Client secret').fill('my-own-secret-value');
  await yt.getByRole('button', { name: 'Use my app' }).click();
  await expect(yt).toContainText('Using your app, client ID');
  expect(await page.content()).not.toContain('my-own-secret-value'); // the secret never comes back
  await yt.getByRole('button', { name: 'Forget it' }).click();
  await expect(yt).not.toContainText('Using your app');

  await page.goto('/settings');
  await expect(page.getByText('In use:')).toContainText('scripted');
  await page.screenshot({ path: join(SHOTS, '9-settings.png'), fullPage: true, animations: 'disabled' });
  await page.goto('/diagnostics');
  await expect(page.getByText('All spirits awake')).toBeVisible();
  await page.screenshot({ path: join(SHOTS, '10-diagnostics.png'), fullPage: true, animations: 'disabled' });
  await expectNoDevIssues(page);
  expect(problems, 'errors or warnings in the browser console').toEqual([]);
});
