import type { DraftRow } from '../domain/drafts.ts';
import type { Platform } from '../domain/limits.ts';

export interface PostRef {
  platformPostId: string;
  url: string;
  dryRun: boolean;
}

export type FailureKind = 'rate_limited' | 'auth' | 'platform';

/** Thrown by publishers. The publish flow maps it to RATE_LIMITED, AUTH_REQUIRED, or PLATFORM_ERROR. */
export class PublishFailure extends Error {
  readonly kind: FailureKind;
  readonly category: string;
  readonly retryAfterS?: number;
  constructor(kind: FailureKind, category: string, message: string, retryAfterS?: number) {
    super(message);
    this.name = 'PublishFailure';
    this.kind = kind;
    this.category = category;
    this.retryAfterS = retryAfterS;
  }
}

export interface PublishCtx {
  signal: AbortSignal;
  /** Persisted state from a previous attempt (X media_id, YouTube session URI). */
  checkpoint: Record<string, unknown>;
  save(checkpoint: Record<string, unknown>): void;
  progress(done: number, total?: number, message?: string): Promise<void>;
}

export interface Publisher {
  readonly platform: Platform;
  readonly dryRun: boolean;
  publish(draft: DraftRow, ctx: PublishCtx): Promise<PostRef>;
  /** After a crash: did the platform already create the post? */
  reconcile(draft: DraftRow, checkpoint: Record<string, unknown>): Promise<PostRef | null>;
}
