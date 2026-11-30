import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ChatActionsContext } from '../src/components/cards/ChatActions.tsx';
import { AssetRow, chooseMessage } from '../src/components/library/LibraryView.tsx';
import type { Asset } from '../src/lib/library.ts';
const asset = (over: Partial<Asset> = {}): Asset => ({ id: `ast_${'1'.repeat(20)}`, kind: 'video', origin: 'upload', name: 'podcast.mp4', tags: ['interview'], mediaRef: 'a'.repeat(16), durationS: 600, sizeBytes: 1e8, available: true, createdAt: '2030-01-01T00:00:00Z', madeFrom: [], usedBy: [], ...over });
const html = (a: Asset, ctx: { readOnly?: boolean; canEdit?: boolean } = {}) =>
  renderToStaticMarkup(
    <ChatActionsContext.Provider value={{ send: () => undefined, prefill: () => undefined, busy: false, readOnly: ctx.readOnly }}>
      <ul><AssetRow a={a} canEdit={ctx.canEdit ?? true} onChange={() => undefined} /></ul>
    </ChatActionsContext.Provider>,
  );
describe('library card rows', () => {
  it('"Use this" sends a message naming the asset, with no id in it', () => {
    expect(chooseMessage(asset())).toBe('Use the video “podcast.mp4” from the library.');
    expect(chooseMessage(asset({ kind: 'render', name: 'Clip 1:05' }))).toBe('Use the clip “Clip 1:05” from the library.');
    expect(chooseMessage(asset())).not.toMatch(/[0-9a-f]{16}|ast_/);
    expect(html(asset())).toContain('Use this');
  });
  it('has no "Use this" for a viewer, or for a file that is gone from the server', () => {
    expect(html(asset(), { readOnly: true })).not.toContain('Use this');
    expect(html(asset({ available: false }))).not.toContain('Use this');
  });
  it('a viewer cannot edit tags', () => {
    const h = html(asset(), { readOnly: true, canEdit: false });
    expect(h).toContain('interview');
    expect(h).not.toContain('Remove tag');
    expect(h).not.toContain('Add tag');
  });
  it('shows names with markup in them as text', () => {
    const h = html(asset({ name: '<img src=x onerror=alert(1)>' }));
    expect(h).not.toContain('<img');
  });
});
