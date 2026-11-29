import { redact, redactString } from '@poltergeist/shared/redact';
import type { ErrorCode } from '@poltergeist/shared/errors';

export interface RouterError {
  code: ErrorCode | string;
  message: string;
  details?: unknown;
  server?: string;
}

export type ToolOutcome = { ok: true; data: Record<string, unknown> } | { ok: false; error: RouterError };

interface CallToolResultLike {
  isError?: boolean;
  structuredContent?: unknown;
  content?: { type: string; text?: string }[];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function firstJsonText(content: CallToolResultLike['content']): Record<string, unknown> | undefined {
  for (const c of content ?? []) {
    if (c.type !== 'text' || !c.text) continue;
    try {
      const v = JSON.parse(c.text);
      if (isObj(v)) return v;
    } catch {
      // plain text, not JSON
    }
  }
  return undefined;
}

/**
 * Turns an MCP CallToolResult into either the server's structured data or a Structured_Error. Never throws.
 * Results are redacted by default. `exact` keeps a successful result as the server sent it, for the few Studio-route
 * results whose values must arrive unchanged (see EXACT_RESULT_TOOLS in hosted/mcp.ts). Errors are always redacted.
 */
export function normalizeResult(res: CallToolResultLike, server: string, opts: { exact?: boolean } = {}): ToolOutcome {
  const structured = isObj(res.structuredContent) ? res.structuredContent : firstJsonText(res.content);
  if (res.isError) {
    const err = structured && isObj(structured.error) ? structured.error : undefined;
    if (err && typeof err.code === 'string') {
      return { ok: false, error: redact({ code: err.code, message: String(err.message ?? 'Tool failed'), details: err.details, server }) };
    }
    const text = (res.content ?? []).find((c) => c.type === 'text')?.text ?? 'Tool failed';
    return { ok: false, error: { code: 'INTERNAL_ERROR', message: redactString(text).slice(0, 500), server } };
  }
  if (structured) return { ok: true, data: opts.exact ? structured : redact(structured) };
  const text = (res.content ?? []).find((c) => c.type === 'text')?.text;
  return { ok: true, data: { type: 'text', text: redactString(text ?? '') } };
}

/** Maps a thrown client error (timeout, closed connection, abort) to a Structured_Error. */
export function classifyThrown(e: unknown, server: string, tool: string, signal?: AbortSignal): RouterError {
  const code = isObj(e) && typeof e.code === 'string' ? e.code : '';
  const name = e instanceof Error ? e.name : '';
  if (signal?.aborted || name === 'AbortError') return { code: 'CANCELLED', message: 'The call was cancelled.', server };
  if (code === 'REQUEST_TIMEOUT' || /timed out/i.test(String((e as Error)?.message))) {
    return { code: 'TIMEOUT', message: `${tool} did not finish in time. Long jobs report progress, so this usually means the server stopped responding.`, server };
  }
  if (code === 'CONNECTION_CLOSED' || code === 'NOT_CONNECTED' || code === 'SEND_FAILED') {
    return { code: 'SERVER_UNAVAILABLE', message: `The ${server} server stopped while running ${tool}. It will be restarted automatically.`, server };
  }
  return { code: 'INTERNAL_ERROR', message: `${tool} failed unexpectedly.`, server };
}
