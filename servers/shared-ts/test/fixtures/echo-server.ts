import '../../src/stdio-guard.ts';
import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import * as z from 'zod/v4';
import { defineTool, ToolError } from '../../src/index.ts';

serveStdio(() => {
  const server = new McpServer({ name: 'echo', version: '0.0.0' });

  defineTool(
    server,
    'echo',
    {
      description: 'Echo a message and log noisily',
      input: z.object({ message: z.string().min(1), repeat: z.number().int().min(1).max(5).default(1) }).strict(),
      output: z.object({ type: z.literal('echo'), text: z.string() }),
    },
    async ({ message, repeat }) => {
      console.log('debug noise that must go to stderr');
      return { type: 'echo' as const, text: message.repeat(repeat) };
    },
  );

  defineTool(
    server,
    'fail',
    {
      description: 'Throws',
      input: z.object({ kind: z.enum(['domain', 'crash']) }).strict(),
      output: z.object({ type: z.literal('never') }),
    },
    async ({ kind }) => {
      if (kind === 'domain') throw new ToolError('FILE_NOT_FOUND', 'no such file', { path: '/x' });
      throw new Error('secret stack sk-abcdefghijklmnop1234');
    },
  );

  defineTool(
    server,
    'slow',
    {
      description: 'Reports progress',
      input: z.object({ steps: z.number().int().min(1).max(5) }).strict(),
      output: z.object({ type: z.literal('slow'), done: z.number() }),
    },
    async ({ steps }, ctx) => {
      for (let i = 1; i <= steps; i++) {
        await ctx.progress(i, steps, `step ${i}`);
        // Back-to-back notifications can be dropped client-side once the result lands; real tools are slower.
        await new Promise((r) => setTimeout(r, 30));
      }
      return { type: 'slow' as const, done: steps };
    },
  );
  return server;
});
