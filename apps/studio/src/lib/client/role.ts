'use client';
import { useEffect, useState } from 'react';
import { WORKSPACES_CHANGED } from '@/components/shell/events';
import { api } from './api';
import type { RoleName } from '../roles';
export interface WorkspaceInfo {
  role: RoleName;
  personal: boolean;
  name: string;
}
let cached: Promise<WorkspaceInfo> | null = null;
const fetchInfo = () => (cached ??= api<{ current: WorkspaceInfo }>('/api/workspaces').then((r) => r.current));
/** The current workspace and the person's role in it, for hiding what they cannot use (the server still checks every action). */
export function useWorkspaceInfo(): WorkspaceInfo | null {
  const [info, setInfo] = useState<WorkspaceInfo | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => {
      fetchInfo()
        .then((r) => live && setInfo(r))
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
  return info;
}
export const useRole = (): RoleName | null => useWorkspaceInfo()?.role ?? null;
