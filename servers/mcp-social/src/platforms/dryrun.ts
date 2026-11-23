import { createHash } from 'node:crypto';
import type { DraftRow } from '../domain/drafts.ts';
import type { Platform } from '../domain/limits.ts';
import type { PostRef, PublishCtx, Publisher } from './types.ts';

/** Simulates publishing. Never contacts a platform. */
export class DryRunPublisher implements Publisher {
  readonly platform: Platform;
  readonly dryRun = true;
  private readonly delayMs: number;
  constructor(platform: Platform, delayMs = 400) {
    this.platform = platform;
    this.delayMs = delayMs;
  }

  private ref(d: DraftRow): PostRef {
    const id = createHash('sha256').update(d.idempotency_key).digest('hex').slice(0, 12);
    return { platformPostId: `dry_${id}`, url: `https://example.invalid/${d.platform}/${id}`, dryRun: true };
  }

  async publish(d: DraftRow, ctx: PublishCtx): Promise<PostRef> {
    await ctx.progress(0, 1, 'simulating upload');
    if (this.delayMs > 0) await new Promise((r) => setTimeout(r, this.delayMs));
    ctx.signal.throwIfAborted();
    await ctx.progress(1, 1, 'simulated');
    return this.ref(d);
  }

  async reconcile(): Promise<PostRef | null> {
    return null;
  }
}
