import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

const VERSION = 1;
export class KeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'KeyError';
  }
}

function parseKey(b64: string | undefined, label: string): Buffer {
  if (!b64) throw new KeyError(`${label} is not set`);
  const key = Buffer.from(b64, 'base64');
  if (key.length !== 32) throw new KeyError(`${label} must be 32 bytes, base64 encoded`);
  return key;
}

function kidOf(master: Buffer): number {
  return new Uint8Array(hkdfSync('sha256', master, Buffer.alloc(0), 'poltergeist/kid', 1))[0] ?? 0;
}

function subkey(master: Buffer, purpose: string): Buffer {
  return Buffer.from(hkdfSync('sha256', master, Buffer.alloc(0), `poltergeist/${purpose}`, 32));
}

export interface Vault {
  encrypt(plaintext: string, purpose: string, aad: string): Buffer;
  decrypt(envelope: Buffer, purpose: string, aad: string): string;
  /** True when the envelope was encrypted with the previous key and should be rewritten. */
  needsRotation(envelope: Buffer): boolean;
}

/** Envelope: version(1) | kid(1) | iv(12) | tag(16) | ciphertext. Keys come from POLTERGEIST_SECRET_KEY (+ optional _PREV). */
export function createVault(env: Record<string, string | undefined> = process.env): Vault {
  const current = parseKey(env.POLTERGEIST_SECRET_KEY, 'POLTERGEIST_SECRET_KEY');
  const prev = env.POLTERGEIST_SECRET_KEY_PREV ? parseKey(env.POLTERGEIST_SECRET_KEY_PREV, 'POLTERGEIST_SECRET_KEY_PREV') : undefined;
  const curKid = kidOf(current);
  const prevKid = prev ? kidOf(prev) : undefined;

  return {
    encrypt(plaintext, purpose, aad) {
      const iv = randomBytes(12);
      const c = createCipheriv('aes-256-gcm', subkey(current, purpose), iv);
      c.setAAD(Buffer.from(aad));
      const ct = Buffer.concat([c.update(plaintext, 'utf8'), c.final()]);
      return Buffer.concat([Buffer.from([VERSION, curKid]), iv, c.getAuthTag(), ct]);
    },
    decrypt(envelope, purpose, aad) {
      if (envelope.length < 30 || envelope[0] !== VERSION) throw new KeyError('unrecognized ciphertext');
      const kid = envelope[1];
      const candidates = [
        ...(kid === curKid ? [current] : []),
        ...(prev && kid === prevKid ? [prev] : []),
      ];
      if (candidates.length === 0) throw new KeyError('no key matches this ciphertext');
      const iv = envelope.subarray(2, 14);
      const tag = envelope.subarray(14, 30);
      const ct = envelope.subarray(30);
      for (const master of candidates) {
        try {
          const d = createDecipheriv('aes-256-gcm', subkey(master, purpose), iv);
          d.setAAD(Buffer.from(aad));
          d.setAuthTag(tag);
          return Buffer.concat([d.update(ct), d.final()]).toString('utf8');
        } catch {
          // try next candidate
        }
      }
      throw new KeyError('decryption failed');
    },
    needsRotation(envelope) {
      return envelope[1] !== curKid;
    },
  };
}

/** Purpose and AAD for OAuth tokens at rest. Shared so mcp-social (writer) and mcp-analytics (reader) cannot drift apart. */
export const TOKEN_PURPOSE = 'oauth-tokens';
export const tokenAad = (platform: string, accountId: string): string => `${platform}:${accountId}`;
