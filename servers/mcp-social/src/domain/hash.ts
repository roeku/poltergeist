import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';

export interface HashInput {
  platform: string;
  account_id: string;
  caption: string;
  hashtags: string[];
  title: string | null;
  privacy: string;
  clip_sha256: string;
}

function canonical(v: HashInput): string {
  // Fixed key order so the hash is stable.
  return JSON.stringify([v.platform, v.account_id, v.caption, v.hashtags, v.title, v.privacy, v.clip_sha256]);
}

export const contentHash = (v: HashInput): string => createHash('sha256').update(canonical(v)).digest('hex');

export function sha256File(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256');
    createReadStream(path)
      .on('data', (c) => h.update(c))
      .on('error', reject)
      .on('end', () => resolve(h.digest('hex')));
  });
}
