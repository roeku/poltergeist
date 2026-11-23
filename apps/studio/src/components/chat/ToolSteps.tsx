'use client';
import { CircleAlert, CircleCheck, LoaderCircle } from 'lucide-react';
import { useState } from 'react';
import { CodeBlock, CodeBlockContent } from '@/components/ui/code-block';
import { Trace, TraceCollapsible, TraceCollapsibleContent, TraceCollapsibleTrigger, TraceDescription, TraceIcon, TraceLine, TraceTitle } from '@/components/ui/trace';
import type { PoltergeistDataParts } from '@/lib/ui-types';
import { cn } from '@/lib/utils';
import { detailFor, labelFor } from './tool-labels';

type Progress = PoltergeistDataParts['toolProgress'];
export interface ToolPart {
  type: string;
  toolName: string;
  toolCallId: string;
  state: string;
  input?: unknown;
  output?: unknown;
  errorText?: string;
}
export interface ReasoningPart {
  type: 'reasoning';
  text: string;
  state?: string;
}
export type StepPart = ToolPart | ReasoningPart;
const isReasoning = (s: StepPart): s is ReasoningPart => s.type === 'reasoning';

type Phase = 'running' | 'ok' | 'failed' | 'stopped';
export function phaseOf(p: ToolPart, live: boolean): { phase: Phase; code?: string; message?: string } {
  if (p.state === 'output-error') return { phase: 'failed', message: p.errorText };
  if (p.state === 'output-available') {
    const o = p.output as { type?: string; error?: { code?: string; message?: string } } | undefined;
    return o?.type === 'error' ? { phase: 'failed', code: o.error?.code, message: o.error?.message } : { phase: 'ok' };
  }
  return { phase: live ? 'running' : 'stopped' };
}

function pretty(v: unknown, max = 6000): string {
  let s: string;
  try {
    s = JSON.stringify(v, null, 2) ?? '';
  } catch {
    s = String(v);
  }
  return s.length > max ? `${s.slice(0, max)}\n… ${s.length - max} more characters` : s;
}

function percent(p?: Progress): number | undefined {
  if (!p) return undefined;
  const v = p.total ? p.progress / p.total : p.progress <= 1 ? p.progress : undefined;
  return v === undefined ? undefined : Math.max(0, Math.min(100, Math.round(v * 100)));
}

function ToolStep({ part, progress, live }: { part: ToolPart; progress?: Progress; live: boolean }) {
  const { phase, code, message } = phaseOf(part, live);
  const label = labelFor(part.toolName);
  const Icon = label.icon;
  const detail = detailFor(part.toolName, part.input);
  const pct = phase === 'running' ? percent(progress) : undefined;
  const title = phase === 'running' ? label.running : phase === 'ok' ? label.done : phase === 'stopped' ? `${label.running} (stopped)` : `${label.running} failed`;
  return (
    <TraceCollapsible>
      <TraceCollapsibleTrigger aria-label={`${title}. Show details`}>
        <TraceLine status={phase === 'running' ? 'running' : phase === 'failed' ? 'error' : phase === 'stopped' ? 'pending' : undefined}>
          <TraceIcon>
            {phase === 'running' ? <LoaderCircle className="animate-spin text-primary" /> : phase === 'failed' ? <CircleAlert /> : phase === 'ok' ? <CircleCheck className="text-primary/80" /> : <Icon />}
          </TraceIcon>
          <TraceTitle>{title}</TraceTitle>
          {detail && <TraceDescription className="font-mono text-xs">{detail}</TraceDescription>}
          {pct !== undefined && <TraceDescription className="font-mono text-xs text-primary">{pct}%</TraceDescription>}
          {phase === 'running' && progress?.message && <TraceDescription className="hidden truncate text-xs sm:inline">{progress.message}</TraceDescription>}
          {phase === 'failed' && code && <TraceDescription className="font-mono text-xs text-destructive/80">{code}</TraceDescription>}
        </TraceLine>
      </TraceCollapsibleTrigger>
      {pct !== undefined && (
        <div className="mt-1.5 ml-6 h-1 w-56 max-w-[60%] overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`${label.running}: ${pct}%`}>
          <div className="h-full rounded-full bg-primary shadow-[0_0_10px_var(--primary)] transition-[width] duration-500" style={{ width: `${pct}%` }} />
        </div>
      )}
      <TraceCollapsibleContent className="space-y-2">
        {phase === 'failed' && message && <p className="text-sm text-destructive">{message}</p>}
        <p className="font-mono text-[0.7rem] tracking-wide text-muted-foreground/80 uppercase">{part.toolName} · input</p>
        <CodeBlock size="sm"><CodeBlockContent wrap className="max-h-48 text-xs">{pretty(part.input)}</CodeBlockContent></CodeBlock>
        {part.state === 'output-available' && (
          <>
            <p className="font-mono text-[0.7rem] tracking-wide text-muted-foreground/80 uppercase">result</p>
            <CodeBlock size="sm"><CodeBlockContent wrap className="max-h-64 text-xs">{pretty(part.output)}</CodeBlockContent></CodeBlock>
          </>
        )}
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
}

function ThoughtStep({ part }: { part: ReasoningPart }) {
  const running = part.state === 'streaming';
  const [open, setOpen] = useState<boolean>();
  if (!part.text.trim() && !running) return null;
  return (
    <TraceCollapsible open={open ?? running} onOpenChange={setOpen}>
      <TraceCollapsibleTrigger>
        <TraceLine status={running ? 'running' : undefined}>
          <TraceIcon>{running ? <LoaderCircle className="animate-spin" /> : <CircleCheck className="text-muted-foreground" />}</TraceIcon>
          <TraceTitle>{running ? 'Thinking' : 'Thought it through'}</TraceTitle>
        </TraceLine>
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="text-sm whitespace-pre-wrap">{part.text}</TraceCollapsibleContent>
    </TraceCollapsible>
  );
}

/**
 * The steps the agent took in one stretch of a turn, as a timeline. Long finished runs fold into one line
 * so the cards and the answer stay in view.
 */
export function ToolSteps({ steps, progress, live }: { steps: StepPart[]; progress: Record<string, Progress>; live: boolean }) {
  const tools = steps.filter((s): s is ToolPart => !isReasoning(s));
  const running = tools.some((t) => phaseOf(t, live).phase === 'running');
  const failed = tools.filter((t) => phaseOf(t, live).phase === 'failed').length;
  const foldable = !running && steps.length > 3;
  const [open, setOpen] = useState(false);
  const body = (
    <Trace className={cn('pl-0.5')}>
      {steps.map((s, i) =>
        isReasoning(s) ? <ThoughtStep key={`r${i}`} part={s} /> : <ToolStep key={s.toolCallId} part={s} progress={progress[s.toolCallId]} live={live} />,
      )}
    </Trace>
  );
  if (!foldable) return body;
  return (
    <TraceCollapsible open={open} onOpenChange={setOpen}>
      <TraceCollapsibleTrigger>
        <TraceLine status={failed ? 'error' : undefined}>
          <TraceIcon><CircleCheck className={failed ? '' : 'text-primary/80'} /></TraceIcon>
          <TraceTitle>{`Took ${tools.length} step${tools.length === 1 ? '' : 's'}`}{failed ? `, ${failed} failed` : ''}</TraceTitle>
        </TraceLine>
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="border-l-0 pl-0">{body}</TraceCollapsibleContent>
    </TraceCollapsible>
  );
}
