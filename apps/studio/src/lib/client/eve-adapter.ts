'use client';

/**
 * Turns eve's messages into the message shape the Studio's steps and cards already render (design 14.5).
 *
 * - Server tools arrive as `media__inspect_video` and so on; the prefix is dropped so step labels and cards match.
 * - eve's own catalog and task-control calls are hidden.
 * - A running job tool's yielded `{ pct, stage }` becomes the step's live progress.
 * - Cards for finished calls come from /api/cards (built on the server from the tool's real output), placed right
 *   after the call they belong to.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CardPart } from '@/lib/agent/cards';
import { choicesFrom } from '@/lib/agent/choices';
import type { PoltergeistDataParts, PoltergeistUIMessage } from '@/lib/ui-types';

type Progress = PoltergeistDataParts['toolProgress'];

export interface EveToolPart {
  type: 'tool';
  callId: string;
  name: string;
  kind?: string;
  state: string;
  input?: unknown;
  output?: unknown;
  error?: unknown;
}

export interface EveMessageLike {
  id: string;
  role: string;
  parts: ({ type: string; text?: string; id?: string } | EveToolPart)[];
}

const SERVER_PREFIX = /^(media|social|analytics)__/;

export const bareName = (name: string): string => name.replace(SERVER_PREFIX, '');

export function isVisibleTool(p: EveToolPart): boolean {
  return p.kind !== 'control' && !p.name.startsWith('eve__');
}

const isTool = (p: EveMessageLike['parts'][number]): p is EveToolPart => p.type === 'tool' && 'callId' in p;

function errorText(e: unknown): string | undefined {
  if (!e) return undefined;
  if (typeof e === 'string') return e;
  if (typeof e === 'object' && e && 'message' in e && typeof (e as { message: unknown }).message === 'string') return (e as { message: string }).message;
  return 'The step failed.';
}

/** eve call states mapped onto the AI SDK states the step list understands. */
function toolState(state: string): { state: string; done: boolean } {
  if (state === 'completed') return { state: 'output-available', done: true };
  if (state === 'failed' || state === 'rejected') return { state: 'output-error', done: true };
  return { state: 'input-available', done: false }; // streaming, requested, approval, running, blocked, cancelled
}

/** A job tool's progress snapshot while it runs (agent/lib/job-workflow.ts yields it). */
export function jobProgress(p: EveToolPart): Progress | null {
  const o = p.output as { pct?: unknown; stage?: unknown; job_id?: unknown } | undefined;
  if (p.state === 'completed' || !o || typeof o.pct !== 'number' || !('job_id' in o)) return null; // job_id is null while waiting for room in the queue
  return { tool: bareName(p.name), progress: o.pct, total: 1, message: typeof o.stage === 'string' ? o.stage : undefined };
}

export function adaptMessages(messages: EveMessageLike[], cards: Map<string, CardPart[]>): { messages: PoltergeistUIMessage[]; progress: Record<string, Progress> } {
  const progress: Record<string, Progress> = {};
  const out = messages.map((m): PoltergeistUIMessage => {
    const parts: PoltergeistUIMessage['parts'] = [];
    for (const p of m.parts) {
      if (p.type === 'text' && typeof p.text === 'string') parts.push({ type: 'text', text: p.text });
      else if (p.type === 'reasoning' && typeof p.text === 'string') parts.push({ type: 'reasoning', text: p.text, state: 'done' });
      else if (isTool(p) && bareName(p.name) === 'offer_choices') {
        // Buttons come from the call's own input, the moment it is known; there is no step to show for it.
        const c = choicesFrom(p.input);
        if (c) parts.push({ type: 'data-choiceCard', id: `choices-${p.callId}`, data: { callId: p.callId, ...c } } as unknown as PoltergeistUIMessage['parts'][number]);
      } else if (isTool(p) && isVisibleTool(p)) {
        const { state, done } = toolState(p.state);
        const live = jobProgress(p);
        if (live) progress[p.callId] = live;
        parts.push({
          type: 'dynamic-tool',
          toolName: bareName(p.name),
          toolCallId: p.callId,
          state,
          input: p.input,
          ...(done && state === 'output-available' ? { output: p.output } : {}),
          ...(state === 'output-error' ? { errorText: errorText(p.error) } : {}),
        } as unknown as PoltergeistUIMessage['parts'][number]);
        for (const c of cards.get(p.callId) ?? []) parts.push(c as unknown as PoltergeistUIMessage['parts'][number]);
      }
    }
    return { id: m.id, role: m.role === 'user' ? 'user' : 'assistant', parts } as PoltergeistUIMessage;
  });
  return { messages: out, progress };
}

/** The read-only tools that put a page-like card in the chat. */
export const SHOW_TOOLS = ['show_review_queue', 'show_schedule', 'show_connections', 'show_channel', 'list_channels', 'show_library', 'show_formats', 'prepare_invitation'] as const;
const CARD_TOOLS = new Set(['propose_hooks', 'render_clip', 'render_lofi', 'render_explainer', 'create_story_scene', 'render_clip_spec', 'open_clip_editor', 'create_draft', 'update_draft', 'get_draft', 'list_drafts', 'publish_draft', 'save_seance', ...SHOW_TOOLS]);

/** Fetches cards once per finished call that can have them. Hook ranges seen so far go along, to score rendered clips. */
export function useCards(messages: EveMessageLike[]): Map<string, CardPart[]> {
  const [cards, setCards] = useState<Map<string, CardPart[]>>(() => new Map());
  const asked = useRef(new Set<string>());
  const finished = useMemo(
    () => messages.flatMap((m) => m.parts.filter(isTool).filter((p) => p.state === 'completed' && CARD_TOOLS.has(bareName(p.name)))),
    [messages],
  );
  useEffect(() => {
    const knownHooks = [...cards.values()].flat().flatMap((c) => (c.type === 'data-hookCard' ? c.data.hooks.map((h) => ({ startS: h.startS, endS: h.endS, score: h.score })) : []));
    for (const p of finished) {
      if (asked.current.has(p.callId)) continue;
      asked.current.add(p.callId);
      void fetch('/api/cards', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-poltergeist': '1' },
        body: JSON.stringify({ tool: bareName(p.name), input: p.input ?? null, output: p.output ?? null, knownHooks: knownHooks.slice(0, 50) }),
      })
        .then((r) => (r.ok ? (r.json() as Promise<{ cards: CardPart[] }>) : { cards: [] }))
        .then(({ cards: got }) => {
          if (got.length) setCards((prev) => new Map(prev).set(p.callId, got));
        })
        .catch(() => asked.current.delete(p.callId)); // try again on the next render
    }
  }, [finished, cards]);
  return cards;
}

/**
 * Whether a failed send means the saved session can no longer take messages: it ended, expired or was stranded by an
 * eve upgrade, or (local development) it belonged to an earlier `npm run dev` process, which eve answers with a bare 500.
 * Auth, rate-limit and other 4xx failures are not: they are shown as they are.
 */
export function sessionGone(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { name?: string; code?: string; status?: number; retryable?: boolean };
  if (e.code === 'session_not_active' && e.retryable !== true) return true;
  if (e.code === 'session_stranded' || e.code === 'session_expired') return true;
  return e.name === 'ClientError' && e.code === 'http_error' && typeof e.status === 'number' && e.status >= 500;
}
