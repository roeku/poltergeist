'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/client/api';
export function AcceptInvite({ token, workspaceName }: { token: string; workspaceName: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="space-y-3">
      <Button
        className="w-full"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            await api('/api/invitations/accept', { method: 'POST', json: { token } });
            router.push('/');
            router.refresh();
          } catch (e) {
            setError(e instanceof Error ? e.message : 'That did not work.');
            setBusy(false);
          }
        }}
      >
        {busy ? 'Joining…' : `Join ${workspaceName}`}
      </Button>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
