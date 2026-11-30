/** What each card shows to people who can act and to those who cannot. Data loading is covered by the route tests. */
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChannelForm } from '../src/components/channels/ChannelsView.tsx';
import { Row } from '../src/components/schedule/ScheduleView.tsx';
import type { PlannedPost } from '../src/lib/schedules.ts';
const post = (over: Partial<PlannedPost> = {}): PlannedPost => ({
  id: `sch_${'1'.repeat(16)}`, draftId: 'd_0000000001', platform: 'youtube', publishAt: '2030-01-01T10:00:00.000Z', state: 'scheduled', attempts: 0, lastError: null, postUrl: null,
  caption: 'A caption', title: 'A title', account: { id: 'acct_x', handle: 'My channel' }, channels: [], ...over,
});
const html = (canEdit: boolean, p = post()) => renderToStaticMarkup(<ul><Row p={p} canEdit={canEdit} onChange={() => undefined} /></ul>);
describe('schedule card rows', () => {
  it('shows change time and cancel to someone who can edit, on a post that has not started', () => {
    const h = html(true);
    expect(h).toContain('Change time');
    expect(h).toContain('Cancel');
  });
  it('shows a viewer the time and text only', () => {
    const h = html(false);
    expect(h).toContain('A title');
    expect(h).not.toContain('<button');
  });
  it('offers nothing on a post that already went out', () => {
    expect(html(true, post({ state: 'published' }))).not.toContain('<button');
  });
  it('writes untrusted text as text, never as markup', () => {
    const h = html(false, post({ title: '<img src=x onerror=alert(1)>' }));
    expect(h).not.toContain('<img');
    expect(h).toContain('&lt;img');
  });
});

describe('channel card form', () => {
  const initial = { name: 'Case Files', purpose: 'mix' as const, styleGuide: 'Calm.', bannedWords: ['viral'], outputShapes: ['9:16'] };
  const form = (canEdit: boolean) => renderToStaticMarkup(<ChannelForm initial={initial} canEdit={canEdit} busy={false} submitLabel="Save" onSave={() => undefined} onDelete={() => undefined} />);
  it('owners can save and delete', () => {
    const h = form(true);
    expect(h).toContain('Save');
    expect(h).toContain('Delete channel');
  });
  it('everyone else reads the style guide with every field disabled and no buttons', () => {
    const h = form(false);
    expect(h).toContain('Calm.');
    expect(h).not.toContain('<button');
    expect(h).not.toContain('Delete channel');
    expect(h.match(/<fieldset[^>]* disabled=""/g)).toHaveLength(2);
    expect(h).toMatch(/<input[^>]*id="case-files-name"[^>]* disabled=""/);
  });
});
describe('moveChatToChannel', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('patches the séance and announces the move to the bar, the sidebar and the chat', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const seen: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return Response.json({});
    });
    vi.stubGlobal('window', { dispatchEvent: (e: Event) => { seen.push(e.type + ':' + JSON.stringify((e as CustomEvent).detail ?? null)); return true; } });
    const { moveChatToChannel } = await import('../src/lib/client/chat-channel.ts');
    await moveChatToChannel('c_0123456789abcdef', `ch_${'1'.repeat(20)}`);
    expect(calls[0]!.url).toBe('/api/chats/c_0123456789abcdef');
    expect(calls[0]!.init.method).toBe('PATCH');
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ channelId: `ch_${'1'.repeat(20)}` });
    expect(seen).toEqual(['poltergeist:chats-changed:null', `poltergeist:chat-channel-changed:{"chatId":"c_0123456789abcdef","channelId":"ch_${'1'.repeat(20)}"}`]);
  });
});
