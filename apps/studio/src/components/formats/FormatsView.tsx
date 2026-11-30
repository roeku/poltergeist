'use client';
import { Lock, LoaderCircle, Plus, Save, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useChatActions } from '@/components/cards/ChatActions';
import { Chip } from '@/components/cards/frame';
import { Panel } from '@/components/page/PageHeader';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ApiError, api } from '@/lib/client/api';
import { useCurrentChannel } from '@/lib/client/chat-channel';
import type { Format } from '@/lib/formats';
import { cn } from '@/lib/utils';

interface ChannelRef {
  id: string;
  name: string;
}
type Draft = { name: string; instructions: string; aspect: Format['aspect']; minLengthS: number; maxLengthS: number; captions: boolean; template: Format['template'] };
const EMPTY: Draft = { name: '', instructions: '', aspect: '9:16', minLengthS: 15, maxLengthS: 60, captions: true, template: null };
const ASPECTS = ['9:16', '16:9', '1:1'] as const;
const err = (e: unknown) => (e instanceof ApiError ? e.message : 'That did not work. Try again.');

function FormatForm({ initial, busy, onSave, onDelete, submit }: { initial: Draft; busy: boolean; onSave: (d: Draft) => void; onDelete?: () => void; submit: string }) {
  const [d, setD] = useState(initial);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const id = initial.name ? initial.name.replace(/\W+/g, '-').toLowerCase() : 'new';
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ ...d, name: d.name.trim() });
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-name`}>Name</Label>
        <Input id={`${id}-name`} value={d.name} onChange={(e) => set('name', e.target.value)} required maxLength={60} placeholder="Talking head explainer" />
      </div>
      <div className="grid gap-4 sm:grid-cols-4">
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-aspect`}>Shape</Label>
          <select id={`${id}-aspect`} value={d.aspect} onChange={(e) => set('aspect', e.target.value as Draft['aspect'])} className="h-9 w-full rounded-md border bg-background px-2 text-sm">
            {ASPECTS.map((a) => <option key={a}>{a}</option>)}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-min`}>Shortest (s)</Label>
          <Input id={`${id}-min`} type="number" min={1} max={3600} value={d.minLengthS} onChange={(e) => set('minLengthS', Number(e.target.value))} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-max`}>Longest (s)</Label>
          <Input id={`${id}-max`} type="number" min={1} max={3600} value={d.maxLengthS} onChange={(e) => set('maxLengthS', Number(e.target.value))} />
        </div>
        <label className="flex items-end gap-2 pb-2 text-sm">
          <input type="checkbox" className="size-4 accent-primary" checked={d.captions} onChange={(e) => set('captions', e.target.checked)} />
          Captions on
        </label>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" className="size-4 accent-primary" checked={d.template === 'split_screen'} onChange={(e) => set('template', e.target.checked ? 'split_screen' : null)} />
        Split-screen layout: two videos stacked (for example podcast over gameplay)
      </label>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-ins`}>Instructions for the agent</Label>
        <Textarea id={`${id}-ins`} value={d.instructions} onChange={(e) => set('instructions', e.target.value)} rows={8} maxLength={20_000} placeholder="Say how this kind of video is made: what to pick, how long, what to avoid." />
        <p className="text-xs text-muted-foreground">The agent reads this when you ask for this format or the channel uses it. It cannot change the agent&apos;s rules about approval or publishing.</p>
      </div>
      <div className="flex items-center gap-2">
        <Button type="submit" disabled={busy || !d.name.trim()} className="gap-1.5">{busy ? <LoaderCircle className="animate-spin" /> : <Save />}{submit}</Button>
        {onDelete && <Button type="button" variant="ghost" disabled={busy} onClick={onDelete} className="gap-1.5 text-muted-foreground hover:text-destructive"><Trash2 />Delete</Button>}
      </div>
    </form>
  );
}

/** The message "Use this format" sends. It names the format, as a person would. */
export const formatMessage = (name: string): string => `Use the “${name}” format.`;
export function FormatCard({ f, channels, canEdit, focus, onChange, onRemove }: { f: Format; channels: ChannelRef[]; canEdit: boolean; focus?: string | null; onChange: (f: Format) => void; onRemove: (id: string) => void }) {
  const { send, busy: chatBusy, readOnly } = useChatActions();
  const focused = focus ? channels.find((c) => c.id === focus) : undefined;
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast.error(err(e));
    }
    setBusy(false);
  };
  const toggle = (cid: string) =>
    run(async () => {
      const next = f.channelIds.includes(cid) ? f.channelIds.filter((x) => x !== cid) : [...f.channelIds, cid];
      onChange((await api<{ format: Format }>(`/api/formats/${f.id}/channels`, { method: 'PUT', json: { channelIds: next } })).format);
    });
  return (
    <li className="surface space-y-3 rounded-2xl border p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="min-w-0 flex-1 font-display text-xl tracking-tight">{f.name}</h3>
        {f.builtin && <Chip><Lock className="size-3" />Built in</Chip>}
        <Chip>{f.aspect}</Chip>
        <Chip>{f.minLengthS}–{f.maxLengthS} s</Chip>
        <Chip>{f.captions ? 'Captions' : 'No captions'}</Chip>
        {f.template === 'split_screen' && <Chip tone="spectre">Split screen</Chip>}
        {focused && <Chip tone={f.channelIds.includes(focused.id) ? 'ecto' : 'muted'}>{f.channelIds.includes(focused.id) ? `On for ${focused.name}` : `Off for ${focused.name}`}</Chip>}
        {!readOnly && <Button size="sm" variant="outline" disabled={chatBusy} onClick={() => send(formatMessage(f.name))}>Use this format</Button>}
      </div>
      <fieldset className="space-y-1.5" disabled={!canEdit || busy}>
        <legend className="text-xs tracking-wide text-muted-foreground uppercase">Used by channels</legend>
        {channels.length === 0 ? (
          <p className="text-sm text-muted-foreground">No channels yet. Create one with /channels.</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {channels.map((c) => (
              <label key={c.id} className={cn('flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-sm', f.channelIds.includes(c.id) && 'border-primary/60 bg-primary/8')}>
                <input type="checkbox" className="sr-only" checked={f.channelIds.includes(c.id)} onChange={() => void toggle(c.id)} />
                {c.name}
              </label>
            ))}
          </div>
        )}
      </fieldset>
      <button type="button" className="text-sm text-primary underline-offset-4 hover:underline" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {open ? 'Hide instructions' : canEdit && !f.builtin ? 'Edit instructions' : 'Read instructions'}
      </button>
      {open && (canEdit && !f.builtin ? (
        <FormatForm
          initial={{ name: f.name, instructions: f.instructions, aspect: f.aspect, minLengthS: f.minLengthS, maxLengthS: f.maxLengthS, captions: f.captions, template: f.template }}
          busy={busy}
          submit="Save changes"
          onSave={(d) => void run(async () => onChange((await api<{ format: Format }>(`/api/formats/${f.id}`, { method: 'PUT', json: d })).format))}
          onDelete={() => void run(async () => { await api(`/api/formats/${f.id}`, { method: 'DELETE' }); onRemove(f.id); })}
        />
      ) : (
        <pre className="max-h-80 overflow-auto rounded-lg border bg-background/60 p-3 text-xs whitespace-pre-wrap">{f.instructions || 'No instructions.'}</pre>
      ))}
    </li>
  );
}

export function FormatsView({ channelId }: { channelId?: string | null }) {
  const current = useCurrentChannel();
  const [formats, setFormats] = useState<Format[] | null>(null);
  const [channels, setChannels] = useState<ChannelRef[]>([]);
  const [canEdit, setCanEdit] = useState(false);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    Promise.all([api<{ formats: Format[]; canEdit: boolean }>('/api/formats'), api<{ channels: ChannelRef[] }>('/api/channels')])
      .then(([f, c]) => {
        setFormats(f.formats);
        setCanEdit(f.canEdit);
        setChannels(c.channels);
      })
      .catch((e: unknown) => setError(err(e)));
  }, []);
  useEffect(load, [load]);
  if (error) return <p className="text-sm text-destructive" role="alert">{error}</p>;
  if (!formats) return <p className="flex items-center gap-2 text-sm text-muted-foreground"><LoaderCircle className="size-4 animate-spin" />Loading formats…</p>;
  return (
    <div className="space-y-6">
      <ul className="space-y-4" aria-label="Formats">
        {formats.map((f) => (
          <FormatCard key={f.id} f={f} channels={channels} canEdit={canEdit} focus={channelId ?? current} onChange={(n) => setFormats((xs) => xs?.map((x) => (x.id === n.id ? n : x)) ?? xs)} onRemove={(id) => setFormats((xs) => xs?.filter((x) => x.id !== id) ?? xs)} />
        ))}
      </ul>
      {canEdit && (
        <Panel title="New format" description="Describe a kind of video you make often. The agent follows it when you ask for it by name, or when the channel uses it.">
          {adding ? (
            <FormatForm
              initial={EMPTY}
              busy={busy}
              submit="Add format"
              onSave={(d) => {
                setBusy(true);
                api<{ format: Format }>('/api/formats', { method: 'POST', json: d })
                  .then((r) => {
                    setFormats((xs) => [...(xs ?? []), r.format].sort((a, b) => a.name.localeCompare(b.name)));
                    setAdding(false);
                  })
                  .catch((e: unknown) => toast.error(err(e)))
                  .finally(() => setBusy(false));
              }}
            />
          ) : (
            <Button variant="secondary" onClick={() => setAdding(true)} className="gap-1.5"><Plus />Add a format</Button>
          )}
        </Panel>
      )}
    </div>
  );
}
