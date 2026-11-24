'use client';
import { Tv } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { api } from '@/lib/client/api';
import { announceChatsChanged, CHANNELS_CHANGED, CHAT_CHANNEL_CHANGED } from '../shell/events';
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
  if (!channels || channels.length === 0) return null;
  const move = async (next: string) => {
    const before = value;
    setValue(next);
    try {
      await api(`/api/chats/${chatId}`, { method: 'PATCH', json: { channelId: next || null } });
      announceChatsChanged();
      window.dispatchEvent(new CustomEvent(CHAT_CHANNEL_CHANGED, { detail: { chatId, channelId: next || null } }));
    } catch (e) {
      setValue(before);
      toast.error(e instanceof Error ? e.message : 'Could not move the séance.');
    }
  };
  return (
    <div className="flex items-center gap-2 border-b border-border px-4 py-1.5 text-xs text-muted-foreground sm:px-6">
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
    </div>
  );
}
