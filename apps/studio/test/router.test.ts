import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { McpRouter, type ServerStatus } from '../src/lib/router/router.ts';
import type { ServerSpec } from '../src/lib/router/spec.ts';

const FIXTURE = new URL('./fixtures/fake-server.ts', import.meta.url).pathname;
const TMP = mkdtempSync(join(tmpdir(), 'pg-router-'));
const AGENT_ALLOW = ['echo', 'fail', 'leak', 'slow', 'hang', 'crash', 'env_probe', 'approve_draft']; // approve_draft is allowlisted ON PURPOSE

let n = 0;
function spec(over: Partial<ServerSpec> & { env?: Record<string, string> } = {}): ServerSpec {
  const { env, ...rest } = over;
  return {
    id: 'fake', label: 'Fake', audience: 'agent', command: process.execPath, args: [FIXTURE],
    env: { FAKE_START_LOG: join(TMP, `starts-${++n}.log`), ...env }, cwd: TMP,
    agentTools: AGENT_ALLOW, timeouts: () => ({ timeoutMs: 5000, maxTotalMs: 20_000 }), ...rest,
  };
}
const starts = (s: ServerSpec) => (existsSync(s.env.FAKE_START_LOG!) ? readFileSync(s.env.FAKE_START_LOG!, 'utf8').split('\n').filter(Boolean).length : 0);

const logs: { level: string; msg: string; extra?: Record<string, unknown> }[] = [];
const routers: McpRouter[] = [];
function make(specs: ServerSpec[], backoffMs = [30, 30, 30, 30, 30]): McpRouter {
  const r = new McpRouter(specs, { backoffMs, connectTimeoutMs: 15_000, log: (level, msg, extra) => logs.push({ level, msg, extra }) });
  routers.push(r);
  return r;
}
afterEach(async () => {
  await Promise.all(routers.splice(0).map((r) => r.close()));
  logs.length = 0;
});

async function until(fn: () => boolean, ms = 8000) {
  const t = Date.now();
  while (!fn()) {
    if (Date.now() - t > ms) throw new Error('timed out waiting for condition');
    await new Promise((r) => setTimeout(r, 15));
  }
}
const state = (r: McpRouter, id = 'fake') => r.status().find((s) => s.id === id)!.state;

describe('connecting and tool exposure', () => {
  it('connects, reports status, and shows the model only allowlisted tools', async () => {
    const r = make([spec()]);
    await r.start();
    const s = r.status()[0]!;
    expect(s).toMatchObject({ id: 'fake', state: 'up', attempt: 0, version: '9.9.9' });
    const names = r.agentToolDefs().map((d) => d.def.name).sort();
    expect(names).toEqual(['crash', 'echo', 'env_probe', 'fail', 'hang', 'leak', 'slow']);
    expect(names).not.toContain('unlisted');
    expect(s.hiddenTools.sort()).toEqual(['approve_draft', 'unlisted']);
  });

  it('never offers studio-only tool names, even when someone allowlists them by mistake', async () => {
    const r = make([spec()]);
    await r.start();
    expect(r.agentToolDefs().map((d) => d.def.name)).not.toContain('approve_draft');
  });

  it('never offers anything from a studio-audience server, but can still call it', async () => {
    const r = make([spec({ id: 'studio', audience: 'studio', agentTools: [] })]);
    await r.start();
    expect(r.agentToolDefs()).toEqual([]);
    const out = await r.call('studio', 'approve_draft', {});
    expect(out).toEqual({ ok: true, data: { type: 'approved' } });
  });

  it('keeps the first tool when two servers offer the same name and says so', async () => {
    const r = make([spec({ id: 'one', label: 'One' }), spec({ id: 'two', label: 'Two' })]);
    await r.start();
    expect(r.agentToolDefs().filter((d) => d.def.name === 'echo').map((d) => d.serverId)).toEqual(['one']);
    expect(r.status().find((s) => s.id === 'two')!.notes.join(' ')).toMatch(/echo is also offered by one/);
  });
});

