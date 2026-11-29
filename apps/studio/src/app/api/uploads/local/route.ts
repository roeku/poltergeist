import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { randomBytes } from 'node:crypto';
import { dataDir } from '@/lib/paths';
import { guardRequest } from '@/lib/security/guard';
import { jsonError, jsonOk, requireRole, requireViewer } from '@/lib/security/http';
import { MAX_UPLOAD_BYTES, uploadMode } from '@/lib/uploads';

/**
 * Local development without Vercel Blob: streams the video into the local user's uploads folder, which the media server
 * on the same machine reads (design 14.3). Not available on a hosted Studio.
 */
export async function POST(req: Request): Promise<Response> {
  const blocked = guardRequest(req);
  if (blocked) return blocked;
  const viewer = await requireViewer(req);
  if (viewer instanceof Response) return viewer;
  const forbidden = requireRole(viewer, 'editor');
  if (forbidden) return forbidden;
  if (uploadMode() !== 'local' || viewer.mode !== 'local') return jsonError(404, 'NOT_FOUND', 'Not available.');
  const type = req.headers.get('content-type') ?? '';
  const size = Number(req.headers.get('content-length') ?? '0');
  if (!/^(video|audio)\//.test(type) && !['image/png', 'image/jpeg', 'image/webp'].includes(type)) return jsonError(415, 'UNSUPPORTED_MEDIA', 'Upload a video, audio or image file.');
  if (!size || size > MAX_UPLOAD_BYTES) return jsonError(413, 'TOO_LARGE', 'Videos up to 2 GB.');
  const raw = new URL(req.url).searchParams.get('name') ?? 'video.mp4';
  const name = `${raw.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^[._]+/, '').slice(0, 100) || 'video'}-${randomBytes(3).toString('hex')}`;
  const ext = /\.(mp4|mov|m4v|webm|mkv|mp3|wav|m4a|flac|ogg|aac|png|jpe?g|webp)$/i.exec(raw)?.[0]?.toLowerCase() ?? '.mp4';
  const folder = join(dataDir(), 'workspaces', viewer.workspace.id, 'uploads');
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const final = join(folder, `${name.replace(/\.(mp4|mov|m4v|webm|mkv|mp3|wav|m4a|flac|ogg|aac|png|jpe?g|webp)$/i, '')}${ext}`);
  const partial = `${final}.partial`;
  try {
    if (!req.body) return jsonError(400, 'BAD_REQUEST', 'No file.');
    let seen = 0;
    const limited = Readable.fromWeb(req.body as import('node:stream/web').ReadableStream).on('data', (c: Buffer) => {
      seen += c.length;
      if (seen > MAX_UPLOAD_BYTES) limited.destroy(new Error('too large'));
    });
    await pipeline(limited, createWriteStream(partial, { mode: 0o600 }));
    await rename(partial, final);
  } catch {
    await rm(partial, { force: true });
    return jsonError(400, 'UPLOAD_FAILED', 'The upload did not finish.');
  }
  return jsonOk({ path: final });
}
