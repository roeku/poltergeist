'use client';
/**
 * Range editor (design 14.9, Req 24.1 to 24.3): the waveform of the whole video with one draggable region, signal lanes under
 * it, and a transcript picker for "start here" and "end here". The waveform comes from server peaks, so the browser never
 * decodes the video. It writes `set_range`; the checks (1 to 180 s, inside the video) are the same ones the server applies.
 */
import { useEffect, useRef, useState } from 'react';
import { useLatest } from '@/lib/editor/use-latest';
import { MAX_CLIP_S, MIN_CLIP_S, type ClipSpec } from '@poltergeist/clip-spec';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/client/api';
import { fmt, laneLabel, LANE_NAMES, round3 } from '@/lib/editor/model';
export interface Lane {
  name: string;
  values: (number | null)[];
  stepS: number;
  startS: number;
}
const clampRange = (s: number, e: number, dur: number) => {
  const start = Math.max(0, Math.min(s, dur - MIN_CLIP_S));
  const end = Math.min(dur, Math.max(e, start + MIN_CLIP_S));
  return { startS: round3(start), endS: round3(Math.min(end, start + MAX_CLIP_S)) };
};
export function SignalLanes({ lanes }: { lanes: Lane[] }) {
  if (lanes.length === 0) return <p className="text-xs text-muted-foreground">No signals yet. Ask for an analysis and they appear here.</p>;
  return (
    <ul className="space-y-1.5" aria-label="Signal lanes">
      {lanes.map((l) => {
        const vals = l.values.map((v) => (v === null ? 0 : v));
        const max = Math.max(1e-9, ...vals);
        const min = Math.min(0, ...vals);
        const pts = vals.map((v, i) => `${((i / Math.max(1, vals.length - 1)) * 100).toFixed(2)},${(100 - ((v - min) / (max - min || 1)) * 100).toFixed(2)}`).join(' ');
        const predicted = l.name.startsWith('neural_');
        return (
          <li key={l.name} className="grid grid-cols-[7.5rem_1fr] items-center gap-2 text-xs">
            <span className={predicted ? 'text-primary' : 'text-muted-foreground'} data-lane={l.name}>
              {laneLabel(l.name)}
            </span>
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="h-8 w-full rounded bg-muted/40" role="img" aria-label={`${laneLabel(l.name)} from ${fmt(l.startS)}`}>
              <polyline points={pts} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" className={predicted ? 'text-primary' : 'text-foreground/70'} />
            </svg>
          </li>
        );
      })}
    </ul>
  );
}
interface Props {
  spec: ClipSpec;
  onChange: (next: ClipSpec) => void;
  analysisId?: string | null;
  transcriptId?: string | null;
  playheadS?: number;
}
export function RangeEditor({ spec, onChange, analysisId, transcriptId, playheadS }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const [lanes, setLanes] = useState<Lane[]>([]);
  const [words, setWords] = useState<{ w: string; start: number; end: number }[]>([]);
  const [pick, setPick] = useState<'in' | 'out'>('in');
  const [peaksError, setPeaksError] = useState<string | null>(null);
  const dur = spec.source.durationS;
  const rangeRef = useLatest(spec.range);
  const set = (s: number, e: number) => onChange({ ...spec, range: clampRange(s, e, dur) });
  const specRef = useLatest(spec);
  const onChangeRef = useLatest(onChange);
  // The waveform and its region. wavesurfer is loaded when the editor opens, never on the first page.
  useEffect(() => {
    let destroyed = false;
    let ws: { destroy: () => void } | null = null;
    void (async () => {
      try {
        const p = await api<{ peaks: number[] }>(`/api/media/peaks?video_id=${spec.source.videoId}&samples=2000`);
        const [{ default: WaveSurfer }, { default: Regions }, { default: Timeline }] = await Promise.all([import('wavesurfer.js'), import('wavesurfer.js/dist/plugins/regions.js'), import('wavesurfer.js/dist/plugins/timeline.js')]);
        if (destroyed || !host.current) return;
        const regions = Regions.create();
        const w = WaveSurfer.create({ container: host.current, peaks: [Float32Array.from(p.peaks)], duration: dur, height: 72, waveColor: 'rgba(160,160,180,.55)', progressColor: 'rgba(160,160,180,.55)', cursorColor: 'transparent', interact: false, plugins: [regions, Timeline.create({ height: 14 })] });
        ws = w;
        // The region is clamped to the known duration when it is added, so it must wait until wavesurfer has it.
        if (!w.getDuration()) await new Promise<void>((res) => w.once('ready', () => res()));
        if (destroyed) return;
        const r = regions.addRegion({ start: rangeRef.current.startS, end: rangeRef.current.endS, color: 'rgba(120,255,160,.22)', drag: true, resize: true, minLength: MIN_CLIP_S, maxLength: MAX_CLIP_S });
        r.on('update-end', () => {
          const next = clampRange(r.start, r.end, dur);
          onChangeRef.current({ ...specRef.current, range: next });
        });
      } catch (e) {
        if (!destroyed) setPeaksError(e instanceof Error ? e.message : 'The waveform could not be drawn.');
      }
    })();
    return () => {
      destroyed = true;
      ws?.destroy();
    };
  }, [spec.source.videoId, dur, rangeRef, specRef, onChangeRef]);
  // Signals for the range, from an analysis the agent made. The neural lane is labelled as a prediction.
  useEffect(() => {
    if (!analysisId) return;
    const pad = 15;
    const start = Math.max(0, spec.range.startS - pad);
    const end = Math.min(dur, spec.range.endS + pad);
    api<{ series_step_s: number; tracks: Record<string, { series: (number | null)[] }> }>(`/api/media/signals?analysis_id=${analysisId}&start_s=${start}&end_s=${end}`)
      .then((r) => setLanes(LANE_NAMES.filter((n) => r.tracks[n]).map((n) => ({ name: n, values: r.tracks[n]!.series, stepS: r.series_step_s, startS: start }))))
      .catch(() => setLanes([]));
  }, [analysisId, spec.range.startS, spec.range.endS, dur]);
  useEffect(() => {
    if (!transcriptId) return;
    const start = Math.max(0, spec.range.startS - 20);
    api<{ words: { w: string; start: number; end: number }[] }>(`/api/media/transcript?transcript_id=${transcriptId}&start_s=${start}&end_s=${Math.min(dur, spec.range.endS + 20)}`)
      .then((r) => setWords(r.words))
      .catch(() => setWords([]));
  }, [transcriptId, spec.range.startS, spec.range.endS, dur]);
  const len = spec.range.endS - spec.range.startS;
  return (
    <div className="space-y-4" aria-label="Range editor">
      <div>
        <div ref={host} data-testid="waveform" className="min-h-[88px] w-full overflow-hidden rounded-lg bg-muted/30" />
        {peaksError && <p className="mt-1 text-xs text-muted-foreground" role="status">The waveform is not available ({peaksError}). The numbers below still work.</p>}
        <p className="mt-1 text-xs text-muted-foreground">Drag the green block, or its edges. The picture and sound start where the block starts.</p>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span>
          {fmt(spec.range.startS)} to {fmt(spec.range.endS)} · <strong>{len.toFixed(1)} s</strong> <span className="text-muted-foreground">(1 to 180 s)</span>
        </span>
        <span className="ml-auto flex gap-1">
          <Button type="button" size="sm" variant="outline" aria-label="Start 0.5 s earlier" onClick={() => set(spec.range.startS - 0.5, spec.range.endS)}>
            start −0.5
          </Button>
          <Button type="button" size="sm" variant="outline" aria-label="Start 0.5 s later" onClick={() => set(spec.range.startS + 0.5, spec.range.endS)}>
            start +0.5
          </Button>
          <Button type="button" size="sm" variant="outline" aria-label="End 0.5 s earlier" onClick={() => set(spec.range.startS, spec.range.endS - 0.5)}>
            end −0.5
          </Button>
          <Button type="button" size="sm" variant="outline" aria-label="End 0.5 s later" onClick={() => set(spec.range.startS, spec.range.endS + 0.5)}>
            end +0.5
          </Button>
          {playheadS !== undefined && (
            <>
              <Button type="button" size="sm" variant="outline" onClick={() => set(playheadS, spec.range.endS)}>
                Start at playhead
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={() => set(spec.range.startS, playheadS)}>
                End at playhead
              </Button>
            </>
          )}
        </span>
      </div>
      <section aria-label="Signals">
        <h4 className="mb-1 text-sm font-medium">Signals around the clip</h4>
        <SignalLanes lanes={lanes} />
        {lanes.some((l) => l.name.startsWith('neural_')) && <p className="mt-1 text-xs text-muted-foreground">Predicted response is a model&apos;s guess of an average viewer&apos;s brain response. It is not measured audience retention.</p>}
      </section>
      {transcriptId && (
        <section aria-label="Transcript picker">
          <div className="mb-1 flex items-center gap-2">
            <h4 className="text-sm font-medium">Pick from the transcript</h4>
            <span className="ml-auto flex gap-1 text-xs">
              <Button type="button" size="sm" variant={pick === 'in' ? 'default' : 'outline'} onClick={() => setPick('in')} aria-pressed={pick === 'in'}>
                Set start
              </Button>
              <Button type="button" size="sm" variant={pick === 'out' ? 'default' : 'outline'} onClick={() => setPick('out')} aria-pressed={pick === 'out'}>
                Set end
              </Button>
            </span>
          </div>
          <p className="max-h-36 overflow-auto rounded-lg bg-muted/30 p-2 text-sm leading-7">
            {words.length === 0 && <span className="text-muted-foreground">No transcript words around this range.</span>}
            {words.map((w, i) => {
              const inside = w.end > spec.range.startS && w.start < spec.range.endS;
              return (
                <button key={`${i}-${w.start}`} type="button" onClick={() => (pick === 'in' ? set(w.start, spec.range.endS) : set(spec.range.startS, w.end))} className={`mr-1 rounded px-0.5 hover:bg-accent ${inside ? 'bg-primary/15' : 'text-muted-foreground'}`} title={fmt(w.start)}>
                  {w.w}
                </button>
              );
            })}
          </p>
        </section>
      )}
    </div>
  );
}
