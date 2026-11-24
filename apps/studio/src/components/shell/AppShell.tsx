'use client';
import { Activity, Cable, MenuIcon, MessagesSquare, Plus, Settings2, Trash2, Users } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Wordmark } from '@/components/brand/Ghost';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { api } from '@/lib/client/api';
import type { ChatSummary } from '@/lib/store/pg-chats';
import { cn } from '@/lib/utils';
import { CHATS_CHANGED, announceChatsChanged } from './events';
import { useStatus } from './useStatus';
import { WorkspaceSwitcher } from './WorkspaceSwitcher';

const NAV = [
  { href: '/', label: 'Studio', icon: MessagesSquare },
  { href: '/connections', label: 'Connections', icon: Cable },
  { href: '/workspace', label: 'Workspace', icon: Users },
  { href: '/settings', label: 'Settings', icon: Settings2 },
  { href: '/diagnostics', label: 'Diagnostics', icon: Activity },
];

function useChats() {
  const [chats, setChats] = useState<ChatSummary[] | null>(null);
  const load = useCallback(() => {
    api<{ chats: ChatSummary[] }>('/api/chats')
      .then((r) => setChats(r.chats))
      .catch(() => setChats((c) => c ?? []));
  }, []);
  useEffect(() => {
    load();
    window.addEventListener(CHATS_CHANGED, load);
    return () => window.removeEventListener(CHATS_CHANGED, load);
  }, [load]);
  return chats;
}

function dayGroup(ts: number, now = Date.now()): string {
  const d = new Date(ts);
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  if (d >= today) return 'Tonight';
  if (d.getTime() >= today.getTime() - 86_400_000) return 'Last night';
  if (d.getTime() >= today.getTime() - 7 * 86_400_000) return 'This week';
  return 'Older';
}

