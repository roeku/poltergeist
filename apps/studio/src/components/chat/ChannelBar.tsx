'use client';
import { Hourglass, Tv } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { api } from '@/lib/client/api';
import { moveChatToChannel } from '@/lib/client/chat-channel';
import { CHANNELS_CHANGED, CHAT_CHANNEL_CHANGED, DRAFTS_CHANGED, SHOW_CARD } from '../shell/events';
/** How many drafts wait for approval in this workspace. Reloads when a draft changes state, on focus and every minute. */
export function useWaitingCount(): { count: number; more: boolean } {
  const [n, setN] = useState({ count: 0, more: false });
  useEffect(() => {
    const load = () =>
      api<{ items: unknown[]; truncated: boolean }>('/api/review')
        .then((r) => setN({ count: r.items.length, more: r.truncated }))
        .catch(() => undefined);
    load();
    const t = window.setInterval(() => !document.hidden && load(), 60_000);
    window.addEventListener(DRAFTS_CHANGED, load);
    window.addEventListener('focus', load);
    return () => {
      window.clearInterval(t);
      window.removeEventListener(DRAFTS_CHANGED, load);
      window.removeEventListener('focus', load);
    };
  }, []);
  return n;
}
/** "N waiting": opens the review queue card in this séance, without asking the agent. */
export function WaitingChip({ chatId, count, more }: { chatId: string; count: number; more: boolean }) {
  if (count === 0) return null;
  const label = `${count}${more ? '+' : ''} waiting`;
  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new CustomEvent(SHOW_CARD, { detail: { kind: 'review', chatId } }))}
      aria-label={`${label} for approval. Open the review queue`}
      className="ml-auto flex h-7 items-center gap-1.5 rounded-full border border-candle/35 bg-candle/10 px-2.5 text-xs font-medium text-candle transition hover:border-candle/70 focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <Hourglass className="size-3" aria-hidden="true" />
      {label}
    </button>
  );
}
/** Which channel this séance belongs to; editors can move it (Req 28.5). */
export function ChannelBar({ chatId, channelId, canEdit }: { chatId: string; channelId: string | null; canEdit: boolean }) {
  const [channels, setChannels] = useState<{ id: string; name: string }[] | null>(null);
  const [value, setValue] = useState(channelId ?? '');
  useEffect(() => {
    const load = () =>
      api<{ channels: { id: string; name: string }[] }>('/api/channels')
        .then((r) => setChannels(r.channels))
        .catch(() => setChannels([]));
    load();
    window.addEventListener(CHANNELS_CHANGED, load);
    return () => window.removeEventListener(CHANNELS_CHANGED, load);
  }, []);
  // A "Use in this séance" button on a card moves the séance too: follow it.
  useEffect(() => {
    const moved = (e: Event) => {
      const d = (e as CustomEvent<{ chatId: string; channelId: string | null }>).detail;
      if (d?.chatId === chatId) setValue(d.channelId ?? '');
    };
    window.addEventListener(CHAT_CHANNEL_CHANGED, moved);
    return () => window.removeEventListener(CHAT_CHANNEL_CHANGED, moved);
  }, [chatId]);
  const waiting = useWaitingCount();
  if (!channels || (channels.length === 0 && waiting.count === 0)) return null;
  const move = async (next: string) => {
    const before = value;
    setValue(next);
    try {
      await moveChatToChannel(chatId, next || null);
    } catch (e) {
      setValue(before);
      toast.error(e instanceof Error ? e.message : 'Could not move the séance.');
    }
  };
  return (
    <div className="flex items-center gap-2 border-b border-border px-4 py-1.5 text-xs text-muted-foreground sm:px-6">
      {channels.length > 0 && (
        <>
          <Tv className="size-3.5" aria-hidden="true" />
          <label htmlFor="chat-channel">Channel</label>
          <select
            id="chat-channel"
            value={value}
            disabled={!canEdit}
            onChange={(e) => void move(e.target.value)}
            className="h-7 rounded-md border border-input bg-background px-1.5 text-xs text-foreground disabled:opacity-70"
          >
            <option value="">Unsorted</option>
            {channels.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </>
      )}
      <WaitingChip chatId={chatId} count={waiting.count} more={waiting.more} />
    </div>
  );
}
