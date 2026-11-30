/** The menu as it renders: a listbox the message box points at, per role. Key handling is in slash.test.ts. */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Composer } from '../src/components/chat/Composer.tsx';
import { optionId, SlashMenu } from '../src/components/chat/SlashMenu.tsx';
import { filterCommands } from '../src/lib/client/slash.ts';
import type { RoleName } from '../src/lib/roles.ts';
const composer = (value: string, role: RoleName = 'owner', ready = true) =>
  renderToStaticMarkup(<Composer value={value} onChange={() => undefined} onSend={() => undefined} onSlash={() => undefined} onStop={() => undefined} onAttach={() => undefined} busy={false} ready={ready} blocked={ready ? null : 'LLM_NOT_CONFIGURED'} role={role} />);
describe('the menu', () => {
  const html = renderToStaticMarkup(<SlashMenu commands={filterCommands('', 'owner')} active={2} onPick={() => undefined} onHover={() => undefined} />);
  it('is a listbox of options with one selected', () => {
    expect(html).toContain('role="listbox"');
    expect(html.match(/role="option"/g)).toHaveLength(10);
    expect(html.match(/aria-selected="true"/g)).toHaveLength(1);
    expect(html).toContain(`id="${optionId('connections')}" role="option" aria-selected="true"`);
  });
  it('says so when nothing matches, and that Enter sends it as a message', () => {
    const h = renderToStaticMarkup(<SlashMenu commands={[]} active={0} onPick={() => undefined} onHover={() => undefined} />);
    expect(h).toContain('No command matches');
    expect(h).not.toContain('role="listbox"');
  });
});
describe('the message box', () => {
  it('opens the menu for a lone "/" and points at the active command', () => {
    const h = composer('/');
    expect(h).toContain('role="listbox"');
    expect(h).toContain(`aria-activedescendant="${optionId('review')}"`);
    expect(h).toContain('aria-controls="slash-menu"');
    expect(h).toContain('aria-autocomplete="list"');
    expect(h).toContain('role="status"');
  });
  it('filters as the person types', () => {
    const h = composer('/sch');
    expect(h).toContain(optionId('schedule'));
    expect(h).not.toContain(optionId('review'));
  });
  it('is closed for ordinary text and for a command with its argument', () => {
    for (const t of ['', 'hello', '/library podcast', 'a /review']) {
      const h = composer(t);
      expect(h, t).not.toContain('role="listbox"');
      expect(h, t).not.toContain('aria-activedescendant');
    }
  });
  it('hides /invite from an editor and shows it to an owner', () => {
    expect(composer('/', 'editor')).not.toContain(optionId('invite'));
    expect(composer('/', 'owner')).toContain(optionId('invite'));
  });
  it('has a "/" button next to Video that is named for screen readers', () => {
    const h = composer('');
    expect(h).toMatch(/aria-label="Commands"[^>]*aria-haspopup="listbox"/);
    expect(h.indexOf('Video')).toBeGreaterThan(-1);
    expect(h.indexOf('Video')).toBeLessThan(h.indexOf('aria-label="Commands"'));
  });
  it('shows no menu while the box is disabled', () => expect(composer('/', 'owner', false)).not.toContain('role="listbox"'));
  it('an unknown command with no match says it will be sent as text', () => expect(composer('/zzz')).toContain('Press Enter to send it as a message'));
});
