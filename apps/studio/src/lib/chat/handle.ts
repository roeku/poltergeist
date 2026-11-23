import { redactString } from '@poltergeist/shared/redact';
import type { Db } from '@poltergeist/shared/db';
import {
  convertToModelMessages,
  createUIMessageStream,
  createUIMessageStreamResponse,
  isStepCount,
  streamText,
  toUIMessageStream,
  validateUIMessages,
} from 'ai';
import * as z from 'zod/v4';
import { categorizeProviderError, LlmNotReady, type LlmService } from '../agent/llm.ts';

type ResolvedModel = Awaited<ReturnType<LlmService['resolve']>>;
import { buildSystemPrompt } from '../agent/prompt.ts';
import { buildAgentTools } from '../agent/tools.ts';
import { cardsFor } from '../agent/cards.ts';
import { outputDir } from '../paths.ts';
import type { McpRouter } from '../router/router.ts';
import { guardRequest } from '../security/guard.ts';
import type { RateLimiter } from '../security/rate-limit.ts';
import { chatExists, createChat, isValidChatId, loadMessages, saveMessages } from '../store/chats.ts';
import { dataSchemas, type PoltergeistUIMessage } from '../ui-types.ts';
import { isNamed } from '../errors.ts';

export interface ChatDeps {
  router: Pick<McpRouter, 'status' | 'agentToolDefs' | 'call' | 'ensureFresh'>;
  db: Db;
  /** May answer synchronously (tests) or asynchronously (a user's settings in Postgres). */
  llm: { resolve(): ResolvedModel | Promise<ResolvedModel> };
  limiter: RateLimiter;
  demo: boolean;
  /** Chats with a turn in flight. Shared so two tabs cannot interleave one transcript. */
  busy: Map<string, number>;
  maxSteps?: number;
  /** Resolves when every server has had its first connection attempt. */
  ready?: Promise<void>;
}

const MAX_BODY_BYTES = 200_000;
const MAX_TEXT_CHARS = 20_000;
// onEnd releases the lock, including after Stop and client disconnects. This only covers a turn that never reports an end.
const BUSY_EXPIRY_MS = 35 * 60_000;

function fail(status: number, code: string, message: string): Response {
  return Response.json({ error: { code, message } }, { status, headers: { 'cache-control': 'no-store' } });
}

const bodySchema = z.object({ id: z.string(), message: z.unknown(), trigger: z.string().optional() });

/** Only plain user text may come from the browser. Tool results, data parts and assistant text are made on the server (Req 16.5). */
function checkUserMessage(m: unknown): { ok: true; message: PoltergeistUIMessage } | { ok: false; reason: string } {
  if (!m || typeof m !== 'object') return { ok: false, reason: 'message must be an object' };
  const msg = m as { id?: unknown; role?: unknown; parts?: unknown };
  if (msg.role !== 'user') return { ok: false, reason: 'only user messages can be sent' };
  if (typeof msg.id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(msg.id)) return { ok: false, reason: 'invalid message id' };
  if (!Array.isArray(msg.parts) || msg.parts.length === 0 || msg.parts.length > 5) return { ok: false, reason: 'a message needs one to five text parts' };
  let chars = 0;
  const parts: { type: 'text'; text: string }[] = [];
  for (const p of msg.parts) {
    if (!p || typeof p !== 'object' || (p as { type?: unknown }).type !== 'text' || typeof (p as { text?: unknown }).text !== 'string') return { ok: false, reason: 'only text parts are accepted' };
    chars += (p as { text: string }).text.length;
    parts.push({ type: 'text', text: (p as { text: string }).text });
  }
  if (chars === 0 || chars > MAX_TEXT_CHARS) return { ok: false, reason: `the message must be 1 to ${MAX_TEXT_CHARS} characters` };
  return { ok: true, message: { id: msg.id, role: 'user', parts } };
}

/** What the browser sees when a turn fails. Categorised and redacted; the UI maps `category` to a prompt. */
/**
 * Earlier turns are replayed to the model without their reasoning. Anthropic signs each thinking block against the exact prompt and tool
 * list it was produced with and rejects it (HTTP 400) once either has changed, for example after an update of this app. Nothing the
 * model needs is lost: it still sees its earlier text, tool calls and results. The stored chat keeps the reasoning.
 */
export function withoutReasoning(messages: PoltergeistUIMessage[]): PoltergeistUIMessage[] {
  return messages.map((m) => (m.role === 'assistant' && m.parts.some((p) => p.type === 'reasoning') ? { ...m, parts: m.parts.filter((p) => p.type !== 'reasoning') } : m));
}
export function describeStreamError(e: unknown): string {
  const c = categorizeProviderError(e);
  return JSON.stringify({ code: 'LLM_ERROR', category: c.category, message: redactString(c.message) });
}

