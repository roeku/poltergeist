'use client';
import { AudioLines, Film, FileQuestion, Image as ImageIcon, LoaderCircle, Scissors, Search, TriangleAlert, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useChatActions } from '@/components/cards/ChatActions';
import { Chip } from '@/components/cards/frame';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ApiError, api } from '@/lib/client/api';
import type { Asset } from '@/lib/library';
import { cn } from '@/lib/utils';

const KINDS = [
  { id: '', label: 'All' },
  { id: 'video', label: 'Videos' },
  { id: 'render', label: 'Clips' },
  { id: 'audio', label: 'Audio' },
] as const;

const ICON = { video: Film, audio: AudioLines, image: ImageIcon, render: Scissors, other: FileQuestion } as const;
const ORIGIN = { upload: 'Uploaded', import: 'Imported', render: 'Rendered here', other: 'Other' } as const;

const dur = (s: number | null) => (s ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : null);
const size = (b: number | null) => (b ? (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1024 ** 2))} MB`) : null);

/** The message "Use this" sends. It names the asset and carries no id: the agent finds it with search_library. */
export const chooseMessage = (a: Pick<Asset, 'name' | 'kind'>): string => `Use ${a.kind === 'render' ? 'the clip' : 'the ' + a.kind} “${a.name}” from the library.`;
export function AssetRow({ a, canEdit, onChange }: { a: Asset; canEdit: boolean; onChange: (a: Asset) => void }) {
  const { send, busy: chatBusy, readOnly } = useChatActions();
  const [tag, setTag] = useState('');
  const [busy, setBusy] = useState(false);
  const Icon = ICON[a.kind];
  const save = async (tags: string[]) => {
    setBusy(true);
    try {
      const r = await api<{ asset: Asset }>(`/api/library/${a.id}`, { method: 'PATCH', json: { tags } });
      onChange(r.asset);
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'The tags did not save.');
    }
    setBusy(false);
  };
  return (
    <li className={cn('space-y-2 rounded-xl border bg-background/40 p-4', !a.available && 'opacity-70')}>
      <div className="flex flex-wrap items-center gap-2.5">
        <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <p className="min-w-0 flex-1 truncate font-medium">{a.name}</p>
        {!a.available && <Chip tone="candle"><TriangleAlert className="size-3" />Gone from the server</Chip>}
        <Chip>{ORIGIN[a.origin]}</Chip>
        {!readOnly && a.available && (
          <Button size="sm" variant="outline" disabled={chatBusy} onClick={() => send(chooseMessage(a))}>Use this</Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">{[dur(a.durationS), size(a.sizeBytes), new Date(a.createdAt).toLocaleDateString()].filter(Boolean).join(' · ')}</p>
      {a.madeFrom.length > 0 && <p className="text-xs text-muted-foreground">Cut from: {a.madeFrom.map((m) => m.name).join(' + ')}</p>}
      {a.usedBy.length > 0 && <p className="text-xs text-muted-foreground">{a.usedBy.length} clip{a.usedBy.length === 1 ? '' : 's'} cut from this</p>}
      <div className="flex flex-wrap items-center gap-1.5">
        {a.tags.map((t) => (
          <span key={t} className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs">
            {t}
            {canEdit && (
              <button type="button" className="text-muted-foreground hover:text-foreground" disabled={busy} aria-label={`Remove tag ${t}`} onClick={() => void save(a.tags.filter((x) => x !== t))}>
                <X className="size-3" />
              </button>
            )}
          </span>
        ))}
        {canEdit && a.tags.length < 12 && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const t = tag.trim().toLowerCase();
              if (t && !a.tags.includes(t)) void save([...a.tags, t]);
              setTag('');
            }}
          >
            <Input value={tag} onChange={(e) => setTag(e.target.value)} placeholder="Add tag" aria-label={`Add a tag to ${a.name}`} className="h-7 w-28 text-xs" maxLength={32} disabled={busy} />
          </form>
        )}
      </div>
    </li>
  );
}

/** The workspace library: everything uploaded, imported or rendered, shared by every channel in the workspace. */
export function LibraryView({ initialQuery = '', initialTags = [] }: { initialQuery?: string; initialTags?: string[] }) {
  const [q, setQ] = useState(initialQuery);
  const [tags, setTags] = useState<string[]>(initialTags);
  const [kind, setKind] = useState<(typeof KINDS)[number]['id']>('');
  const [items, setItems] = useState<Asset[] | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [hostDown, setHostDown] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    const p = new URLSearchParams();
    if (q.trim()) p.set('q', q.trim());
    if (kind) p.set('kind', kind);
    if (tags[0]) p.set('tag', tags[0]);
    api<{ assets: Asset[]; canEdit: boolean; serverHost: string }>(`/api/library?${p}`)
      .then((r) => {
        setItems(r.assets.filter((a) => tags.every((t) => a.tags.includes(t))));
        setCanEdit(r.canEdit);
        setHostDown(r.serverHost !== 'up');
        setError(null);
      })
      .catch((e: unknown) => setError(e instanceof ApiError ? e.message : 'The library did not load.'));
  }, [q, kind, tags]);
  useEffect(() => {
    const t = setTimeout(load, q ? 250 : 0);
    return () => clearTimeout(t);
  }, [load, q]);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-52 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search names and tags" aria-label="Search the library" className="pl-9" />
        </div>
        <div className="flex gap-1" role="group" aria-label="Filter by kind">
          {KINDS.map((k) => (
            <Button key={k.id} size="sm" variant={kind === k.id ? 'secondary' : 'ghost'} aria-pressed={kind === k.id} onClick={() => setKind(k.id)}>{k.label}</Button>
          ))}
        </div>
      </div>
      {tags.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs" aria-label="Tag filter">
          {tags.map((t) => (
            <span key={t} className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5">
              tag: {t}
              <button type="button" className="text-muted-foreground hover:text-foreground" aria-label={`Stop filtering by ${t}`} onClick={() => setTags((xs) => xs.filter((x) => x !== t))}><X className="size-3" /></button>
            </span>
          ))}
        </div>
      )}
      {hostDown && <p className="flex items-center gap-2 text-sm text-candle"><TriangleAlert className="size-4" />The server host did not answer, so this list may be out of date.</p>}
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      {items === null && !error && <p className="flex items-center gap-2 text-sm text-muted-foreground"><LoaderCircle className="size-4 animate-spin" />Opening the library…</p>}
      {items?.length === 0 && <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">{q || kind || tags.length ? 'Nothing matches.' : 'Nothing here yet. Upload a video in the chat or drop one in your imports folder, and it shows up here.'}</p>}
      {items && items.length > 0 && (
        <ul className="space-y-2" aria-label="Library items">
          {items.map((a) => (
            <AssetRow key={a.id} a={a} canEdit={canEdit} onChange={(n) => setItems((xs) => xs?.map((x) => (x.id === n.id ? n : x)) ?? xs)} />
          ))}
        </ul>
      )}
    </div>
  );
}
