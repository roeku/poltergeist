import { createHash } from 'node:crypto';
import { randomBytes } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TOKEN_PURPOSE, createVault, openAndMigrate, tokenAad, type Db } from '@poltergeist/shared';
// The social schema is the contract we read through views, so tests use the real migrations.
import { MIGRATIONS as SOCIAL_MIGRATIONS } from '../../mcp-social/src/db/migrations.ts';
import { buildContext, type AppContext } from '../src/context.ts';
import { MIGRATIONS } from '../src/db/migrations.ts';
import type { Platform } from '../src/platforms/types.ts';

export const SECRET = randomBytes(32).toString('base64');
export const T0 = Date.parse('2026-11-20T12:00:00Z');
export const HOUR = 3600 * 1000;

export function tmpDir() {
  return mkdtempSync(join(tmpdir(), 'pg-analytics-'));
}

let counter = 0;
export const newDraftId = () => `d_${(++counter).toString(16).padStart(10, '0')}`;

export class SocialFixture {
  dir = tmpDir();
  path = join(this.dir, 'social.db');
  db: Db = openAndMigrate(this.path, SOCIAL_MIGRATIONS);

  addPost(o: { platform?: Platform; publishedAt: number; dryRun?: boolean; postId?: string; clipId?: string; caption?: string; id?: string; accountId?: string }) {
    const id = o.id ?? newDraftId();
    const platform = o.platform ?? 'x';
    this.db
      .prepare(
        `INSERT INTO drafts (id, clip_id, clip_path, clip_sha256, platform, account_id, caption, hashtags, title, privacy, state, rev, content_hash, idempotency_key, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,'PUBLISHED',1,'h',?,?,?)`,
      )
      .run(id, o.clipId ?? `clip_${id}`, '/x.mp4', 'sha', platform, o.accountId ?? 'acct1', o.caption ?? `caption for ${id}`, '["spooky"]', platform === 'youtube' ? 'A title' : null, 'private', `idem_${id}`, o.publishedAt, o.publishedAt);
    this.db
      .prepare('INSERT INTO posts (draft_id, platform, platform_post_id, url, published_at, dry_run) VALUES (?,?,?,?,?,?)')
      .run(id, platform, o.postId ?? `post_${id}`, `https://example.test/${id}`, o.publishedAt, o.dryRun ? 1 : 0);
    return { id, postId: o.postId ?? `post_${id}`, platform };
  }

  connect(platform: Platform, o: { token?: string; expiresAt?: number | null; state?: 'connected' | 'NEEDS_REAUTH'; accountId?: string } = {}) {
    const accountId = o.accountId ?? 'acct1';
    const vault = createVault({ POLTERGEIST_SECRET_KEY: SECRET });
    this.db
      .prepare(
        `INSERT INTO accounts (id, platform, external_id, handle, state, access_token_enc, refresh_token_enc, expires_at, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(platform, external_id) DO UPDATE SET state=excluded.state, access_token_enc=excluded.access_token_enc, expires_at=excluded.expires_at`,
      )
      .run(`acct_${createHash('sha256').update(`${platform}:${accountId}`).digest('hex').slice(0, 16)}`, platform, accountId, '@ghost', o.state ?? 'connected', vault.encrypt(o.token ?? `tok_${platform}`, TOKEN_PURPOSE, tokenAad(platform, accountId)), vault.encrypt('refresh-secret', TOKEN_PURPOSE, tokenAad(platform, accountId)), o.expiresAt === undefined ? T0 + 10 * HOUR : o.expiresAt, T0, T0);
  }
}

export interface Harness {
  ctx: AppContext;
  social: SocialFixture;
  api: FakeApi;
  clock: { now: number };
}

export async function harness(env: Record<string, string> = {}): Promise<Harness> {
  const api = await new FakeApi().start();
  const social = new SocialFixture();
  const clock = { now: T0 };
  const ctx = buildContext(openAndMigrate(':memory:', MIGRATIONS), { POLTERGEIST_SECRET_KEY: SECRET, ...env } as NodeJS.ProcessEnv, {
    socialDbPath: social.path, now: () => clock.now, endpoints: api.endpoints(),
  });
  return { ctx, social, api, clock };
}

