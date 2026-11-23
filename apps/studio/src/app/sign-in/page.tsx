import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { SignInForm } from '@/components/auth/SignInForm';
import { authConfigured } from '@/lib/auth';
import { getViewer } from '@/lib/viewer';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Sign in · Poltergeist' };

export default async function SignInPage() {
  const viewer = await getViewer(await headers());
  if (viewer) redirect('/');
  return (
    <main className="relative z-10 mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-6 px-6 py-12">
      <header className="space-y-2 text-center">
        <h1 className="font-display text-4xl text-foreground">Poltergeist</h1>
        <p className="text-sm text-muted-foreground">Sign in to raise clips from your long videos.</p>
      </header>
      {authConfigured() ? (
        <SignInForm />
      ) : (
        <p role="alert" className="rounded-lg border border-destructive/40 p-4 text-sm text-muted-foreground">
          Sign-in is not configured on this Studio yet. The owner needs to set <code>BETTER_AUTH_SECRET</code> and a database.
        </p>
      )}
    </main>
  );
}
