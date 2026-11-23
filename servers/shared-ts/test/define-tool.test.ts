import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, rawStdoutLines, type Connected } from './spawn-server.ts';

const FIXTURE = new URL('./fixtures/echo-server.ts', import.meta.url).pathname;
let c: Connected;
beforeAll(async () => {
  c = await connect('node', [FIXTURE]);
});
afterAll(async () => {
  await c.close();
});

describe('defineTool over stdio', () => {
  it('lists tools with output schemas', async () => {
    const { tools } = await c.client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['echo', 'fail', 'slow']);
    expect(tools.every((t) => t.outputSchema)).toBe(true);
  });

  it('returns structured success with a type field', async () => {
    const r = await c.client.callTool({ name: 'echo', arguments: { message: 'ab', repeat: 2 } });
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toEqual({ type: 'echo', text: 'abab' });
  });

  it.each([
    ['missing field', {}],
    ['wrong type', { message: 5 }],
    ['out of range', { message: 'x', repeat: 99 }],
    ['unknown field', { message: 'x', extra: 1 }],
  ])('rejects invalid input: %s', async (_n, args) => {
    const r = await c.client.callTool({ name: 'echo', arguments: args });
    expect(r.isError).toBe(true);
    const sc = r.structuredContent as { type: string; error: { code: string; details: { fields: { field: string; reason: string }[] } } };
    expect(sc.type).toBe('error');
    expect(sc.error.code).toBe('INVALID_INPUT');
    expect(sc.error.details.fields.length).toBeGreaterThan(0);
  });

  it('maps ToolError to its code', async () => {
    const r = await c.client.callTool({ name: 'fail', arguments: { kind: 'domain' } });
    const sc = r.structuredContent as { error: { code: string; details: unknown } };
    expect(r.isError).toBe(true);
    expect(sc.error.code).toBe('FILE_NOT_FOUND');
    expect(sc.error.details).toEqual({ path: '/x' });
  });

  it('hides unexpected errors behind INTERNAL_ERROR and keeps the server alive', async () => {
    const r = await c.client.callTool({ name: 'fail', arguments: { kind: 'crash' } });
    const text = JSON.stringify(r);
    expect(r.isError).toBe(true);
    expect((r.structuredContent as { error: { code: string } }).error.code).toBe('INTERNAL_ERROR');
    expect(text).not.toContain('secret stack');
    expect(text).not.toContain('sk-abc');
    const again = await c.client.callTool({ name: 'echo', arguments: { message: 'ok' } });
    expect(again.isError).toBeFalsy();
  });

  it('sends increasing progress notifications', async () => {
    const seen: number[] = [];
    await c.client.callTool({ name: 'slow', arguments: { steps: 3 } }, { onprogress: (p) => seen.push(p.progress) });
    expect(seen).toEqual([1, 2, 3]);
  });

  it('writes only JSON-RPC to stdout even when a tool logs', async () => {
    const lines = await rawStdoutLines('node', [FIXTURE], [
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'echo', arguments: { message: 'x' } } },
    ]);
    expect(lines.length).toBeGreaterThanOrEqual(2);
    for (const l of lines) {
      const m = JSON.parse(l);
      expect(m.jsonrpc).toBe('2.0');
    }
  });
});
