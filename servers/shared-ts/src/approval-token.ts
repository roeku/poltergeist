import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const APPROVAL_AUD = 'poltergeist-social';
export const APPROVAL_TTL_MS = 10 * 60 * 1000;

export interface ApprovalClaims {
  draft: string;
  rev: number;
  /** Content hash the user saw on the card. */
  h: string;
  /** The user who approved. The server checks it against the user the request runs as. */
  sub: string;
  jti: string;
  exp: number; // epoch ms
  aud: string;
  act: 'approve';
}

export type TokenFailure = 'malformed' | 'signature' | 'expired' | 'audience' | 'user';

const SUB_RE = /^[A-Za-z0-9_-]{1,64}$/;
export class ApprovalTokenError extends Error {
  readonly reason: TokenFailure;
  constructor(reason: TokenFailure) {
    super(`approval token rejected: ${reason}`);
    this.name = 'ApprovalTokenError';
    this.reason = reason;
  }
}

const b64u = (b: Buffer | string) => Buffer.from(b).toString('base64url');

function sign(key: string, payload: string): Buffer {
  return createHmac('sha256', Buffer.from(key, 'base64')).update(payload).digest();
}

export function parseApprovalKey(key: string | undefined): string {
  if (!key || Buffer.from(key, 'base64').length < 32) {
    throw new Error('POLTERGEIST_APPROVAL_KEY must be at least 32 bytes, base64 encoded');
  }
  return key;
}

export function mintApprovalToken(
  key: string,
  input: { draft: string; rev: number; h: string; sub?: string },
  now = Date.now(),
): { token: string; claims: ApprovalClaims } {
  const sub = input.sub ?? 'local';
  if (!SUB_RE.test(sub)) throw new Error('invalid approval subject');
  const claims: ApprovalClaims = {
    draft: input.draft,
    rev: input.rev,
    h: input.h,
    sub,
    jti: randomBytes(16).toString('hex'),
    exp: now + APPROVAL_TTL_MS,
    aud: APPROVAL_AUD,
    act: 'approve',
  };
  const payload = b64u(JSON.stringify(claims));
  return { token: `${payload}.${b64u(sign(key, payload))}`, claims };
}

export function verifyApprovalToken(key: string, token: string, now = Date.now(), expectedSub?: string): ApprovalClaims {
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) throw new ApprovalTokenError('malformed');
  const [payload, sig] = parts as [string, string];
  const expected = sign(key, payload);
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new ApprovalTokenError('signature');
  let claims: ApprovalClaims;
  try {
    claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    throw new ApprovalTokenError('malformed');
  }
  if (claims.aud !== APPROVAL_AUD || claims.act !== 'approve') throw new ApprovalTokenError('audience');
  if (typeof claims.exp !== 'number' || claims.exp <= now) throw new ApprovalTokenError('expired');
  if (typeof claims.sub !== 'string' || !SUB_RE.test(claims.sub)) throw new ApprovalTokenError('malformed');
  if (expectedSub !== undefined && claims.sub !== expectedSub) throw new ApprovalTokenError('user');
  return claims;
}
