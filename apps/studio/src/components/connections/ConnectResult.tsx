'use client';
import { Check, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useChatActions } from '../cards/ChatActions';
const NAME: Record<string, string> = { youtube: 'Google', tiktok: 'TikTok', x: 'X', facebook: 'Meta', instagram: 'Meta' };
export const CONNECTED: Record<string, string> = { youtube: 'YouTube is connected.', tiktok: 'TikTok is connected.', facebook: 'Your Facebook Pages and Instagram accounts are connected.', instagram: 'Your Facebook Pages and Instagram accounts are connected.', x: 'X is connected.' };
export function reasonText(reason: string | undefined, platform: string | undefined): string {
  const who = NAME[platform ?? ''] ?? 'The platform';
  switch (reason) {
    case 'denied':
      return `You declined the sign-in on ${who}.`;
    case 'expired':
      return 'The sign-in took longer than 5 minutes. Try again.';
    case 'missing':
      return `${who} did not send back what the studio needs. Try again.`;
    case 'platform':
      return platform === 'tiktok'
        ? 'TikTok reported an error. While the app is in the sandbox, only the test accounts added in the TikTok developer portal can connect.'
        : platform === 'facebook' || platform === 'instagram'
          ? 'Meta reported an error. While the app is in development mode, only people with a role on the app (App roles) can sign in.'
          : `${who} reported an error. If it said access is blocked, the app owner has to add your account as a test user.`;
    case 'failed':
      return 'The sign-in could not be finished. Try again.';
    default:
      return 'The sign-in failed.';
  }
}

/** The small card a sign-in leaves behind when it returns to the séance: connected, or why it failed. */
export function ConnectResult({ platform, outcome, reason }: { platform: string; outcome: 'connected' | 'error'; reason: string | null }) {
  const { show } = useChatActions();
  return outcome === 'connected' ? (
    <p className="flex items-center gap-2 rounded-xl border border-primary/40 bg-primary/8 px-4 py-3 text-sm text-primary" role="status">
      <Check className="size-4 shrink-0" />
      {CONNECTED[platform] ?? 'Connected.'}
    </p>
  ) : (
    <div className="space-y-3">
      <p className="flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/8 px-4 py-3 text-sm text-destructive" role="alert">
        <TriangleAlert className="mt-0.5 size-4 shrink-0" />
        {reasonText(reason ?? undefined, platform)}
      </p>
      {show && <Button size="sm" variant="outline" onClick={() => show({ kind: 'connections' })}>Open connections</Button>}
    </div>
  );
}
