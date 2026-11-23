import { createHash } from 'node:crypto';
import { Client } from '@modelcontextprotocol/client';
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { redactString } from '@poltergeist/shared/redact';
import type { ServerState } from '../ui-types.ts';
import { STUDIO_ONLY_TOOLS } from './allowlist.ts';
import { classifyThrown, normalizeResult, type ToolOutcome } from './normalize.ts';
import type { ServerSpec } from './spec.ts';

export interface ToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  fingerprint: string;
}

export interface ServerStatus {
  id: string;
  label: string;
  audience: 'agent' | 'studio';
  state: ServerState;
  attempt: number;
  maxAttempts: number;
  lastError?: string;
  version?: string;
  /** Tools the model can use right now. */
  agentToolCount: number;
  /** Tools the server lists that the model is not allowed to see. */
  hiddenTools: string[];
  /** Tools whose definition changed since they were first seen. They are disabled until accepted. */
  driftedTools: string[];
  notes: string[];
}

export interface ProgressInfo {
  progress: number;
  total?: number;
  message?: string;
}

export interface CallOptions {
  signal?: AbortSignal;
  onProgress?: (p: ProgressInfo) => void;
  /** Override the per-tool defaults. Mostly for tests. */
  timeoutMs?: number;
  maxTotalMs?: number;
}

export interface RouterOptions {
  /** Delay before reconnect attempt n (1-based). Five entries means five attempts. */
  backoffMs?: number[];
  connectTimeoutMs?: number;
  clientName?: string;
  log?: (level: 'info' | 'warn' | 'error', msg: string, extra?: Record<string, unknown>) => void;
  /** Forward server stderr to this process's stderr. Off by default because the servers log a lot. */
  forwardServerStderr?: boolean;
}

export const DEFAULT_BACKOFF_MS = [1000, 2000, 4000, 8000, 16000];

function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

export const fingerprint = (t: { name: string; description?: string; inputSchema?: unknown; outputSchema?: unknown }): string =>
  createHash('sha256').update(canonical({ n: t.name, d: t.description ?? '', i: t.inputSchema ?? null, o: t.outputSchema ?? null })).digest('hex');

class Managed {
  state: ServerState = 'connecting';
  attempt = 0;
  lastError?: string;
  client?: Client;
  version?: string;
  tools: ToolDef[] = [];
  /** First-seen fingerprint per tool name (Req 16.10). */
  pins = new Map<string, string>();
  drifted = new Set<string>();
  everConnected = false;
  retrying = false;
  /** Callbacks that cut a backoff wait short (manual reconnect, shutdown). */
  wake = new Set<() => void>();
  stderrTail: string[] = [];
  constructor(public spec: ServerSpec) {}
}

export class McpRouter {
  private readonly servers = new Map<string, Managed>();
  private readonly listeners = new Set<(s: ServerStatus) => void>();
  private readonly backoff: number[];
  private closing = false;

  constructor(
    specs: ServerSpec[],
    private readonly opts: RouterOptions = {},
  ) {
    this.backoff = opts.backoffMs ?? DEFAULT_BACKOFF_MS;
    for (const s of specs) this.servers.set(s.id, new Managed(s));
  }

  // ---- observation ------------------------------------------------------------------------------

