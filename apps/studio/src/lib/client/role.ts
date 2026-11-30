'use client';
import { useEffect, useState } from 'react';
import { WORKSPACES_CHANGED } from '@/components/shell/events';
import { api } from './api';
import type { RoleName } from '../roles';
let cached: Promise<RoleName> | null = null;
const fetchRole = () => (cached ??= api<{ current: { role: RoleName } }>('/api/workspaces').then((r) => r.current.role));
/** The signed-in person's role in the current workspace, for hiding what they cannot use (the server still checks every action). */
export function useRole(): RoleName | null {
  const [role, setRole] = useState<RoleName | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => {
      fetchRole()
        .then((r) => live && setRole(r))
        .catch(() => {
          cached = null;
        });
    };
    const changed = () => {
      cached = null;
      load();
    };
    load();
    window.addEventListener(WORKSPACES_CHANGED, changed);
    return () => {
      live = false;
      window.removeEventListener(WORKSPACES_CHANGED, changed);
    };
  }, []);
  return role;
}