function ChatList({ onNavigate }: { onNavigate?: () => void }) {
  const chats = useChats();
  const params = useSearchParams();
  const path = usePathname();
  const router = useRouter();
  const [doomed, setDoomed] = useState<ChatSummary | null>(null);
  const active = path === '/' ? (params.get('c') ?? chats?.[0]?.id) : undefined;
  const groups = new Map<string, ChatSummary[]>();
  for (const c of chats ?? []) groups.set(dayGroup(c.updatedAt), [...(groups.get(dayGroup(c.updatedAt)) ?? []), c]);

  const remove = async (c: ChatSummary) => {
    try {
      await api(`/api/chats/${c.id}`, { method: 'DELETE' });
      announceChatsChanged();
      if (c.id === active) router.push('/');
      toast.success('Séance banished');
    } catch {
      toast.error('That séance could not be deleted.');
    }
  };
  if (chats === null) {
    return (
      <div className="space-y-2 px-2" aria-hidden="true">
        {[0, 1, 2].map((i) => <div key={i} className="h-7 animate-pulse rounded-md bg-sidebar-accent/60" />)}
      </div>
    );
  }
  if (chats.length === 0) return <p className="px-3 text-sm text-muted-foreground">No séances yet.</p>;
  return (
    <>
      <nav aria-label="Séances" className="space-y-4">
        {[...groups].map(([label, list]) => (
          <div key={label}>
            <h3 className="px-3 pb-1 text-[0.68rem] font-medium tracking-[0.14em] text-muted-foreground/80 uppercase">{label}</h3>
            <ul className="space-y-0.5">
              {list.map((c) => (
                <li key={c.id} className="group/chat relative">
                  <Link
                    href={`/?c=${c.id}`}
                    onClick={onNavigate}
                    aria-current={c.id === active ? 'page' : undefined}
                    className={cn(
                      'block truncate rounded-lg py-1.5 pr-8 pl-3 text-sm transition-colors',
                      c.id === active ? 'bg-sidebar-accent text-sidebar-accent-foreground' : 'text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground',
                    )}
                  >
                    {c.id === active && <span className="absolute top-1/2 left-0 h-4 w-0.5 -translate-y-1/2 rounded-full bg-primary" aria-hidden="true" />}
                    {c.title}
                  </Link>
                  <button
                    type="button"
                    onClick={() => setDoomed(c)}
                    aria-label={`Delete ${c.title}`}
                    className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded-md p-1 text-muted-foreground opacity-0 transition hover:text-destructive focus-visible:opacity-100 group-hover/chat:opacity-100"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <AlertDialog open={doomed !== null} onOpenChange={(o) => !o && setDoomed(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Banish this séance?</AlertDialogTitle>
            <AlertDialogDescription>
              “{doomed?.title}” and its messages are deleted. Rendered clips, drafts and published posts are kept.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => doomed && void remove(doomed)}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function StatusLine() {
  const status = useStatus();
  if (!status) return <p className="text-xs text-muted-foreground">Listening for the servers…</p>;
  const down = status.servers.filter((s) => s.audience === 'agent' && s.state !== 'up');
  const drifted = status.servers.some((s) => s.driftedTools.length > 0);
  return (
    <div className="space-y-2">
      {status.demo && (
        <Tooltip>
          <TooltipTrigger render={<Link href="/connections" className="flex items-center gap-2 rounded-lg border border-candle/30 bg-candle/8 px-2.5 py-1.5 text-xs text-candle" />}>
            <span className="size-1.5 rounded-full bg-candle" aria-hidden="true" />
            Demo mode: nothing is posted
          </TooltipTrigger>
          <TooltipContent side="right">Publishing is simulated and metrics are synthetic.</TooltipContent>
        </Tooltip>
      )}
      <Link href="/diagnostics" className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground">
        <span className={cn('size-1.5 rounded-full', down.length || drifted ? 'animate-pulse bg-candle' : 'bg-primary shadow-[0_0_8px_var(--primary)]')} aria-hidden="true" />
        {drifted ? 'A tool changed. Check Diagnostics' : down.length ? `${down.map((s) => s.label).join(', ')} ${down[0]!.state === 'failed' ? 'not running' : down[0]!.state}` : 'All spirits awake'}
      </Link>
    </div>
  );
}

function SidebarBody({ onNavigate }: { onNavigate?: () => void }) {
  const path = usePathname();
  const router = useRouter();
  const newChat = async () => {
    const { id } = await api<{ id: string }>('/api/chats', { method: 'POST', json: {} });
    announceChatsChanged();
    onNavigate?.();
    router.push(`/?c=${id}`);
  };
  return (
    <div className="flex h-full min-h-0 flex-col gap-4 p-3">
      <Link href="/" onClick={onNavigate} className="rounded-lg px-1.5 pt-1 pb-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
        <Wordmark />
      </Link>
      <WorkspaceSwitcher onNavigate={onNavigate} />
      <Button onClick={() => void newChat()} className="h-9 justify-start gap-2 font-medium" variant="secondary">
        <Plus /> New séance
      </Button>
      <div className="scrollbar-thin -mx-1 min-h-0 flex-1 overflow-y-auto px-1">
        <Suspense fallback={null}>
          <ChatList onNavigate={onNavigate} />
        </Suspense>
      </div>
      <nav aria-label="Main" className="space-y-0.5 border-t border-sidebar-border pt-3">
        {NAV.map(({ href, label, icon: Icon }) => {
          const active = href === '/' ? path === '/' : path.startsWith(href);
          return (
            <Link
              key={href}
              href={href}
              onClick={onNavigate}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm transition-colors',
                active ? 'bg-sidebar-accent text-foreground' : 'text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground',
              )}
            >
              <Icon className={cn('size-4', active && 'text-primary')} />
              {label}
            </Link>
          );
        })}
      </nav>
      <StatusLine />
    </div>
  );
}

/** Pages anyone may read without signing in. They render without the Studio's sidebar. */
const PUBLIC_PAGES = new Set(['/sign-in', '/forgot-password', '/reset-password', '/privacy', '/terms']);
const isPublic = (path: string) => PUBLIC_PAGES.has(path) || path.startsWith('/invite/');
export function AppShell({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const path = usePathname();
  if (isPublic(path)) {
    return (
      <div id="main" className="relative z-10 h-dvh overflow-y-auto">
        {children}
      </div>
    );
  }
  return (
    <div className="relative z-10 flex h-dvh">
      <aside className="hidden w-68 shrink-0 border-r border-sidebar-border bg-sidebar/80 backdrop-blur-xl md:block" aria-label="Studio">
        <SidebarBody />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-2 border-b border-border px-3 py-2 md:hidden">
          <Button variant="ghost" size="icon" aria-label="Open menu" onClick={() => setOpen(true)}>
            <MenuIcon />
          </Button>
          <Link href="/"><Wordmark className="scale-90" /></Link>
        </header>
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetContent side="left" className="w-72 bg-sidebar p-0">
            <SheetTitle className="sr-only">Menu</SheetTitle>
            <SidebarBody onNavigate={() => setOpen(false)} />
          </SheetContent>
        </Sheet>
        <main id="main" className="flex min-h-0 flex-1 flex-col">{children}</main>
      </div>
    </div>
  );
}
