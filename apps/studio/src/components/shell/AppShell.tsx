'use client';
import { Activity, ChevronsUpDown, LogOut, MenuIcon, Plus, Settings2, Trash2, Users } from 'lucide-react';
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
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { authClient } from '@/lib/auth-client';
import { api } from '@/lib/client/api';
import type { ChatSummary } from '@/lib/store/pg-chats';
import { cn } from '@/lib/utils';
import { CHANNELS_CHANGED, CHATS_CHANGED, announceChatsChanged } from './events';
import { HostBanner } from './HostBanner';
import { useStatus } from './useStatus';
import { WorkspaceSwitcher } from './WorkspaceSwitcher';

/**
 * The account menu is the only navigation besides the séance list. Everything else (review, schedule, connections,
 * channels, library, formats) is a card the agent shows in a séance, or a "/" command.
 */
export const ACCOUNT_MENU = [
  { href: '/settings', label: 'Settings', icon: Settings2 },
  { href: '/workspace', label: 'Workspace & team', icon: Users },
  { href: '/diagnostics', label: 'Diagnostics', icon: Activity },
] as const;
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

interface ChannelSummary {
  id: string;
  name: string;
}
function useChannels() {
  const [channels, setChannels] = useState<ChannelSummary[]>([]);
  const load = useCallback(() => {
    api<{ channels: ChannelSummary[] }>('/api/channels')
      .then((r) => setChannels(r.channels))
      .catch(() => setChannels([]));
  }, []);
  useEffect(() => {
    load();
    window.addEventListener(CHANNELS_CHANGED, load);
    window.addEventListener(CHATS_CHANGED, load);
    return () => {
      window.removeEventListener(CHANNELS_CHANGED, load);
      window.removeEventListener(CHATS_CHANGED, load);
    };
  }, [load]);
  return channels;
}
const PER_GROUP = 8;

function ChatList({ onNavigate }: { onNavigate?: () => void }) {
  const chats = useChats();
  const channels = useChannels();
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const params = useSearchParams();
  const path = usePathname();
  const router = useRouter();
  const [doomed, setDoomed] = useState<ChatSummary | null>(null);
  const active = path === '/' ? (params.get('c') ?? chats?.[0]?.id) : undefined;
  // Séances grouped by channel (Req 28.5): every channel, so a new séance can start in it, then the unsorted ones.
  const known = new Set(channels.map((ch) => ch.id));
  const groups: { key: string; label: string; channelId: string | null; list: ChatSummary[] }[] = [
    ...channels.map((ch) => ({ key: ch.id, label: ch.name, channelId: ch.id, list: (chats ?? []).filter((c) => c.channelId === ch.id) })),
    { key: 'unsorted', label: channels.length ? 'Unsorted' : 'Séances', channelId: null, list: (chats ?? []).filter((c) => !c.channelId || !known.has(c.channelId)) },
  ].filter((g) => g.channelId !== null || g.list.length > 0);
  const startIn = async (channelId: string | null) => {
    try {
      const { id } = await api<{ id: string }>('/api/chats', { method: 'POST', json: { channelId } });
      announceChatsChanged();
      onNavigate?.();
      router.push(`/?c=${id}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not start a séance.');
    }
  };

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
  if (chats.length === 0 && channels.length === 0) return <p className="px-3 text-sm text-muted-foreground">No séances yet.</p>;
  return (
    <>
      <nav aria-label="Séances" className="space-y-4">
        {groups.map(({ key, label, channelId, list }) => (
          <div key={key}>
            <div className="group/head flex items-center justify-between gap-1 pr-1">
              <h3 className="truncate px-3 pb-1 text-[0.68rem] font-medium tracking-[0.14em] text-muted-foreground/80 uppercase">{label}</h3>
              {channelId && (
                <button
                  type="button"
                  onClick={() => void startIn(channelId)}
                  aria-label={`New séance in ${label}`}
                  className="rounded-md p-1 text-muted-foreground opacity-60 transition hover:text-foreground focus-visible:opacity-100 group-hover/head:opacity-100"
                >
                  <Plus className="size-3.5" />
                </button>
              )}
            </div>
            {list.length === 0 && <p className="px-3 pb-1 text-xs text-muted-foreground/70">No séances yet</p>}
            <ul className="space-y-0.5">
              {(open.has(key) ? list : list.slice(0, PER_GROUP)).map((c) => (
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
            {list.length > PER_GROUP && !open.has(key) && (
              <button type="button" onClick={() => setOpen((o) => new Set(o).add(key))} className="px-3 pt-1 text-xs text-muted-foreground hover:text-foreground">
                Show {list.length - PER_GROUP} more
              </button>
            )}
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
          <TooltipTrigger render={<Link href="/?show=connections" className="flex items-center gap-2 rounded-lg border border-candle/30 bg-candle/8 px-2.5 py-1.5 text-xs text-candle" />}>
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

interface Me {
  name: string;
  email: string;
  mode: 'session' | 'local';
}
const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('') || '?';
/** One button with the person's name or initials. It opens Settings, Workspace & team, Diagnostics and Sign out, for every role. */
export function AccountMenu({ onNavigate }: { onNavigate?: () => void }) {
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => {
    api<Me>('/api/me')
      .then(setMe)
      .catch(() => setMe(null));
  }, []);
  const router = useRouter();
  const name = me?.name || me?.email || 'Account';
  const signOut = async () => {
    try {
      await authClient.signOut();
      router.push('/home');
      router.refresh();
    } catch {
      toast.error('Could not sign out.');
    }
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button variant="ghost" className="h-auto w-full justify-between gap-2 px-2 py-1.5 text-left" aria-label={`Account menu for ${name}`}>
            <span className="flex min-w-0 items-center gap-2.5">
              <span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary/12 text-xs font-medium text-primary ring-1 ring-primary/25" aria-hidden="true">{initialsOf(name)}</span>
              <span className="truncate text-sm">{name}</span>
            </span>
            <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" />
          </Button>
        }
      />
      <DropdownMenuContent side="top" align="start" className="w-60">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="truncate">{me?.email ?? 'Signed in'}</DropdownMenuLabel>
          {ACCOUNT_MENU.map(({ href, label, icon: Icon }) => (
            <DropdownMenuItem key={href} render={<Link href={href} onClick={onNavigate} />} className="gap-2">
              <Icon className="size-4" /> {label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => void signOut()} className="gap-2">
          <LogOut className="size-4" /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
export function SidebarBody({ onNavigate }: { onNavigate?: () => void }) {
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
      <div className="space-y-2 border-t border-sidebar-border pt-3">
        <StatusLine />
        <AccountMenu onNavigate={onNavigate} />
      </div>
    </div>
  );
}
/** Pages anyone may read without signing in. They render without the Studio's sidebar. */
const PUBLIC_PAGES = new Set(['/home', '/sign-in', '/forgot-password', '/reset-password', '/privacy', '/terms', '/data-deletion']);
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
      <aside className="hidden w-68 shrink-0 border-r border-sidebar-border bg-sidebar/95 md:block" aria-label="Studio">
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
        <HostBanner />
        <main id="main" className="flex min-h-0 flex-1 flex-col">{children}</main>
      </div>
    </div>
  );
}
