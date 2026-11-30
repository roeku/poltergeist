'use client';
import { Mail } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ROLE_ORDER, type RoleName } from '@/lib/roles';
export const ROLES = ROLE_ORDER;
export function RoleSelect({ value, onChange, label, disabled }: { value: string; onChange: (v: string) => void; label: string; disabled?: boolean }) {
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
/**
 * The invite form of the Workspace page and of the invite card. `initialEmail` and `initialRole` only fill it in; the
 * invitation is sent when the person presses Send invite, and the route checks they are an owner.
 */
export function InviteForm({ initialEmail = '', initialRole = 'editor', busy, onSend, idPrefix = 'invite' }: { initialEmail?: string; initialRole?: RoleName; busy: boolean; onSend: (email: string, role: RoleName) => void; idPrefix?: string }) {
  const [email, setEmail] = useState(initialEmail);
  const [role, setRole] = useState<RoleName>(initialRole);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSend(email.trim(), role);
      }}
      className="flex flex-wrap items-end gap-3"
    >
      <div className="min-w-60 flex-1 space-y-1.5">
        <Label htmlFor={`${idPrefix}-email`}>Email</Label>
        <Input id={`${idPrefix}-email`} name="email" type="email" required maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-role`}>Role</Label>
        <RoleSelect label="Role for the invitation" value={role} onChange={(v) => setRole(v as RoleName)} />
      </div>
      <Button type="submit" disabled={busy} className="gap-1.5">
        <Mail /> Send invite
      </Button>
    </form>
  );
}
