/** The sidebar keeps the séances and one account menu; the feature pages are chat cards now. */
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
vi.mock('next/navigation', () => ({ usePathname: () => '/', useRouter: () => ({ push: () => undefined }), useSearchParams: () => new URLSearchParams() }));
const { ACCOUNT_MENU, AccountMenu, SidebarBody } = await import('../src/components/shell/AppShell.tsx');
const hrefs = (html: string) => [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
describe('sidebar', () => {
  const html = renderToStaticMarkup(<SidebarBody />);
  it('links only to the studio, the status line and nothing for the old pages', () => {
    const h = hrefs(html);
    for (const gone of ['/review', '/schedule', '/channels', '/library', '/formats', '/connections']) expect(h, gone).not.toContain(gone);
    expect(h.filter((x) => x !== '/' && x !== '/diagnostics')).toEqual([]);
    expect(html).not.toContain('aria-label="Main"');
  });
  it('keeps New séance, the séance list slot, the status line and one account button', () => {
    expect(html).toContain('New séance');
    expect(html).toContain('Listening for the servers');
    expect(html.match(/aria-label="Account menu for/g)).toHaveLength(1);
  });
  it('the account menu is Settings, Workspace & team and Diagnostics, plus Sign out in the component', () => {
    expect(ACCOUNT_MENU.map((m) => [m.label, m.href])).toEqual([['Settings', '/settings'], ['Workspace & team', '/workspace'], ['Diagnostics', '/diagnostics']]);
    expect(renderToStaticMarkup(<AccountMenu />)).toContain('Account menu');
    // The dropdown renders in a portal, so the closed menu cannot be read from markup: check the source for the fourth entry.
    expect(readFileSync(new URL('../src/components/shell/AppShell.tsx', import.meta.url), 'utf8')).toMatch(/<LogOut[^>]*\/> Sign out/);
  });
});
