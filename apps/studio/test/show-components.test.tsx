/** What each card shows to people who can act and to those who cannot. Data loading is covered by the route tests. */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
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
