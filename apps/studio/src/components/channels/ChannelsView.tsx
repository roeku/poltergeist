'use client';
import { ChevronDown, Plus, Save, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useChatActions } from '@/components/cards/ChatActions';
import { Chip } from '@/components/cards/frame';
import { Panel } from '@/components/page/PageHeader';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/client/api';
import { moveChatToChannel, useCurrentChannel } from '@/lib/client/chat-channel';
import { cn } from '@/lib/utils';
import { CHANNELS_CHANGED } from '../shell/events';
import { BrandKitEditor } from './BrandKitEditor';

const PURPOSES = [
  { id: 'mix', label: 'Mix', help: 'New videos made by combining existing clips and footage.' },
  { id: 'publish_ready', label: 'Publish-ready', help: 'Finished videos that only need posts, scheduling and publishing.' },
  { id: 'from_scratch', label: 'From scratch', help: 'Videos the studio makes from a brief: explainers, stories, playlists.' },
] as const;
const SHAPES = [
  { id: '9:16', label: '9:16 vertical' },
  { id: '16:9', label: '16:9 wide' },
  { id: '1:1', label: '1:1 square' },
] as const;
interface Channel {
  id: string;
  name: string;
  purpose: (typeof PURPOSES)[number]['id'];
  styleGuide: string;
  bannedWords: string[];
  outputShapes: string[];
  accounts: { platform: string; accountId: string; label: string }[];
}
type Draft = Omit<Channel, 'id' | 'accounts'>;
const EMPTY: Draft = { name: '', purpose: 'mix', styleGuide: '', bannedWords: [], outputShapes: ['9:16'] };
const errorText = (e: unknown) => (e instanceof Error ? e.message : 'That did not work.');
const announce = () => window.dispatchEvent(new Event(CHANNELS_CHANGED));

