'use client';
import { Clapperboard, Download, FileText, Ghost as GhostIcon, Info, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import type { PoltergeistDataParts } from '@/lib/ui-types';
import { useChatActions } from './ChatActions';
import { CardFrame, Chip, cardAnchor, clipUrl, fmtTime } from './frame';
import { PlatformMark } from './platform';

const REFRAME: Record<string, string> = { face: 'follows the face', center: 'centre crop', blur: 'full frame on blur', auto: 'auto framing' };

export function ClipCard({ data }: { data: PoltergeistDataParts['clipCard'] }) {
  const { send, busy: sending, readOnly } = useChatActions();
  const busy = sending || readOnly === true;
  const [lost, setLost] = useState(data.fileName === null);
  const title = data.title ?? `Clip ${fmtTime(data.startS)}–${fmtTime(data.endS)}`;
  return (
    <CardFrame
      label="Rendered clip"
      anchor={cardAnchor('clip', data.clipId)}
      icon={<Clapperboard className="size-4.5" />}
      title={title}
      subtitle={`From ${fmtTime(data.startS)} to ${fmtTime(data.endS)} of the source`}
      badges={data.score !== null ? <Chip tone="ecto">hook score {Math.round(data.score)}</Chip> : undefined}
    >
      <div className="flex flex-col gap-5 sm:flex-row">
        <div className="relative mx-auto w-44 shrink-0 sm:mx-0">
          <div className="pointer-events-none absolute -inset-3 rounded-[1.6rem] bg-primary/10 blur-xl" aria-hidden="true" />
          {lost || !data.fileName ? (
            <div className="relative grid aspect-[9/16] place-items-center rounded-2xl border border-dashed p-4 text-center" role="status">
              <div className="space-y-2">
                <GhostIcon className="mx-auto size-6 text-muted-foreground" aria-hidden="true" />
                <p className="text-sm text-muted-foreground">This clip vanished from the output folder.</p>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => send(`Render the clip from ${data.startS.toFixed(2)} s to ${data.endS.toFixed(2)} s again.`)}>
                  <RotateCcw /> Render again
                </Button>
              </div>
            </div>
          ) : (
            <video
              controls
              preload="metadata"
              playsInline
              className="relative aspect-[9/16] w-full rounded-2xl bg-black object-cover ring-1 ring-white/10"
              onError={() => setLost(true)}
              aria-label={`${title}, ${data.durationS.toFixed(0)} seconds`}
            >
              <source src={`${clipUrl(data.fileName)}#t=0.1`} type="video/mp4" />
              {data.srtName && <track kind="captions" src={clipUrl(data.srtName)} srcLang="en" label="Captions" />}
            </video>
          )}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-4">
          <dl className="grid grid-cols-2 gap-3 text-sm">
            {[
              ['Length', `${data.durationS.toFixed(1)} s`],
              ['Size', `${(data.sizeBytes / 1_000_000).toFixed(1)} MB`],
              ['Framing', REFRAME[data.reframeUsed] ?? data.reframeUsed],
              ['Format', data.profile === 'x' ? '720×1280 for X' : '1080×1920, 9:16'],
            ].map(([k, v]) => (
              <div key={k} className="rounded-lg border bg-background/40 px-3 py-2">
                <dt className="text-[0.7rem] tracking-wide text-muted-foreground uppercase">{k}</dt>
                <dd className="mt-0.5 font-medium">{v}</dd>
              </div>
            ))}
          </dl>
          {data.notes.length > 0 && (
            <ul className="space-y-1 text-xs text-candle">
              {data.notes.map((n, i) => <li key={i} className="flex gap-1.5"><Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />{n}</li>)}
            </ul>
          )}
          {!lost && data.fileName && (
            <div className="mt-auto space-y-2">
              <p className="text-xs text-muted-foreground">Next: write the YouTube Short for this clip, or download it to post anywhere.</p>
              <div className="flex flex-wrap gap-2">
                <Button disabled={busy} onClick={() => send(`Write a YouTube Shorts draft for clip ${data.clipId}.`)} className="gap-1.5">
                  <PlatformMark platform="youtube" /> Draft for YouTube
                </Button>
                <Button variant="ghost" render={<a href={clipUrl(data.fileName)} download />} nativeButton={false} className="gap-1.5">
                  <Download /> Download
                </Button>
                {data.srtName && (
                  <Button variant="ghost" render={<a href={clipUrl(data.srtName)} download />} nativeButton={false} className="gap-1.5">
                    <FileText /> Captions
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </CardFrame>
  );
}
