'use client';
import { useEffect, useState } from 'react';
import { api } from './api';
const TTL_MS = 30_000;
let cache: { at: number; platforms: Promise<Set<string>> } | null = null;
function load(): Promise<Set<string>> {
  if (!cache || Date.now() - cache.at > TTL_MS) {
    const platforms = api<{ platforms: { platform: string; accounts: unknown[] }[] }>('/api/connections').then((r) => new Set(r.platforms.filter((p) => p.accounts.length > 0).map((p) => p.platform)));
    cache = { at: Date.now(), platforms };
    platforms.catch(() => {
      cache = null;
    });
  }
  return cache.platforms;
}
/** The platforms that have at least one connected account, or null until known (or when the social server does not answer). */
export function useConnectedPlatforms(): Set<string> | null {
  const [set, setSet] = useState<Set<string> | null>(null);
  useEffect(() => {
    let live = true;
    load().then((s) => live && setSet(s)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  return set;
}
