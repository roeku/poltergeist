'use client';
import { createContext, useContext } from 'react';
import type { ShowCardData } from '@/lib/show-cards';
export interface ChatActions {
  /** Sends a message as the person, as if they had typed it. */
  send: (text: string, options?: { clientContext?: Record<string, unknown> }) => void;
  /** Puts text in the composer for the person to finish. */
  prefill: (text: string) => void;
  busy: boolean;
  /** The séance these cards are in. Sign-ins started from a card come back here. Absent outside a séance. */
  chatId?: string;
  /** Opens another card in this séance without asking the model. */
  show?: (card: ShowCardData) => void;
  /** The séance's channel right now (it can be moved), or null when it is unsorted. */
  channelId?: () => string | null;
  /** The person can look but not send (a viewer): choices show as a list, not buttons. */
  readOnly?: boolean;
  /** The editor in the chat says where the person is looking, so "make this the hook" means something. Null when no editor is open. */
  setPointing?: (p: { clipId: string; playheadS: number; editor: string; rev: number } | null) => void;
}
export const ChatActionsContext = createContext<ChatActions>({ send: () => undefined, prefill: () => undefined, busy: false, setPointing: () => undefined });
export const useChatActions = () => useContext(ChatActionsContext);