  onStatus(fn: (s: ServerStatus) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  status(): ServerStatus[] {
    return [...this.servers.values()].map((m) => this.statusOf(m));
  }

  private statusOf(m: Managed): ServerStatus {
    const allowed = new Set(m.spec.agentTools);
    const listed = m.tools.map((t) => t.name);
    return {
      id: m.spec.id,
      label: m.spec.label,
      audience: m.spec.audience,
      state: m.state,
      attempt: m.attempt,
      maxAttempts: this.backoff.length,
      lastError: m.lastError,
      version: m.version,
      agentToolCount: m.state === 'up' ? this.agentToolDefs().filter((d) => d.serverId === m.spec.id).length : 0,
      hiddenTools: m.spec.audience === 'agent' ? listed.filter((n) => !allowed.has(n) || STUDIO_ONLY_TOOLS.has(n)) : listed,
      driftedTools: [...m.drifted],
      notes: this.collisionNotes(m),
    };
  }

  private emit(m: Managed): void {
    const s = this.statusOf(m);
    for (const fn of this.listeners) {
      try {
        fn(s);
      } catch {
        // a broken listener must not break the router
      }
    }
  }

  private log(level: 'info' | 'warn' | 'error', msg: string, extra?: Record<string, unknown>): void {
    if (this.opts.log) return this.opts.log(level, msg, extra);
    process.stderr.write(JSON.stringify({ t: new Date().toISOString(), level, src: 'router', msg: redactString(msg), ...extra }) + '\n');
  }

  // ---- connecting -------------------------------------------------------------------------------

  /** Starts every server and resolves when each FIRST attempt has finished. Failed servers keep retrying in the background. */
  async start(): Promise<void> {
    await Promise.all([...this.servers.values()].map((m) => this.startLoop(m, true)));
  }

  private async connectOnce(m: Managed): Promise<void> {
    const { spec } = m;
    const transport = new StdioClientTransport({
      command: spec.command,
      args: spec.args,
      env: { ...getDefaultEnvironment(), ...spec.env },
      cwd: spec.cwd,
      stderr: 'pipe',
    });
    transport.stderr?.on('data', (chunk: Buffer) => {
      for (const line of chunk.toString().split('\n')) {
        if (!line.trim()) continue;
        m.stderrTail.push(redactString(line));
        if (m.stderrTail.length > 20) m.stderrTail.shift();
        if (this.opts.forwardServerStderr) process.stderr.write(`[${spec.id}] ${line}\n`);
      }
    });
    const client = new Client({ name: this.opts.clientName ?? 'poltergeist-studio', version: '0.1.0' });
    client.onerror = (e) => this.log('warn', `${spec.id} client error: ${e.message}`);
    client.onclose = () => this.handleClosed(m, client);
    try {
      await this.withTimeout(client.connect(transport), this.opts.connectTimeoutMs ?? 60_000, `${spec.id} did not start in time`);
      m.client = client;
      m.version = client.getServerVersion()?.version;
      await this.refreshTools(m);
    } catch (e) {
      if (m.client === client) m.client = undefined;
      client.onclose = undefined;
      await client.close().catch(() => undefined);
      throw e;
    }
  }

  private withTimeout<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
    let timer: ReturnType<typeof setTimeout>;
    return Promise.race([
      p.finally(() => clearTimeout(timer)),
      new Promise<never>((_, rej) => {
        timer = setTimeout(() => rej(new Error(message)), ms);
      }),
    ]);
  }

  private describeFailure(m: Managed, e: unknown): string {
    const tail = m.stderrTail.slice(-3).join(' | ');
    const base = e instanceof Error ? e.message : String(e);
    return redactString(tail ? `${base} (${tail})` : base).slice(0, 400);
  }

  /**
   * Starts the connect/retry loop for one server unless one is already running. The returned promise resolves after the first attempt,
   * successful or not. The loop itself carries on in the background: `immediate` tries now, otherwise it waits for the first backoff.
   */
  private startLoop(m: Managed, immediate: boolean): Promise<void> {
    if (m.retrying) return Promise.resolve();
    m.retrying = true;
    let firstDone!: () => void;
    const first = new Promise<void>((r) => (firstDone = r));
    void this.loop(m, immediate, firstDone).finally(() => {
      m.retrying = false;
      firstDone();
    });
    return first;
  }

  /** Up to `backoff.length` retries with exponential delays (Req 2.5), then `failed` until someone intervenes. */
  private async loop(m: Managed, immediate: boolean, firstDone: () => void): Promise<void> {
    const total = this.backoff.length;
    for (let attempt = immediate ? 0 : 1; attempt <= total; attempt++) {
      if (this.closing) return;
      if (attempt > 0) {
        m.state = 'reconnecting';
        m.attempt = attempt;
        this.emit(m);
        await this.sleep(m, this.backoff[attempt - 1]!);
        if (this.closing) return;
      } else {
        m.state = 'connecting';
        this.emit(m);
      }
      try {
        await this.connectOnce(m);
        m.state = 'up';
        m.attempt = 0;
        m.lastError = undefined;
        m.everConnected = true;
        this.log('info', `${m.spec.id} connected`, { tools: m.tools.length, version: m.version });
        this.emit(m);
        firstDone();
        return;
      } catch (e) {
        m.lastError = this.describeFailure(m, e);
        this.log('warn', `${m.spec.id} connect failed`, { attempt, error: m.lastError });
        if (this.closing) return;
        m.state = 'down';
        this.emit(m);
        firstDone();
      }
    }
    m.state = 'failed';
    this.emit(m);
  }

