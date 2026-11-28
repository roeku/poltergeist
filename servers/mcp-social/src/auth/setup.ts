import { ToolError } from '@poltergeist/shared';
import type { AppContext } from '../context.ts';
import type { Platform } from '../domain/limits.ts';
import { envApp, providerFor, type Provider, type StoredApp } from './providers.ts';
import { getVault } from './tokens.ts';
import { bundledApp } from './bundled.ts';

const PURPOSE = 'app-secret';
/** Instagram and Facebook share one Meta app, saved under 'facebook'. */
const appKey = (platform: Platform): Platform => (platform === 'instagram' ? 'facebook' : platform);
const aadFor = (platform: Platform) => `app:${appKey(platform)}`;
interface Row {
  client_id: string | null;
  client_secret_enc: Buffer | null;
  simulate: number;
}
const row = (ctx: AppContext, platform: Platform) =>
  ctx.db.prepare('SELECT client_id, client_secret_enc, simulate FROM platform_setup WHERE platform = ?').get(platform) as Row | undefined;
const appRow = (ctx: AppContext, platform: Platform) => row(ctx, appKey(platform));

/** The app credentials saved in the Studio, decrypted. A secret that cannot be decrypted (key changed) counts as missing. */
export function storedApp(ctx: AppContext, platform: Platform): StoredApp {
  const r = appRow(ctx, platform);
  if (!r?.client_id) return {};
  let clientSecret: string | undefined;
  if (r.client_secret_enc) {
    try {
      clientSecret = getVault(ctx).decrypt(r.client_secret_enc, PURPOSE, aadFor(platform));
    } catch {
      clientSecret = undefined;
    }
  }
  return { clientId: r.client_id, clientSecret };
}

export type AppSource = 'env' | 'saved' | 'bundled' | 'none';

/** Whose app applies, in order: environment variables, the person's own app saved in the Studio, the app that ships with Poltergeist. */
export function appSource(ctx: AppContext, platform: Platform): AppSource {
  if (envApp(platform, ctx.env).id) return 'env';
  if (appRow(ctx, platform)?.client_id) return 'saved';
  return bundledApp(ctx.env, platform).clientId ? 'bundled' : 'none';
}

/** The provider with whichever credentials apply (see appSource). */
export function providerOf(ctx: AppContext, platform: Platform): Provider {
  const source = appSource(ctx, platform);
  const stored = source === 'saved' ? storedApp(ctx, platform) : source === 'bundled' ? bundledApp(ctx.env, platform) : {};
  return providerFor(platform, ctx.endpoints, ctx.env, stored);
}

export const simulating = (ctx: AppContext, platform: Platform): boolean => row(ctx, platform)?.simulate === 1;

const ID_RULES: Record<Platform, { re: RegExp; hint: string }> = {
  x: { re: /^[A-Za-z0-9_-]{10,120}$/, hint: 'An X OAuth 2.0 Client ID is a string of letters, digits, dashes and underscores.' },
  youtube: { re: /^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/, hint: 'A Google client ID ends in .apps.googleusercontent.com.' },
  tiktok: { re: /^[A-Za-z0-9]{10,64}$/, hint: 'A TikTok client key is a string of letters and digits.' },
  facebook: { re: /^[0-9]{10,20}$/, hint: 'A Meta App ID is a number with 15 or 16 digits.' },
  instagram: { re: /^[0-9]{10,20}$/, hint: 'A Meta App ID is a number with 15 or 16 digits.' },
};

/** Saves the app's client id and, when given, its secret (encrypted). Changing the app signs the account out, since its tokens belong to the old app. */
export function saveApp(ctx: AppContext, requested: Platform, clientId: string, clientSecret?: string): void {
  const platform = appKey(requested);
  const id = clientId.trim();
  const rule = ID_RULES[platform];
  if (!rule.re.test(id)) throw new ToolError('INVALID_INPUT', rule.hint, { fields: [{ field: 'client_id', reason: 'unexpected format' }] });
  if (platform !== 'x' && !clientSecret?.trim() && !storedApp(ctx, platform).clientSecret) {
    throw new ToolError('INVALID_INPUT', `${platform === 'tiktok' ? 'TikTok' : platform === 'facebook' ? 'Meta' : 'Google'} needs the app secret too.`, { fields: [{ field: 'client_secret', reason: 'required' }] });
  }
  const vault = getVault(ctx);
  const before = row(ctx, platform);
  const secretEnc = clientSecret?.trim() ? vault.encrypt(clientSecret.trim(), PURPOSE, aadFor(platform)) : before?.client_id === id ? before.client_secret_enc : null;
  ctx.db.transaction(() => {
    ctx.db
      .prepare(
        `INSERT INTO platform_setup (platform, client_id, client_secret_enc, simulate, updated_at) VALUES (?,?,?,0,?)
         ON CONFLICT(platform) DO UPDATE SET client_id=excluded.client_id, client_secret_enc=excluded.client_secret_enc, updated_at=excluded.updated_at`,
      )
      .run(platform, id, secretEnc, ctx.now());
    // A different app cannot use tokens issued to the old one: its accounts must sign in again.
    if (before?.client_id && before.client_id !== id) {
      if (platform === 'facebook') ctx.db.prepare("DELETE FROM accounts WHERE platform IN ('facebook','instagram')").run();
      else ctx.db.prepare('DELETE FROM accounts WHERE platform = ?').run(platform);
    }
  })();
}

export function clearApp(ctx: AppContext, requested: Platform): void {
  const platform = appKey(requested);
  ctx.db.prepare('UPDATE platform_setup SET client_id = NULL, client_secret_enc = NULL, updated_at = ? WHERE platform = ?').run(ctx.now(), platform);
}

export function setSimulate(ctx: AppContext, platform: Platform, simulate: boolean): void {
  ctx.db
    .prepare(
      `INSERT INTO platform_setup (platform, simulate, updated_at) VALUES (?,?,?)
       ON CONFLICT(platform) DO UPDATE SET simulate=excluded.simulate, updated_at=excluded.updated_at`,
    )
    .run(platform, simulate ? 1 : 0, ctx.now());
}
