'use client';
import { Mail, Plus, Trash2, UserMinus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Panel } from '@/components/page/PageHeader';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api } from '@/lib/client/api';
import { announceChatsChanged, WORKSPACES_CHANGED } from '../shell/events';
const ROLES = ['viewer', 'editor', 'publisher', 'owner'] as const;
const ROLE_HELP: Record<(typeof ROLES)[number], string> = {
  viewer: 'reads chats, clips and drafts',
  editor: 'also chats with the agent, uploads, renders and edits drafts',
  publisher: 'also approves, publishes and schedules posts',
  owner: 'also manages members, accounts, channels and formats',
};
interface Member {
  userId: string;
  name: string;
  email: string;
  role: string;
}
interface Invitation {
  id: string;
  email: string;
  role: string;
  expiresAt: number;
}
interface Data {
  workspace: { id: string; name: string; personal: boolean; role: string };
  me: string;
  members: Member[];
  invitations: Invitation[];
}
const errorText = (e: unknown) => (e instanceof Error ? e.message : 'That did not work.');
function RoleSelect({ value, onChange, label, disabled }: { value: string; onChange: (v: string) => void; label: string; disabled?: boolean }) {
  return (
    <select
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      className="h-9 rounded-md border border-input bg-background px-2 text-sm capitalize disabled:opacity-60"
    >
      {ROLES.map((r) => (
        <option key={r} value={r}>
          {r}
        </option>
      ))}
    </select>
  );
}
/** Members, invitations and new workspaces (Req 28.1 to 28.3). */
export function WorkspaceView({ startNew }: { startNew: boolean }) {
  const router = useRouter();
  const [data, setData] = useState<Data | null>(null);
  const [busy, setBusy] = useState(false);
  const [inviteRole, setInviteRole] = useState('editor');
  const load = useCallback(() => {
    api<Data>('/api/workspace/members').then(setData).catch((e) => toast.error(errorText(e)));
  }, []);
  useEffect(load, [load]);
  if (!data) return null;
  const owner = data.workspace.role === 'owner';
  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await fn();
      toast.success(done);
      load();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const create = async (form: FormData) => {
    setBusy(true);
    try {
      await api('/api/workspaces', { method: 'POST', json: { name: String(form.get('name') ?? '').trim() } });
      announceChatsChanged();
      window.dispatchEvent(new Event(WORKSPACES_CHANGED));
      router.refresh();
      load();
      setBusy(false);
    } catch (e) {
      toast.error(errorText(e));
      setBusy(false);
    }
  };
  const invite = (form: FormData) =>
    run(() => api('/api/workspace/invitations', { method: 'POST', json: { email: String(form.get('email') ?? '').trim(), role: inviteRole } }), 'Invitation sent');
  return (
    <div className="space-y-6">
      <Panel title="New workspace" description="A workspace holds one team's channels, accounts, footage, chats and drafts. Everyone you invite sees what is in it, according to their role." id="new">
        <form action={create} className="flex flex-wrap items-end gap-3">
          <div className="min-w-60 flex-1 space-y-1.5">
            <Label htmlFor="ws-name">Name</Label>
            <Input id="ws-name" name="name" required maxLength={60} placeholder="Mainichi Digital" autoFocus={startNew} />
          </div>
          <Button type="submit" disabled={busy} className="gap-1.5">
            <Plus /> Create and switch
          </Button>
        </form>
      </Panel>

      <Panel title={`Members of ${data.workspace.name}`} description={data.workspace.personal ? 'Your personal workspace is just for you. Create a team workspace to work with others.' : undefined}>
        <ul className="divide-y divide-border">
          {data.members.map((m) => (
            <li key={m.userId} className="flex flex-wrap items-center gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">
                  {m.name} {m.userId === data.me && <span className="text-muted-foreground">(you)</span>}
                </p>
                <p className="truncate text-xs text-muted-foreground">{m.email}</p>
              </div>
              <RoleSelect
                label={`Role of ${m.name}`}
                value={m.role}
                disabled={!owner || busy || data.workspace.personal}
                onChange={(role) => void run(() => api(`/api/workspace/members/${m.userId}`, { method: 'PATCH', json: { role } }), `${m.name} is now ${role}`)}
              />
              {!data.workspace.personal && (owner || m.userId === data.me) && (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  className="gap-1.5"
                  onClick={() => {
                    if (!window.confirm(m.userId === data.me ? `Leave ${data.workspace.name}?` : `Remove ${m.name} from ${data.workspace.name}?`)) return;
                    void run(async () => {
                      await api(`/api/workspace/members/${m.userId}`, { method: 'DELETE' });
                      if (m.userId === data.me) {
                        window.dispatchEvent(new Event(WORKSPACES_CHANGED));
                        announceChatsChanged();
                        router.push('/');
                        router.refresh();
                      }
                    }, m.userId === data.me ? 'You left the workspace' : `${m.name} removed`);
                  }}
                >
                  <UserMinus /> {m.userId === data.me ? 'Leave' : 'Remove'}
                </Button>
              )}
            </li>
          ))}
        </ul>
        <dl className="mt-4 grid gap-1 text-xs text-muted-foreground sm:grid-cols-2">
          {ROLES.map((r) => (
            <div key={r}>
              <dt className="inline font-medium text-foreground capitalize">{r}</dt> <dd className="inline">{ROLE_HELP[r]}</dd>
            </div>
          ))}
        </dl>
      </Panel>

      {owner && !data.workspace.personal && (
        <Panel title="Invite someone" description="They get an email with a link that works once and expires in 7 days. If they have no account yet, the link lets them create one with that address.">
          <form action={invite} className="flex flex-wrap items-end gap-3">
            <div className="min-w-60 flex-1 space-y-1.5">
              <Label htmlFor="invite-email">Email</Label>
              <Input id="invite-email" name="email" type="email" required maxLength={254} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="invite-role">Role</Label>
              <RoleSelect label="Role for the invitation" value={inviteRole} onChange={setInviteRole} />
            </div>
            <Button type="submit" disabled={busy} className="gap-1.5">
              <Mail /> Send invitation
            </Button>
          </form>
          {data.invitations.length > 0 && (
            <ul className="mt-5 divide-y divide-border border-t border-border">
              {data.invitations.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center gap-3 py-2.5 text-sm">
                  <span className="min-w-0 flex-1 truncate">{i.email}</span>
                  <span className="text-xs text-muted-foreground capitalize">{i.role} · expires {new Date(i.expiresAt).toLocaleDateString()}</span>
                  <Button variant="ghost" size="sm" disabled={busy} className="gap-1.5" onClick={() => void run(() => api(`/api/workspace/invitations/${i.id}`, { method: 'DELETE' }), 'Invitation withdrawn')}>
                    <Trash2 /> Withdraw
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      )}
    </div>
  );
}