export function ChannelForm({ initial, canEdit, busy, onSave, onDelete, submitLabel }: { initial: Draft; canEdit: boolean; busy: boolean; onSave: (d: Draft) => void; onDelete?: () => void; submitLabel: string }) {
  const [d, setD] = useState<Draft>(initial);
  const [words, setWords] = useState(initial.bannedWords.join(', '));
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const idp = initial.name ? initial.name.replace(/\W+/g, '-').toLowerCase() : 'new';
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ ...d, name: d.name.trim(), bannedWords: words.split(',').map((w) => w.trim()).filter(Boolean) });
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor={`${idp}-name`}>Name</Label>
        <Input id={`${idp}-name`} value={d.name} onChange={(e) => set('name', e.target.value)} required maxLength={60} disabled={!canEdit} placeholder="Case Files" />
      </div>
      <fieldset className="space-y-2" disabled={!canEdit}>
        <legend className="text-sm font-medium">How videos are made</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {PURPOSES.map((p) => (
            <label key={p.id} className={cn('cursor-pointer rounded-xl border p-3 text-sm transition-colors', d.purpose === p.id ? 'border-primary/60 bg-primary/8' : 'border-border hover:bg-accent/40')}>
              <input type="radio" name={`${idp}-purpose`} value={p.id} checked={d.purpose === p.id} onChange={() => set('purpose', p.id)} className="sr-only" />
              <span className="block font-medium">{p.label}</span>
              <span className="mt-0.5 block text-xs text-muted-foreground">{p.help}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="space-y-2" disabled={!canEdit}>
        <legend className="text-sm font-medium">Output shapes</legend>
        <div className="flex flex-wrap gap-4 text-sm">
          {SHAPES.map((sh) => (
            <label key={sh.id} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={d.outputShapes.includes(sh.id)}
                onChange={(e) => set('outputShapes', e.target.checked ? [...d.outputShapes, sh.id] : d.outputShapes.filter((x) => x !== sh.id))}
              />
              {sh.label}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="space-y-1.5">
        <Label htmlFor={`${idp}-style`}>Style guide</Label>
        <Textarea
          id={`${idp}-style`}
          value={d.styleGuide}
          onChange={(e) => set('styleGuide', e.target.value)}
          rows={7}
          maxLength={20_000}
          disabled={!canEdit}
          placeholder={'Who it is for, tone of voice, how titles and captions read, hashtags to use, what to avoid.\nThe agent reads this before writing any post for the channel.'}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${idp}-banned`}>Words and phrases never to use</Label>
        <Input id={`${idp}-banned`} value={words} onChange={(e) => setWords(e.target.value)} disabled={!canEdit} placeholder="Comma separated, for example: viral, insane, you won't believe" />
        <p className="text-xs text-muted-foreground">The caption check refuses drafts that contain them, on top of each platform&apos;s own list.</p>
      </div>
      {canEdit && (
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={busy || !d.name.trim() || d.outputShapes.length === 0} className="gap-1.5">
            {onDelete ? <Save /> : <Plus />} {submitLabel}
          </Button>
          {onDelete && (
            <Button type="button" variant="ghost" disabled={busy} className="gap-1.5 text-destructive" onClick={onDelete}>
              <Trash2 /> Delete channel
            </Button>
          )}
        </div>
      )}
    </form>
  );
}


const PLATFORM_LABEL: Record<string, string> = { youtube: 'YouTube', x: 'X', tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook' };
/** The connected accounts a channel posts to (Req 29.1). Accounts are connected on the connections card. */
function ChannelAccounts({ channel, canEdit, onSaved }: { channel: Channel; canEdit: boolean; onSaved: () => void }) {
  const { show } = useChatActions();
  const [options, setOptions] = useState<{ id: string; platform: string; handle: string | null }[] | null>(null);
  const [picked, setPicked] = useState(() => new Set(channel.accounts.map((a) => a.accountId)));
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<{ platforms: { platform: string; accounts: { id: string; handle: string | null }[] }[] }>('/api/connections')
      .then((r) => setOptions(r.platforms.flatMap((p) => p.accounts.map((a) => ({ id: a.id, platform: p.platform, handle: a.handle })))))
      .catch(() => setOptions([]));
  }, []);
  if (!options) return null;
  const save = async () => {
    setBusy(true);
    try {
      await api(`/api/channels/${channel.id}/accounts`, { method: 'PUT', json: { accountIds: [...picked] } });
      toast.success('Accounts saved');
      onSaved();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <fieldset className="mt-6 space-y-2 border-t border-border pt-4" disabled={!canEdit || busy}>
      <legend className="text-sm font-medium">Accounts this channel posts to</legend>
      {options.length === 0 ? (
        <p className="text-xs text-muted-foreground">No accounts are connected in this workspace yet. {show ? <button type="button" className="underline" onClick={() => show({ kind: 'connections' })}>Connect them on the connections card.</button> : 'Connect them in a séance with /connections.'}</p>
      ) : (
        <ul className="space-y-1.5 text-sm">
          {options.map((o) => (
            <li key={o.id}>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={picked.has(o.id)} onChange={(e) => setPicked((prev) => { const n = new Set(prev); if (e.target.checked) n.add(o.id); else n.delete(o.id); return n; })} />
                <span className="text-muted-foreground">{PLATFORM_LABEL[o.platform] ?? o.platform}</span> {o.handle ?? o.id}
              </label>
            </li>
          ))}
        </ul>
      )}
      {canEdit && options.length > 0 && (
        <Button type="button" size="sm" variant="outline" onClick={() => void save()} className="gap-1.5">
          <Save /> Save accounts
        </Button>
      )}
    </fieldset>
  );
}

/** One channel's form, linked accounts and brand kit. Owners edit; everyone else reads. */
function ChannelDetail({ c, canEdit, busy, run, load, onDeleted }: { c: Channel; canEdit: boolean; busy: boolean; run: (fn: () => Promise<unknown>, done: string) => Promise<boolean>; load: () => void; onDeleted: () => void }) {
  return (
    <>
      <ChannelForm
        initial={c}
        canEdit={canEdit}
        busy={busy}
        submitLabel="Save"
        onSave={(d) => void run(() => api(`/api/channels/${c.id}`, { method: 'PATCH', json: d }), 'Saved')}
        onDelete={() => {
          if (!window.confirm(`Delete ${c.name}? Its séances are kept and become unsorted.`)) return;
          void run(() => api(`/api/channels/${c.id}`, { method: 'DELETE' }), `${c.name} deleted`).then((ok) => ok && onDeleted());
        }}
      />
      <ChannelAccounts channel={c} canEdit={canEdit} onSaved={load} />
      <BrandKitEditor channelId={c.id} canEdit={canEdit} />
    </>
  );
}
/**
 * Channels of the current workspace (Req 28.5). Owners create and edit them; everyone else reads.
 * With `only` it shows that one channel, open. Otherwise it lists them, each with "Use in this séance".
 */
export function ChannelsView({ only }: { only?: string }) {
  const [data, setData] = useState<{ channels: Channel[]; canEdit: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [formKey, setFormKey] = useState(0);
  const { chatId, readOnly } = useChatActions();
  const current = useCurrentChannel();
  const load = useCallback(() => {
    api<{ channels: Channel[]; canEdit: boolean }>('/api/channels').then(setData).catch((e) => toast.error(errorText(e)));
  }, []);
  useEffect(load, [load]);
  if (!data) return null;
  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await fn();
      toast.success(done);
      announce();
      load();
      return true;
    } catch (e) {
      toast.error(errorText(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  if (only) {
    const c = data.channels.find((x) => x.id === only);
    if (!c) return <p className="text-sm text-muted-foreground">That channel is not in this workspace any more.</p>;
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-display text-xl">{c.name}</p>
          {c.id === current && <Chip tone="ecto">This séance</Chip>}
        </div>
        <p className="text-xs text-muted-foreground">{PURPOSES.find((p) => p.id === c.purpose)?.label} · {c.outputShapes.join(', ')} · {c.accounts.length ? `${c.accounts.length} account${c.accounts.length === 1 ? '' : 's'}` : 'no accounts linked yet'}</p>
        <ChannelDetail c={c} canEdit={data.canEdit} busy={busy} run={run} load={load} onDeleted={() => undefined} />
      </div>
    );
  }
  const use = async (c: Channel) => {
    if (!chatId) return;
    try {
      await moveChatToChannel(chatId, c.id);
      toast.success(`This séance is now in ${c.name}`);
    } catch (e) {
      toast.error(errorText(e));
    }
  };
  return (
    <div className="space-y-6">
      {data.canEdit && (
        <Panel title="New channel" description="A channel is a brand or purpose: its own style, the accounts it posts to, and the kinds of video it gets. Séances belong to a channel.">
          <ChannelForm
            key={formKey}
            initial={EMPTY}
            canEdit
            busy={busy}
            submitLabel="Create channel"
            onSave={(d) => void run(() => api('/api/channels', { method: 'POST', json: d }), `${d.name} created`).then((ok) => ok && setFormKey((k) => k + 1))}
          />
        </Panel>
      )}
      {data.channels.length === 0 ? (
        <p className="text-sm text-muted-foreground">{data.canEdit ? 'No channels yet. Create the first one above.' : 'No channels yet. A workspace owner creates them.'}</p>
      ) : (
        <ul className="space-y-3" aria-label="Channels">
          {data.channels.map((c) => (
            <li key={c.id} className="surface rounded-2xl border border-border">
              <div className="flex flex-wrap items-center gap-2 pr-4">
                <button type="button" className="flex min-w-0 flex-1 items-center justify-between gap-3 px-5 py-4 text-left" aria-expanded={openId === c.id} onClick={() => setOpenId(openId === c.id ? null : c.id)}>
                  <span className="min-w-0">
                    <span className="block truncate font-display text-xl">{c.name}</span>
                    <span className="block text-xs text-muted-foreground">
                      {PURPOSES.find((p) => p.id === c.purpose)?.label} · {c.outputShapes.join(', ')} · {c.accounts.length ? `${c.accounts.length} account${c.accounts.length === 1 ? '' : 's'}` : 'no accounts linked yet'}
                    </span>
                  </span>
                  <ChevronDown className={cn('size-4 shrink-0 text-muted-foreground transition-transform', openId === c.id && 'rotate-180')} />
                </button>
                {chatId && !readOnly && (c.id === current ? <Chip tone="ecto">This séance</Chip> : <Button size="sm" variant="outline" onClick={() => void use(c)}>Use in this séance</Button>)}
              </div>
              {openId === c.id && (
                <div className="border-t border-border px-5 py-4">
                  <ChannelDetail c={c} canEdit={data.canEdit} busy={busy} run={run} load={load} onDeleted={() => setOpenId(null)} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
