'use client';
/**
 * Reframe editor (design 14.9, Req 24.4): a still frame of the source with a 9:16 crop box you drag, a list of keyframes along the
 * clip, and a button that starts them from the face track. It writes `set_reframe_mode` and `set_reframe_keyframes`.
 * The box is a small component of our own: the fixed-ratio, horizontal-only drag is all this needs.
 */
import { useEffect, useRef, useState } from 'react';
import type { ClipSpec } from '@poltergeist/clip-spec';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/client/api';
import { cropBox, fmt, moveBox, round3 } from '@/lib/editor/model';
type Box = { x: number; y: number; w: number; h: number };
/** A 9:16 box over a picture, dragged sideways with the pointer or moved with the arrow keys. Values are fractions of the picture. */
export function CropBox({ box, onChange, children, label = 'Crop box' }: { box: Box; onChange: (b: Box) => void; children: React.ReactNode; label?: string }) {
  const wrap = useRef<HTMLDivElement>(null);
  const drag = useRef<{ startX: number; box: Box } | null>(null);
  return (
    <div ref={wrap} className="relative inline-block max-w-full select-none overflow-hidden rounded-lg bg-black" data-testid="crop-frame">
      {children}
      <div className="pointer-events-none absolute inset-0 bg-black/55" style={{ clipPath: `polygon(0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${box.x * 100}% 0, ${box.x * 100}% 100%, ${(box.x + box.w) * 100}% 100%, ${(box.x + box.w) * 100}% 0, ${box.x * 100}% 0)` }} />
      <div
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round((box.x + box.w / 2) * 100)}
        aria-valuetext={`centred ${Math.round((box.x + box.w / 2) * 100)} percent from the left`}
        className="absolute top-0 h-full cursor-ew-resize touch-none border-2 border-primary outline-none focus-visible:ring-2 focus-visible:ring-ring"
        style={{ left: `${box.x * 100}%`, width: `${box.w * 100}%` }}
        onPointerDown={(e) => {
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          drag.current = { startX: e.clientX, box };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          const width = wrap.current?.getBoundingClientRect().width;
          if (!d || !width) return;
          onChange(moveBox(d.box, (e.clientX - d.startX) / width));
        }}
        onPointerUp={() => (drag.current = null)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            e.preventDefault();
            onChange(moveBox(box, (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 0.05 : 0.01)));
          }
        }}
      />
    </div>
  );
}
interface Props {
  spec: ClipSpec;
  onChange: (next: ClipSpec) => void;
  playheadS?: number;
}
export function ReframeEditor({ spec, onChange, playheadS }: Props) {
  const { source, range, reframe } = spec;
  const [t, setT] = useState(() => playheadS ?? range.startS);
  const [frame, setFrame] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const id = setTimeout(() => {
      api<{ path: string }>('/api/media/frame', { method: 'POST', json: { video_id: source.videoId, t_s: Math.max(0, Math.min(source.durationS - 0.1, t)), width: 960 } })
        .then((r) => alive && setFrame(`/api/clips/${r.path}`))
        .catch(() => alive && setFrame(null));
    }, 200);
    return () => {
      alive = false;
      clearTimeout(id);
    };
  }, [t, source.videoId, source.durationS]);
  const ks = reframe.keyframes;
  /** The box at time `t`: the keyframes interpolated, or a centred box. */
  const boxAt = (time: number): Box => {
    if (ks.length === 0) return cropBox(0.5, source.width, source.height);
    const after = ks.findIndex((k) => k.t >= time);
    if (after <= 0) return ks[Math.max(0, after)]!;
    const a = ks[after - 1]!;
    const b = ks[after]!;
    const f = (time - a.t) / Math.max(1e-6, b.t - a.t);
    return { ...a, x: round3(a.x + (b.x - a.x) * f) };
  };
  const box = reframe.mode === 'face' ? boxAt(t) : cropBox(0.5, source.width, source.height);
  const setKeyframes = (next: typeof ks) => onChange({ ...spec, reframe: { ...reframe, mode: 'face', keyframes: [...next].sort((a, b) => a.t - b.t) } });
  const upsert = (b: Box) => {
    const at = round3(t);
    const rest = ks.filter((k) => Math.abs(k.t - at) > 0.05);
    setKeyframes([...rest, { t: at, ...b }]);
  };
  const fromFaces = async () => {
    setBusy(true);
    setNote(null);
    try {
      const r = await api<{ mode: string; keyframes: Box[] & { t: number }[]; note: string | null }>('/api/media/reframe', { method: 'POST', json: { video_id: source.videoId, start_s: range.startS, end_s: range.endS } });
      if (r.mode === 'face' && r.keyframes.length) onChange({ ...spec, reframe: { mode: 'face', keyframes: r.keyframes as never } });
      else setNote(r.note ?? 'No face was found, so the crop stays centred.');
    } catch (e) {
      setNote(e instanceof Error ? e.message : 'The face track could not be read.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-4" aria-label="Reframe editor">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <label className="flex items-center gap-2">
          Framing
          <select className="h-8 rounded-lg border border-input bg-transparent px-2" value={reframe.mode} onChange={(e) => onChange({ ...spec, reframe: { ...reframe, mode: e.target.value as ClipSpec['reframe']['mode'] } })}>
            <option value="center">Centre crop</option>
            <option value="face">Follow the face (keyframes)</option>
            <option value="blur">Whole picture over a blur</option>
          </select>
        </label>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void fromFaces()}>
          {busy ? 'Reading faces…' : 'Start from the face track'}
        </Button>
      </div>
      {note && <p className="text-xs text-muted-foreground" role="status">{note}</p>}
      <div className="flex flex-wrap items-start gap-4">
        {frame ? (
          <CropBox box={box} onChange={reframe.mode === 'face' ? upsert : () => undefined}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={frame} alt={`Frame of the source at ${fmt(t)}`} className="block max-h-72 w-auto max-w-full" draggable={false} />
          </CropBox>
        ) : (
          <div className="grid h-48 w-80 place-items-center rounded-lg border border-dashed text-sm text-muted-foreground" role="status">
            Getting the frame…
          </div>
        )}
        <div className="min-w-48 flex-1 space-y-2 text-sm">
          <label className="block">
            Time in the source: {fmt(t)}
            <input type="range" className="w-full" min={range.startS} max={range.endS} step={0.1} value={Math.min(range.endS, Math.max(range.startS, t))} onChange={(e) => setT(Number(e.target.value))} aria-label="Time of the frame" />
          </label>
          {reframe.mode === 'face' ? (
            <p className="text-xs text-muted-foreground">Drag the box, or move it with the arrow keys, to set a keyframe at this time. The crop glides between keyframes.</p>
          ) : (
            <p className="text-xs text-muted-foreground">Choose &quot;Follow the face&quot; to place keyframes. Centre crop and blur have none.</p>
          )}
          <ul className="max-h-32 space-y-1 overflow-auto text-xs" aria-label="Keyframes">
            {ks.length === 0 && <li className="text-muted-foreground">No keyframes.</li>}
            {ks.map((k) => (
              <li key={k.t} className="flex items-center gap-2">
                <button type="button" className="underline" onClick={() => setT(k.t)}>
                  {fmt(k.t)}
                </button>
                <span className="text-muted-foreground">box at {Math.round((k.x + k.w / 2) * 100)}% from the left</span>
                <Button type="button" size="sm" variant="ghost" className="ml-auto h-6" aria-label={`Remove the keyframe at ${fmt(k.t)}`} onClick={() => setKeyframes(ks.filter((x) => x !== k))}>
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
