'use client';
import { createContext, useContext } from 'react';
export interface ChatActions {
  /** Sends a message as the person, as if they had typed it. */
  send: (text: string) => void;
  /** Puts text in the composer for the person to finish. */
  prefill: (text: string) => void;
  busy: boolean;
}
export const ChatActionsContext = createContext<ChatActions>({ send: () => undefined, prefill: () => undefined, busy: false });
export const useChatActions = () => useContext(ChatActionsContext);
