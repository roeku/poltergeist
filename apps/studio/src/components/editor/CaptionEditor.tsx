'use client';
/**
 * Caption editor (design 14.9, Req 24.5): the words with their timing, caption grouping, style, per-word colour and emphasis, and an
 * advanced tab with the caption JSON and a diff against the saved one. Edits are made on a copy of the spec; the host turns the
 * difference into `set_caption_*` ops, which the server checks (the safe zone among them) before saving.
 */
import { useMemo, useState } from 'react';
import { captionStyleSchema, clipSpecSchema, SAFE_BOTTOM_PX, type ClipSpec } from '@poltergeist/clip-spec';
import { Button } from '@/components/ui/button';
import { clampBottom, fmt, lineDiff, nudgeWord } from '@/lib/editor/model';
interface Props {
  spec: ClipSpec;
  saved: ClipSpec;
  onChange: (next: ClipSpec) => void;
}
type Tab = 'words' | 'style' | 'advanced';
const pick = (s: ClipSpec) => ({ enabled: s.captions.enabled, groupSize: s.captions.groupSize, style: s.captions.style, words: s.captions.words, overrides: s.captions.overrides });
export function CaptionEditor({ spec, saved, onChange }: Props) {
  const [tab, setTab] = useState<Tab>('words');
  const c = spec.captions;
  const setC = (patch: Partial<ClipSpec['captions']>) => onChange({ ...spec, captions: { ...c, ...patch } });
  const style = (patch: Partial<ClipSpec['captions']['style']>) => setC({ style: { ...c.style, ...patch } });
  const relT = (t: number) => (t - spec.range.startS).toFixed(2);
  return (
    <div className="space-y-3" aria-label="Caption editor">
      <div role="tablist" aria-label="Caption editor tabs" className="flex gap-1 text-sm">
        {(['words', 'style', 'advanced'] as const).map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`rounded-lg px-3 py-1 ${tab === t ? 'bg-primary/15 text-foreground' : 'text-muted-foreground hover:bg-accent'}`}>
            {t === 'words' ? 'Words' : t === 'style' ? 'Style' : 'Advanced'}
          </button>
        ))}
        <label className="ml-auto flex items-center gap-2 text-sm">
          <input type="checkbox" checked={c.enabled} onChange={(e) => setC({ enabled: e.target.checked })} /> Captions on
        </label>
      </div>
      {tab === 'words' && (
        <div className="space-y-2">
          <label className="flex items-center gap-2 text-sm">
            Words per caption
            <select className="h-8 rounded-lg border border-input bg-transparent px-2" value={c.groupSize} onChange={(e) => setC({ groupSize: Number(e.target.value) as 1 | 2 | 3 })}>
              <option value={1}>1</option>
              <option value={2}>2</option>
              <option value={3}>3</option>
            </select>
          </label>
          {c.words.length === 0 ? (
            <p className="text-sm text-muted-foreground">There are no words in this range. Pick a range with speech, or give the transcript to the agent.</p>
          ) : (
            <ul className="max-h-72 space-y-1 overflow-auto pr-1" aria-label="Caption words">
              {c.words.map((w) => {
                const o = c.overrides[w.id];
                return (
                  <li key={w.id} className="grid grid-cols-[1fr_auto_auto_auto] items-center gap-2 text-sm">
                    <input
                      aria-label={`Text of word ${w.id}`}
                      className="h-8 min-w-0 rounded-lg border border-input bg-transparent px-2"
                      value={o?.text ?? w.text}
                      maxLength={60}
                      style={o?.color ? { color: o.color } : undefined}
                      onChange={(e) => {
                        const text = e.target.value;
                        if (!text.trim()) return;
                        setC({ words: c.words.map((x) => (x.id === w.id ? { ...x, text } : x)), overrides: Object.fromEntries(Object.entries(c.overrides).map(([k, v]) => [k, k === w.id ? { ...v, text: undefined } : v])) as never });
                      }}
                    />
                    <span className="flex items-center gap-0.5 text-xs text-muted-foreground" title="Timing in seconds from the clip start">
                      <button type="button" aria-label={`Start of ${w.id} earlier`} className="px-1" onClick={() => setC({ words: nudgeWord(c.words, w.id, 'start', -0.05, spec.range) })}>
                        −
                      </button>
                      {relT(w.start)}
                      <button type="button" aria-label={`Start of ${w.id} later`} className="px-1" onClick={() => setC({ words: nudgeWord(c.words, w.id, 'start', 0.05, spec.range) })}>
                        +
                      </button>
                      →
                      <button type="button" aria-label={`End of ${w.id} earlier`} className="px-1" onClick={() => setC({ words: nudgeWord(c.words, w.id, 'end', -0.05, spec.range) })}>
                        −
                      </button>
                      {relT(w.end)}
                      <button type="button" aria-label={`End of ${w.id} later`} className="px-1" onClick={() => setC({ words: nudgeWord(c.words, w.id, 'end', 0.05, spec.range) })}>
                        +
                      </button>
                    </span>
                    <input type="color" aria-label={`Colour of ${w.id}`} className="h-7 w-8 rounded" value={o?.color ?? c.style.color} onChange={(e) => setC({ overrides: { ...c.overrides, [w.id]: { ...o, color: e.target.value } } })} />
                    <label className="flex items-center gap-1 text-xs">
                      <input type="checkbox" checked={o?.emphasis === true} onChange={(e) => setC({ overrides: { ...c.overrides, [w.id]: { ...o, emphasis: e.target.checked } } })} /> bold pop
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
      {tab === 'style' && (
        <div className="grid gap-3 text-sm sm:grid-cols-2">
          <label>
            Size ({c.style.fontSizePx} px)
            <input className="w-full" type="range" min={32} max={140} value={c.style.fontSizePx} onChange={(e) => style({ fontSizePx: Number(e.target.value) })} aria-label="Caption size" />
          </label>
          <label>
            Distance from the bottom ({c.style.bottomPx} px, at least {SAFE_BOTTOM_PX})
            <input className="w-full" type="range" min={SAFE_BOTTOM_PX} max={1700} value={c.style.bottomPx} onChange={(e) => style({ bottomPx: clampBottom(Number(e.target.value)) })} aria-label="Distance from the bottom" />
          </label>
          {(
            [
              ['color', 'Text colour'],
              ['highlightColor', 'Spoken word colour'],
              ['strokeColor', 'Outline colour'],
            ] as const
          ).map(([k, label]) => (
            <label key={k} className="flex items-center gap-2">
              {label}
              <input type="color" value={c.style[k]} onChange={(e) => style({ [k]: e.target.value })} aria-label={label} />
            </label>
          ))}
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={c.style.uppercase} onChange={(e) => style({ uppercase: e.target.checked })} /> Upper case
          </label>
          <p className="text-xs text-muted-foreground sm:col-span-2">Platforms cover the bottom of the picture with their own buttons, so captions stay at least {SAFE_BOTTOM_PX} px above it.</p>
        </div>
      )}
      {tab === 'advanced' && <Advanced spec={spec} saved={saved} onChange={onChange} />}
    </div>
  );
}
function Advanced({ spec, saved, onChange }: Props) {
  const text = useMemo(() => JSON.stringify(pick(spec), null, 2), [spec]);
  const [draft, setDraft] = useState(text);
  const [error, setError] = useState<string | null>(null);
  const diff = useMemo(() => lineDiff(JSON.stringify(pick(saved), null, 2), draft), [saved, draft]);
  const changed = diff.filter((d) => d.sign !== ' ').length;
  const use = () => {
    try {
      const v = JSON.parse(draft) as ReturnType<typeof pick>;
      const next = { ...spec, captions: { ...spec.captions, enabled: v.enabled, groupSize: v.groupSize, style: captionStyleSchema.parse(v.style), words: v.words, overrides: v.overrides } };
      const r = clipSpecSchema.safeParse(next);
      if (!r.success) throw new Error(r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
      setError(null);
      onChange(r.data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That JSON is not valid.');
    }
  };
  return (
    <div className="space-y-2">
      <textarea aria-label="Caption JSON" className="h-48 w-full rounded-lg border border-input bg-transparent p-2 font-mono text-xs" value={draft} onChange={(e) => setDraft(e.target.value)} spellCheck={false} />
      <div className="flex items-center gap-2">
        <Button type="button" size="sm" onClick={use}>
          Use this JSON
        </Button>
        <span className="text-xs text-muted-foreground">{changed === 0 ? 'No difference from the saved captions.' : `${changed} line${changed === 1 ? '' : 's'} differ from revision ${saved.rev}.`}</span>
      </div>
      {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
      {changed > 0 && (
        <pre aria-label="Difference from the saved captions" className="max-h-40 overflow-auto rounded-lg bg-muted/30 p-2 text-xs">
          {diff.filter((d) => d.sign !== ' ').map((d, i) => (
            <div key={i} className={d.sign === '+' ? 'text-emerald-400' : 'text-red-400'}>{`${d.sign} ${d.text}`}</div>
          ))}
        </pre>
      )}
      <p className="text-xs text-muted-foreground">The server checks every change again when you apply it. Times are seconds in the source video ({fmt(spec.range.startS)} is the clip&apos;s start).</p>
    </div>
  );
}