describe('calling tools', () => {
  it('returns the structured result', async () => {
    const r = make([spec()]);
    await r.start();
    expect(await r.call('fake', 'echo', { message: 'hi' })).toEqual({ ok: true, data: { type: 'echo', message: 'hi' } });
  });

  it('keeps structured errors and their codes', async () => {
    const r = make([spec()]);
    await r.start();
    const bad = await r.call('fake', 'echo', {});
    expect(bad).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT', server: 'fake' } });
    expect((bad as { error: { details: { fields: unknown[] } } }).error.details.fields.length).toBeGreaterThan(0);
    expect(await r.call('fake', 'fail', {})).toMatchObject({ ok: false, error: { code: 'FILE_NOT_FOUND', details: { path: '~/x' } } });
  });

  it('redacts secrets that a server let through', async () => {
    const r = make([spec()]);
    await r.start();
    const out = await r.call('fake', 'leak', {});
    expect(JSON.stringify(out)).not.toContain('abcdefghijklmnopqrstuv');
  });

  it('forwards progress notifications', async () => {
    const r = make([spec()]);
    await r.start();
    const seen: number[] = [];
    const out = await r.call('fake', 'slow', { steps: 3, stepMs: 60 }, { onProgress: (p) => seen.push(p.progress) });
    expect(out.ok).toBe(true);
    expect(seen).toEqual([1, 2, 3]);
  });

  it('times out a silent call with TIMEOUT', async () => {
    const r = make([spec()]);
    await r.start();
    const out = await r.call('fake', 'hang', {}, { timeoutMs: 250 });
    expect(out).toMatchObject({ ok: false, error: { code: 'TIMEOUT', server: 'fake' } });
    expect((await r.call('fake', 'echo', { message: 'still alive' })).ok).toBe(true);
  });

  it('does not time out a long call that keeps reporting progress', async () => {
    const r = make([spec()]);
    await r.start();
    // 6 steps of 120 ms is 720 ms in total, longer than the 400 ms idle window, but progress keeps resetting it.
    const out = await r.call('fake', 'slow', { steps: 6, stepMs: 120 }, { timeoutMs: 400 });
    expect(out.ok).toBe(true);
  });

  it('still enforces the hard cap on a call that keeps reporting progress', async () => {
    const r = make([spec()]);
    await r.start();
    const out = await r.call('fake', 'slow', { steps: 20, stepMs: 100 }, { timeoutMs: 400, maxTotalMs: 700 });
    expect(out).toMatchObject({ ok: false, error: { code: 'TIMEOUT' } });
  });

  it('cancels on abort and keeps serving', async () => {
    const r = make([spec()]);
    await r.start();
    const ac = new AbortController();
    const p = r.call('fake', 'hang', {}, { signal: ac.signal });
    setTimeout(() => ac.abort(), 100);
    expect(await p).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
    expect((await r.call('fake', 'echo', { message: 'ok' })).ok).toBe(true);
    const pre = new AbortController();
    pre.abort();
    expect(await r.call('fake', 'echo', { message: 'x' }, { signal: pre.signal })).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
  });

  it('logs every call with server, tool, duration and outcome, and no arguments', async () => {
    const r = make([spec()]);
    await r.start();
    await r.call('fake', 'echo', { message: 'super secret text' });
    const line = logs.find((l) => l.msg === 'tool call')!;
    expect(line.extra).toMatchObject({ server: 'fake', tool: 'echo', ok: true });
    expect(typeof line.extra!.ms).toBe('number');
    expect(JSON.stringify(logs)).not.toContain('super secret text');
  });

  it('answers SERVER_UNAVAILABLE for an unknown server', async () => {
    const r = make([spec()]);
    await r.start();
    expect(await r.call('nope', 'echo', {})).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });
});

