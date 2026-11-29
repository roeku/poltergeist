'use client';
import { Clapperboard, Info, Sparkles, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import type { PoltergeistDataParts } from '@/lib/ui-types';
import { useChatActions } from './ChatActions';
import { CardFrame, Chip, RangeBar, ScoreRing, cardAnchor, fmtTime } from './frame';
import { Sparkline } from './Sparkline';

type Data = PoltergeistDataParts['hookCard'];
const SIGNAL_NAMES: Record<string, string> = {
  loudness: 'Volume',
  speech_rate: 'Pace',
  scene_cuts: 'Cuts',
  pause_density: 'Pauses',
  face_presence: 'Face',
  neural_engagement: 'Brain response*',
};
const FACTOR_NAMES: Record<string, string> = {
  opening_line: 'Opening',
  arc: 'Arc',
  energy: 'Energy',
  delivery: 'Energy',
  pattern_interrupts: 'Interrupts',
  visual: 'Visual',
  visual_presence: 'Visual',
  emotion: 'Emotion',
  neural: 'Predicted response',
  neural_engagement: 'Predicted response',
};

function Hook({ h, i, total }: { h: Data['hooks'][number]; i: number; total: number }) {
  const { send, busy: sending, readOnly } = useChatActions();
  const busy = sending || readOnly === true;
  const range = `${h.startS.toFixed(2)} s to ${h.endS.toFixed(2)} s`;
  return (
    <li className="group/hook relative rounded-xl border bg-background/40 p-4 transition-colors hover:border-primary/30">
      <div className="flex gap-4">
        <div className="flex flex-col items-center gap-2">
          <span className="font-display text-3xl leading-none text-muted-foreground/70 italic" aria-hidden="true">{i + 1}</span>
          <ScoreRing score={h.score} label={`Hook ${i + 1} score ${Math.round(h.score)} out of 100`} />
        </div>
        <div className="min-w-0 flex-1 space-y-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <Chip tone="ecto">score {Math.round(h.score)}</Chip>
            <Chip className="font-mono">{fmtTime(h.startS)}–{fmtTime(h.endS)} · {h.durationS.toFixed(1)} s</Chip>
            {Object.entries(h.factors).map(([k, v]) => (
              <Chip key={k}>{FACTOR_NAMES[k] ?? k.replace(/_/g, ' ')} {v}</Chip>
            ))}
          </div>
          {h.openingLine && <blockquote className="font-display text-xl leading-snug text-foreground italic">“{h.openingLine}”</blockquote>}
          <p className="text-sm text-muted-foreground">{h.rationale}</p>
          <RangeBar startS={h.startS} endS={h.endS} totalS={total} />
          {h.signals.length > 0 && (
            <div className="grid grid-cols-3 gap-x-4 gap-y-2 sm:grid-cols-5">
              {h.signals.map((s) => (
                <figure key={s.name} className="min-w-0">
                  <Sparkline values={s.values} label={`${SIGNAL_NAMES[s.name] ?? s.name} across this hook`} className="h-7 w-full" />
                  <figcaption className="mt-0.5 flex items-baseline justify-between gap-1 text-[0.68rem] text-muted-foreground">
                    <span className="truncate">{SIGNAL_NAMES[s.name] ?? s.name}</span>
                    {s.z !== null && Math.abs(s.z) >= 0.05 && <span className={`font-mono ${s.z > 0.5 ? 'text-primary' : ''}`}>{s.z > 0 ? '+' : ''}{s.z.toFixed(1)}σ</span>}
                  </figcaption>
                </figure>
              ))}
            </div>
          )}
          {h.issues.length > 0 && (
            <ul className="space-y-1 text-xs text-candle">
              {h.issues.map((t, j) => (
                <li key={j} className="flex gap-1.5"><Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />{t}</li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <div className="mt-3 flex justify-end">
        <Button size="sm" disabled={busy} onClick={() => send(`Render hook #${i + 1} (${range}) as a clip.`)} className="gap-1.5">
          <Clapperboard /> Render this clip
        </Button>
      </div>
    </li>
  );
}

export function HookCard({ data }: { data: Data }) {
  const { send, busy: sending, readOnly } = useChatActions();
  const busy = sending || readOnly === true;
  const hasNeural = data.hooks.some((h) => h.signals.some((s) => s.name === 'neural_engagement'));
  return (
    <CardFrame
      label="Hook candidates"
      anchor={cardAnchor('hooks', data.analysisId ?? data.transcriptId)}
      icon={<Sparkles className="size-4.5" />}
      title="Hook candidates"
      subtitle={`${data.hooks.length} moment${data.hooks.length === 1 ? '' : 's'}, snapped to whole sentences in the transcript${data.targetDurationS ? `, aiming for ${data.targetDurationS} s` : ''}`}
      footer={
        data.hooks.length > 1 ? (
          <Button variant="outline" size="sm" disabled={busy} onClick={() => send(`Render all ${data.hooks.length} hooks as clips.`)}>
            Render all {data.hooks.length}
          </Button>
        ) : undefined
      }
    >
      <ol className="space-y-3">
        {data.hooks.map((h, i) => <Hook key={h.id || i} h={h} i={i} total={data.videoDurationS} />)}
      </ol>
      {(data.dropped.length > 0 || data.issues.length > 0) && (
        <Collapsible className="mt-3">
          <CollapsibleTrigger className="flex items-center gap-1.5 text-xs text-candle hover:underline">
            <TriangleAlert className="size-3.5" aria-hidden="true" />
            {data.dropped.length > 0 ? `${data.dropped.length} candidate${data.dropped.length === 1 ? '' : 's'} dropped` : 'Notes from the check'}
          </CollapsibleTrigger>
          <CollapsibleContent>
            <ul className="mt-2 space-y-1 border-l pl-3 text-xs text-muted-foreground">
              {data.dropped.map((d, i) => <li key={`d${i}`}>{fmtTime(d.startS)}–{fmtTime(d.endS)}: {d.reason}</li>)}
              {data.issues.map((t, i) => <li key={`i${i}`}>{t}</li>)}
            </ul>
          </CollapsibleContent>
        </Collapsible>
      )}
      {hasNeural && <p className="mt-3 text-xs text-muted-foreground">* Predicted brain response from a model (TRIBE v2). A proxy for an average viewer, not measured audience retention.</p>}
    </CardFrame>
  );
}
