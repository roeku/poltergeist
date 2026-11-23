import type { Metadata } from 'next';
import { ForgotPasswordForm } from '@/components/auth/PasswordResetForms';
import { AuthShell } from '@/components/auth/AuthShell';

export const metadata: Metadata = { title: 'Reset your password · Poltergeist' };

export default function ForgotPasswordPage() {
  return (
    <AuthShell subtitle="Enter your email and we will send a link to choose a new password.">
      <ForgotPasswordForm />
    </AuthShell>
  );
}
