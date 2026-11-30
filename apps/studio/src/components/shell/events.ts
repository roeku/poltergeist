/** Tells the sidebar that the chat list changed (a title was set, a chat was made or deleted). */
export const CHATS_CHANGED = 'poltergeist:chats-changed';
export const announceChatsChanged = () => window.dispatchEvent(new Event(CHATS_CHANGED));
/** Tells the workspace menu that the user's workspaces or the current one changed. */
export const WORKSPACES_CHANGED = 'poltergeist:workspaces-changed';
/** Tells the sidebar that channels were added, renamed or removed. */
export const CHANNELS_CHANGED = 'poltergeist:channels-changed';
/** A séance moved to another channel; detail is { chatId, channelId }. */
export const CHAT_CHANNEL_CHANGED = 'poltergeist:chat-channel-changed';
/** Something changed a draft's state (approved, edited, published). The "waiting" chip reloads its count. */
export const DRAFTS_CHANGED = 'poltergeist:drafts-changed';
/** Asks the open séance to show a card without calling the model; detail is a ShowCardData. */
export const SHOW_CARD = 'poltergeist:show-card';
