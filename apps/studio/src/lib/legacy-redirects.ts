import { REMOVED_PAGES } from './show-cards.ts';
/**
 * The feature pages became chat cards. Their old paths still work (bookmarks, emails sent before the change): each goes to
 * the chat with `?show=<card>`, which opens that card without calling the model. Next passes the request's own query on
 * (the sign-in result of /connections?result=…&platform=… reaches the chat too).
 */
export function legacyRedirects(): { source: string; destination: string; permanent: false }[] {
  return Object.entries(REMOVED_PAGES).map(([source, kind]) => ({ source, destination: `/?show=${kind}`, permanent: false as const }));
}
