/**
 * The cards that replace the old pages (review, schedule, connections, channels, library, formats, invitations).
 * One data part, `showCard`, with a kind. The agent's "show" tools produce it, and so do the "/" commands and the
 * `?show=` address the old page paths redirect to. The card loads its own data from the Studio's role-checked routes, so
 * it is always live and a viewer never gets a button the route would refuse.
 */
import * as z from 'zod/v4';
import { ROLE_ORDER } from './roles.ts';
export const PLATFORM_IDS = ['x', 'youtube', 'tiktok', 'instagram', 'facebook'] as const;
export const showCardSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('review') }),
  z.object({ kind: z.literal('schedule') }),
  z.object({ kind: z.literal('connections') }),
  /** The result of a sign-in the person started from this séance. */
  z.object({ kind: z.literal('connected'), platform: z.enum(PLATFORM_IDS), outcome: z.enum(['connected', 'error']), reason: z.string().nullable() }),
  z.object({ kind: z.literal('channel'), channelId: z.string().nullable() }),
  z.object({ kind: z.literal('channels') }),
  z.object({ kind: z.literal('library'), query: z.string().nullable(), tags: z.array(z.string()) }),
  z.object({ kind: z.literal('formats'), channelId: z.string().nullable() }),
  /** Prefills the invite form. Nothing is sent until the person presses Send invite. */
  z.object({ kind: z.literal('invite'), email: z.string().nullable(), role: z.enum(ROLE_ORDER).nullable() }),
  z.object({ kind: z.literal('help') }),
]);
export type ShowCardData = z.infer<typeof showCardSchema>;
export type ShowKind = ShowCardData['kind'];
/** Kinds the `?show=` address and the old page paths may name. */
export const SHOW_PARAM_KINDS = ['review', 'schedule', 'connections', 'channels', 'library', 'formats'] as const;
/** Old page path to the card that replaced it. */
export const REMOVED_PAGES: Record<string, (typeof SHOW_PARAM_KINDS)[number]> = {
  '/review': 'review',
  '/schedule': 'schedule',
  '/channels': 'channels',
  '/library': 'library',
  '/formats': 'formats',
  '/connections': 'connections',
};
/** A card from `?show=` (and, for `connections`, the sign-in result in the same address). Anything else is ignored. */
export function showFromParams(q: Record<string, string | string[] | undefined>): ShowCardData | null {
  const one = (k: string) => (typeof q[k] === 'string' ? (q[k] as string) : undefined);
  const platform = PLATFORM_IDS.find((p) => p === (one('connected') ?? one('platform')));
  if (one('connected') && platform) return { kind: 'connected', platform, outcome: 'connected', reason: null };
  if (one('connect_error') !== undefined) return { kind: 'connected', platform: platform ?? 'youtube', outcome: 'error', reason: one('connect_error')!.slice(0, 20) };
  // The old /connections?result=… address.
  if (one('result') === 'connected' && platform) return { kind: 'connected', platform, outcome: 'connected', reason: null };
  if (one('result') === 'error') return { kind: 'connected', platform: platform ?? 'youtube', outcome: 'error', reason: (one('reason') ?? '').slice(0, 20) || null };
  const show = SHOW_PARAM_KINDS.find((k) => k === one('show'));
  if (!show) return null;
  if (show === 'library') return { kind: 'library', query: (one('q') ?? '').slice(0, 100) || null, tags: [] };
  if (show === 'formats') return { kind: 'formats', channelId: null };
  if (show === 'channels') return { kind: 'channels' };
  return { kind: show };
}
