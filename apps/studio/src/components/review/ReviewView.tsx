'use client';
import { Inbox, LoaderCircle, TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Chip } from '@/components/cards/frame';
import { DraftCard } from '@/components/cards/DraftCard';
import { Button } from '@/components/ui/button';
import { ApiError, api } from '@/lib/client/api';
import { DraftsProvider } from '@/lib/client/drafts';
import type { QueueItem } from '@/lib/review';
import type { PoltergeistUIMessage } from '@/lib/ui-types';

interface Response {
  items: QueueItem[];
  truncated: boolean;
  canApprove: boolean;
}

/** One list of every draft waiting for approval. Each card has its own Approve button; nothing here approves more than one. */
export function ReviewView() {
  const [data, setData] = useState<Response | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [channel, setChannel] = useState<string>('');
  const load = useCallback(() => {
    api<Response>('/api/review')
      .then((r) => {
        setData(r);
        setError(null);
      })
      .catch((e: unknown) => setError(e instanceof ApiError ? e.message : 'The queue did not load.'));
  }, []);
  useEffect(load, [load]);
  // The cards read their live state from a drafts store; seed it with the queue as if the chat had shown these cards.
  const messages = useMemo<PoltergeistUIMessage[]>(
    () => [{ id: 'review', role: 'assistant', parts: (data?.items ?? []).map((i) => ({ type: 'data-draftCard' as const, id: `draft-${i.draft.draftId}`, data: i.draft })) }],
    [data],
  );
  const channels = useMemo(() => [...new Map((data?.items ?? []).flatMap((i) => i.channels).map((c) => [c.id, c.name])).entries()], [data]);
  const shown = (data?.items ?? []).filter((i) => !channel || (channel === 'none' ? i.channels.length === 0 : i.channels.some((c) => c.id === channel)));
  if (error) return <p className="flex items-center gap-2 text-sm text-destructive" role="alert"><TriangleAlert className="size-4" />{error}</p>;
  if (!data) return <p className="flex items-center gap-2 text-sm text-muted-foreground"><LoaderCircle className="size-4 animate-spin" />Looking for drafts…</p>;
  if (data.items.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed p-10 text-center text-sm text-muted-foreground">
        <Inbox className="size-6" aria-hidden="true" />
        Nothing is waiting for approval.
        <Button variant="ghost" size="sm" onClick={load}>Check again</Button>
      </div>
    );
  }
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter by channel">
        <Button size="sm" variant={channel === '' ? 'secondary' : 'ghost'} aria-pressed={channel === ''} onClick={() => setChannel('')}>All ({data.items.length})</Button>
        {channels.map(([id, name]) => (
          <Button key={id} size="sm" variant={channel === id ? 'secondary' : 'ghost'} aria-pressed={channel === id} onClick={() => setChannel(id)}>{name}</Button>
        ))}
        {data.items.some((i) => i.channels.length === 0) && <Button size="sm" variant={channel === 'none' ? 'secondary' : 'ghost'} aria-pressed={channel === 'none'} onClick={() => setChannel('none')}>No channel</Button>}
      </div>
      {!data.canApprove && <p className="text-sm text-muted-foreground">You can read these drafts. Approving and publishing need the publisher role in this workspace.</p>}
      {data.truncated && <p className="text-sm text-candle">Showing the first 100 drafts. Approve or delete some to see the rest.</p>}
      <DraftsProvider messages={messages}>
        <ul className="space-y-6" aria-label="Drafts waiting for approval">
          {shown.map((i) => (
            <li key={i.draft.draftId} className="space-y-2">
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                {i.channels.length ? i.channels.map((c) => <Chip key={c.id}>{c.name}</Chip>) : <Chip>No channel</Chip>}
                {i.account?.handle && <span>{i.account.handle}</span>}
                {i.account?.state === 'NEEDS_REAUTH' && <Chip tone="blood">Account needs reconnecting</Chip>}
                {i.createdAt && <span>Waiting since {new Date(i.createdAt).toLocaleString()}</span>}
              </div>
              <DraftCard data={i.draft} />
            </li>
          ))}
        </ul>
      </DraftsProvider>
    </div>
  );
}
