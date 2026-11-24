'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { authClient } from '@/lib/auth-client';

type Mode = 'sign-in' | 'sign-up';

/** Only an invitation page may be the place to return to, so the parameter cannot send people elsewhere. */
const safeNext = (next?: string) => (next && /^\/invite\/[A-Za-z0-9_-]{20,100}$/.test(next) ? next : '/');
export function SignInForm({ verified, next, invitedEmail, inviteOnly }: { verified?: boolean; next?: string; invitedEmail?: string; inviteOnly?: boolean }) {
  const router = useRouter();
  const back = safeNext(next);
  const [mode, setMode] = useState<Mode>(invitedEmail ? 'sign-up' : 'sign-in');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);

  async function submit(form: FormData) {
    setBusy(true);
    setError(null);
    const email = String(form.get('email') ?? '').trim();
    const password = String(form.get('password') ?? '');
    const name = String(form.get('name') ?? '').trim() || email.split('@')[0] || 'Creator';
    const result =
      mode === 'sign-in'
        ? await authClient.signIn.email({ email, password, callbackURL: back })
        : await authClient.signUp.email({ email, password, name, callbackURL: back });
    setBusy(false);
    if (result.error) {
      if (result.error.status === 403 && mode === 'sign-in') {
        // Not verified yet. Better Auth has sent a fresh link.
        setSentTo(email);
        return;
      }
      setError(result.error.message ?? 'That did not work. Check the details and try again.');
      return;
    }
    // Sign-up without a session means the account must be confirmed by email first.
    if (mode === 'sign-up' && !(result.data as { token?: string | null } | null)?.token) {
      setSentTo(email);
      return;
    }
    router.replace(back);
    router.refresh();
  }

  if (sentTo) {
    return (
      <div role="status" className="space-y-3 rounded-xl border border-border/60 bg-card/60 p-6 text-sm backdrop-blur">
        <p className="text-foreground">Check your inbox.</p>
        <p className="text-muted-foreground">
          We sent a confirmation link to <span className="text-foreground">{sentTo}</span>. Open it to finish signing in. The link works for 24 hours.{inviteOnly && !invitedEmail && ' Poltergeist is invite-only, so the email only arrives if this address was invited.'}
        </p>
        <button type="button" className="text-muted-foreground underline-offset-4 hover:underline" onClick={() => setSentTo(null)}>
          Back to sign in
        </button>
      </div>
    );
  }

  return (
    <form action={submit} className="space-y-4 rounded-xl border border-border/60 bg-card/60 p-6 backdrop-blur" aria-label={mode === 'sign-in' ? 'Sign in' : 'Create an account'}>
      {verified && (
        <p role="status" className="text-sm text-primary">
          Email confirmed. Sign in to continue.
        </p>
      )}
      {mode === 'sign-up' && (
        <div className="space-y-1.5">
          <Label htmlFor="name">Name</Label>
          <Input id="name" name="name" autoComplete="name" maxLength={80} />
        </div>
      )}
      <div className="space-y-1.5">
        <Label htmlFor="email">Email</Label>
        <Input id="email" name="email" type="email" autoComplete="email" required maxLength={254} defaultValue={invitedEmail} readOnly={Boolean(invitedEmail)} />
      </div>
      <div className="space-y-1.5">
        <div className="flex items-baseline justify-between">
          <Label htmlFor="password">Password</Label>
          {mode === 'sign-in' && (
            <Link href="/forgot-password" className="text-xs text-muted-foreground underline-offset-4 hover:underline">
              Forgot it?
            </Link>
          )}
        </div>
        <Input id="password" name="password" type="password" autoComplete={mode === 'sign-in' ? 'current-password' : 'new-password'} required minLength={12} maxLength={128} />
        {mode === 'sign-up' && <p className="text-xs text-muted-foreground">At least 12 characters.</p>}
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button type="submit" className="w-full" disabled={busy}>
        {busy ? 'One moment…' : mode === 'sign-in' ? 'Sign in' : 'Create account'}
      </Button>
      <button
        type="button"
        className="w-full text-center text-sm text-muted-foreground underline-offset-4 hover:underline"
        onClick={() => {
          setMode(mode === 'sign-in' ? 'sign-up' : 'sign-in');
          setError(null);
        }}
      >
        {mode === 'sign-in' ? 'New here? Create an account' : 'Have an account? Sign in'}
      </button>
      {mode === 'sign-up' && inviteOnly && !invitedEmail && <p className="text-center text-xs text-muted-foreground">Poltergeist is invite-only: use the address your invitation was sent to.</p>}
    </form>
  );
}
