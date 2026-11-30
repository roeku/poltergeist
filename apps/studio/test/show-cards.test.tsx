/** The pieces every show card shares: the schema, the address that opens one, the agent's request, and the chat's rendering. */
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AUTHORED_TOOLS } from '../agent/lib/allowed.ts';
import { showFromStudio } from '../agent/lib/show.ts';
import { ShowCard } from '../src/components/cards/ShowCard.tsx';
import { blocksOf } from '../src/components/chat/MessageView.tsx';
import { ROLES } from '../src/lib/db/schema.ts';
import { ROLE_ORDER } from '../src/lib/roles.ts';
import { REMOVED_PAGES, showCardSchema, showFromParams } from '../src/lib/show-cards.ts';
import { dataSchemas } from '../src/lib/ui-types.ts';
describe('show card data', () => {
  it('browser role order is the database role order', () => expect([...ROLE_ORDER]).toEqual([...ROLES]));
  it('accepts every kind and refuses a made-up one or extra shapes', () => {
    for (const c of [{ kind: 'review' }, { kind: 'channel', channelId: null }, { kind: 'library', query: 'x', tags: [] }, { kind: 'invite', email: 'a@b.co', role: 'editor' }, { kind: 'help' }]) expect(dataSchemas.showCard.safeParse(c).success, c.kind).toBe(true);
    expect(showCardSchema.safeParse({ kind: 'secrets' }).success).toBe(false);
    expect(showCardSchema.safeParse({ kind: 'invite', email: null, role: 'root' }).success).toBe(false);
  });
});
describe('?show= and the old page paths', () => {
  it('maps each removed page to the card that replaced it', () => {
    expect(Object.keys(REMOVED_PAGES).sort()).toEqual(['/channels', '/connections', '/formats', '/library', '/review', '/schedule']);
    for (const [path, kind] of Object.entries(REMOVED_PAGES)) expect(path).toBe(`/${kind}`);
  });
  it('opens the named card, and ignores anything else', () => {
    expect(showFromParams({ show: 'review' })).toEqual({ kind: 'review' });
    expect(showFromParams({ show: 'library', q: 'podcast' })).toEqual({ kind: 'library', query: 'podcast', tags: [] });
    expect(showFromParams({ show: 'invite' })).toBeNull(); // invitations are never opened from an address
    expect(showFromParams({ show: '<script>' })).toBeNull();
    expect(showFromParams({ c: 'x' })).toBeNull();
  });
  it('reads a sign-in result, in the new and the old address', () => {
    expect(showFromParams({ connected: 'youtube' })).toEqual({ kind: 'connected', platform: 'youtube', outcome: 'connected', reason: null });
    expect(showFromParams({ connect_error: 'denied', platform: 'tiktok' })).toEqual({ kind: 'connected', platform: 'tiktok', outcome: 'error', reason: 'denied' });
    expect(showFromParams({ show: 'connections', result: 'connected', platform: 'facebook' })).toEqual({ kind: 'connected', platform: 'facebook', outcome: 'connected', reason: null });
    expect(showFromParams({ show: 'connections', result: 'error', platform: 'x', reason: 'missing' })).toEqual({ kind: 'connected', platform: 'x', outcome: 'error', reason: 'missing' });
  });
});
describe('showFromStudio', () => {
  afterEach(() => vi.unstubAllGlobals());
  const ctx = { session: { auth: { current: { principalType: 'user', principalId: 'u1', attributes: { workspaceId: 'wsA', channelId: `ch_${'1'.repeat(20)}` } } } } } as Parameters<typeof showFromStudio>[0];
  it('asks as the turn’s workspace, user and channel, with the service token', async () => {
    process.env.POLTERGEIST_INTERNAL_TOKEN = 't'.repeat(40);
    const fetchMock = vi.fn(async () => Response.json({ type: 'review_queue' }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await showFromStudio(ctx, 'review', { q: 'x' })).toEqual({ type: 'review_queue' });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [URL, { headers: Record<string, string>; redirect: string }];
    expect(`${url.pathname}?${url.searchParams}`).toBe('/api/internal/show?kind=review&q=x');
    expect(init.headers).toMatchObject({ 'x-poltergeist-workspace': 'wsA', 'x-poltergeist-user': 'u1', 'x-poltergeist-channel': `ch_${'1'.repeat(20)}` });
    expect(init.headers.authorization).toBe(`Bearer ${'t'.repeat(40)}`);
    expect(init.redirect).toBe('error');
  });
  it('turns a refusal or an unreachable Studio into an error result', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ error: { code: 'FORBIDDEN', message: 'Not a member of that workspace.' } }, { status: 403 }));
    expect(await showFromStudio(ctx, 'review')).toEqual({ type: 'error', error: { code: 'FORBIDDEN', message: 'Not a member of that workspace.' } });
    vi.stubGlobal('fetch', async () => { throw new Error('down'); });
    expect(((await showFromStudio(ctx, 'review')) as { error: { code: string } }).error.code).toBe('SERVER_UNAVAILABLE');
  });
});
describe('ShowCard in the chat', () => {
  it('a showCard part is a block of its own, and renders its region', () => {
    const msg = { id: 'm', role: 'assistant', parts: [{ type: 'data-showCard', id: 'show-review', data: { kind: 'review' } }] } as never;
    expect(blocksOf(msg).map((b) => b.kind)).toEqual(['part']);
    expect(renderToStaticMarkup(<ShowCard data={{ kind: 'review' }} />)).toContain('aria-label="Review queue"');
  });
  it('help lists the commands', () => {
    const h = renderToStaticMarkup(<ShowCard data={{ kind: 'help' }} />);
    for (const c of ['/review', '/schedule', '/connections', '/library', '/help']) expect(h).toContain(c);
    expect(h).not.toContain('/invite'); // owners only, and the role is not known yet
  });
});
describe('agent instructions', () => {
  const text = readFileSync(new URL('../agent/instructions.md', import.meta.url), 'utf8');
  it('name every show tool, and say the person acts on the card', () => {
    for (const t of ['show_review_queue', 'show_schedule', 'show_connections', 'show_channel', 'list_channels', 'show_library', 'show_formats', 'prepare_invitation']) {
      expect(text, t).toContain(`\`${t}\``);
      expect(AUTHORED_TOOLS as readonly string[], t).toContain(t);
    }
    expect(text).toMatch(/you must never say you did/);
    expect(text).toMatch(/Send invite/);
  });
  it('suggest the "/" commands, and keep the approval rule', () => {
    for (const c of ['/review', '/schedule', '/connections', '/channel', '/channels', '/library', '/formats', '/invite', '/new', '/help']) expect(text, c).toContain(`\`${c}\``);
    expect(text).toContain('You cannot approve a draft and you cannot post anything');
  });
});
