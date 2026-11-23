import { randomBytes } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openAndMigrate, mintApprovalToken } from '@poltergeist/shared';
import { buildContext, type AppContext, type Role } from '../src/context.ts';
import { MIGRATIONS } from '../src/db/migrations.ts';
import { insertDraft, type DraftRow } from '../src/domain/drafts.ts';
import { sha256File } from '../src/domain/hash.ts';
import type { Platform } from '../src/domain/limits.ts';
import { DryRunPublisher } from '../src/platforms/dryrun.ts';
import type { PostRef, PublishCtx, Publisher } from '../src/platforms/types.ts';

export const APPROVAL_KEY = randomBytes(32).toString('base64');

export function tmpDir(): string {
  return mkdtempSync(join(tmpdir(), 'pg-social-'));
}

export class MockPublisher implements Publisher {
  readonly platform: Platform;
  readonly dryRun = false;
  calls = 0;
  reconcileCalls = 0;
  onPublish: (d: DraftRow, c: PublishCtx) => Promise<PostRef> = async (d) => ({ platformPostId: `p_${d.id}`, url: `https://x.test/${d.id}`, dryRun: false });
  onReconcile: (cp: Record<string, unknown>) => Promise<PostRef | null> = async () => null;
  constructor(platform: Platform = 'x') {
    this.platform = platform;
  }
  async publish(d: DraftRow, c: PublishCtx) {
    this.calls++;
    return this.onPublish(d, c);
  }
  async reconcile(_d: DraftRow, cp: Record<string, unknown>) {
    this.reconcileCalls++;
    return this.onReconcile(cp);
  }
}

export interface Fixture {
  ctx: AppContext;
  studio: AppContext;
  mock: MockPublisher;
  clip: string;
  dir: string;
  newDraft(over?: Partial<{ platform: Platform; caption: string; hashtags: string[] }>): Promise<DraftRow>;
  approvalToken(d: DraftRow, over?: Partial<{ rev: number; h: string }>, now?: number): string;
}

export function makeFixture(opts: { now?: () => number; live?: boolean } = {}): Fixture {
  const dir = tmpDir();
  const clip = join(dir, 'clip.mp4');
  writeFileSync(clip, randomBytes(2048));
  const db = openAndMigrate(':memory:', MIGRATIONS);
  const mock = new MockPublisher();
  const env = { POLTERGEIST_OUTPUT_DIR: dir, POLTERGEIST_APPROVAL_KEY: APPROVAL_KEY } as NodeJS.ProcessEnv;
  const overrides = { now: opts.now, selectPublisher: (p: Platform) => (opts.live === false ? new DryRunPublisher(p, 0) : mock) };
  const ctx = buildContext(db, 'agent', env, overrides);
  const studio = buildContext(db, 'studio' as Role, env, overrides);
  return {
    ctx, studio, mock, clip, dir,
    async newDraft(over = {}) {
      return insertDraft(db, {
        clip_id: 'c1', clip_path: clip, clip_sha256: await sha256File(clip),
        platform: over.platform ?? 'x', account_id: 'acct', caption: over.caption ?? 'hello world',
        hashtags: over.hashtags ?? ['spooky'], title: (over.platform ?? 'x') === 'youtube' ? 'A title' : null, privacy: 'private',
      }, ctx.limits, 'agent', ctx.now());
    },
    approvalToken(d, o = {}, now) {
      return mintApprovalToken(APPROVAL_KEY, { draft: d.id, rev: o.rev ?? d.rev, h: o.h ?? d.content_hash }, now).token;
    },
  };
}
