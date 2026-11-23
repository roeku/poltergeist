import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { guardRequest } from '../security/guard.ts';

/** Only these may be served, and only from inside the output directory (Req 8.2, 8.3). */
const TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.srt': 'application/x-subrip; charset=utf-8',
  '.jpg': 'image/jpeg',
};

function deny(status: number, code: string, message: string): Response {
  return Response.json({ error: { code, message } }, { status, headers: { 'cache-control': 'no-store' } });
}

const inside = (p: string, root: string) => p === root || p.startsWith(root.endsWith(sep) ? root : root + sep);

export type ByteRange = { start: number; end: number } | 'unsatisfiable' | null;

/**
 * RFC 9110 section 14. One range is honoured. Anything that is not a well-formed single range is ignored (the whole file is sent),
 * which the RFC allows. A well-formed range that starts past the end is unsatisfiable (416).
 */
export function parseRange(header: string | null, size: number): ByteRange {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return null;
  const [, a, b] = m as unknown as [string, string, string];
  if (a === '' && b === '') return null;
  if (a === '') {
    const n = Number(b); // suffix: the last n bytes
    if (n === 0 || size === 0) return 'unsatisfiable';
    return { start: Math.max(0, size - n), end: size - 1 };
  }
  const start = Number(a);
  if (start >= size) return 'unsatisfiable';
  const end = b === '' ? size - 1 : Math.min(Number(b), size - 1);
  if (end < start) return null; // "bytes=9-3" is not a valid range
  return { start, end };
}

export async function serveClip(req: Request, segments: string[], outputDir: string): Promise<Response> {
  const blocked = guardRequest(req, { mutating: false });
  if (blocked) return blocked;
  if (req.method !== 'GET' && req.method !== 'HEAD') return deny(405, 'METHOD_NOT_ALLOWED', 'Only GET and HEAD.');

  const root = await realpath(outputDir).catch(() => null);
  if (!root) return deny(404, 'NOT_FOUND', 'No clips have been made yet.');

  // Lexical check first, so ../ never reaches the filesystem, then a realpath check so a symlink cannot lead out.
  const wanted = resolve(root, ...segments);
  if (segments.length === 0 || segments.some((s) => s === '' || s.startsWith('.') || /[\\/\0]/.test(s)) || !inside(wanted, root) || wanted === root) {
    return deny(403, 'FORBIDDEN', 'That file is not available.');
  }
  const type = TYPES[extname(wanted).toLowerCase()];
  if (!type) return deny(403, 'FORBIDDEN', 'That file type is not served.');
  const real = await realpath(wanted).catch(() => null);
  if (!real) return deny(404, 'NOT_FOUND', 'That clip is gone.');
  if (!inside(real, root)) return deny(403, 'FORBIDDEN', 'That file is not available.');
  const info = await stat(real).catch(() => null);
  if (!info?.isFile()) return deny(404, 'NOT_FOUND', 'That clip is gone.');

  const size = info.size;
  const range = parseRange(req.headers.get('range'), size);
  const headers: Record<string, string> = {
    'accept-ranges': 'bytes',
    'content-type': type,
    'x-content-type-options': 'nosniff',
    'cache-control': 'private, max-age=3600',
    'content-disposition': 'inline',
  };
  if (range === 'unsatisfiable') return new Response(null, { status: 416, headers: { ...headers, 'content-range': `bytes */${size}` } });

  const status = range ? 206 : 200;
  const start = range ? range.start : 0;
  const end = range ? range.end : size - 1;
  headers['content-length'] = String(size === 0 ? 0 : end - start + 1);
  if (range) headers['content-range'] = `bytes ${start}-${end}/${size}`;
  if (req.method === 'HEAD' || size === 0) return new Response(null, { status, headers });

  const stream = createReadStream(real, { start, end });
  req.signal.addEventListener('abort', () => stream.destroy(), { once: true }); // a closed tab must not leave the file open
  return new Response(Readable.toWeb(stream) as ReadableStream, { status, headers });
}