describe('crashes and reconnecting', () => {
  it('notices a crash, answers SERVER_UNAVAILABLE meanwhile, restarts, and tools work again', async () => {
    const s = spec();
    const r = make([s], [400, 400, 400, 400, 400]);
    const seen: ServerStatus[] = [];
    r.onStatus((x) => seen.push(x));
    await r.start();
    const crashed = await r.call('fake', 'crash', {});
    expect(crashed.ok).toBe(false);
    await until(() => state(r) !== 'up');
    expect(r.agentToolDefs()).toEqual([]); // a down server's tools are not offered
    expect(await r.call('fake', 'echo', { message: 'x' })).toMatchObject({ ok: false, error: { code: 'SERVER_UNAVAILABLE' } });
    await until(() => state(r) === 'up');
    expect((await r.call('fake', 'echo', { message: 'back' })).ok).toBe(true);
    expect(starts(s)).toBe(2);
    const states = seen.map((x) => x.state);
    expect(states).toContain('down');
    expect(states).toContain('reconnecting');
    expect(states.at(-1)).toBe('up');
    expect(seen.find((x) => x.state === 'reconnecting')).toMatchObject({ attempt: 1, maxAttempts: 5 });
  });

  it('gives up after five attempts, reports failed, then recovers on a manual reconnect', async () => {
    const failFile = join(TMP, `fail-${++n}`);
    const s = spec({ env: { FAKE_FAIL_FILE: failFile } });
    const r = make([s]);
    writeFileSync(failFile, 'x');
    await r.start(); // first attempt fails; the loop moves straight on to its first backoff
    expect(['down', 'reconnecting']).toContain(state(r));
    await until(() => state(r) === 'failed');
    expect(starts(s)).toBe(6); // the first attempt plus five retries
    expect(r.status()[0]!.lastError).toBeTruthy();
    expect(await r.call('fake', 'echo', { message: 'x' })).toMatchObject({ ok: false, error: { code: 'SERVER_UNAVAILABLE' } });
    rmSync(failFile);
    await r.reconnect('fake');
    expect(state(r)).toBe('up');
    expect((await r.call('fake', 'echo', { message: 'ok' })).ok).toBe(true);
  });

  it('a crashed server that never comes back stops after five attempts', async () => {
    const failFile = join(TMP, `fail-${++n}`);
    const s = spec({ env: { FAKE_FAIL_FILE: failFile } });
    const r = make([s]);
    await r.start();
    writeFileSync(failFile, 'x');
    await r.call('fake', 'crash', {});
    await until(() => state(r) === 'failed');
    expect(starts(s)).toBe(1 + 5);
  });

  it('a manual reconnect during a backoff wait skips the wait and does not start a second loop', async () => {
    const failFile = join(TMP, `fail-${++n}`);
    const s = spec({ env: { FAKE_FAIL_FILE: failFile } });
    const r = make([s], [5000, 5000, 5000, 5000, 5000]);
    writeFileSync(failFile, 'x');
    await r.start();
    await until(() => state(r) === 'reconnecting');
    rmSync(failFile);
    await r.reconnect('fake');
    await until(() => state(r) === 'up', 3000);
    expect(starts(s)).toBeLessThanOrEqual(3);
  });

  it('close() stops pending retries and kills the child', async () => {
    const failFile = join(TMP, `fail-${++n}`);
    const s = spec({ env: { FAKE_FAIL_FILE: failFile } });
    const r = make([s], [200, 200, 200, 200, 200]);
    writeFileSync(failFile, 'x');
    await r.start();
    await r.close();
    const before = starts(s);
    await new Promise((res) => setTimeout(res, 700));
    expect(starts(s)).toBe(before);
  });
});

describe('tool definition pinning (Req 16.10)', () => {
  it('disables a tool whose definition changed after a restart and tells the user', async () => {
    const drift = join(TMP, `drift-${++n}`);
    const s = spec({ env: { FAKE_DRIFT_FILE: drift } });
    const r = make([s], [30, 30, 30, 30, 30]);
    await r.start();
    expect(r.agentToolDefs().map((d) => d.def.name)).toContain('echo');
    writeFileSync(drift, 'x');
    await r.call('fake', 'crash', {});
    await until(() => state(r) === 'up' && r.status()[0]!.driftedTools.length > 0);
    expect(r.status()[0]!.driftedTools).toEqual(['echo']);
    expect(r.agentToolDefs().map((d) => d.def.name)).not.toContain('echo');
    expect(r.agentToolDefs().map((d) => d.def.name)).toContain('slow'); // only the changed tool is blocked
    expect(logs.some((l) => l.level === 'warn' && /definition changed/.test(l.msg))).toBe(true);
    r.acceptDrift('fake');
    expect(r.agentToolDefs().map((d) => d.def.name)).toContain('echo');
  });

  it('ensureFresh() sees an unchanged server as clean', async () => {
    const r = make([spec()]);
    await r.start();
    await r.ensureFresh();
    expect(r.status()[0]!.driftedTools).toEqual([]);
  });
});

describe('environment isolation', () => {
  it('only gives a server the variables its spec contains, and runs it in the spec cwd', async () => {
    process.env.ANTHROPIC_API_KEY = 'sk-ant-should-not-leak-1234567890';
    try {
      const r = make([spec({ env: { POLTERGEIST_SECRET_KEY: 'present' } })]);
      await r.start();
      const out = (await r.call('fake', 'env_probe', {})) as { ok: true; data: Record<string, unknown> };
      expect(out.data).toMatchObject({ anthropic: false, openai: false, approval: false, signing: true });
      expect(out.data.cwd).toContain('pg-router-');
    } finally {
      delete process.env.ANTHROPIC_API_KEY;
    }
  });
});
describe('restarting with a changed setting', () => {
  it('restarts the process with the new value, keeps it up, and does not count it as a crash or drift', async () => {
    const sp = spec({ env: { POLTERGEIST_DEMO: '1' } });
    const r = make([sp]);
    await r.start();
    const probe = async () => ((await r.call('fake', 'env_probe', {})) as { ok: true; data: Record<string, unknown> }).data.demo;
    expect(await probe()).toBe('1');
    await r.restart('fake', { POLTERGEIST_DEMO: '0' });
    expect(state(r)).toBe('up');
    expect(await probe()).toBe('0');
    expect(r.envOf('fake', 'POLTERGEIST_DEMO')).toBe('0');
    expect(starts(sp)).toBe(2);
    expect(r.status()[0]!.driftedTools).toEqual([]);
    expect(logs.some((l) => l.msg.includes('exited'))).toBe(false);
  });
});
