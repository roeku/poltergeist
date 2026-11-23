/** Tells the sidebar that the chat list changed (a title was set, a chat was made or deleted). */
export const CHATS_CHANGED = 'poltergeist:chats-changed';
export const announceChatsChanged = () => window.dispatchEvent(new Event(CHATS_CHANGED));
