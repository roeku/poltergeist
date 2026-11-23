'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/client/api';
import type { StatusResponse } from '@/lib/client/status-types';

/** The Studio's health, polled. Shared shape with the Diagnostics page. */
export function useStatus(intervalMs = 5000): StatusResponse | null {
  const [status, setStatus] = useState<StatusResponse | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      api<StatusResponse>('/api/status')
        .then((s) => alive && setStatus(s))
        .catch(() => alive && setStatus(null));
    void load();
    const t = setInterval(() => !document.hidden && void load(), intervalMs);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [intervalMs]);
  return status;
}
