'use client';
import { Check } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { ApiError, api } from '@/lib/client/api';
import { useWorkspaceInfo } from '@/lib/client/role';
import type { RoleName } from '@/lib/roles';
import { InviteForm } from './InviteForm';
/** The invite form, filled in for the person. Only their click on Send invite sends it; the route needs the owner role. */
export function InviteCard({ email, role }: { email: string | null; role: RoleName | null }) {
  const info = useWorkspaceInfo();
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  if (!info) return <p className="text-sm text-muted-foreground">Checking your role…</p>;
  if (info.personal) return <p className="text-sm text-muted-foreground">Your personal workspace is just for you. Create a team workspace under Workspace &amp; team to invite people.</p>;
  if (info.role !== 'owner') return <p className="text-sm text-muted-foreground">Only owners of {info.name} can invite people. Your role here is {info.role}.</p>;
  const send = async (to: string, r: RoleName) => {
    setBusy(true);
    try {
      await api('/api/workspace/invitations', { method: 'POST', json: { email: to, role: r } });
      setSent(to);
      toast.success('Invitation sent');
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'The invitation was not sent.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">They get an email with a link that works once and expires in 7 days. Nothing is sent until you press Send invite. Members are managed on the Workspace &amp; team page.</p>
      <InviteForm initialEmail={email ?? ''} initialRole={role ?? 'editor'} busy={busy} onSend={(to, r) => void send(to, r)} idPrefix="card-invite" />
      {sent && <p className="flex items-center gap-1.5 text-sm text-primary" role="status"><Check className="size-4" />Invitation sent to {sent}.</p>}
    </div>
  );
}
