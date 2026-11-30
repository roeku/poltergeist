/** The removed feature pages redirect to the chat card that replaced them, so old links and emails keep working. */
import { describe, expect, it } from 'vitest';
import { legacyRedirects } from '../src/lib/legacy-redirects.ts';
import { showFromParams } from '../src/lib/show-cards.ts';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
describe('legacy page paths', () => {
  const rules = legacyRedirects();
  it('send each removed page to /?show=<kind>, temporarily (a 307)', () => {
    expect(rules.map((r) => [r.source, r.destination, r.permanent])).toEqual([
      ['/review', '/?show=review', false],
      ['/schedule', '/?show=schedule', false],
      ['/channels', '/?show=channels', false],
      ['/library', '/?show=library', false],
      ['/formats', '/?show=formats', false],
      ['/connections', '/?show=connections', false],
    ]);
  });
  it('lead to a card the chat opens', () => {
    for (const r of rules) {
      const kind = new URL(r.destination, 'http://x').searchParams.get('show')!;
      expect(showFromParams({ show: kind })?.kind, r.source).toBe(kind);
    }
  });
  it('have no page of their own left to shadow them', () => {
    for (const r of rules) expect(existsSync(fileURLToPath(new URL(`../src/app${r.source}/page.tsx`, import.meta.url))), r.source).toBe(false);
  });
  it('keep the pages that stay, and the OAuth callback path the platforms have registered', () => {
    for (const p of ['settings', 'workspace', 'diagnostics', 'welcome', 'home']) expect(existsSync(fileURLToPath(new URL(`../src/app/${p}/page.tsx`, import.meta.url))), p).toBe(true);
    expect(existsSync(fileURLToPath(new URL('../src/app/auth/callback/[platform]/route.ts', import.meta.url)))).toBe(true);
  });
});
describe('next.config', () => {
  it('registers the redirects', async () => {
    const mod = (await import('../next.config.ts')).default as unknown;
    const cfg = typeof mod === 'function' ? await (mod as (phase: string, ctx: { defaultConfig: object }) => Promise<{ redirects?: () => Promise<unknown[]> }>)('phase-production-build', { defaultConfig: {} }) : (mod as { redirects?: () => Promise<unknown[]> });
    expect(await cfg.redirects?.()).toEqual(rulesOf());
  });
});
const rulesOf = () => legacyRedirects();
