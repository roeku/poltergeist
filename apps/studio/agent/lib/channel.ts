/**
 * The séance's channel, read from the Studio (design 15.3). The channel id comes from the turn's auth, never from model
 * input, and the Studio only returns channels of the turn's workspace. Cached for 30 s per channel.
 */
import { studioUrl } from '../../src/lib/server-endpoints.ts';
export interface ChannelInfo {
  id: string;
  name: string;
  purpose: string;
  styleGuide: string;
  bannedWords: string[];
  outputShapes: string[];
  accounts: { platform: string; accountId: string; label: string }[];
  /** Formats this channel uses. Load the skill named format_<slug> for the one the user picks. */
  formats?: { slug: string; name: string }[];
  /** The channel's brand kit as settings and names (no file locations), or null when none is saved. */
  brand?: Record<string, unknown> | null;
}
const TTL_MS = 30_000;
const cache = new Map<string, { at: number; value: ChannelInfo | null }>();
export async function channelInfo(scope: { workspace: string; user: string }, channelId: string | null): Promise<ChannelInfo | null> {
  if (!channelId) return null;
  const key = `${scope.workspace}:${channelId}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  const token = process.env.POLTERGEIST_INTERNAL_TOKEN;
  const res = await fetch(`${studioUrl()}/api/internal/channel?id=${encodeURIComponent(channelId)}`, {
    headers: { 'x-poltergeist-workspace': scope.workspace, 'x-poltergeist-user': scope.user, ...(token ? { authorization: `Bearer ${token}` } : {}) },
    cache: 'no-store',
    redirect: 'error',
  }).catch(() => null);
  const value = res?.ok ? (((await res.json().catch(() => null)) as { channel?: ChannelInfo } | null)?.channel ?? null) : null;
  cache.set(key, { at: Date.now(), value });
  return value;
}
