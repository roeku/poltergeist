import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SCRIPT = resolve(import.meta.dirname, '../../../scripts/setup-env.mjs');
const run = (dir: string) => spawnSync(process.execPath, [SCRIPT, '--dir', dir], { encoding: 'utf8' });
const val = (text: string, k: string) => new RegExp(`^${k}=(.*)$`, 'm').exec(text)?.[1] ?? '';

describe('setup-env', () => {
  it('creates a private .env.local with two fresh 32-byte keys, and prints neither', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pg-env-'));
    writeFileSync(join(dir, '.env.example'), 'POLTERGEIST_SECRET_KEY=\nPOLTERGEIST_APPROVAL_KEY=\nPOLTERGEIST_DEMO=1\nANTHROPIC_API_KEY=\n');
    const r = run(dir);
    expect(r.status).toBe(0);
    const text = readFileSync(join(dir, '.env.local'), 'utf8');
    for (const k of ['POLTERGEIST_SECRET_KEY', 'POLTERGEIST_APPROVAL_KEY']) {
      expect(Buffer.from(val(text, k), 'base64')).toHaveLength(32);
      expect(r.stdout + r.stderr).not.toContain(val(text, k));
    }
    expect(val(text, 'POLTERGEIST_SECRET_KEY')).not.toBe(val(text, 'POLTERGEIST_APPROVAL_KEY'));
    expect(text).toContain('POLTERGEIST_DEMO=1');
    expect(statSync(join(dir, '.env.local')).mode & 0o777).toBe(0o600);
  });

  it('is safe to run again: keeps existing values and only fills what is missing', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pg-env-'));
    writeFileSync(join(dir, '.env.local'), 'POLTERGEIST_SECRET_KEY=keep-this-exactly\nANTHROPIC_API_KEY=sk-ant-mine\n');
    expect(run(dir).status).toBe(0);
    const text = readFileSync(join(dir, '.env.local'), 'utf8');
    expect(val(text, 'POLTERGEIST_SECRET_KEY')).toBe('keep-this-exactly');
    expect(val(text, 'ANTHROPIC_API_KEY')).toBe('sk-ant-mine');
    expect(Buffer.from(val(text, 'POLTERGEIST_APPROVAL_KEY'), 'base64')).toHaveLength(32);
    const again = run(dir);
    expect(again.stdout).toContain('Nothing to generate');
    expect(readFileSync(join(dir, '.env.local'), 'utf8')).toBe(text);
  });
});
