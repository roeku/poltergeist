import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { AuthShell } from '@/components/auth/AuthShell';
import { SignInForm } from '@/components/auth/SignInForm';
import { authConfigured } from '@/lib/auth';
import { getViewer } from '@/lib/viewer';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Sign in · Poltergeist' };

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ reset?: string }> }) {
  const viewer = await getViewer(await headers());
  if (viewer) redirect('/');
  const q = await searchParams;
  return (
    <AuthShell subtitle={q.reset ? 'Password changed. Sign in with the new one.' : 'Sign in to raise clips from your long videos.'}>
      {authConfigured() ? (
        <SignInForm />
      ) : (
        <p role="alert" className="rounded-lg border border-destructive/40 p-4 text-sm text-muted-foreground">
          Sign-in is not configured on this Studio yet. The owner needs to set <code>BETTER_AUTH_SECRET</code> and a database.
        </p>
      )}
    </AuthShell>
  );
}
