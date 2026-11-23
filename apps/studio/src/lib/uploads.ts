/** How this Studio takes video uploads (Req 21): straight to Vercel Blob, or, in local development without Blob, to disk. */
import { localModeAllowed } from './viewer.ts';

export type UploadMode = 'blob' | 'local' | null;
export const MAX_UPLOAD_BYTES = 2 * 1024 ** 3;

export function uploadMode(): UploadMode {
  if (process.env.BLOB_READ_WRITE_TOKEN) return 'blob';
  return localModeAllowed() ? 'local' : null;
}

/** Blob pathnames a user may upload to: `uploads/<their id>/<safe name>`. */
export function allowedUploadPath(pathname: string, userId: string): boolean {
  const prefix = `uploads/${userId}/`;
  if (!pathname.startsWith(prefix)) return false;
  const name = pathname.slice(prefix.length);
  return /^[A-Za-z0-9._ ()-]{1,160}$/.test(name) && !name.includes('..');
}
