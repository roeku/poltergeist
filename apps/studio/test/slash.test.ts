/** The "/" commands: which ones each role sees, what Enter does with a line, and what the keys do in the menu. */
import { describe, expect, it } from 'vitest';
import { commandsFor, filterCommands, menuKey, moveActive, resolveSlash, SLASH_COMMANDS, slashQuery } from '../src/lib/client/slash.ts';
const names = (xs: readonly { name: string }[]) => xs.map((c) => c.name);
describe('which commands a role sees', () => {
  it('hides /invite from everyone but owners, and /new from viewers', () => {
    expect(names(commandsFor('owner'))).toContain('invite');
    for (const r of ['viewer', 'editor', 'publisher'] as const) expect(names(commandsFor(r)), r).not.toContain('invite');
    expect(names(commandsFor('viewer'))).not.toContain('new');
    expect(names(commandsFor('editor'))).toContain('new');
  });
  it('offers every other command to every role', () => {
    for (const c of ['review', 'schedule', 'connections', 'channel', 'channels', 'library', 'formats', 'help']) expect(names(commandsFor('viewer')), c).toContain(c);
    expect(names(SLASH_COMMANDS)).toEqual(['review', 'schedule', 'connections', 'channel', 'channels', 'library', 'formats', 'invite', 'new', 'help']);
  });
});
describe('filtering', () => {
  it('opens only while a command is being typed at the start', () => {
    expect(slashQuery('/')).toBe('');
    expect(slashQuery('/Rev')).toBe('rev');
    for (const t of ['', 'hello', 'hello /review', '/review now', '/a/b', ' /review']) expect(slashQuery(t), t).toBeNull();
  });
  it('lists everything for an empty query, name matches first, then words in the summary', () => {
    expect(filterCommands('', 'owner')).toHaveLength(SLASH_COMMANDS.length);
    expect(names(filterCommands('ch', 'editor')).slice(0, 2)).toEqual(['channel', 'channels']); // name matches first
    expect(names(filterCommands('sch', 'editor'))[0]).toBe('schedule');
    expect(names(filterCommands('approval', 'editor'))).toEqual(['review']); // found by its summary
    expect(filterCommands('zzz', 'owner')).toEqual([]);
  });
  it('never shows a hidden command, even when typed in full', () => {
    expect(names(filterCommands('invite', 'editor'))).not.toContain('invite');
    expect(names(filterCommands('inv', 'owner'))).toEqual(['invite']);
  });
});
describe('what Enter does with a line', () => {
  it('opens the card for each command, without the model', () => {
    const card = (t: string, role: 'owner' | 'editor' = 'owner') => {
      const a = resolveSlash(t, role);
      return a.type === 'card' ? a.card : a.type;
    };
    expect(card('/review')).toEqual({ kind: 'review' });
    expect(card('/schedule')).toEqual({ kind: 'schedule' });
    expect(card('/connections')).toEqual({ kind: 'connections' });
    expect(card('/channel')).toEqual({ kind: 'channel', channelId: null });
    expect(card('/channels')).toEqual({ kind: 'channels' });
    expect(card('/formats')).toEqual({ kind: 'formats', channelId: null });
    expect(card('/help')).toEqual({ kind: 'help' });
    expect(card('/library')).toEqual({ kind: 'library', query: null, tags: [] });
    expect(card('/library podcast gameplay')).toEqual({ kind: 'library', query: 'podcast gameplay', tags: [] });
    expect(card('  /REVIEW  ')).toEqual({ kind: 'review' });
  });
  it('/invite fills the form with an email only when it is one', () => {
    expect(resolveSlash('/invite sam@example.com', 'owner')).toEqual({ type: 'card', card: { kind: 'invite', email: 'sam@example.com', role: null } });
    expect(resolveSlash('/invite sam', 'owner')).toEqual({ type: 'card', card: { kind: 'invite', email: null, role: null } });
    expect(resolveSlash('/invite', 'owner')).toMatchObject({ type: 'card' });
  });
  it('/new starts a séance', () => expect(resolveSlash('/new', 'editor')).toEqual({ type: 'new' }));
  it('sends everything else as an ordinary message', () => {
    for (const t of ['/unknown', '/reviewing', '/tmp/clip.mp4', 'review', 'please /review', '/review\nand then more', '/', '//review', '/ review']) expect(resolveSlash(t, 'owner'), t).toEqual({ type: 'send' });
  });
  it('treats a command the role may not use as text, so /invite from an editor is just a message', () => {
    expect(resolveSlash('/invite sam@example.com', 'editor')).toEqual({ type: 'send' });
    expect(resolveSlash('/new', 'viewer')).toEqual({ type: 'send' });
  });
});
describe('keys in the menu', () => {
  it('moves with the arrows, wraps, and jumps with Home and End', () => {
    expect(moveActive(0, 'ArrowDown', 3)).toBe(1);
    expect(moveActive(2, 'ArrowDown', 3)).toBe(0);
    expect(moveActive(0, 'ArrowUp', 3)).toBe(2);
    expect(moveActive(1, 'Home', 3)).toBe(0);
    expect(moveActive(1, 'End', 3)).toBe(2);
    expect(moveActive(5, 'ArrowDown', 0)).toBe(0);
    expect(menuKey('ArrowDown', { count: 3, active: 0 })).toEqual({ handled: true, active: 1 });
  });
  it('Enter picks and runs, Tab only fills in, Esc closes, Shift+Enter is left to the message box', () => {
    expect(menuKey('Enter', { count: 3, active: 1 })).toMatchObject({ handled: true, pick: 'run', active: 1 });
    expect(menuKey('Tab', { count: 3, active: 1 })).toMatchObject({ handled: true, pick: 'fill' });
    expect(menuKey('Escape', { count: 3, active: 1 })).toMatchObject({ handled: true, dismiss: true });
    expect(menuKey('Enter', { count: 3, active: 1, shift: true }).handled).toBe(false);
    expect(menuKey('a', { count: 3, active: 1 }).handled).toBe(false);
  });
});