export async function handleChat(req: Request, deps: ChatDeps): Promise<Response> {
  const blocked = guardRequest(req, { mutating: true });
  if (blocked) return blocked;
  const wait = deps.limiter.check('chat');
  if (wait > 0) return fail(429, 'RATE_LIMITED', `Too many messages. Try again in ${wait} seconds.`);

  const len = Number(req.headers.get('content-length') ?? '0');
  if (len > MAX_BODY_BYTES) return fail(413, 'TOO_LARGE', 'That message is too large.');
  let raw: unknown;
  try {
    const text = await req.text();
    if (text.length > MAX_BODY_BYTES) return fail(413, 'TOO_LARGE', 'That message is too large.');
    raw = JSON.parse(text);
  } catch {
    return fail(400, 'BAD_REQUEST', 'The request body is not valid JSON.');
  }
  const body = bodySchema.safeParse(raw);
  if (!body.success || !isValidChatId(body.data.id)) return fail(400, 'BAD_REQUEST', 'A valid chat id is required.');
  const chatId = body.data.id;
  const checked = checkUserMessage(body.data.message);
  if (!checked.ok) return fail(400, 'BAD_REQUEST', checked.reason);

  let llm: ResolvedModel;
  try {
    llm = await deps.llm.resolve();
  } catch (e) {
    if (isNamed(e, 'LlmNotReady')) return fail(409, (e as unknown as LlmNotReady).code, e.message);
    return fail(500, 'LLM_ERROR', 'The language model settings could not be read.');
  }

  const started = deps.busy.get(chatId);
  if (started && Date.now() - started < BUSY_EXPIRY_MS) return fail(409, 'CHAT_BUSY', 'This chat is still answering. Wait for it to finish or press Stop.');
  deps.busy.set(chatId, Date.now());
  const release = () => void deps.busy.delete(chatId);

  try {
    createChat(deps.db, chatId);
    let history = loadMessages(deps.db, chatId);
    // Resending a message id means "try again": drop that message and everything after it, then answer it fresh.
    const again = history.findIndex((m) => m.id === checked.message.id);
    if (again >= 0) history = history.slice(0, again);
    const all = [...history, checked.message];
    let messages: PoltergeistUIMessage[];
    try {
      messages = await validateUIMessages<PoltergeistUIMessage>({ messages: all, dataSchemas });
    } catch {
      release();
      return fail(400, 'BAD_REQUEST', 'The saved conversation could not be read. Start a new chat.');
    }
    saveMessages(deps.db, chatId, messages); // the user's message survives even if the turn dies

    await deps.ready;
    await deps.router.ensureFresh();
    const status = deps.router.status();
    const system = buildSystemPrompt({ servers: status, demo: deps.demo });

    const stream = createUIMessageStream<PoltergeistUIMessage>({
      originalMessages: messages,
      onError: describeStreamError,
      execute: async ({ writer }) => {
        for (const s of status.filter((x) => x.audience === 'agent' && x.state !== 'up')) {
          writer.write({ type: 'data-serverStatus', id: `srv-${s.id}`, data: { server: s.id, state: s.state, attempt: s.attempt, message: s.lastError } });
        }
        const seenHooks: { startS: number; endS: number; score: number }[] = [];
        const knownHooks = () => [
          ...seenHooks,
          ...messages.flatMap((m) => m.parts.flatMap((p) => (p.type === 'data-hookCard' ? p.data.hooks.map((h) => ({ startS: h.startS, endS: h.endS, score: h.score })) : []))),
        ];
        const tools = buildAgentTools(deps.router, {
          onResult: async (tool, input, output, signal) => {
            for (const c of await cardsFor(tool, input, output, { router: deps.router, outputDir: outputDir(), knownHooks, signal })) {
              if (c.type === 'data-hookCard') for (const h of c.data.hooks) seenHooks.push({ startS: h.startS, endS: h.endS, score: h.score });
              writer.write(c as never);
            }
          },
          onProgress: (toolCallId, tool, p) =>
            writer.write({ type: 'data-toolProgress', id: toolCallId, transient: true, data: { tool, progress: p.progress, total: p.total, message: p.message } }),
        });
        const result = streamText({
          model: llm.model,
          system,
          messages: await convertToModelMessages(withoutReasoning(messages), { ignoreIncompleteToolCalls: true, tools }), // tools too: some trim what the model sees of their results
          tools,
          stopWhen: isStepCount(deps.maxSteps ?? 20),
          abortSignal: req.signal,
          maxRetries: 2,
          timeout: { totalMs: 30 * 60_000, chunkMs: 10 * 60_000 },
        });
        writer.merge(toUIMessageStream<typeof tools, PoltergeistUIMessage>({ stream: result.stream, sendStart: false, onError: describeStreamError }));
      },
      onEnd: ({ messages: finished }) => {
        try {
          saveMessages(deps.db, chatId, finished);
        } finally {
          release();
        }
      },
    });
    return createUIMessageStreamResponse({ stream });
  } catch (e) {
    release();
    return fail(500, 'INTERNAL_ERROR', redactString(e instanceof Error ? e.message : 'Unexpected error').slice(0, 200));
  }
}

export { chatExists };
