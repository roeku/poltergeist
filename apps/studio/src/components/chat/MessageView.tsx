'use client';
import { TriangleAlert } from 'lucide-react';
import { Ghost } from '@/components/brand/Ghost';
import { Bubble, BubbleContent } from '@/components/ui/bubble';
import { Message, MessageContent } from '@/components/ui/message';
import { Markdown } from '@/lib/client/markdown';
import type { PoltergeistDataParts, PoltergeistUIMessage } from '@/lib/ui-types';
import { ClipCard } from '../cards/ClipCard';
import { ExplainerCard } from '../cards/ExplainerCard';
import { ClipEditorCard } from '../cards/ClipEditorCard';
import { DraftCard } from '../cards/DraftCard';
import { ChoiceCard } from '../cards/ChoiceCard';
import { HookCard } from '../cards/HookCard';
import { PostCard } from '../cards/PostCard';
import { SeanceCard } from '../cards/SeanceCard';
import { ShowCard } from '../cards/ShowCard';
import { ToolSteps, type StepPart, type ToolPart } from './ToolSteps';

type Progress = PoltergeistDataParts['toolProgress'];
type Part = PoltergeistUIMessage['parts'][number];
type Block =
  | { kind: 'steps'; key: string; steps: StepPart[] }
  | { kind: 'text'; key: string; text: string }
  | { kind: 'part'; key: string; part: Part };

const isTool = (p: Part): boolean => p.type === 'dynamic-tool' || p.type.startsWith('tool-');

/** Splits a turn into runs of steps, the answer's text, and cards, in the order they happened. */
export function blocksOf(message: PoltergeistUIMessage): Block[] {
  const out: Block[] = [];
  let steps: StepPart[] = [];
  const flush = () => {
    if (steps.length) out.push({ kind: 'steps', key: `s${out.length}`, steps });
    steps = [];
  };
  message.parts.forEach((p, i) => {
    if (isTool(p)) {
      const t = p as unknown as ToolPart;
      steps.push({ ...t, toolName: t.toolName ?? p.type.slice('tool-'.length) });
    } else if (p.type === 'reasoning') {
      steps.push({ type: 'reasoning', text: p.text, state: p.state });
    } else if (p.type === 'text') {
      if (!p.text.trim()) return;
      flush();
      out.push({ kind: 'text', key: `t${i}`, text: p.text });
    } else if (p.type.startsWith('data-') && p.type !== 'data-toolProgress') {
      flush();
      out.push({ kind: 'part', key: ('id' in p && p.id) || `p${i}`, part: p });
    }
  });
  flush();
  return out;
}

function ServerNotice({ data }: { data: PoltergeistDataParts['serverStatus'] }) {
  const word = data.state === 'reconnecting' ? `reconnecting (attempt ${data.attempt ?? '?'})` : data.state === 'failed' ? 'not running' : data.state;
  return (
    <p className="flex items-start gap-2 rounded-xl border border-candle/40 bg-candle/8 px-3.5 py-2.5 text-sm text-candle" role="status">
      <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span>The <strong className="font-semibold">{data.server}</strong> server is {word}. Its tools are not available in this answer.</span>
    </p>
  );
}

function DataPart({ part, open }: { part: Part; open: boolean }) {
  switch (part.type) {
    case 'data-choiceCard':
      return <ChoiceCard data={part.data} open={open} />;
    case 'data-hookCard':
      return <HookCard data={part.data} />;
    case 'data-clipCard':
      return <ClipCard data={part.data} />;
    case 'data-explainerCard':
      return <ExplainerCard data={part.data} />;
    case 'data-clipEditor':
      return <ClipEditorCard data={part.data} />;
    case 'data-draftCard':
      return <DraftCard data={part.data} />;
    case 'data-postCard':
      return <PostCard data={part.data} />;
    case 'data-seanceCard':
      return <SeanceCard data={part.data} />;
    case 'data-showCard':
      return <ShowCard data={part.data} />;
    case 'data-serverStatus':
      return <ServerNotice data={part.data} />;
    default:
      return null;
  }
}

/** `open` is true only for the newest message while nothing is running, which is when a choice can still be answered. */
export function MessageView({ message, progress, live, open = false }: { message: PoltergeistUIMessage; progress: Record<string, Progress>; live: boolean; open?: boolean }) {
  if (message.role === 'user') {
    const text = message.parts.map((p) => (p.type === 'text' ? p.text : '')).join('');
    return (
      <Message align="end">
        <MessageContent>
          <span className="sr-only">You said:</span>
          <Bubble align="end" variant="muted" className="max-w-[85%]">
            <BubbleContent className="rounded-2xl rounded-br-md border border-white/5 bg-secondary/80 px-4 py-2.5 text-[0.95rem] whitespace-pre-wrap">{text}</BubbleContent>
          </Bubble>
        </MessageContent>
      </Message>
    );
  }
  const blocks = blocksOf(message);
  if (blocks.length === 0) return null;
  return (
    <Message>
      <div className="hidden pt-0.5 sm:block" aria-hidden="true">
        <div className="grid size-8 place-items-center rounded-full bg-primary/8 ring-1 ring-primary/20"><Ghost className="size-5" /></div>
      </div>
      <MessageContent className="gap-4 text-[0.95rem] leading-relaxed">
        <span className="sr-only">Poltergeist said:</span>
        {blocks.map((b) =>
          b.kind === 'steps' ? (
            <ToolSteps key={b.key} steps={b.steps} progress={progress} live={live} />
          ) : b.kind === 'text' ? (
            <div key={b.key} className="text-foreground/95"><Markdown text={b.text} /></div>
          ) : (
            <DataPart key={b.key} part={b.part} open={open} />
          ),
        )}
      </MessageContent>
    </Message>
  );
}
