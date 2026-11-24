import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MemoryDocumentConflictError } from 'eve/memory/file';
import { describe, expect, it } from 'vitest';
import { diskMemory } from '../agent/lib/disk-memory.ts';
import { draftGate, type DraftReader } from '../agent/lib/draft-gate.ts';
import { buildModel } from '../src/lib/agent/providers.ts';
import { judgeCaption } from '../src/lib/captions/judge.ts';

const saved = (draft: Record<string, unknown>): DraftReader => async () => ({ ok: true, data: { type: 'draft', draft } });
const unreadable: DraftReader = async () => ({ ok: false, error: { code: 'NOT_FOUND', message: 'no' } });
const good = { platform: 'youtube', caption: 'The one edit that keeps people watching past the first second.', title: 'Cut the first second', hashtags: ['editing'] };

describe('draft gate', () => {
  it('ignores every tool but draft create and update', async () => {
    expect(await draftGate('media__inspect_video', { caption: 'Brain-tested' }, unreadable)).toBeUndefined();
    expect(await draftGate('social__get_draft', { draft_id: 'd' }, unreadable)).toBeUndefined();
  });
  it('lets a clean draft through and refuses one with errors, with the reasons', async () => {
    expect(await draftGate('social__create_draft', good, unreadable)).toBeUndefined();
    const denied = await draftGate('social__create_draft', { ...good, caption: 'Scientifically proven hook. Link in bio' }, unreadable);
    expect(denied?.type).toBe('denied');
    expect(denied?.reason).toMatch(/scientific proof/);
    expect(denied?.reason).toMatch(/link in bio/);
    expect(await draftGate('social__create_draft', { platform: 'youtube', caption: 'Fine copy' }, unreadable)).toMatchObject({ type: 'denied', reason: /needs a title/ });
  });
  it("refuses the séance channel's banned words too", async () => {
    expect(await draftGate('social__create_draft', good, unreadable)).toBeUndefined();
    expect(await draftGate('social__create_draft', good, unreadable, undefined, ['first second'])).toMatchObject({ type: 'denied', reason: /channel's style guide/ });
  });
  it('checks an update merged with the saved draft, on its platform', async () => {
    const x = saved({ platform: 'x', caption: 'short', hashtags: ['a', 'b'], title: null });
    expect(await draftGate('social__update_draft', { draft_id: 'd', caption: 'y'.repeat(275) }, x)).toMatchObject({ type: 'denied', reason: /weighted characters/ });
    expect(await draftGate('social__update_draft', { draft_id: 'd', caption: 'Still short.' }, x)).toBeUndefined();
    expect(await draftGate('social__update_draft', { draft_id: 'd', hashtags: ['a', 'b', 'c'] }, x)).toMatchObject({ type: 'denied', reason: /at most 2/ });
  });
  it('falls back to the platform-independent checks when the draft cannot be read', async () => {
    expect(await draftGate('social__update_draft', { draft_id: 'd', caption: 'y'.repeat(400) }, unreadable)).toBeUndefined();
    expect(await draftGate('social__update_draft', { draft_id: 'd', caption: 'Neuro-tested opener' }, unreadable)).toMatchObject({ type: 'denied' });
    expect(await draftGate('social__update_draft', undefined, unreadable)).toBeUndefined();
  });
});

describe('disk memory backend', () => {
  const signal = new AbortController().signal;
  it('round-trips a document and rejects a stale version', async () => {
    const m = diskMemory(join(mkdtempSync(join(tmpdir(), 'pg-mem-')), 'memory'));
    expect(await m.read({ key: 'k', signal })).toBeNull();
    const a = await m.write({ key: 'k', content: 'one', expectedVersion: null, signal });
    expect(await m.read({ key: 'k', signal })).toEqual(a);
    await expect(m.write({ key: 'k', content: 'two', expectedVersion: null, signal })).rejects.toBeInstanceOf(MemoryDocumentConflictError);
    const b = await m.write({ key: 'k', content: 'two', expectedVersion: a.version, signal });
    expect(b.version).not.toBe(a.version);
    expect((await m.read({ key: 'other', signal }))).toBeNull();
  });
  it('lets only one of two writes from the same version win', async () => {
    const m = diskMemory(join(mkdtempSync(join(tmpdir(), 'pg-mem-')), 'memory'));
    const results = await Promise.allSettled([
      m.write({ key: 'k', content: 'a', expectedVersion: null, signal }),
      m.write({ key: 'k', content: 'b', expectedVersion: null, signal }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });
});

describe('caption judge', () => {
  it('reports judged: false when the model cannot be reached', async () => {
    const model = buildModel('openai-compatible', 'any', { baseURL: 'http://127.0.0.1:9/v1', apiKey: 'x' });
    expect(await judgeCaption(model, 'x', { caption: 'Hello', hashtags: [] })).toMatchObject({ judged: false });
  });
});
