'use client';
import { Clapperboard, Download, Ghost as GhostIcon, Info, Scissors } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import type { PoltergeistDataParts } from '@/lib/ui-types';
import { useChatActions } from './ChatActions';
import { CardFrame, cardAnchor, clipUrl } from './frame';
/** A finished explainer: a 16:9 video that is already a source in the library, with the next step (cutting it into vertical clips). */
export function ExplainerCard({ data }: { data: PoltergeistDataParts['explainerCard'] }) {
  const { send, busy: sending, readOnly } = useChatActions();
  const busy = sending || readOnly === true;
  const [lost, setLost] = useState(data.fileName === null);
  const title = data.title ?? 'Explainer video';
  return (
    <CardFrame label="Explainer video" anchor={cardAnchor('explainer', data.explainerId)} icon={<Clapperboard className="size-4.5" />} title={title} subtitle={`${data.scenes} scenes, timed to the narration`}>
      <div className="flex flex-col gap-5">
        {lost || !data.fileName ? (
          <div className="grid aspect-video place-items-center rounded-2xl border border-dashed p-4 text-center" role="status">
            <div className="space-y-2">
              <GhostIcon className="mx-auto size-6 text-muted-foreground" aria-hidden="true" />
              <p className="text-sm text-muted-foreground">This video vanished from the output folder. Ask for it again and it will be rendered again.</p>
            </div>
          </div>
        ) : (
          <video controls preload="metadata" playsInline className="aspect-video w-full rounded-2xl bg-black ring-1 ring-white/10" onError={() => setLost(true)} aria-label={`${title}, ${data.durationS.toFixed(0)} seconds`}>
            <source src={`${clipUrl(data.fileName)}#t=0.1`} type="video/mp4" />
          </video>
        )}
        <dl className="grid grid-cols-3 gap-3 text-sm">
          {[
            ['Length', `${Math.floor(data.durationS / 60)}:${String(Math.round(data.durationS % 60)).padStart(2, '0')}`],
            ['Size', `${(data.sizeBytes / 1_000_000).toFixed(1)} MB`],
            ['Format', `${data.width}×${data.height}, 16:9`],
          ].map(([k, v]) => (
            <div key={k} className="rounded-lg border bg-background/40 px-3 py-2">
              <dt className="text-[0.7rem] tracking-wide text-muted-foreground uppercase">{k}</dt>
              <dd className="mt-0.5 font-medium">{v}</dd>
            </div>
          ))}
        </dl>
        {data.notes.length > 0 && (
          <ul className="space-y-1 text-xs text-candle">
            {data.notes.map((n, i) => (
              <li key={i} className="flex gap-1.5"><Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />{n}</li>
            ))}
          </ul>
        )}
        {!lost && data.fileName && (
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">It is in your library as a normal video. Next: cut it into vertical clips with captions, or download it.</p>
            <div className="flex flex-wrap gap-2">
              <Button disabled={busy} onClick={() => send(`Find three 30-second clips with captions from video ${data.videoId}.`)} className="gap-1.5">
                <Scissors /> Cut into clips
              </Button>
              <Button variant="ghost" render={<a href={clipUrl(data.fileName)} download />} nativeButton={false} className="gap-1.5">
                <Download /> Download
              </Button>
            </div>
          </div>
        )}
      </div>
    </CardFrame>
  );
}
