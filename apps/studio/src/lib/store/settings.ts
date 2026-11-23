import { createVault, type Vault } from '@poltergeist/shared/crypto';
import type { Db } from '@poltergeist/shared/db';
import type { Env } from '../env.ts';
import { isNamed } from '../errors.ts';

const PURPOSE = 'studio-settings';

export class SecretKeyMissing extends Error {
  constructor() {
    super('POLTERGEIST_SECRET_KEY is not set. Run `npm run setup:env`, then restart the Studio.');
    this.name = 'SecretKeyMissing';
  }
}

export function vaultFor(env: Env): Vault {
  try {
    return createVault(env);
  } catch (e) {
    if (isNamed(e, 'KeyError')) throw new SecretKeyMissing();
    throw e;
  }
}

/** Encrypted key/value store. Values are JSON, encrypted with AES-256-GCM, bound to their key name. */
export class SettingsStore {
  private vault?: Vault;
  constructor(
    private readonly db: Db,
    private readonly env: Env = process.env,
    private readonly now: () => number = () => Date.now(),
  ) {}

  private v(): Vault {
    return (this.vault ??= vaultFor(this.env));
  }

  get<T>(key: string): T | undefined {
    const row = this.db.prepare('SELECT value_enc FROM settings WHERE key = ?').get(key) as { value_enc: Buffer } | undefined;
    if (!row) return undefined;
    try {
      return JSON.parse(this.v().decrypt(row.value_enc, PURPOSE, key)) as T;
    } catch (e) {
      if (isNamed(e, 'SecretKeyMissing')) throw e;
      return undefined; // wrong key or tampered value: behave as "not set" so the user can enter it again
    }
  }

  set(key: string, value: unknown): void {
    const enc = this.v().encrypt(JSON.stringify(value), PURPOSE, key);
    this.db
      .prepare('INSERT INTO settings (key, value_enc, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_enc = excluded.value_enc, updated_at = excluded.updated_at')
      .run(key, enc, this.now());
  }

  delete(key: string): void {
    this.db.prepare('DELETE FROM settings WHERE key = ?').run(key);
  }
}
