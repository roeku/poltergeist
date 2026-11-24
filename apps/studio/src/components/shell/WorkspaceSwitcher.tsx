'use client';
import { Check, ChevronsUpDown, Plus, Users } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { api } from '@/lib/client/api';
import { cn } from '@/lib/utils';
import { announceChatsChanged, WORKSPACES_CHANGED } from './events';
interface WorkspaceRef {
  id: string;
  name: string;
  personal: boolean;
  role: string;
}
/** The current workspace, and a menu to switch to another or start one (Req 28.1). */
export function WorkspaceSwitcher({ onNavigate }: { onNavigate?: () => void }) {
  const router = useRouter();
  const [data, setData] = useState<{ current: WorkspaceRef; workspaces: WorkspaceRef[] } | null>(null);
  const load = useCallback(() => {
    api<{ current: WorkspaceRef; workspaces: WorkspaceRef[] }>('/api/workspaces')
      .then(setData)
      .catch(() => setData(null));
  }, []);
  useEffect(() => {
    load();
    window.addEventListener(WORKSPACES_CHANGED, load);
    return () => window.removeEventListener(WORKSPACES_CHANGED, load);
  }, [load]);
  if (!data) return <div className="h-10" aria-hidden="true" />;
  const switchTo = async (id: string) => {
    if (id === data.current.id) return;
    try {
      await api('/api/workspaces/current', { method: 'PUT', json: { id } });
      // Every list on the page belongs to the workspace: reload the server pages, the chat list and this menu.
      load();
      announceChatsChanged();
      router.push('/');
      router.refresh();
    } catch {
      toast.error('Could not switch workspace.');
    }
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button variant="ghost" className="h-auto w-full justify-between gap-2 px-2.5 py-1.5 text-left" aria-label={`Workspace: ${data.current.name}. Switch workspace`}>
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium">{data.current.name}</span>
              <span className={cn('block text-xs text-muted-foreground', !data.current.personal && 'capitalize')}>{data.current.personal ? 'Just you' : data.current.role}</span>
            </span>
            <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" />
          </Button>
        }
      />
      <DropdownMenuContent className="w-60">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
          {data.workspaces.map((w) => (
            <DropdownMenuItem key={w.id} onClick={() => void switchTo(w.id)} className="justify-between gap-2">
              <span className="truncate">{w.name}</span>
              {w.id === data.current.id && <Check className="size-4 text-primary" />}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem render={<Link href="/workspace" onClick={onNavigate} />} className="gap-2">
          <Users className="size-4" /> Members and settings
        </DropdownMenuItem>
        <DropdownMenuItem render={<Link href="/workspace?new=1" onClick={onNavigate} />} className="gap-2">
          <Plus className="size-4" /> New workspace
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
