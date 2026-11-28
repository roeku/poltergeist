'use client';
import { useState } from 'react';
import { CornerDownLeft, ListChecks } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { PoltergeistDataParts } from '@/lib/ui-types';
import { useChatActions } from './ChatActions';
import { CardFrame } from './frame';
type Data = PoltergeistDataParts['choiceCard'];
/**
 * A question with buttons and a free-text "other". Clicking sends that text as the person's reply and locks the card.
 * It stays locked after a reload, because it is only open while it belongs to the newest message and nothing is running.
 * Anyone who cannot send (`readOnly`) sees the options as a list.
 */
export function ChoiceCard({ data, open }: { data: Data; open: boolean }) {
  const { send, busy, readOnly } = useChatActions();
  const [picked, setPicked] = useState<string | null>(null);
  const [other, setOther] = useState('');
  const active = open && !busy && !readOnly && picked === null;
  const choose = (text: string) => {
    const t = text.trim();
    if (!t || !active) return;
    setPicked(t);
    send(t);
  };
  return (
    <CardFrame label="Choices" title={data.question} icon={<ListChecks className="size-4" />} attention={active} anchor={`card-choices-${data.callId.replace(/[^\w-]/g, '')}`}>
      {readOnly ? (
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          {data.options.map((o) => <li key={o}>{o}</li>)}
        </ul>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Options">
            {data.options.map((o) => (
              <Button key={o} type="button" size="sm" variant={picked === o ? 'default' : 'outline'} disabled={!active} aria-pressed={picked === o} onClick={() => choose(o)}>
                {o}
              </Button>
            ))}
          </div>
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); choose(other); }}>
            <Input value={other} onChange={(e) => setOther(e.target.value)} disabled={!active} maxLength={500} placeholder="Something else…" aria-label="Another answer" />
            <Button type="submit" size="sm" variant="secondary" disabled={!active || !other.trim()} className="gap-1.5"><CornerDownLeft /> Send</Button>
          </form>
        </div>
      )}
    </CardFrame>
  );
}
