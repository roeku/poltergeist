import { describe, expect, it } from 'vitest';
import { sessionGone } from '../src/lib/client/eve-adapter.ts';
const err = (props: Record<string, unknown>) => Object.assign(new Error('x'), props);
describe('sessionGone', () => {
  it('treats ended, expired, stranded and dormant local sessions as gone', () => {
    expect(sessionGone(err({ name: 'SessionNotActiveError', code: 'session_not_active', retryable: false }))).toBe(true);
    expect(sessionGone(err({ name: 'ClientError', code: 'session_stranded' }))).toBe(true);
    expect(sessionGone(err({ name: 'ClientError', code: 'session_expired' }))).toBe(true);
    expect(sessionGone(err({ name: 'ClientError', code: 'http_error', status: 500 }))).toBe(true);
  });
  it('leaves retryable, auth and client errors alone', () => {
    expect(sessionGone(err({ name: 'SessionNotActiveError', code: 'session_not_ready', retryable: true }))).toBe(false);
    expect(sessionGone(err({ name: 'ClientError', code: 'unauthorized', status: 401 }))).toBe(false);
    expect(sessionGone(err({ name: 'ClientError', code: 'http_error', status: 429 }))).toBe(false);
    expect(sessionGone(new Error('network'))).toBe(false);
    expect(sessionGone(null)).toBe(false);
  });
});
