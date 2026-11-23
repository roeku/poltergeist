import { homedir } from 'node:os';

const SENSITIVE_KEY = /(token|secret|password|passwd|authorization|api[_-]?key|verifier|cookie|credential|private[_-]?key)/i;
const PATTERNS: RegExp[] = [
  /Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /\bsk-[A-Za-z0-9_-]{12,}/g, // OpenAI / Anthropic style keys
  /\bAIza[0-9A-Za-z_-]{20,}/g, // Google API keys
  /\bya29\.[0-9A-Za-z_-]{20,}/g, // Google OAuth access tokens
  /\b(code|state|code_verifier|access_token|refresh_token|client_secret)=([^&\s"']{6,})/gi,
];
const MASK = '[REDACTED]';

function secretEnvValues(): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(process.env)) {
    if (v && v.length >= 8 && SENSITIVE_KEY.test(k)) out.push(v);
  }
  return out;
}

export function redactString(input: string): string {
  let s = input;
  for (const v of secretEnvValues()) s = s.split(v).join(MASK);
  for (const re of PATTERNS) {
    s = s.replace(re, (m, key) => (typeof key === 'string' && m.includes('=') ? `${key}=${MASK}` : MASK));
  }
  const home = homedir();
  if (home && home !== '/') s = s.split(home).join('~');
  return s;
}

/** Deep-redacts strings and values under sensitive-looking keys. Returns a copy. */
export function redact<T>(value: T, depth = 0): T {
  if (depth > 8) return MASK as unknown as T;
  if (typeof value === 'string') return redactString(value) as unknown as T;
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1)) as unknown as T;
  if (value instanceof Error) {
    return { name: value.name, message: redactString(value.message) } as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEY.test(k) && v != null ? MASK : redact(v, depth + 1);
    }
    return out as T;
  }
  return value;
}
