/** Migration 3 (Req 29.1): connections become accounts, drafts and platform_setup are rebuilt, nothing is lost. */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openAndMigrate } from '@poltergeist/shared';
import { describe, expect, it } from 'vitest';
import { MIGRATIONS } from '../src/db/migrations.ts';
describe('migration 3: accounts', () => {
  it('moves the connection, keeps drafts, posts, audit and attempts linked, and widens the platforms', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'pg-social-')), 'social.db');
    const v2 = openAndMigrate(path, MIGRATIONS.filter((m) => m.version <= 2));
    v2.prepare("INSERT INTO connections (platform, account_id, handle, state, access_token_enc, refresh_token_enc, expires_at, scopes, updated_at) VALUES ('youtube','UC123','My channel','connected',x'0102',x'0304',99,'s',1)").run();
    v2.prepare("INSERT INTO drafts (id, clip_id, clip_path, clip_sha256, platform, account_id, caption, hashtags, title, privacy, state, rev, content_hash, idempotency_key, created_at, updated_at) VALUES ('d_0000000001','clip_a','/c/a.mp4','h','youtube','UC123','cap','[]','t','private','PUBLISHED',2,'hash','idem1',1,2)").run();
    v2.prepare("INSERT INTO draft_audit (draft_id, from_state, to_state, actor, event, at) VALUES ('d_0000000001','APPROVED','PUBLISHED','system','published',3)").run();
    v2.prepare("INSERT INTO publish_attempts (draft_id, status, started_at) VALUES ('d_0000000001','done',3)").run();
    v2.prepare("INSERT INTO posts (draft_id, platform, platform_post_id, url, published_at) VALUES ('d_0000000001','youtube','vid1','https://youtu.be/vid1',4)").run();
    v2.prepare("INSERT INTO platform_setup (platform, client_id, simulate, updated_at) VALUES ('youtube','cid',1,5)").run();
    v2.close();
    const db = openAndMigrate(path, MIGRATIONS);
    expect(db.pragma('user_version', { simple: true })).toBe(MIGRATIONS.at(-1)!.version);
    const acct = db.prepare('SELECT * FROM accounts').all() as Record<string, unknown>[];
    expect(acct).toHaveLength(1);
    expect(acct[0]).toMatchObject({ platform: 'youtube', external_id: 'UC123', handle: 'My channel', state: 'connected', expires_at: 99, scopes: 's' });
    expect(String(acct[0]!.id)).toMatch(/^acct_[0-9a-f]{16}$/);
    expect(Buffer.from(acct[0]!.access_token_enc as Uint8Array).toString('hex')).toBe('0102');
    expect(db.prepare('SELECT content_hash, rev FROM drafts').get()).toEqual({ content_hash: 'hash', rev: 2 });
    expect(db.prepare('SELECT * FROM v_published_posts_v1').get()).toMatchObject({ draft_id: 'd_0000000001', account_id: 'UC123', url: 'https://youtu.be/vid1' });
    expect(db.prepare('SELECT platform, account_id FROM v_connections_v1').all()).toEqual([{ platform: 'youtube', account_id: 'UC123' }]);
    expect(db.prepare('SELECT client_id, simulate FROM platform_setup').get()).toEqual({ client_id: 'cid', simulate: 1 });
    expect(db.pragma('foreign_key_check')).toEqual([]);
    // The children still point at drafts: a post for a missing draft is refused.
    expect(() => db.prepare("INSERT INTO posts (draft_id, platform, platform_post_id, url, published_at) VALUES ('d_missing','x','1','u',1)").run()).toThrow(/FOREIGN KEY/);
    // TikTok and the others now fit.
    db.prepare("INSERT INTO accounts (id, platform, external_id, state, created_at, updated_at) VALUES ('acct_0000000000000001','tiktok','open1','connected',1,1)").run();
    db.close();
  });
});
