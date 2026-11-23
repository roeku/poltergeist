/**
 * A file-memory backend on local disk, for development outside Vercel (on Vercel, eve's default private Blob backend is
 * used). One JSON file per scope key, named by the key's hash, written atomically. Writes to one key are serialized in
 * this process, and a version mismatch throws MemoryDocumentConflictError as eve requires.
 */
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MemoryDocumentConflictError, type MemoryDocumentBackend } from 'eve/memory/file';

interface Stored {
  content: string;
  version: string;
}

export function diskMemory(dir: string): MemoryDocumentBackend {
  const pathFor = (key: string) => join(dir, `${createHash('sha256').update(key).digest('hex')}.json`);
  const locks = new Map<string, Promise<unknown>>();
  async function load(key: string): Promise<Stored | null> {
    try {
      const d = JSON.parse(await readFile(pathFor(key), 'utf8')) as Partial<Stored>;
      return typeof d.content === 'string' && typeof d.version === 'string' ? { content: d.content, version: d.version } : null;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    }
  }
  return {
    async read({ key, signal }) {
      signal.throwIfAborted();
      return load(key);
    },
    async write({ key, content, expectedVersion, signal }) {
      signal.throwIfAborted();
      const prev = locks.get(key) ?? Promise.resolve();
      const run = prev.catch(() => undefined).then(async () => {
        const current = await load(key);
        if ((current?.version ?? null) !== (expectedVersion ?? null)) throw new MemoryDocumentConflictError(key);
        await mkdir(dir, { recursive: true, mode: 0o700 });
        const next: Stored = { content, version: randomUUID() };
        const tmp = `${pathFor(key)}.${process.pid}.tmp`;
        await writeFile(tmp, JSON.stringify(next), { mode: 0o600 });
        await rename(tmp, pathFor(key));
        return next;
      });
      locks.set(key, run);
      try {
        return await run;
      } finally {
        if (locks.get(key) === run) locks.delete(key);
      }
    },
  };
}
