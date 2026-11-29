'use client';
import { createContext, useContext } from 'react';
export interface ChatActions {
  /** Sends a message as the person, as if they had typed it. */
  send: (text: string, options?: { clientContext?: Record<string, unknown> }) => void;
  /** Puts text in the composer for the person to finish. */
  prefill: (text: string) => void;
  busy: boolean;
  /** The person can look but not send (a viewer): choices show as a list, not buttons. */
  readOnly?: boolean;
  /** The editor in the chat says where the person is looking, so "make this the hook" means something. Null when no editor is open. */
  setPointing?: (p: { clipId: string; playheadS: number; editor: string; rev: number } | null) => void;
}
export const ChatActionsContext = createContext<ChatActions>({ send: () => undefined, prefill: () => undefined, busy: false, setPointing: () => undefined });
export const useChatActions = () => useContext(ChatActionsContext);
