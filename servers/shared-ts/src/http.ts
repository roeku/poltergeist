import { createHash, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, renameSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { createMcpHandler, type McpServer } from '@modelcontextprotocol/server';
import { toWebRequest } from '@modelcontextprotocol/node';
import { log } from './logger.ts';

/** Header carrying the signed-in Studio user. Set by Studio code, never by the model. */
export const USER_HEADER = 'x-poltergeist-user';
/** Header carrying the workspace whose data a request uses (Req 28.4). Set by Studio code with the service token. */
export const WORKSPACE_HEADER = 'x-poltergeist-workspace';
export const USER_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
/** The only user in stdio mode (Kiro, tests, local development). */
export const LOCAL_USER = 'local';

export interface ServeHttpOptions {
  name: string;
  port: number;
  host?: string;
  /** Path of the MCP endpoint. Default `/mcp`. */
  path?: string;
  /** Bearer token every request must carry. */
  token: string;
  /** Hostnames accepted in the Host header (the tunnel name plus loopback). */
  allowedHosts?: string[];
  /** Builds the MCP server for one user. Called once per request. */
  build(userId: string): McpServer;
}

/** Constant-time comparison that does not leak the token length. */
export function tokenMatches(given: string, expected: string): boolean {
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b) && expected.length > 0;
}

/**
 * A workspace's data folder: `<base>/workspaces/<id>`, created with mode 0700. A personal workspace has its user's id, so
 * a folder from before workspaces (`<base>/users/<id>`) is moved there once, on first use.
 */
export function userDataDir(base: string, scopeId: string): string {
  if (!USER_ID_RE.test(scopeId)) throw new Error('invalid workspace id');
  const dir = join(base, 'workspaces', scopeId);
  const old = join(base, 'users', scopeId);
  if (!existsSync(dir) && existsSync(old)) {
    mkdirSync(join(base, 'workspaces'), { recursive: true, mode: 0o700 });
    try {
      renameSync(old, dir);
    } catch {
      // another process moved it first
    }
  }
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

export function parseTransportArgs(argv: string[]): { transport: 'stdio' | 'http'; port?: number } {
  const get = (k: string) => argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
  const transport = get('transport') ?? 'stdio';
  if (transport !== 'stdio' && transport !== 'http') throw new Error('--transport must be stdio or http');
  const port = get('port') ? Number(get('port')) : undefined;
  if (transport === 'http' && (!port || !Number.isInteger(port) || port < 1 || port > 65535)) throw new Error('--port is required for http');
  return { transport, port };
}

function deny(res: ServerResponse, status: number, message: string): void {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify({ error: message }));
}

/** Checks Host, Origin, token and the scope header (workspace, else user). Returns the workspace id, or undefined after answering. */
export function authorize(req: IncomingMessage, res: ServerResponse, token: string, allowedHosts: string[]): string | undefined {
  const host = (req.headers.host ?? '').replace(/:\d+$/, '').toLowerCase();
  if (!allowedHosts.includes(host)) return void deny(res, 403, 'host not allowed');
  // Browsers send Origin; the Studio and eve call server to server and never do.
  if (req.headers.origin) return void deny(res, 403, 'browser requests are not accepted');
  const auth = req.headers.authorization ?? '';
  const given = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!given || !tokenMatches(given, token)) return void deny(res, 401, 'unauthorized');
  const scope = req.headers[WORKSPACE_HEADER] ?? req.headers[USER_HEADER];
  if (typeof scope !== 'string' || !USER_ID_RE.test(scope)) return void deny(res, 401, 'workspace required');
  return scope;
}

export async function sendWebResponse(res: ServerResponse, response: Response): Promise<void> {
  const headers: Record<string, string> = {};
  response.headers.forEach((v, k) => (headers[k] = v));
  res.writeHead(response.status, headers);
  if (!response.body) return void res.end();
  const body = Readable.fromWeb(response.body as import('node:stream/web').ReadableStream);
  res.on('close', () => body.destroy());
  body.pipe(res);
}

/** Serves one MCP server per request over Streamable HTTP, stateless, on loopback. */
export function serveHttp(opts: ServeHttpOptions): Server {
  if (!opts.token || opts.token.length < 32) throw new Error(`${opts.name}: service token missing or shorter than 32 characters`);
  const path = opts.path ?? '/mcp';
  const allowedHosts = [...new Set(['127.0.0.1', 'localhost', ...(opts.allowedHosts ?? [])].map((h) => h.toLowerCase()))];
  const handler = createMcpHandler(({ authInfo }) => {
    try {
      return opts.build(authInfo!.clientId);
    } catch (e) {
      log('error', `${opts.name}: could not build the server for a request`, { error: (e as Error).stack ?? String(e) });
      throw e;
    }
  });

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname === '/healthz' && req.method === 'GET') return deny(res, 200, 'ok');
    if (url.pathname !== path) return deny(res, 404, 'not found');
    const user = authorize(req, res, opts.token, allowedHosts);
    if (!user) return;
    try {
      const request = await toWebRequest(req);
      const response = await handler.fetch(request, { authInfo: { token: 'service', clientId: user, scopes: [] } });
      await sendWebResponse(res, response);
    } catch (e) {
      log('error', `${opts.name}: request failed`, { error: (e as Error).message });
      if (!res.headersSent) deny(res, 500, 'internal error');
      else res.destroy();
    }
  });
  server.listen(opts.port, opts.host ?? '127.0.0.1', () => log('info', `${opts.name} listening on ${opts.host ?? '127.0.0.1'}:${opts.port}${path}`));
  const stop = async () => {
    await handler.close();
    server.close();
    process.exit(0);
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  return server;
}

/** Small LRU of per-user resources (open databases), closed when evicted. */
export class UserCache<T> {
  private readonly items = new Map<string, T>();
  private readonly max: number;
  private readonly create: (userId: string) => T;
  private readonly dispose: (item: T) => void;
  constructor(max: number, create: (userId: string) => T, dispose: (item: T) => void) {
    this.max = max;
    this.create = create;
    this.dispose = dispose;
  }
  get(userId: string): T {
    let item = this.items.get(userId);
    if (item) {
      this.items.delete(userId);
    } else {
      item = this.create(userId);
      if (this.items.size >= this.max) {
        const [oldest, value] = this.items.entries().next().value as [string, T];
        this.items.delete(oldest);
        this.dispose(value);
      }
    }
    this.items.set(userId, item);
    return item;
  }
}
