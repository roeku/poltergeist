'use client';
import { useEffect, useState } from 'react';
import { useChatActions } from '@/components/cards/ChatActions';
import { announceChatsChanged, CHAT_CHANNEL_CHANGED } from '@/components/shell/events';
import { api } from './api';
/** Moves a séance to a channel (or to unsorted with null) and tells the sidebar, the channel bar and the chat. Editors only; the route checks. */
export async function moveChatToChannel(chatId: string, channelId: string | null): Promise<void> {
  await api(`/api/chats/${chatId}`, { method: 'PATCH', json: { channelId } });
  announceChatsChanged();
  window.dispatchEvent(new CustomEvent(CHAT_CHANNEL_CHANGED, { detail: { chatId, channelId } }));
}
/** The channel of the séance this card is in, kept current when it is moved. */
export function useCurrentChannel(): string | null {
  const { chatId, channelId } = useChatActions();
  const [id, setId] = useState<string | null>(() => channelId?.() ?? null);
  useEffect(() => {
    const moved = (e: Event) => {
      const d = (e as CustomEvent<{ chatId: string; channelId: string | null }>).detail;
      if (d?.chatId === chatId) setId(d.channelId);
    };
    window.addEventListener(CHAT_CHANNEL_CHANGED, moved);
    return () => window.removeEventListener(CHAT_CHANNEL_CHANGED, moved);
  }, [chatId]);
  return id;
}
