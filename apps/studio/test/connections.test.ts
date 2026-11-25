import { describe, expect, it } from 'vitest';
import { isTrustedAuthorizeUrl, setupStatus, toSetup } from '../src/lib/connections-api.ts';
import { guardHostOnly, guardRequest } from '../src/lib/security/guard.ts';

const req = (host: string, headers: Record<string, string> = {}) => new Request(`http://${host}/auth/callback/x?code=a&state=b`, { headers: { host, ...headers } });

describe('OAuth callback guard', () => {
  it('accepts a cross-site redirect from the platform on a loopback host, which the normal guard refuses', () => {
    const r = req('127.0.0.1:3000', { 'sec-fetch-site': 'cross-site' });
    expect(guardHostOnly(r)).toBeNull();
    expect(guardRequest(r)?.status).toBe(403);
  });
  it('still refuses a rebinding host name', () => {
    expect(guardHostOnly(req('evil.example:3000'))?.status).toBe(403);
  });
});
describe('authorize url check', () => {
  it('follows only https links to the two platforms', () => {
    expect(isTrustedAuthorizeUrl('https://x.com/i/oauth2/authorize?x=1')).toBe(true);
    expect(isTrustedAuthorizeUrl('https://accounts.google.com/o/oauth2/v2/auth')).toBe(true);
    expect(isTrustedAuthorizeUrl('http://x.com/i')).toBe(false);
    expect(isTrustedAuthorizeUrl('https://x.com.evil.test/')).toBe(false);
    expect(isTrustedAuthorizeUrl('javascript:alert(1)')).toBe(false);
    expect(isTrustedAuthorizeUrl('nope')).toBe(false);
  });
});
describe('setupStatus', () => {
  it('maps the studio server answer, asks only the studio-role server, and reports an unavailable server', async () => {
    const calls: string[] = [];
    const raw = { platform: 'x', available: true, app: { source: 'saved', client_id_hint: '…abc123', has_secret: true }, accounts: [{ id: 'acct_00000000000000a1', state: 'connected', handle: '@ghost', live: true }, { id: 'bad id', state: 'connected', handle: 'dropped' }], simulate: false, forced_simulation: false, live: true, redirect_uri: 'http://127.0.0.1:3000/auth/callback/x' };
    const ok = { call: async (server: string) => (calls.push(server), { ok: true as const, data: { demo: false, platforms: [raw, { platform: 'youtube', app: {}, accounts: 'nope', live: 'yes' }] } }) };
    const r = await setupStatus(ok);
    expect(calls).toEqual(['social-studio']);
    expect(r).toMatchObject({ ok: true, demo: false });
    if (!r.ok) throw new Error('expected ok');
    expect(r.platforms[0]).toEqual({ platform: 'x', available: true, sandbox: false, app: { source: 'saved', clientIdHint: '…abc123', hasSecret: true }, accounts: [{ id: 'acct_00000000000000a1', state: 'connected', handle: '@ghost', live: true }], account: { state: 'connected', handle: '@ghost' }, simulate: false, forcedSimulation: false, live: true, redirectUri: raw.redirect_uri });
    expect(r.platforms[1]).toMatchObject({ available: false, app: { source: 'none', hasSecret: false }, accounts: [], account: { state: null }, live: false });
    expect(toSetup({ app: { source: 'bundled' } }).app.source).toBe('bundled'); // anything odd reads as not live
    const down = { call: async () => ({ ok: false as const, error: { code: 'SERVER_UNAVAILABLE', message: 'down' } }) };
    expect(await setupStatus(down as never)).toEqual({ ok: false, status: 503, code: 'SERVER_UNAVAILABLE', message: 'down' });
  });
  it('never carries a secret value through', () => {
    expect(JSON.stringify(toSetup({ app: { client_secret: 'shh-123', has_secret: true } }))).not.toContain('shh-123');
  });
});
