/** Server host watch: when to email, the rate limit, recovery, and the banner rule. */
import { beforeEach, describe, expect, it } from 'vitest';
process.env.POLTERGEIST_PG = 'memory';
const { getDb } = await import('../src/lib/db/client.ts');
const { hostAlert } = await import('../src/lib/db/schema.ts');
const h = await import('../src/lib/host-health.ts');
const { hostOffline } = await import('../src/lib/client/host-status.ts');
import type { ServerStatus } from '../src/lib/hosted/status.ts';

const T0 = new Date('2026-12-01T10:00:00Z');
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
const st = (id: string, state: ServerStatus['state'], lastError?: string): ServerStatus => ({ id: id as ServerStatus['id'], label: id, audience: 'agent', state, lastError, agentToolCount: 0, hiddenTools: [], driftedTools: [], notes: [] });
const down = [st('media', 'failed', 'not reachable'), st('social', 'failed', 'not reachable')];
const up = [st('media', 'up'), st('social', 'up')];

describe('decide', () => {
  it('waits for three failed checks (15 minutes, so a restart sends nothing), alerts once, repeats only after 6 hours, and says when it is back', () => {
    let s = h.decide(null, true, at(0));
    expect(s.action).toBe('none');
    s = h.decide(s.next, true, at(5));
    expect(s.action).toBe('none');
    s = h.decide(s.next, true, at(10));
    expect(s.action).toBe('alert');
    expect(s.next.downSince).toEqual(at(0));
    s = h.decide(s.next, true, at(15));
    expect(s.action).toBe('none');
    s = h.decide(s.next, true, at(10 + 6 * 60));
    expect(s.action).toBe('alert');
    s = h.decide(s.next, false, at(400));
    expect(s.action).toBe('recovered');
    expect(h.decide(s.next, false, at(405)).action).toBe('none');
  });
  it('does not send "back up" for a blip that never alerted', () => {
    let s = h.decide(null, true, at(0));
    s = h.decide(s.next, true, at(5));
    expect(h.decide(s.next, false, at(10)).action).toBe('none');
  });
});

describe('runHostCheck', () => {
  beforeEach(async () => {
    const db = await getDb();
    await db.delete(hostAlert);
  });
  const run = async (statuses: ServerStatus[], min: number, sent: { to: string; subject: string; text: string }[]) =>
    h.runHostCheck({ statuses: async () => statuses, now: () => at(min), send: async (e) => void sent.push(e), env: { POLTERGEIST_OWNER_EMAILS: 'a@x.test, B@x.test' } as unknown as NodeJS.ProcessEnv });
  it('emails every owner once per outage, and again when it recovers', async () => {
    const sent: { to: string; subject: string; text: string }[] = [];
    expect((await run(down, 0, sent)).emailed).toBe(0);
    expect((await run(down, 5, sent)).emailed).toBe(0);
    const third = await run(down, 10, sent);
    expect(third).toMatchObject({ ok: false, action: 'alert', emailed: 2 });
    expect(sent.map((e) => e.to).sort()).toEqual(['a@x.test', 'b@x.test']);
    expect(sent[0]!.text).toContain('media: not reachable');
    expect((await run(down, 15, sent)).emailed).toBe(0);
    expect((await run(up, 20, sent)).action).toBe('recovered');
    expect(sent.at(-1)!.subject).toContain('back');
    expect(sent).toHaveLength(4);
  });
  it('never puts a secret or token in the mail', async () => {
    const sent: { to: string; subject: string; text: string }[] = [];
    for (const m of [0, 5, 10]) await run(down, m, sent);
    expect(sent[0]!.text).not.toMatch(/token|secret|bearer/i);
  });
  it('treats servers without a token as setup problems, not outages', async () => {
    const sent: { to: string; subject: string; text: string }[] = [];
    await run([st('media', 'unconfigured'), st('social', 'up')], 0, sent);
    expect((await run([st('media', 'unconfigured'), st('social', 'up')], 5, sent)).ok).toBe(true);
    expect(sent).toHaveLength(0);
  });
  it('does nothing when nobody is listed as an owner', async () => {
    const r = await h.runHostCheck({ statuses: async () => down, now: () => at(0), send: async () => {}, env: {} as unknown as NodeJS.ProcessEnv });
    expect(r.emailed).toBe(0);
  });
});

describe('hostOffline (banner)', () => {
  const s = (servers: ServerStatus[]) => ({ servers });
  it('is true only when every configured server fails', () => {
    expect(hostOffline(null)).toBe(false);
    expect(hostOffline(s(down))).toBe(true);
    expect(hostOffline(s([st('media', 'failed'), st('social', 'up')]))).toBe(false);
    expect(hostOffline(s([st('media', 'failed'), st('social', 'unconfigured')]))).toBe(true);
    expect(hostOffline(s([st('media', 'unconfigured')]))).toBe(false);
    expect(hostOffline(s(up))).toBe(false);
  });
});
