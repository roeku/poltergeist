import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createVault, KeyError } from '../src/crypto.ts';

const key = () => randomBytes(32).toString('base64');

describe('vault', () => {
  it('round-trips and uses a fresh IV each time', () => {
    const v = createVault({ POLTERGEIST_SECRET_KEY: key() });
    const a = v.encrypt('hello', 'tokens', 'x:1');
    const b = v.encrypt('hello', 'tokens', 'x:1');
    expect(a.equals(b)).toBe(false);
    expect(v.decrypt(a, 'tokens', 'x:1')).toBe('hello');
  });

  it('rejects tampering, wrong AAD, and wrong purpose', () => {
    const v = createVault({ POLTERGEIST_SECRET_KEY: key() });
    const e = v.encrypt('hello', 'tokens', 'x:1');
    const bad = Buffer.from(e);
    bad[bad.length - 1] = (bad[bad.length - 1] ?? 0) ^ 1;
    expect(() => v.decrypt(bad, 'tokens', 'x:1')).toThrow(KeyError);
    expect(() => v.decrypt(e, 'tokens', 'x:2')).toThrow(KeyError);
    expect(() => v.decrypt(e, 'llm', 'x:1')).toThrow(KeyError);
  });

  it('fails clearly when the key is missing or malformed', () => {
    expect(() => createVault({})).toThrow(/not set/);
    expect(() => createVault({ POLTERGEIST_SECRET_KEY: 'short' })).toThrow(/32 bytes/);
  });

  it('supports rotation with the previous key', () => {
    // Fixed keys: the envelope's key id is one byte, so two random keys share it 1 time in 256 and made this test flaky.
    const oldKey = Buffer.alloc(32, 1).toString('base64');
    const oldVault = createVault({ POLTERGEIST_SECRET_KEY: oldKey });
    const e = oldVault.encrypt('s', 'tokens', 'a');
    const rotated = createVault({ POLTERGEIST_SECRET_KEY: Buffer.alloc(32, 2).toString('base64'), POLTERGEIST_SECRET_KEY_PREV: oldKey });
    expect(rotated.decrypt(e, 'tokens', 'a')).toBe('s');
    expect(rotated.needsRotation(e)).toBe(true);
    expect(rotated.needsRotation(rotated.encrypt('s', 'tokens', 'a'))).toBe(false);
  });

  it('cannot decrypt with an unrelated key', () => {
    const e = createVault({ POLTERGEIST_SECRET_KEY: key() }).encrypt('s', 'tokens', 'a');
    expect(() => createVault({ POLTERGEIST_SECRET_KEY: key() }).decrypt(e, 'tokens', 'a')).toThrow(KeyError);
  });
});
