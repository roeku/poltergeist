'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { authClient } from '@/lib/auth-client';

const box = 'space-y-4 rounded-xl border border-border/60 bg-card/60 p-6 backdrop-blur';

export function ForgotPasswordForm() {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function submit(form: FormData) {
    setBusy(true);
    const email = String(form.get('email') ?? '').trim();
    // The answer is the same whether or not the address has an account, so this page reveals nothing.
    await authClient.requestPasswordReset({ email, redirectTo: '/reset-password' });
    setBusy(false);
    setDone(true);
  }

  if (done) {
    return (
      <div role="status" className={`${box} text-sm`}>
        <p className="text-foreground">If that address has an account, a reset link is on its way.</p>
        <p className="text-muted-foreground">The link works once and expires in an hour.</p>
        <Link href="/sign-in" className="text-muted-foreground underline-offset-4 hover:underline">
          Back to sign in
        </Link>
      </div>
    );
  }
  return (
    <form action={submit} className={box} aria-label="Reset your password">
      <div className="space-y-1.5">
        <Label htmlFor="email">Email</Label>
        <Input id="email" name="email" type="email" autoComplete="email" required maxLength={254} />
      </div>
      <Button type="submit" className="w-full" disabled={busy}>
        {busy ? 'One moment…' : 'Send reset link'}
      </Button>
      <Link href="/sign-in" className="block text-center text-sm text-muted-foreground underline-offset-4 hover:underline">
        Back to sign in
      </Link>
    </form>
  );
}

export function ResetPasswordForm({ token, invalid }: { token: string | null; invalid: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (invalid || !token) {
    return (
      <div role="alert" className={`${box} text-sm`}>
        <p className="text-foreground">That reset link is not valid any more.</p>
        <Link href="/forgot-password" className="text-muted-foreground underline-offset-4 hover:underline">
          Ask for a new one
        </Link>
      </div>
    );
  }

  async function submit(form: FormData) {
    setBusy(true);
    setError(null);
    const password = String(form.get('password') ?? '');
    if (password !== String(form.get('confirm') ?? '')) {
      setBusy(false);
      setError('The two passwords do not match.');
      return;
    }
    const result = await authClient.resetPassword({ newPassword: password, token: token! });
    setBusy(false);
    if (result.error) {
      setError(result.error.message ?? 'That did not work. Ask for a new link and try again.');
      return;
    }
    router.replace('/sign-in?reset=1');
  }

  return (
    <form action={submit} className={box} aria-label="Choose a new password">
      <div className="space-y-1.5">
        <Label htmlFor="password">New password</Label>
        <Input id="password" name="password" type="password" autoComplete="new-password" required minLength={12} maxLength={128} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="confirm">Repeat it</Label>
        <Input id="confirm" name="confirm" type="password" autoComplete="new-password" required minLength={12} maxLength={128} />
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button type="submit" className="w-full" disabled={busy}>
        {busy ? 'One moment…' : 'Save new password'}
      </Button>
    </form>
  );
}
