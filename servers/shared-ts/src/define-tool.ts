import type { McpServer, ServerContext } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { ToolError, errorEnvelope, type StructuredError } from './errors.ts';
import { log } from './logger.ts';
import { redact } from './redact.ts';

const INVALID = Symbol.for('poltergeist.invalid');

interface Issue {
  path?: ReadonlyArray<PropertyKey | { key: PropertyKey }>;
  message: string;
}

/** Wraps a Zod object schema so validation never throws; the handler reports INVALID_INPUT instead. */
function guarded<S extends z.ZodObject>(schema: S): S {
  const std = (schema as unknown as { '~standard': { validate: (v: unknown) => unknown } })['~standard'];
  const wrapped = {
    ...std,
    validate: async (value: unknown) => {
      const r = (await std.validate(value)) as { issues?: Issue[]; value?: unknown };
      if (!r.issues) return r;
      const fields = r.issues.map((i) => ({
        field:
          (i.path ?? [])
            .map((p) => String(typeof p === 'object' && p !== null ? (p as { key: PropertyKey }).key : p))
            .join('.') || '(root)',
        reason: i.message,
      }));
      return { value: { [INVALID]: fields } };
    },
  };
  // Keep the Zod object so JSON Schema generation and handler types are unchanged; only `validate` differs.
  return Object.create(schema, { '~standard': { value: wrapped, enumerable: true } }) as S;
}

function errResult(error: StructuredError) {
  const safe = redact(error);
  const envelope = errorEnvelope(safe);
  return {
    isError: true as const,
    content: [{ type: 'text' as const, text: JSON.stringify(envelope) }],
    structuredContent: envelope as unknown as Record<string, unknown>,
  };
}

export interface ToolContext {
  /** Aborts when the client cancels the request. */
  signal: AbortSignal;
  /** Send a progress notification if the client asked for progress. Progress must increase. */
  progress(done: number, total?: number, message?: string): Promise<void>;
}

export interface ToolConfig<I extends z.ZodObject, O extends z.ZodType> {
  description: string;
  input: I;
  output: O;
  annotations?: Record<string, unknown>;
}

function makeContext(ctx: ServerContext): ToolContext {
  const token = (ctx.mcpReq._meta as { progressToken?: string | number } | undefined)?.progressToken;
  let last = -1;
  return {
    signal: ctx.mcpReq.signal,
    async progress(done, total, message) {
      if (token === undefined || done <= last) return;
      last = done;
      await ctx.mcpReq.notify({
        method: 'notifications/progress',
        params: { progressToken: token, progress: done, ...(total !== undefined ? { total } : {}), ...(message ? { message } : {}) },
      } as never);
    },
  };
}

export function defineTool<I extends z.ZodObject, O extends z.ZodType>(
  server: McpServer,
  name: string,
  cfg: ToolConfig<I, O>,
  run: (args: z.infer<I>, ctx: ToolContext) => Promise<z.infer<O>>,
): void {
  server.registerTool(
    name,
    {
      description: cfg.description,
      inputSchema: guarded(cfg.input),
      outputSchema: cfg.output as never,
      annotations: cfg.annotations as never,
    },
    (async (args: unknown, ctx: ServerContext) => {
      const started = Date.now();
      const invalid = (args as Record<symbol, unknown> | undefined)?.[INVALID];
      if (invalid) {
        log('warn', 'invalid input', { tool: name });
        return errResult({ code: 'INVALID_INPUT', message: 'Invalid tool input', details: { fields: invalid } });
      }
      try {
        const out = await run(args as z.infer<I>, makeContext(ctx));
        log('info', 'tool ok', { tool: name, ms: Date.now() - started });
        return { content: [{ type: 'text' as const, text: JSON.stringify(out) }], structuredContent: out as Record<string, unknown> };
      } catch (e) {
        if (e instanceof ToolError) {
          log('warn', 'tool error', { tool: name, code: e.code, ms: Date.now() - started });
          return errResult({ code: e.code, message: e.message, details: e.details });
        }
        if (ctx.mcpReq.signal.aborted) return errResult({ code: 'CANCELLED', message: 'Request cancelled' });
        log('error', `tool crashed: ${(e as Error)?.stack ?? String(e)}`, { tool: name });
        return errResult({ code: 'INTERNAL_ERROR', message: 'Unexpected error' });
      }
    }) as never,
  );
}
