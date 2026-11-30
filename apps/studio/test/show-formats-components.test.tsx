import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ChatActionsContext } from '../src/components/cards/ChatActions.tsx';
import { FormatCard, formatMessage } from '../src/components/formats/FormatsView.tsx';
import type { Format } from '../src/lib/formats.ts';
const CH = `ch_${'1'.repeat(20)}`;
const fmt = (over: Partial<Format> = {}): Format => ({ id: `fmt_${'1'.repeat(20)}`, name: 'Talking head', slug: 'talking-head', instructions: 'Do it.', aspect: '9:16', minLengthS: 15, maxLengthS: 60, captions: true, template: null, builtin: false, channelIds: [CH], ...over });
const html = (f: Format, o: { readOnly?: boolean; canEdit?: boolean; focus?: string } = {}) =>
  renderToStaticMarkup(
    <ChatActionsContext.Provider value={{ send: () => undefined, prefill: () => undefined, busy: false, readOnly: o.readOnly }}>
      <ul><FormatCard f={f} channels={[{ id: CH, name: 'Case Files' }, { id: `ch_${'2'.repeat(20)}`, name: 'Shorts' }]} canEdit={o.canEdit ?? true} focus={o.focus} onChange={() => undefined} onRemove={() => undefined} /></ul>
    </ChatActionsContext.Provider>,
  );
describe('formats card rows', () => {
  it('says whether the format is on for the séance’s channel, and has a Use this format button', () => {
    expect(html(fmt(), { focus: CH })).toContain('On for Case Files');
    expect(html(fmt({ channelIds: [] }), { focus: CH })).toContain('Off for Case Files');
    expect(html(fmt())).toContain('Use this format');
    expect(formatMessage('Talking head')).toBe('Use the “Talking head” format.');
  });
  it('owners get the per-channel switches; others see them disabled', () => {
    expect(html(fmt(), { canEdit: true })).not.toMatch(/<fieldset[^>]* disabled=""/);
    expect(html(fmt(), { canEdit: false })).toMatch(/<fieldset[^>]* disabled=""/);
  });
  it('a viewer has no Use this format button', () => expect(html(fmt(), { readOnly: true })).not.toContain('Use this format'));
});
