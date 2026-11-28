import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AGENT_TOOL_NAMES } from '../agent/lib/allowed.ts';
import { ChoiceCard } from '../src/components/cards/ChoiceCard.tsx';
import { ChatActionsContext } from '../src/components/cards/ChatActions.tsx';
import { choicesFrom, offerChoicesInput } from '../src/lib/agent/choices.ts';
import { adaptMessages } from '../src/lib/client/eve-adapter.ts';
const data = { callId: 'c1', question: 'How long?', options: ['Full 29.5 s', 'About 15 s'] };
const html = (open: boolean, ctx: { busy?: boolean; readOnly?: boolean } = {}) =>
  renderToStaticMarkup(
    <ChatActionsContext.Provider value={{ send: () => undefined, prefill: () => undefined, busy: false, ...ctx }}>
      <ChoiceCard data={data} open={open} />
    </ChatActionsContext.Provider>,
  );
describe('choicesFrom', () => {
  it('trims, de-duplicates and caps the options', () => {
    const c = choicesFrom({ question: ' Which? ', options: ['a', 'a ', 'b', 3, '', 'c', 'd', 'e', 'f', 'g'] });
    expect(c).toEqual({ question: 'Which?', options: ['a', 'b', 'c', 'd', 'e', 'f'] });
  });
  it('refuses a question without two usable options', () => {
    expect(choicesFrom({ question: 'x', options: ['only'] })).toBeNull();
    expect(choicesFrom({ question: '', options: ['a', 'b'] })).toBeNull();
    expect(choicesFrom(null)).toBeNull();
  });
  it('the tool schema rejects more than six options', () => {
    expect(offerChoicesInput.safeParse({ question: 'q', options: ['1', '2', '3', '4', '5', '6', '7'] }).success).toBe(false);
    expect(offerChoicesInput.safeParse({ question: 'q', options: ['1', '2'] }).success).toBe(true);
  });
  it('is one of the agent’s own tools', () => expect(AGENT_TOOL_NAMES.has('offer_choices')).toBe(true));
});
describe('ChoiceCard states', () => {
  it('open: enabled buttons and a free-text field', () => {
    const h = html(true);
    expect(h).toContain('Full 29.5 s');
    expect(h).toContain('Another answer');
    expect(h.match(/<button[^>]* disabled=""/g) ?? []).toHaveLength(1); // only the empty Send
  });
  it('answered, old or busy: every button is disabled', () => {
    for (const h of [html(false), html(true, { busy: true })]) {
      expect(h.match(/<button/g)).toHaveLength(3);
      expect(h.match(/<button[^>]* disabled=""/g)).toHaveLength(3);
    }
  });
  it('viewer: options as a list, no buttons or field', () => {
    const h = html(true, { readOnly: true });
    expect(h).toContain('<li>Full 29.5 s</li>');
    expect(h).not.toContain('<button');
    expect(h).not.toContain('<input');
  });
});
describe('adaptMessages', () => {
  it('turns an offer_choices call into a card and no step, as soon as the input is known', () => {
    const { messages } = adaptMessages([{ id: 'm', role: 'assistant', parts: [{ type: 'tool', callId: 'c1', name: 'offer_choices', state: 'completed', input: { question: 'How long?', options: ['a', 'b'] } }] }], new Map());
    expect(messages[0]!.parts.map((p) => p.type)).toEqual(['data-choiceCard']);
  });
});