  private handleClosed(m: Managed, client: Client): void {
    if (this.closing || m.client !== client) return; // a stale or deliberate close
    m.client = undefined;
    m.tools = [];
    m.state = 'down';
    m.lastError = this.describeFailure(m, new Error('The server process exited'));
    this.log('warn', `${m.spec.id} exited`, { error: m.lastError });
    this.emit(m);
    void this.startLoop(m, false);
  }

  /** Manual restart from the diagnostics view. Cuts a backoff wait short, or starts a fresh round if the server gave up. */
  async reconnect(id: string): Promise<void> {
    const m = this.mustGet(id);
    if (m.state === 'up') return;
    if (m.retrying) {
      for (const w of [...m.wake]) w();
      return;
    }
    m.attempt = 0;
    await this.startLoop(m, true);
  }

  /**
   * Restarts a server with changed environment values, for a setting the person changed in the Studio (demo mode).
   * Tool pins survive, so a server that comes back with different tools is still caught as drift.
   */
  async restart(id: string, envPatch: Record<string, string>): Promise<void> {
    const m = this.mustGet(id);
    m.spec = { ...m.spec, env: { ...m.spec.env, ...envPatch } };
    const old = m.client;
    m.client = undefined; // makes the close below a deliberate one
    m.tools = [];
    m.state = 'connecting';
    this.emit(m);
    await old?.close().catch(() => undefined);
    if (m.retrying) {
      for (const w of [...m.wake]) w();
      return;
    }
    m.attempt = 0;
    await this.startLoop(m, true);
  }
  /** The environment a server was started with, for one variable. */
  envOf(id: string, key: string): string | undefined {
    return this.servers.get(id)?.spec.env[key];
  }
  private sleep(m: Managed, ms: number): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        m.wake.delete(done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      m.wake.add(done);
    });
  }

  // ---- tools ------------------------------------------------------------------------------------

  private async refreshTools(m: Managed): Promise<void> {
    if (!m.client) return;
    const tools: ToolDef[] = [];
    let cursor: string | undefined;
    do {
      const page = await m.client.listTools(cursor ? { cursor } : undefined);
      for (const t of page.tools) {
        tools.push({
          name: t.name,
          description: t.description ?? '',
          inputSchema: t.inputSchema as Record<string, unknown>,
          outputSchema: t.outputSchema as Record<string, unknown> | undefined,
          fingerprint: fingerprint(t),
        });
      }
      cursor = page.nextCursor;
    } while (cursor);
    m.tools = tools;
    for (const t of tools) {
      const pinned = m.pins.get(t.name);
      if (pinned === undefined) {
        if (m.everConnected) {
          // A tool that was not there at first connection appeared mid-session.
          m.drifted.add(t.name);
          this.log('warn', `${m.spec.id}: new tool appeared after first connection`, { tool: t.name });
        } else {
          m.pins.set(t.name, t.fingerprint);
        }
      } else if (pinned !== t.fingerprint) {
        m.drifted.add(t.name);
        this.log('warn', `${m.spec.id}: tool definition changed since first connection`, { tool: t.name });
      }
    }
  }

  /** Re-reads tool lists so a changed definition is noticed before the next turn, not only after a restart. */
  async ensureFresh(): Promise<void> {
    await Promise.all(
      [...this.servers.values()]
        .filter((m) => m.state === 'up' && m.client)
        .map((m) => this.refreshTools(m).catch((e) => this.log('warn', `${m.spec.id}: could not refresh tools`, { error: String(e) }))),
    );
  }

  /** Accept the current definitions of a server as the new baseline (after the user has looked at the warning). */
  acceptDrift(id: string): void {
    const m = this.mustGet(id);
    for (const t of m.tools) m.pins.set(t.name, t.fingerprint);
    m.drifted.clear();
    this.emit(m);
  }

  private collisionNotes(m: Managed): string[] {
    const notes: string[] = [];
    for (const d of m.spec.audience === 'agent' ? this.candidateDefs(m) : []) {
      const owner = this.owners().get(d.name);
      if (owner && owner !== m.spec.id) notes.push(`Tool ${d.name} is also offered by ${owner}; only the first one is used.`);
    }
    return notes;
  }

  private candidateDefs(m: Managed): ToolDef[] {
    const allowed = new Set(m.spec.agentTools);
    return m.tools.filter((t) => allowed.has(t.name) && !STUDIO_ONLY_TOOLS.has(t.name) && !m.drifted.has(t.name));
  }

  private owners(): Map<string, string> {
    const owners = new Map<string, string>();
    for (const m of this.servers.values()) {
      if (m.spec.audience !== 'agent' || m.state !== 'up') continue;
      for (const t of this.candidateDefs(m)) if (!owners.has(t.name)) owners.set(t.name, m.spec.id);
    }
    return owners;
  }

  /** The tools the model may use right now: allowlisted, from agent-audience servers that are up, not drifted. */
  agentToolDefs(): { serverId: string; def: ToolDef }[] {
    const out: { serverId: string; def: ToolDef }[] = [];
    const taken = new Set<string>();
    for (const m of this.servers.values()) {
      if (m.spec.audience !== 'agent' || m.state !== 'up') continue;
      for (const def of this.candidateDefs(m)) {
        if (taken.has(def.name)) continue;
        taken.add(def.name);
        out.push({ serverId: m.spec.id, def });
      }
    }
    return out;
  }

  // ---- calling ----------------------------------------------------------------------------------

  async call(serverId: string, tool: string, args: Record<string, unknown>, opts: CallOptions = {}): Promise<ToolOutcome> {
    const started = Date.now();
    const m = this.servers.get(serverId);
    const finish = (o: ToolOutcome): ToolOutcome => {
      this.log('info', 'tool call', { server: serverId, tool, ms: Date.now() - started, ok: o.ok, ...(o.ok ? {} : { code: o.error.code }) });
      return o;
    };
    if (!m) return finish({ ok: false, error: { code: 'NOT_FOUND', message: `No server called ${serverId}.` } });
    if (m.state !== 'up' || !m.client) {
      return finish({ ok: false, error: { code: 'SERVER_UNAVAILABLE', server: serverId, message: `The ${m.spec.label} server is ${m.state === 'failed' ? 'not running' : m.state}. Do not use its tools until it is back.` } });
    }
    if (opts.signal?.aborted) return finish({ ok: false, error: { code: 'CANCELLED', message: 'The call was cancelled.', server: serverId } });
    const t = m.spec.timeouts(tool);
    try {
      const res = await m.client.callTool(
        { name: tool, arguments: args },
        {
          signal: opts.signal,
          timeout: opts.timeoutMs ?? t.timeoutMs,
          maxTotalTimeout: opts.maxTotalMs ?? t.maxTotalMs,
          resetTimeoutOnProgress: true,
          // Always pass a handler: the client only asks the server for progress (and so only resets the idle timeout)
          // when one is present. Without it a long job that reports progress would still time out.
          onprogress: (p) => opts.onProgress?.({ progress: p.progress, total: p.total, message: (p as { message?: string }).message }),
        },
      );
      return finish(normalizeResult(res as never, serverId));
    } catch (e) {
      const err = classifyThrown(e, serverId, tool, opts.signal);
      this.log('warn', 'tool call threw', { server: serverId, tool, code: err.code, error: e instanceof Error ? e.message : String(e) });
      return finish({ ok: false, error: err });
    }
  }

  // ---- lifecycle --------------------------------------------------------------------------------

  private mustGet(id: string): Managed {
    const m = this.servers.get(id);
    if (!m) throw new Error(`Unknown server ${id}`);
    return m;
  }

  async close(): Promise<void> {
    this.closing = true;
    await Promise.all(
      [...this.servers.values()].map(async (m) => {
        for (const w of [...m.wake]) w();
        const c = m.client;
        m.client = undefined;
        m.state = 'down';
        await c?.close().catch(() => undefined);
      }),
    );
  }
}
