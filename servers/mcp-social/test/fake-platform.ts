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
  /** TikTok: what creator_info answers, bytes received, status polls before the post completes. */
  tiktokCreator: Record<string, unknown> = {
    creator_nickname: 'Ghost Tok', creator_username: 'ghosttok', creator_avatar_url: 'https://p16.example/a.jpg',
    privacy_level_options: ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'SELF_ONLY'],
    comment_disabled: false, duet_disabled: true, stitch_disabled: false, max_video_post_duration_sec: 300,
  };
  ttReceived = 0;
  ttTotal = 0;
  ttStatusPolls = 0;
  ttInbox = false;
  ttFinal: Record<string, unknown> = { status: 'PUBLISH_COMPLETE', publicaly_available_post_id: [7300000000000001] };

  /** Meta: Pages the sign-in lists, bytes received per upload, status polls before things finish. */
  metaPages: Record<string, unknown>[] = [
    { id: '100200300400', name: 'Ghost Page', access_token: 'page-token-1', tasks: ['CREATE_CONTENT', 'MANAGE'], instagram_business_account: { id: '178900000000001', username: 'ghost.ig' } },
    { id: '100200300500', name: 'Read-only Page', access_token: 'page-token-2', tasks: ['ANALYZE'] },
  ];
  metaReceived = 0;
  metaTotal = 0;
  metaUploadOffsets: number[] = [];
  metaIgPolls = 0;
  metaFbPolls = 0;
  /** How many bytes Facebook says it already has, for the resume test. */
  metaFbHas = 0;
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
      tiktokAuthorize: `${this.base}/tt/authorize`,
      tiktokApi: `${this.base}/tt`,
      metaAuthorize: `${this.base}/meta/authorize`,
      metaGraph: `${this.base}/graph`,
      metaUpload: `${this.base}/rupload`,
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
    // --- TikTok ---
    const ok = { code: 'ok', message: '', log_id: 'log' };
    if (m === 'POST' && u === '/tt/v2/oauth/token/') {
      this.tokenCounter++;
      return { status: 200, body: { access_token: `act.${this.tokenCounter}`, refresh_token: `rft.${this.tokenCounter}`, expires_in: 86400, refresh_expires_in: 31536000, open_id: 'tt_open_1', scope: 'user.info.basic,video.upload,video.publish', token_type: 'Bearer' } };
    }
    if (m === 'POST' && u === '/tt/v2/oauth/revoke/') return { status: 200, body: {} };
    if (m === 'GET' && u.startsWith('/tt/v2/user/info/')) return { status: 200, body: { data: { user: { open_id: 'tt_open_1', display_name: 'Ghost Tok' } }, error: ok } };
    if (m === 'POST' && u === '/tt/v2/post/publish/creator_info/query/') return { status: 200, body: { data: this.tiktokCreator, error: ok } };
    if (m === 'POST' && (u === '/tt/v2/post/publish/video/init/' || u === '/tt/v2/post/publish/inbox/video/init/')) {
      this.ttInbox = u.includes('/inbox/');
      this.ttTotal = Number((JSON.parse(r.body.toString()) as { source_info: { video_size: number } }).source_info.video_size);
      this.ttReceived = 0;
      this.ttStatusPolls = 0;
      return { status: 200, body: { data: { publish_id: 'v_pub_file~1', upload_url: `${this.base}/tt-upload/?upload_id=1&upload_token=secret-upload-token` }, error: ok } };
    }
    if (m === 'PUT' && u.startsWith('/tt-upload/')) {
      const [, a, b] = /bytes (\d+)-(\d+)\//.exec(String(r.headers['content-range'])) ?? [];
      if (Number(a) !== this.ttReceived || r.body.length !== Number(b) - Number(a) + 1) return { status: 416 };
      this.ttReceived = Number(b) + 1;
      return { status: this.ttReceived >= this.ttTotal ? 201 : 206 };
    }
    if (m === 'POST' && u === '/tt/v2/post/publish/status/fetch/') {
      this.ttStatusPolls++;
      if (this.ttStatusPolls < 2) return { status: 200, body: { data: { status: 'PROCESSING_UPLOAD', uploaded_bytes: this.ttReceived }, error: ok } };
      return { status: 200, body: { data: this.ttInbox ? { status: 'SEND_TO_USER_INBOX' } : this.ttFinal, error: ok } };
    }
    // --- Meta (Facebook Login for Business, Reels) ---
    if (m === 'POST' && u === '/graph/oauth/access_token') {
      const params = new URLSearchParams(r.body.toString());
      this.tokenCounter++;
      return { status: 200, body: { access_token: params.get('grant_type') === 'fb_exchange_token' ? `long_user_${this.tokenCounter}` : `short_user_${this.tokenCounter}` } };
    }
    if (m === 'GET' && u.startsWith('/graph/me/accounts')) return { status: 200, body: { data: this.metaPages } };
    if (m === 'POST' && u === '/graph/100200300400/video_reels') {
      const b = JSON.parse(r.body.toString()) as { upload_phase: string };
      if (b.upload_phase === 'start') {
        this.metaReceived = 0;
        this.metaFbPolls = 0;
        return { status: 200, body: { video_id: '555000111', upload_url: `${this.base}/rupload/video-upload/555000111` } };
      }
      return { status: 200, body: { success: true } };
    }
    if (m === 'POST' && u.startsWith('/rupload/video-upload/') ) {
      const offset = Number(r.headers.offset);
      this.metaTotal = Number(r.headers.file_size);
      this.metaUploadOffsets.push(offset);
      if (offset !== this.metaFbHas || offset + r.body.length !== this.metaTotal) return { status: 400, body: { debug_info: { type: 'OffsetInvalidError', message: 'bad offset' } } };
      this.metaReceived = this.metaTotal;
      return { status: 200, body: { success: true } };
    }
    if (m === 'GET' && u.startsWith('/graph/555000111?fields=status')) {
      this.metaFbPolls++;
      if (this.metaReceived < this.metaTotal || this.metaTotal === 0) return { status: 200, body: { status: { video_status: 'uploading', uploading_phase: { status: 'in_progress', bytes_transfered: this.metaFbHas } } } };
      return { status: 200, body: { status: this.metaFbPolls < 3 ? { video_status: 'processing', publishing_phase: { status: 'in_progress' } } : { video_status: 'ready', publishing_phase: { status: 'complete', publish_status: 'published' } } } };
    }
    if (m === 'POST' && u === '/graph/178900000000001/media') {
      this.metaReceived = 0;
      this.metaIgPolls = 0;
      return { status: 200, body: { id: '999000222' } };
    }
    if (m === 'POST' && u.startsWith('/rupload/ig-api-upload/')) {
      this.metaTotal = Number(r.headers.file_size);
      this.metaReceived = r.body.length;
      return { status: 200, body: { success: true, message: 'Upload successful.' } };
    }
    if (m === 'GET' && u.startsWith('/graph/999000222?fields=status_code')) {
      this.metaIgPolls++;
      return { status: 200, body: { status_code: this.metaIgPolls < 3 ? 'IN_PROGRESS' : 'FINISHED' } };
    }
    if (m === 'POST' && u === '/graph/178900000000001/media_publish') return { status: 200, body: { id: '17900000000000009' } };
    if (m === 'GET' && u.startsWith('/graph/17900000000000009?fields=permalink')) return { status: 200, body: { permalink: 'https://www.instagram.com/reel/ABC123/' } };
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
