import type { Metadata } from 'next';
import { ResetPasswordForm } from '@/components/auth/PasswordResetForms';
import { AuthShell } from '@/components/auth/AuthShell';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Choose a new password · Poltergeist' };

export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ token?: string; error?: string }> }) {
  const q = await searchParams;
  const token = typeof q.token === 'string' && /^[A-Za-z0-9_-]{8,256}$/.test(q.token) ? q.token : null;
  return (
    <AuthShell subtitle="Choose a new password. You will be signed out everywhere else.">
      <ResetPasswordForm token={token} invalid={Boolean(q.error)} />
    </AuthShell>
  );
}
