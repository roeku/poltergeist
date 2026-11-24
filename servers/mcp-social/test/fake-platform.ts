import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface Recorded {
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}

export class FakePlatform {
  server!: Server;
  base = '';
  requests: Recorded[] = [];
  /** The channel the next YouTube sign-in belongs to. */
  youtubeChannel = { id: 'UCghost', title: 'Ghost Channel' };
  /** Per-route overrides: return a response spec to short-circuit the default handler. */
  override: (r: Recorded) => { status: number; body?: unknown; headers?: Record<string, string> } | undefined = () => undefined;
  tokenCounter = 0;
  ytReceived = 0;
  ytTotal = 0;
  xAppended = 0;
  xStatusPolls = 0;

  async start(): Promise<this> {
    this.server = createServer(async (req, res) => {
      const body = await readBody(req);
      const rec: Recorded = { method: req.method ?? '', url: req.url ?? '', headers: req.headers, body };
      this.requests.push(rec);
      const o = this.override(rec);
      const out = o ?? this.route(rec);
      res.writeHead(out.status, { 'content-type': 'application/json', ...(out.headers ?? {}) });
      res.end(out.body === undefined ? '' : JSON.stringify(out.body));
    });
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r));
    this.base = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }
  stop() {
    this.server.close();
  }
  count(pathPrefix: string) {
    return this.requests.filter((r) => r.url.startsWith(pathPrefix)).length;
  }

  endpoints() {
    return {
      xApi: this.base,
      xAuthorize: `${this.base}/x/authorize`,
      googleAuthorize: `${this.base}/g/authorize`,
      googleToken: `${this.base}/g/token`,
      googleRevoke: `${this.base}/g/revoke`,
      googleApi: this.base,
      googleUpload: `${this.base}/upload`,
    };
  }

  private route(r: Recorded): { status: number; body?: unknown; headers?: Record<string, string> } {
    const u = r.url;
    const m = r.method;
    // --- OAuth ---
    if (m === 'POST' && (u === '/2/oauth2/token' || u === '/g/token')) {
      this.tokenCounter++;
      const params = new URLSearchParams(r.body.toString());
      return { status: 200, body: { access_token: `at_${this.tokenCounter}`, refresh_token: `rt_${this.tokenCounter}`, expires_in: 7200, scope: 'x', _grant: params.get('grant_type') } };
    }
    if (m === 'POST' && (u === '/2/oauth2/revoke' || u.startsWith('/g/revoke'))) return { status: 200, body: {} };
    if (m === 'GET' && u === '/2/users/me') return { status: 200, body: { data: { id: '42', username: 'ghost' } } };
    if (m === 'GET' && u.startsWith('/youtube/v3/channels')) return { status: 200, body: { items: [{ id: this.youtubeChannel.id, snippet: { title: this.youtubeChannel.title } }] } };
    // --- X ---
    if (m === 'POST' && u === '/2/media/upload/initialize') return { status: 200, body: { data: { id: 'media_1' } } };
    if (m === 'POST' && /^\/2\/media\/upload\/[^/]+\/append$/.test(u)) {
      this.xAppended++;
      return { status: 200, body: { data: { expires_at: 1 } } };
    }
    if (m === 'POST' && /^\/2\/media\/upload\/[^/]+\/finalize$/.test(u)) return { status: 200, body: { data: { processing_info: { state: 'pending', check_after_secs: 0 } } } };
    if (m === 'GET' && u.startsWith('/2/media/upload?command=STATUS')) {
      this.xStatusPolls++;
      return { status: 200, body: { data: { processing_info: { state: this.xStatusPolls >= 2 ? 'succeeded' : 'in_progress', check_after_secs: 0 } } } };
    }
    if (m === 'POST' && u === '/2/tweets') return { status: 201, body: { data: { id: 'tweet_1' } } };
    if (m === 'GET' && u.startsWith('/2/users/42/tweets')) return { status: 200, body: { data: [] } };
    // --- YouTube resumable ---
    if (m === 'POST' && u.startsWith('/upload/youtube/v3/videos')) {
      this.ytTotal = Number(r.headers['x-upload-content-length']);
      this.ytReceived = 0;
      return { status: 200, headers: { location: `${this.base}/session/abc` }, body: {} };
    }
    if (m === 'PUT' && u === '/session/abc') {
      const cr = String(r.headers['content-range']);
      if (cr.startsWith('bytes */')) {
        if (this.ytReceived >= this.ytTotal && this.ytTotal > 0) return { status: 200, body: { id: 'vid_1' } };
        return this.ytReceived > 0 ? { status: 308, headers: { range: `bytes=0-${this.ytReceived - 1}` } } : { status: 308 };
      }
      const [, a, b] = /bytes (\d+)-(\d+)\//.exec(cr) ?? [];
      if (Number(a) !== this.ytReceived) return { status: 400, body: { error: 'bad offset' } };
      this.ytReceived = Number(b) + 1;
      return this.ytReceived >= this.ytTotal ? { status: 201, body: { id: 'vid_1' } } : { status: 308, headers: { range: `bytes=0-${this.ytReceived - 1}` } };
    }
    return { status: 404, body: { error: 'not found', path: u } };
  }
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
  });
}
