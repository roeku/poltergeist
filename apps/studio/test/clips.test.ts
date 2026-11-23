import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseRange, serveClip } from '../src/lib/clips/serve.ts';

const SIZE = 5000;
const bytes = Buffer.from(Array.from({ length: SIZE }, (_, i) => i % 251)); // every offset has a checkable value
let base: string;
let out: string;

beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), 'pg-clips-'));
  out = join(base, 'clips');
  mkdirSync(out);
  writeFileSync(join(out, 'clip_a.mp4'), bytes);
  writeFileSync(join(out, 'clip_a.srt'), '1\n00:00:00,000 --> 00:00:01,000\nhi\n');
  writeFileSync(join(out, 'empty.mp4'), '');
  writeFileSync(join(out, 'notes.json'), '{"secret":true}');
  writeFileSync(join(out, '.hidden.mp4'), 'x');
  writeFileSync(join(base, 'outside.mp4'), 'TOP SECRET');
  mkdirSync(join(base, 'clips-evil'));
  writeFileSync(join(base, 'clips-evil', 'x.mp4'), 'sibling');
  symlinkSync(join(base, 'outside.mp4'), join(out, 'link.mp4'));
  // The case a naive startsWith(root) check gets wrong: a symlink to a folder whose name merely begins with the output folder's name.
  symlinkSync(join(base, 'clips-evil', 'x.mp4'), join(out, 'sibling.mp4'));
});

const req = (method = 'GET', headers: Record<string, string> = {}, signal?: AbortSignal) =>
  new Request('http://127.0.0.1:3000/api/clips/x', { method, headers: { host: '127.0.0.1:3000', ...headers }, signal });
const get = (segments: string[], headers?: Record<string, string>, method = 'GET') => serveClip(req(method, headers), segments, out);
const body = async (r: Response) => Buffer.from(await r.arrayBuffer());

describe('serving a whole file', () => {
  it('sends 200 with the right headers and the exact bytes', async () => {
    const r = await get(['clip_a.mp4']);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('video/mp4');
    expect(r.headers.get('accept-ranges')).toBe('bytes');
    expect(r.headers.get('content-length')).toBe(String(SIZE));
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    expect((await body(r)).equals(bytes)).toBe(true);
  });

  it('HEAD sends the same headers and no body', async () => {
    const r = await get(['clip_a.mp4'], undefined, 'HEAD');
    expect(r.status).toBe(200);
    expect(r.headers.get('content-length')).toBe(String(SIZE));
    expect((await body(r)).length).toBe(0);
  });

  it('serves captions and handles an empty file', async () => {
    expect((await get(['clip_a.srt'])).headers.get('content-type')).toContain('application/x-subrip');
    const e = await get(['empty.mp4']);
    expect(e.status).toBe(200);
    expect(e.headers.get('content-length')).toBe('0');
  });
});

describe('byte ranges (what makes a video seekable)', () => {
  it.each([
    ['bytes=0-9', 0, 9],
    ['bytes=100-199', 100, 199],
    ['bytes=4990-', 4990, 4999],
    ['bytes=-10', 4990, 4999],
    ['bytes=4000-99999', 4000, 4999], // an end past the file is clamped
    ['bytes=0-0', 0, 0],
  ])('%s', async (range, a, b) => {
    const r = await get(['clip_a.mp4'], { range });
    expect(r.status).toBe(206);
    expect(r.headers.get('content-range')).toBe(`bytes ${a}-${b}/${SIZE}`);
    expect(r.headers.get('content-length')).toBe(String(b - a + 1));
    expect((await body(r)).equals(bytes.subarray(a, b + 1))).toBe(true);
  });

  it('answers 416 with the file size when the range starts past the end', async () => {
    for (const range of ['bytes=5000-', 'bytes=9999-10000', 'bytes=-0']) {
      const r = await get(['clip_a.mp4'], { range });
      expect(r.status, range).toBe(416);
      expect(r.headers.get('content-range')).toBe(`bytes */${SIZE}`);
    }
  });

  it('ignores a range it cannot honour and sends the whole file', async () => {
    for (const range of ['bytes=0-1,5-6', 'items=0-5', 'bytes=abc', 'bytes=9-3', 'bytes=-', 'bytes=']) {
      const r = await get(['clip_a.mp4'], { range });
      expect(r.status, range).toBe(200);
      expect((await body(r)).length).toBe(SIZE);
    }
  });

  it('HEAD with a range reports the partial headers', async () => {
    const r = await get(['clip_a.mp4'], { range: 'bytes=10-19' }, 'HEAD');
    expect(r.status).toBe(206);
    expect(r.headers.get('content-range')).toBe(`bytes 10-19/${SIZE}`);
  });
});

