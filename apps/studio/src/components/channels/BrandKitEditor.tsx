'use client';
import { Save, Trash2, Upload } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { LOGO_POSITIONS, SAFE_FONTS, type BrandKit, type FontRef } from '@poltergeist/clip-spec/brand';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api } from '@/lib/client/api';
interface FileInfo {
  id: string;
  kind: 'logo' | 'font';
  name: string;
  sizeBytes: number;
}
interface View {
  kit: BrandKit;
  files: FileInfo[];
  videos: { id: string; name: string; durationS: number }[];
}
const errorText = (e: unknown) => (e instanceof Error ? e.message : 'That did not work.');
const fontValue = (f: FontRef | null) => (f === null ? '' : f.kind === 'builtin' ? `b:${f.family}` : `u:${f.fileId}`);
const fontFrom = (v: string): FontRef | null => (v.startsWith('b:') ? { kind: 'builtin', family: v.slice(2) as (typeof SAFE_FONTS)[number] } : v.startsWith('u:') ? { kind: 'upload', fileId: v.slice(2) } : null);
const selectClass = 'h-9 w-full rounded-lg border border-input bg-transparent px-2 text-sm disabled:opacity-60';
/** The channel's brand kit (item 1): fonts, colours, caption style, logo, intro and outro. Owners edit; everyone else reads. */
export function BrandKitEditor({ channelId, canEdit }: { channelId: string; canEdit: boolean }) {
  const [view, setView] = useState<View | null>(null);
  const [kit, setKit] = useState<BrandKit | null>(null);
  const [busy, setBusy] = useState(false);
  const logoInput = useRef<HTMLInputElement>(null);
  const fontInput = useRef<HTMLInputElement>(null);
  const load = useCallback(() => {
    api<View>(`/api/channels/${channelId}/brand`)
      .then((v) => {
        setView(v);
        setKit(v.kit);
      })
      .catch((e) => toast.error(errorText(e)));
  }, [channelId]);
  useEffect(load, [load]);
  if (!view || !kit) return null;
  const patch = (fn: (k: BrandKit) => BrandKit) => setKit((k) => (k ? fn(k) : k));
  const c = kit.caption;
  const fonts = view.files.filter((f) => f.kind === 'font');
  const logos = view.files.filter((f) => f.kind === 'logo');
  const save = async () => {
    setBusy(true);
    try {
      const v = await api<View>(`/api/channels/${channelId}/brand`, { method: 'PUT', json: kit });
      setView(v);
      setKit(v.kit);
      toast.success('Brand kit saved');
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const upload = async (kind: 'logo' | 'font', file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      const r = await fetch(`/api/channels/${channelId}/brand/files?kind=${kind}&name=${encodeURIComponent(file.name)}`, { method: 'POST', headers: { 'x-poltergeist': '1' }, body: file });
      const body = (await r.json().catch(() => null)) as { file?: FileInfo; error?: { message?: string } } | null;
      if (!r.ok || !body?.file) throw new Error(body?.error?.message ?? 'The upload did not work.');
      const fileId = body.file.id;
      setView((v) => (v ? { ...v, files: [...v.files, body.file!] } : v));
      patch((k) => (kind === 'logo' ? { ...k, logo: { fileId, position: k.logo?.position ?? 'top-right', opacity: k.logo?.opacity ?? 0.9, widthPct: k.logo?.widthPct ?? 16 } } : { ...k, fonts: { ...k.fonts, caption: { kind: 'upload', fileId } } }));
      toast.success(`${body.file.name} uploaded. Save the kit to use it.`);
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const drop = async (f: FileInfo) => {
    if (!window.confirm(`Delete ${f.name}?`)) return;
    setBusy(true);
    try {
      await api(`/api/channels/${channelId}/brand/files/${f.id}`, { method: 'DELETE' });
      load();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const family = kit.fonts.caption?.kind === 'builtin' ? kit.fonts.caption.family : kit.fonts.caption?.kind === 'upload' ? 'sans-serif' : 'Arial';
  return (
    <fieldset className="mt-6 space-y-4 border-t border-border pt-4" disabled={!canEdit || busy} aria-label="Brand kit">
      <legend className="text-sm font-medium">Brand kit</legend>
      <p className="text-xs text-muted-foreground">Every render in this channel uses these unless the person asks for something else. Captions look like the sample below; the logo and intro/outro are added when a clip is rendered.</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`${channelId}-font`}>Caption font</Label>
          <select id={`${channelId}-font`} className={selectClass} value={fontValue(kit.fonts.caption)} onChange={(e) => patch((k) => ({ ...k, fonts: { ...k.fonts, caption: fontFrom(e.target.value) } }))}>
            <option value="">Default (Arial)</option>
            {SAFE_FONTS.map((f) => <option key={f} value={`b:${f}`}>{f}</option>)}
            {fonts.map((f) => <option key={f.id} value={`u:${f.id}`}>Uploaded: {f.name}</option>)}
          </select>
          {canEdit && (
            <>
              <input ref={fontInput} type="file" accept=".ttf,.otf" className="sr-only" aria-label="Upload a font file" onChange={(e) => { void upload('font', e.target.files?.[0]); e.target.value = ''; }} />
              <Button type="button" size="sm" variant="outline" className="gap-1.5" onClick={() => fontInput.current?.click()}><Upload /> Upload a font (.ttf, .otf)</Button>
            </>
          )}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${channelId}-size`}>Caption size ({c.fontSizePx})</Label>
          <Input id={`${channelId}-size`} type="range" min={36} max={140} value={c.fontSizePx} onChange={(e) => patch((k) => ({ ...k, caption: { ...k.caption, fontSizePx: Number(e.target.value) } }))} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${channelId}-pos`}>Caption position</Label>
          <select id={`${channelId}-pos`} className={selectClass} value={c.position} onChange={(e) => patch((k) => ({ ...k, caption: { ...k.caption, position: e.target.value as BrandKit['caption']['position'] } }))}>
            <option value="bottom">Bottom</option>
            <option value="middle">Middle</option>
            <option value="top">Top</option>
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${channelId}-outline`}>Outline or box</Label>
          <select id={`${channelId}-outline`} className={selectClass} value={c.outline} onChange={(e) => patch((k) => ({ ...k, caption: { ...k.caption, outline: e.target.value as BrandKit['caption']['outline'] } }))}>
            <option value="outline">Outline</option>
            <option value="box">Box</option>
            <option value="none">Neither</option>
          </select>
        </div>
        {([['textColor', 'Text colour'], ['highlightColor', 'Spoken word colour'], ['outlineColor', 'Outline or box colour']] as const).map(([key, label]) => (
          <div key={key} className="space-y-1.5">
            <Label htmlFor={`${channelId}-${key}`}>{label}</Label>
            <Input id={`${channelId}-${key}`} type="color" value={c[key]} onChange={(e) => patch((k) => ({ ...k, caption: { ...k.caption, [key]: e.target.value } }))} />
          </div>
        ))}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={c.highlightSpokenWord} onChange={(e) => patch((k) => ({ ...k, caption: { ...k.caption, highlightSpokenWord: e.target.checked } }))} /> Highlight the word being spoken
        </label>
      </div>
      <div aria-label="Caption sample" className="rounded-xl bg-black px-4 py-6 text-center font-extrabold" style={{ fontFamily: family, fontSize: Math.round(c.fontSizePx / 3), color: c.textColor }}>
        <span style={{ ...(c.outline === 'box' ? { background: c.outlineColor, padding: '2px 8px' } : c.outline === 'outline' ? { WebkitTextStroke: `2px ${c.outlineColor}`, paintOrder: 'stroke fill' } : {}) }}>
          What if I told <span style={{ color: c.highlightSpokenWord ? c.highlightColor : c.textColor }}>you</span>
        </span>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`${channelId}-logo`}>Logo or watermark</Label>
          <select id={`${channelId}-logo`} className={selectClass} value={kit.logo?.fileId ?? ''} onChange={(e) => patch((k) => ({ ...k, logo: e.target.value ? { fileId: e.target.value, position: k.logo?.position ?? 'top-right', opacity: k.logo?.opacity ?? 0.9, widthPct: k.logo?.widthPct ?? 16 } : null }))}>
            <option value="">No logo</option>
            {logos.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
          {canEdit && (
            <>
              <input ref={logoInput} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" aria-label="Upload a logo" onChange={(e) => { void upload('logo', e.target.files?.[0]); e.target.value = ''; }} />
              <Button type="button" size="sm" variant="outline" className="gap-1.5" onClick={() => logoInput.current?.click()}><Upload /> Upload a logo (PNG, JPEG, WebP)</Button>
            </>
          )}
        </div>
        {kit.logo && (
          <div className="space-y-1.5">
            <Label htmlFor={`${channelId}-logopos`}>Logo position</Label>
            <select id={`${channelId}-logopos`} className={selectClass} value={kit.logo.position} onChange={(e) => patch((k) => (k.logo ? { ...k, logo: { ...k.logo, position: e.target.value as (typeof LOGO_POSITIONS)[number] } } : k))}>
              {LOGO_POSITIONS.map((p) => <option key={p} value={p}>{p.replace('-', ' ')}</option>)}
            </select>
            <Label htmlFor={`${channelId}-logoop`}>Opacity ({Math.round(kit.logo.opacity * 100)}%)</Label>
            <Input id={`${channelId}-logoop`} type="range" min={10} max={100} value={Math.round(kit.logo.opacity * 100)} onChange={(e) => patch((k) => (k.logo ? { ...k, logo: { ...k.logo, opacity: Number(e.target.value) / 100 } } : k))} />
            <Label htmlFor={`${channelId}-logow`}>Width ({kit.logo.widthPct}% of the frame)</Label>
            <Input id={`${channelId}-logow`} type="range" min={5} max={40} value={kit.logo.widthPct} onChange={(e) => patch((k) => (k.logo ? { ...k, logo: { ...k.logo, widthPct: Number(e.target.value) } } : k))} />
          </div>
        )}
        {(['intro', 'outro'] as const).map((slot) => (
          <div key={slot} className="space-y-1.5">
            <Label htmlFor={`${channelId}-${slot}`}>{slot === 'intro' ? 'Intro clip' : 'Outro clip'} (from the library, up to 15 s)</Label>
            <select id={`${channelId}-${slot}`} className={selectClass} value={kit[slot]?.assetId ?? ''} onChange={(e) => patch((k) => ({ ...k, [slot]: e.target.value ? { assetId: e.target.value } : null }))}>
              <option value="">None</option>
              {view.videos.map((v) => <option key={v.id} value={v.id}>{v.name} ({Math.round(v.durationS)} s)</option>)}
            </select>
          </div>
        ))}
      </div>
      {view.files.length > 0 && (
        <ul className="space-y-1 text-xs text-muted-foreground" aria-label="Brand files">
          {view.files.map((f) => (
            <li key={f.id} className="flex items-center justify-between gap-2">
              <span>{f.kind === 'logo' ? 'Logo' : 'Font'}: {f.name} ({Math.max(1, Math.round(f.sizeBytes / 1024))} KB)</span>
              {canEdit && <Button type="button" size="sm" variant="ghost" aria-label={`Delete ${f.name}`} onClick={() => void drop(f)}><Trash2 /></Button>}
            </li>
          ))}
        </ul>
      )}
      {canEdit && <Button type="button" size="sm" onClick={() => void save()} className="gap-1.5"><Save /> Save brand kit</Button>}
    </fieldset>
  );
}
