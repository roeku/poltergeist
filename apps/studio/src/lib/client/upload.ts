'use client';

import { upload } from '@vercel/blob/client';
import type { UploadMode } from '@/lib/uploads';

export type Uploaded = { kind: 'blob'; url: string; name: string } | { kind: 'local'; path: string; name: string };

const safeName = (name: string) => name.replace(/[^A-Za-z0-9._ ()-]+/g, '_').slice(0, 120) || 'video.mp4';

/** Uploads a video the way this Studio takes them. The message that follows names it for the agent. */
export async function uploadVideo(file: File, mode: UploadMode, userId: string, onProgress?: (pct: number) => void): Promise<Uploaded> {
  if (mode === 'blob') {
    const blob = await upload(`uploads/${userId}/${safeName(file.name)}`, file, {
      access: 'private',
      handleUploadUrl: '/api/uploads',
      headers: { 'x-poltergeist': '1' },
      multipart: file.size > 50 * 1024 * 1024,
      onUploadProgress: ({ percentage }) => onProgress?.(percentage),
    });
    return { kind: 'blob', url: blob.url, name: file.name };
  }
  if (mode === 'local') {
    const r = await fetch(`/api/uploads/local?name=${encodeURIComponent(file.name)}`, { method: 'POST', headers: { 'content-type': file.type || 'video/mp4', 'x-poltergeist': '1' }, body: file });
    if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { error?: { message?: string } } | null)?.error?.message ?? 'The upload failed.');
    return { kind: 'local', path: ((await r.json()) as { path: string }).path, name: file.name };
  }
  throw new Error('Uploads are not available on this Studio.');
}

/** What the agent is told about an upload (agent/instructions.md, workflow step 1). */
export function uploadMessage(u: Uploaded): string {
  return u.kind === 'blob' ? `I uploaded a video (${u.name}). Upload URL: ${u.url}` : `I uploaded a video (${u.name}). It is on the media server at: ${u.path}`;
}
