/**
 * One user's encrypted settings in Postgres (design 14.13). Values are JSON, AES-256-GCM with POLTERGEIST_SECRET_KEY,
 * bound to `user:<id>:<key>`, so a row copied to another user or key does not decrypt.
 */
import { and, eq } from 'drizzle-orm';
import type { Vault } from '@poltergeist/shared/crypto';
import type { SettingsBackend } from '../agent/llm.ts';
import { getDb } from '../db/client.ts';
import { user, userSettings } from '../db/schema.ts';
import { isNamed } from '../errors.ts';
import type { Env } from '../env.ts';
import { vaultFor } from './settings.ts';

const PURPOSE = 'studio-user-settings';

export class UserSettings implements SettingsBackend {
  private vault?: Vault;
  constructor(
    private readonly userId: string,
    private readonly env: Env = process.env,
    /** The single local user's settings before Revision 2, read once and copied over. */
    private readonly legacy?: SettingsBackend,
  ) {}

  private v(): Vault {
    return (this.vault ??= vaultFor(this.env));
  }

  private aad(key: string): string {
    return `user:${this.userId}:${key}`;
  }

  async get<T>(key: string): Promise<T | undefined> {
    const db = await getDb();
    const rows = await db.select({ v: userSettings.valueEnc }).from(userSettings).where(and(eq(userSettings.userId, this.userId), eq(userSettings.key, key))).limit(1);
    const row = rows[0];
    if (!row) {
      const old = this.legacy ? await this.legacy.get<T>(key) : undefined;
      if (old !== undefined) await this.set(key, old);
      return old;
    }
    try {
      return JSON.parse(this.v().decrypt(Buffer.from(row.v, 'base64'), PURPOSE, this.aad(key))) as T;
    } catch (e) {
      if (isNamed(e, 'SecretKeyMissing')) throw e;
      return undefined; // wrong key or tampered value: behave as "not set" so the user can enter it again
    }
  }

  async set(key: string, value: unknown): Promise<void> {
    const db = await getDb();
    if (this.userId === 'local') {
      // The local development user has no sign-up; give it a row so its settings have an owner.
      await db.insert(user).values({ id: 'local', name: 'You', email: 'local@poltergeist.invalid', emailVerified: true }).onConflictDoNothing();
    }
    const valueEnc = this.v().encrypt(JSON.stringify(value), PURPOSE, this.aad(key)).toString('base64');
    await db
      .insert(userSettings)
      .values({ userId: this.userId, key, valueEnc, updatedAt: new Date() })
      .onConflictDoUpdate({ target: [userSettings.userId, userSettings.key], set: { valueEnc, updatedAt: new Date() } });
  }

  async delete(key: string): Promise<void> {
    const db = await getDb();
    await db.delete(userSettings).where(and(eq(userSettings.userId, this.userId), eq(userSettings.key, key)));
    if (this.legacy) await this.legacy.delete(key); // so it is not copied back on the next read
  }
}
