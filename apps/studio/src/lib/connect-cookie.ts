/**
 * Which séance a sign-in started from. The connect route sets this cookie, and /auth/callback/[platform] reads it to send
 * the person back to that séance. It is not part of the OAuth state: the platform never sees it. It holds only a chat id,
 * is HttpOnly, SameSite=Lax (the callback is a top-level navigation from the platform), lasts 15 minutes and is sent only
 * to the callback path. The callback checks that the chat belongs to the signed-in workspace before using it.
 */
export const CONNECT_CHAT_COOKIE = 'poltergeist_connect_chat';
const PATH = '/auth/callback';
const secure = () => (process.env.NODE_ENV === 'production' ? '; Secure' : '');
export const connectChatCookie = (chatId: string): string => `${CONNECT_CHAT_COOKIE}=${encodeURIComponent(chatId)}; Path=${PATH}; Max-Age=900; HttpOnly; SameSite=Lax${secure()}`;
export const clearConnectChatCookie = (): string => `${CONNECT_CHAT_COOKIE}=; Path=${PATH}; Max-Age=0; HttpOnly; SameSite=Lax${secure()}`;
/** The cookie's raw value, if the request has one. The caller still validates it. */
export function readConnectChat(headers: Headers): string | null {
  for (const part of (headers.get('cookie') ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === CONNECT_CHAT_COOKIE) {
      try {
        return decodeURIComponent(v.join('='));
      } catch {
        return null;
      }
    }
  }
  return null;
}
