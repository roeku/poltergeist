/**
 * Background jobs for the render worker, with the same shape as the media server's (servers/mcp-media/src/mcp_media/jobs.py):
 * a start tool returns a job id at once, `get_job` reports it, state is saved in the workspace's folder, and every state
 * change is POSTed to the callback URL signed with HMAC-SHA256 under a per-job key derived from POLTERGEIST_CALLBACK_KEY.
 * One running job per workspace at a time; at most `hostCap` across workspaces.
 */
import { createHmac, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ToolError, log, redact } from '@poltergeist/shared';
export const JOB_ID_RE = /^job_[0-9a-f]{16}$/;
export const QUEUE_PER_USER = 20;
export type JobState = 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
export interface JobPublic {
  type: 'job';
  job_id: string;
  kind: string;
  state: JobState;
  pct: number;
  stage: string | null;
  created_at: number;
  updated_at: number;
  result: Record<string, unknown> | null;
  error: { code: string; message: string; details: unknown } | null;
}
export interface Reporter {
  progress(fraction: number, stage?: string): void;
}
export type Runner = (r: Reporter, signal: AbortSignal) => Promise<Record<string, unknown>>;
export function jobKey(callbackKey: string, jobId: string): Buffer {
  return createHmac('sha256', callbackKey).update(`poltergeist-job:${jobId}`).digest();
}
export function signBody(callbackKey: string, jobId: string, body: string): string {
  return 'sha256=' + createHmac('sha256', jobKey(callbackKey, jobId)).update(body).digest('hex');
}
interface Job extends JobPublic {
  scope: string;
  folder: string;
  callbackUrl: string | null;
  seq: number;
  controller: AbortController;
  lastSent: number;
}
export interface JobManagerOptions {
  hostCap: number;
  callbackKey?: string;
  callbackHosts: string[];
  fetch?: typeof fetch;
  progressEveryMs?: number;
}
class Semaphore {
  private free: number;
  private readonly waiters: (() => void)[] = [];
  constructor(n: number) {
    this.free = Math.max(1, n);
  }
  async acquire(): Promise<() => void> {
    if (this.free > 0) this.free--;
    else await new Promise<void>((r) => this.waiters.push(r));
    return () => {
      const next = this.waiters.shift();
      if (next) next();
      else this.free++;
    };
  }
}
export class JobManager {
  private readonly jobs = new Map<string, Job>();
  private readonly active = new Map<string, string[]>();
  private readonly tails = new Map<string, Promise<void>>();
  private readonly slots: Semaphore;
  private readonly opts: JobManagerOptions;
  private readonly doFetch: typeof fetch;
  constructor(opts: JobManagerOptions) {
    this.opts = opts;
    this.slots = new Semaphore(opts.hostCap);
    this.doFetch = opts.fetch ?? fetch;
  }
  private file(folder: string, id: string) {
    return join(folder, `${id}.json`);
  }
  private pub(j: Job): JobPublic {
    return { type: 'job', job_id: j.job_id, kind: j.kind, state: j.state, pct: Math.round(j.pct * 1e4) / 1e4, stage: j.stage, created_at: j.created_at, updated_at: j.updated_at, result: j.result, error: j.error };
  }
  private save(j: Job): void {
    const f = this.file(j.folder, j.job_id);
    const tmp = `${f}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(redact(this.pub(j))), { mode: 0o600 });
    renameSync(tmp, f);
  }
  checkCallback(url: string | undefined): string | null {
    if (url === undefined) return null;
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      throw new ToolError('INVALID_INPUT', 'The callback must be an https URL', { fields: [{ field: 'callback_url', reason: 'not a URL' }] });
    }
    const loopback = u.hostname === '127.0.0.1' || u.hostname === 'localhost';
    if (!this.opts.callbackKey) throw new ToolError('DEPENDENCY_MISSING', 'Job callbacks are not configured on this server', { reason: 'no_callback_key' });
    if ((u.protocol !== 'https:' && !(u.protocol === 'http:' && loopback)) || u.username || u.password || u.hash) {
      throw new ToolError('INVALID_INPUT', 'The callback must be an https URL', { fields: [{ field: 'callback_url', reason: 'https only' }] });
    }
    if (!loopback && !this.opts.callbackHosts.includes(u.hostname.toLowerCase())) {
      throw new ToolError('INVALID_INPUT', 'That callback host is not allowed', { fields: [{ field: 'callback_url', reason: 'host not allowed' }] });
    }
    return url;
  }
  private async notify(j: Job, event: string): Promise<void> {
    if (!j.callbackUrl || !this.opts.callbackKey) return;
    j.seq += 1;
    const body = JSON.stringify({ ...this.pub(j), event, seq: j.seq, sent_at: Date.now() / 1000 });
    const signature = signBody(this.opts.callbackKey, j.job_id, body);
    const attempts = ['done', 'failed', 'cancelled'].includes(event) ? 4 : 1;
    for (let i = 0; i < attempts; i++) {
      try {
        // No redirects: a signed body must only ever reach the configured host.
        const res = await this.doFetch(j.callbackUrl, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10_000), headers: { 'content-type': 'application/json', 'x-poltergeist-job': j.job_id, 'x-poltergeist-signature': signature }, body });
        if (res.status >= 200 && res.status < 300) return;
        log('warn', `job callback answered ${res.status}`, { job: j.job_id, event });
      } catch (e) {
        log('warn', `job callback failed: ${(e as Error).name}`, { job: j.job_id, event });
      }
      if (i + 1 < attempts) await new Promise((r) => setTimeout(r, 2 ** i * 1000));
    }
  }
  start(args: { scope: string; folder: string; kind: string; callbackUrl?: string; run: Runner }): JobPublic {
    const url = this.checkCallback(args.callbackUrl);
    const mine = this.active.get(args.scope) ?? [];
    if (mine.length >= QUEUE_PER_USER) throw new ToolError('RATE_LIMITED', `You already have ${mine.length} renders waiting or running. Wait for some to finish, or cancel some.`, { waiting: mine.length, retry_after_s: 30 });
    mkdirSync(args.folder, { recursive: true, mode: 0o700 });
    const now = Date.now() / 1000;
    const job: Job = {
      type: 'job', job_id: 'job_' + randomBytes(8).toString('hex'), kind: args.kind, state: 'queued', pct: 0,
      stage: mine.length ? `Waiting for ${mine.length} earlier render${mine.length > 1 ? 's' : ''}` : null,
      created_at: now, updated_at: now, result: null, error: null, scope: args.scope, folder: args.folder, callbackUrl: url, seq: 0, controller: new AbortController(), lastSent: 0,
    };
    this.jobs.set(job.job_id, job);
    this.active.set(args.scope, [...mine, job.job_id]);
    this.save(job);
    const prev = this.tails.get(args.scope) ?? Promise.resolve();
    const tail = prev.then(() => this.execute(job, args.run));
    this.tails.set(args.scope, tail);
    void tail.finally(() => {
      if (this.tails.get(args.scope) === tail) this.tails.delete(args.scope);
    });
    return this.pub(job);
  }
  private async execute(job: Job, run: Runner): Promise<void> {
    let release: (() => void) | undefined;
    try {
      if (job.controller.signal.aborted) throw new DOMException('cancelled', 'AbortError');
      release = await this.slots.acquire();
      if (job.controller.signal.aborted) throw new DOMException('cancelled', 'AbortError');
      job.state = 'running';
      job.stage = null;
      job.updated_at = Date.now() / 1000;
      this.save(job);
      await this.notify(job, 'running');
      const every = this.opts.progressEveryMs ?? 2000;
      const result = await run(
        {
          progress: (f, stage) => {
            job.pct = Math.max(job.pct, Math.min(1, f));
            if (stage) job.stage = stage;
            job.updated_at = Date.now() / 1000;
            if (Date.now() - job.lastSent >= every) {
              job.lastSent = Date.now();
              this.save(job);
              void this.notify(job, 'progress');
            }
          },
        },
        job.controller.signal,
      );
      job.state = 'done';
      job.pct = 1;
      job.result = result;
    } catch (e) {
      if (job.controller.signal.aborted) job.state = 'cancelled';
      else if (e instanceof ToolError) {
        job.state = 'failed';
        job.error = { code: e.code, message: e.message, details: e.details ?? {} };
      } else {
        log('error', `render job ${job.job_id} failed: ${(e as Error)?.stack ?? String(e)}`);
        job.state = 'failed';
        job.error = { code: 'INTERNAL_ERROR', message: 'Unexpected error', details: {} };
      }
    } finally {
      release?.();
    }
    job.updated_at = Date.now() / 1000;
    const mine = (this.active.get(job.scope) ?? []).filter((x) => x !== job.job_id);
    if (mine.length) this.active.set(job.scope, mine);
    else this.active.delete(job.scope);
    this.save(job);
    await this.notify(job, job.state);
  }
  get(scope: string, folder: string, id: string): JobPublic {
    if (!JOB_ID_RE.test(id)) throw new ToolError('INVALID_INPUT', 'Invalid job id', { fields: [{ field: 'job_id', reason: 'must look like job_<16 hex>' }] });
    const live = this.jobs.get(id);
    if (live && live.scope === scope) return this.pub(live);
    let rec: JobPublic;
    try {
      rec = JSON.parse(readFileSync(this.file(folder, id), 'utf8')) as JobPublic;
    } catch {
      throw new ToolError('NOT_FOUND', 'Unknown job id', { job_id: id });
    }
    if (rec.state === 'queued' || rec.state === 'running') {
      // It was running when this server stopped.
      rec = { ...rec, state: 'failed', error: { code: 'JOB_INTERRUPTED', message: 'The server restarted while this render ran. Start it again.', details: {} }, updated_at: Date.now() / 1000 };
      writeFileSync(this.file(folder, id), JSON.stringify(rec), { mode: 0o600 });
    }
    return rec;
  }
  cancel(scope: string, folder: string, id: string): JobPublic {
    const job = this.jobs.get(id);
    if (!job || job.scope !== scope) return this.get(scope, folder, id);
    if (job.state === 'queued' || job.state === 'running') job.controller.abort();
    return this.pub(job);
  }
}
