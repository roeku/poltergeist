/** The platform sections show their controls to owners only, and the sign-in result card says what happened. */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ConnectCapsContext } from '../src/components/connections/caps.ts';
import { ConnectResult, reasonText } from '../src/components/connections/ConnectResult.tsx';
import { MetaConnect } from '../src/components/connections/MetaConnect.tsx';
import { TikTokConnect } from '../src/components/connections/TikTokConnect.tsx';
import { YouTubeConnect } from '../src/components/connections/YouTubeConnect.tsx';
import type { PlatformSetup } from '../src/lib/connections-api.ts';
const setup = (platform: PlatformSetup['platform'], accounts = true): PlatformSetup => ({
  platform, available: true, sandbox: false, app: { source: 'bundled', clientIdHint: null, hasSecret: true },
  accounts: accounts ? [{ id: `acct_${'a'.repeat(16)}`, state: 'connected', handle: 'My account', live: false }] : [],
  account: { state: null, handle: null }, simulate: true, forcedSimulation: false, live: false, redirectUri: '',
});
const as = (canEdit: boolean, node: React.ReactNode) => renderToStaticMarkup(<ConnectCapsContext.Provider value={{ canEdit }}>{node}</ConnectCapsContext.Provider>);
const noop = () => undefined;
describe('platform sections', () => {
  const sections = (canEdit: boolean, accounts = true) =>
    as(canEdit, <><YouTubeConnect s={setup('youtube', accounts)} demo={false} onChange={noop} /><TikTokConnect s={setup('tiktok', accounts)} demo={false} onChange={noop} /><MetaConnect facebook={setup('facebook', accounts)} instagram={setup('instagram', accounts)} demo={false} onChange={noop} /></>);
  it('owners get Connect, Disconnect and the live switch', () => {
    const h = sections(true);
    expect(h).toContain('Disconnect');
    expect(h).toContain('role="switch"');
    expect(sections(true, false)).toMatch(/Sign in with Google|Connect TikTok|Connect Facebook and Instagram/);
  });
  it('everyone else sees the accounts and states, with no buttons and no switch', () => {
    for (const accounts of [true, false]) {
      const h = sections(false, accounts);
      expect(h).not.toContain('Disconnect');
      expect(h).not.toContain('role="switch"');
      expect(h).not.toContain('Sign in with Google');
      expect(h).not.toContain('Connect TikTok');
      expect(h).not.toContain('Connect Facebook and Instagram');
      expect(h).not.toContain('Advanced');
      expect(h).toContain('Only workspace owners');
    }
    expect(sections(false)).toContain('My account');
  });
});
describe('the sign-in result card', () => {
  it('says which account connected', () => expect(renderToStaticMarkup(<ConnectResult platform="youtube" outcome="connected" reason={null} />)).toContain('YouTube is connected.'));
  it('explains a failure in plain words', () => {
    expect(renderToStaticMarkup(<ConnectResult platform="tiktok" outcome="error" reason="denied" />)).toContain('You declined the sign-in on TikTok.');
    expect(reasonText('expired', 'youtube')).toContain('5 minutes');
    expect(reasonText('anything', 'youtube')).toBe('The sign-in failed.');
  });
  it('treats the reason from the address as plain text', () => expect(renderToStaticMarkup(<ConnectResult platform="youtube" outcome="error" reason="<img src=x>" />)).not.toContain('<img'));
});
