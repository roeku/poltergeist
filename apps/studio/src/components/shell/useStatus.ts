'use client';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/client/api';
import type { StatusResponse } from '@/lib/client/status-types';
/**
 * The Studio's health, polled. Shared shape with the Diagnostics page.
 * - A failed or slow check keeps the last good answer, so the header does not flip to "Listening…" and back.
 * - A new check starts only after the previous one finished: each one asks every server on the server host.
 * - The state changes only when the answer changes, so the shell does not re-render every poll.
 */
export function useStatus(intervalMs = 15_000): StatusResponse | null {
  const [status, setStatus] = useState<StatusResponse | null>(null);
  const last = useRef('');
  useEffect(() => {
    let alive = true;
    let busy = false;
    const load = async () => {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const s = await api<StatusResponse>('/api/status');
        const key = JSON.stringify(s);
        if (alive && key !== last.current) {
          last.current = key;
          setStatus(s);
        }
      } catch {
        // keep the last good answer
      } finally {
        busy = false;
      }
    };
    void load();
    const t = setInterval(() => void load(), intervalMs);
    const onVisible = () => !document.hidden && void load();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      clearInterval(t);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [intervalMs]);
  return status;
}
