import type { Metadata } from 'next';
import { headers } from 'next/headers';
import Link from 'next/link';
import { AuthShell } from '@/components/auth/AuthShell';
import { Button } from '@/components/ui/button';
import { AcceptInvite } from '@/components/workspace/AcceptInvite';
import { describeInvitation, normalizeEmail } from '@/lib/invitations';
import { getViewer } from '@/lib/viewer';
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Invitation' };
const TOKEN_RE = /^[A-Za-z0-9_-]{20,100}$/;
/** Opened from the invitation email (Req 28.3). Shows the workspace and the invited address, then joins or signs in. */
export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const invite = TOKEN_RE.test(token) ? await describeInvitation(token) : null;
  if (!invite || !invite.valid) {
    return (
      <AuthShell subtitle="This invitation can't be used.">
        <p role="alert" className="rounded-lg border border-border p-4 text-sm text-muted-foreground">
          {invite ? 'It was already used or has expired.' : 'The link is not valid.'} Ask the workspace owner to send a new one.
        </p>
      </AuthShell>
    );
  }
  const viewer = await getViewer(await headers());
  const article = invite.role === 'editor' || invite.role === 'owner' ? 'an' : 'a';
  return (
    <AuthShell subtitle={`You're invited to join ${invite.workspaceName} as ${article} ${invite.role}.`}>
      <div className="space-y-4 rounded-xl border border-border/60 bg-card/60 p-6 text-sm backdrop-blur">
        <p className="text-muted-foreground">
          The invitation is for <span className="text-foreground">{invite.email}</span>.
        </p>
        {viewer && normalizeEmail(viewer.email) === invite.email ? (
          <AcceptInvite token={token} workspaceName={invite.workspaceName} />
        ) : viewer ? (
          <p role="alert" className="text-destructive">
            You&apos;re signed in as {viewer.email}. Sign out, then open this link again and sign in with {invite.email}.
          </p>
        ) : (
          <Button className="w-full" render={<Link href={`/sign-in?invite=${token}`} />} nativeButton={false}>
            Create an account or sign in
          </Button>
        )}
      </div>
    </AuthShell>
  );
}