describe('parseRange', () => {
  it('matches the rules directly', () => {
    expect(parseRange(null, 100)).toBeNull();
    expect(parseRange('bytes=0-9', 100)).toEqual({ start: 0, end: 9 });
    expect(parseRange('bytes=-5', 100)).toEqual({ start: 95, end: 99 });
    expect(parseRange('bytes=-500', 100)).toEqual({ start: 0, end: 99 }); // a suffix longer than the file is the whole file
    expect(parseRange('bytes=100-', 100)).toBe('unsatisfiable');
    expect(parseRange('bytes=0-', 0)).toBe('unsatisfiable');
  });
});

describe('what it refuses (Req 8.3)', () => {
  it.each([
    ['dot-dot', ['..', 'outside.mp4']],
    ['dot-dot inside a name', ['clip_a.mp4', '..', '..', 'outside.mp4']],
    ['an encoded slash', ['..%2foutside.mp4']],
    ['a path separator in a segment', ['sub/clip_a.mp4']],
    ['a backslash', ['..\\outside.mp4']],
    ['a sibling folder with the same prefix', ['..', 'clips-evil', 'x.mp4']],
    ['an absolute path', ['/etc/passwd']],
    ['a symlink that leads out', ['link.mp4']],
    ['a symlink into a sibling folder with the same name prefix', ['sibling.mp4']],
    ['a file type that is not served', ['notes.json']],
    ['a dotfile', ['.hidden.mp4']],
    ['no file at all', []],
    ['the folder itself', ['.']],
    ['an empty segment', ['']],
    ['a null byte', ['clip_a.mp4\0.json']],
  ])('403 for %s', async (_n, segments) => {
    const r = await get(segments);
    expect(r.status).toBe(403);
    expect(await r.text()).not.toContain('TOP SECRET');
  });

  it('404 for a clip that is gone, and for a folder where clips live', async () => {
    expect((await get(['clip_zzz.mp4'])).status).toBe(404);
    mkdirSync(join(out, 'folder.mp4'), { recursive: true });
    expect((await get(['folder.mp4'])).status).toBe(404);
  });

  it('404 when the output folder does not exist yet', async () => {
    const r = await serveClip(req(), ['a.mp4'], join(base, 'nope'));
    expect(r.status).toBe(404);
  });

  it('only answers GET and HEAD', async () => {
    expect((await get(['clip_a.mp4'], undefined, 'POST')).status).toBe(405);
    expect((await get(['clip_a.mp4'], undefined, 'DELETE')).status).toBe(405);
  });

  it('refuses a foreign Host or a cross-site request', async () => {
    expect((await get(['clip_a.mp4'], { host: 'evil.example' })).status).toBe(403);
    expect((await get(['clip_a.mp4'], { 'sec-fetch-site': 'cross-site' })).status).toBe(403);
  });
});

describe('streaming', () => {
  it('stops reading when the client goes away', async () => {
    const big = join(out, 'big.mp4');
    writeFileSync(big, Buffer.alloc(8 * 1024 * 1024, 7));
    const ac = new AbortController();
    const r = await serveClip(req('GET', {}, ac.signal), ['big.mp4'], out);
    const reader = r.body!.getReader();
    await reader.read();
    ac.abort();
    await expect(reader.cancel()).resolves.toBeUndefined();
  });
});
