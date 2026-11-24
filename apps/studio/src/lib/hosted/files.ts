/**
 * Clip, caption and frame files live on the server host in each user's clips folder (design 14.7). This proxies a request
 * for one of the viewer's files to the media server's /files route, with Range, so the browser can seek in the video.
 */
import { serverToken, serverUrl } from '../server-endpoints.ts';

const ALLOWED = /\.(mp4|srt|jpg)$/i;
const SEGMENT = /^[A-Za-z0-9._-]{1,128}$/;
const PASS_HEADERS = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'last-modified', 'etag'];

export function filesBase(): string {
  return serverUrl('media').replace(/\/mcp$/, '/files');
}

export async function proxyClipFile(req: Request, userId: string, segments: string[]): Promise<Response> {
  if (!segments.length || segments.some((s) => !SEGMENT.test(s) || s === '.' || s === '..') || !ALLOWED.test(segments[segments.length - 1]!)) {
    return new Response('Not found', { status: 404 });
  }
  const token = serverToken('social-studio'); // the studio-role token also opens files
  if (token.length < 32) return new Response('The media server is not configured.', { status: 503 });
  const headers: Record<string, string> = { authorization: `Bearer ${token}`, 'x-poltergeist-workspace': userId, 'x-poltergeist-user': userId };
  const range = req.headers.get('range');
  if (range) headers.range = range;
  let upstream: Response;
  try {
    upstream = await fetch(`${filesBase()}/${segments.map(encodeURIComponent).join('/')}`, { method: req.method === 'HEAD' ? 'HEAD' : 'GET', headers, signal: req.signal, redirect: 'error' });
  } catch {
    return new Response('The media server could not be reached.', { status: 502 });
  }
  if (upstream.status === 401 || upstream.status === 403) return new Response('Not available.', { status: 502 });
  const out = new Headers({ 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff' });
  for (const h of PASS_HEADERS) {
    const v = upstream.headers.get(h);
    if (v) out.set(h, v);
  }
  return new Response(req.method === 'HEAD' ? null : upstream.body, { status: upstream.status, headers: out });
}