export interface Recorded {
  method: string;
  url: string;
  authorization?: string;
}

/** Fake X and YouTube metric endpoints. */
export class FakeApi {
  server!: Server;
  base = '';
  requests: Recorded[] = [];
  tweets: Record<string, { public_metrics?: Record<string, number>; mediaViews?: number }> = {};
  videos: Record<string, Record<string, string>> = {};
  analytics: Record<string, (number | null)[] | null> = {};
  analyticsStatus = 200;
  tiktok: Record<string, { views: number; likes: number }> = {};
  tiktokStatus = 200;
  tiktokError = 'ok';
  force: ((url: string) => { status: number; headers?: Record<string, string> } | undefined) | undefined;

  async start() {
    this.server = createServer((req, res) => {
      const url = req.url ?? '';
      this.requests.push({ method: req.method ?? '', url, authorization: req.headers.authorization });
      const f = this.force?.(url);
      const send = (status: number, body: unknown, headers: Record<string, string> = {}) => {
        res.writeHead(status, { 'content-type': 'application/json', ...headers });
        res.end(JSON.stringify(body));
      };
      if (f) return send(f.status, {}, f.headers);
      const u = new URL(url, 'http://x');
      if (u.pathname === '/2/tweets') {
        const ids = (u.searchParams.get('ids') ?? '').split(',');
        const data = ids.filter((i) => this.tweets[i]).map((i) => ({ id: i, public_metrics: this.tweets[i]!.public_metrics, attachments: this.tweets[i]!.mediaViews !== undefined ? { media_keys: [`mk_${i}`] } : undefined }));
        const media = ids.filter((i) => this.tweets[i]?.mediaViews !== undefined).map((i) => ({ media_key: `mk_${i}`, public_metrics: { view_count: this.tweets[i]!.mediaViews } }));
        return send(200, { data, includes: { media } });
      }
      if (u.pathname === '/tt/v2/video/query/') {
        return void readJson(req).then((b) => {
          const ids = ((b as { filters?: { video_ids?: string[] } }).filters?.video_ids ?? []);
          const videos = ids.filter((i) => this.tiktok[i]).map((i) => `{"id":${i},"view_count":${this.tiktok[i]!.views},"like_count":${this.tiktok[i]!.likes},"comment_count":3,"share_count":2}`);
          res.writeHead(this.tiktokStatus, { 'content-type': 'application/json' });
          res.end(this.tiktokStatus === 200 ? `{"data":{"videos":[${videos.join(',')}]},"error":{"code":"ok"}}` : JSON.stringify({ error: { code: this.tiktokError } }));
        });
      }
      if (u.pathname === '/youtube/v3/videos') {
        const ids = (u.searchParams.get('id') ?? '').split(',');
        return send(200, { items: ids.filter((i) => this.videos[i]).map((i) => ({ id: i, statistics: this.videos[i] })) });
      }
      if (u.pathname === '/v2/reports') {
        if (this.analyticsStatus !== 200) return send(this.analyticsStatus, {});
        const id = (u.searchParams.get('filters') ?? '').replace('video==', '');
        const row = this.analytics[id];
        return send(200, { columnHeaders: [{ name: 'shares' }, { name: 'averageViewDuration' }, { name: 'averageViewPercentage' }], rows: row ? [row] : [] });
      }
      send(404, {});
    });
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r));
    this.base = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }
  stop() {
    this.server.close();
  }
  endpoints() {
    return { xApi: this.base, googleApi: this.base, youtubeAnalytics: this.base, tiktokApi: `${this.base}/tt` };
  }
  count(prefix: string) {
    return this.requests.filter((r) => r.url.startsWith(prefix)).length;
  }
}

function readJson(req: import('node:http').IncomingMessage): Promise<unknown> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString() || '{}'));
      } catch {
        resolve({});
      }
    });
  });
}
export const tool = { signal: new AbortController().signal, progress: async () => {} };
