import { Lightbulb, MoonStar } from 'lucide-react';
import type { PoltergeistDataParts } from '@/lib/ui-types';
import { CardFrame, Chip, cardAnchor } from './frame';

const fmt = (n: number) => (Number.isInteger(n) ? n.toLocaleString() : n.toFixed(2));

export function SeanceCard({ data }: { data: PoltergeistDataParts['seanceCard'] }) {
  const max = Math.max(1, ...data.rows.map((r) => r.value));
  return (
    <CardFrame
      label="Séance report"
      anchor={cardAnchor('seance', data.seanceId)}
      icon={<MoonStar className="size-4.5" />}
      title="Séance"
      subtitle={`Last ${data.windowDays} days, ranked by ${data.rankBy}${data.sampleSize ? `, ${data.sampleSize} post${data.sampleSize === 1 ? '' : 's'}` : ''}`}
      badges={
        <>
          {data.synthetic && <Chip tone="candle">synthetic numbers</Chip>}
          {data.smallSample && <Chip tone="candle">small sample</Chip>}
        </>
      }
    >
      <div className="space-y-5">
        {data.topFinding && <p className="font-display text-2xl leading-snug italic">“{data.topFinding}”</p>}
        {data.message && <p className="text-sm text-candle">{data.message}</p>}
        {data.rows.length > 0 && (
          <div className="overflow-x-auto rounded-xl border">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Posts ranked by {data.rankBy}</caption>
              <thead className="bg-background/40 text-[0.7rem] tracking-wide text-muted-foreground uppercase">
                <tr>
                  <th scope="col" className="px-3 py-2">#</th>
                  <th scope="col" className="px-3 py-2">Post</th>
                  <th scope="col" className="px-3 py-2 text-right">{data.rankBy}</th>
                  <th scope="col" className="px-3 py-2 text-right">per hour</th>
                  <th scope="col" className="px-3 py-2 text-right">engagement</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.draftId} className="border-t align-middle">
                    <td className="px-3 py-2.5 font-display text-lg italic">{r.rank}</td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-2"><span className="truncate">{r.label}</span><Chip className="h-5 px-1.5 text-[0.65rem]">{r.platform}</Chip></div>
                      <div className="mt-1.5 h-1 rounded-full bg-muted" aria-hidden="true">
                        <div className="h-1 rounded-full bg-primary shadow-[0_0_8px_var(--primary)]" style={{ width: `${(r.value / max) * 100}%` }} />
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">{fmt(r.value)}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">{r.perHour === null ? '–' : fmt(r.perHour)}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">{r.engagementRate === null ? '–' : `${(r.engagementRate * 100).toFixed(1)}%`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data.findings.length > 0 && (
          <div className="space-y-2">
            <h4 className="text-[0.7rem] font-medium tracking-[0.14em] text-muted-foreground uppercase">What the spirits say</h4>
            <ul className="space-y-2 text-sm">
              {data.findings.map((f, i) => (
                <li key={i} className="flex items-start gap-2.5">
                  <Chip tone={f.support === 'supported' ? 'ecto' : 'spectre'} className="mt-px">{f.support === 'supported' ? 'supported' : 'speculation'}</Chip>
                  <span>{f.text}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {data.recommendations.length > 0 && (
          <div className="space-y-2">
            <h4 className="text-[0.7rem] font-medium tracking-[0.14em] text-muted-foreground uppercase">For the next batch</h4>
            <ul className="grid gap-2 sm:grid-cols-2">
              {data.recommendations.map((r, i) => (
                <li key={i} className="rounded-xl border bg-background/40 p-3 text-sm">
                  <p className="flex items-center gap-1.5 font-medium"><Lightbulb className="size-4 text-candle" aria-hidden="true" />{r.text}</p>
                  {r.reason && <p className="mt-1 text-muted-foreground">{r.reason}</p>}
                </li>
              ))}
            </ul>
          </div>
        )}
        {data.caveats.length > 0 && <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">{data.caveats.map((c, i) => <li key={i}>{c}</li>)}</ul>}
      </div>
    </CardFrame>
  );
}
