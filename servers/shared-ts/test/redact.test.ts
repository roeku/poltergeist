import { homedir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { redact, redactString } from '../src/redact.ts';

describe('redact', () => {
  it('masks bearer tokens and API keys', () => {
    expect(redactString('Authorization: Bearer abcdefghijklmnop')).not.toContain('abcdefghij');
    expect(redactString('key sk-ant-abcdefghijklmnop12')).toContain('[REDACTED]');
    expect(redactString('AIzaSyA1234567890abcdefghijklmn')).toBe('[REDACTED]');
    expect(redactString('https://x/cb?code=abc123xyz&state=qq')).toContain('code=[REDACTED]');
  });
  it('masks values of sensitive env vars', () => {
    process.env.MY_TEST_SECRET = 'supersecretvalue123';
    expect(redactString('oops supersecretvalue123 leaked')).toBe('oops [REDACTED] leaked');
    delete process.env.MY_TEST_SECRET;
  });
  it('masks sensitive keys deeply and does not mutate input', () => {
    const input = { a: { access_token: 'tok', ok: 'fine' }, list: [{ apiKey: 'k' }] };
    const out = redact(input);
    expect(out).toEqual({ a: { access_token: '[REDACTED]', ok: 'fine' }, list: [{ apiKey: '[REDACTED]' }] });
    expect(input.a.access_token).toBe('tok');
  });
  it('replaces the home directory', () => {
    expect(redactString(`${homedir()}/Movies/a.mp4`)).toBe('~/Movies/a.mp4');
  });
});
