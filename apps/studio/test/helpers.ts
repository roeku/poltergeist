import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { openAndMigrate, type Db } from '@poltergeist/shared/db';
import { MIGRATIONS } from '../src/lib/store/migrations.ts';
import { SettingsStore } from '../src/lib/store/settings.ts';

export const SECRET = randomBytes(32).toString('base64');

export function memDb(): Db {
  return openAndMigrate(':memory:', MIGRATIONS);
}

export function memStore(env: Record<string, string | undefined> = { POLTERGEIST_SECRET_KEY: SECRET }, db: Db = memDb()) {
  return { db, store: new SettingsStore(db, env), env };
}

export type Reply = { status: number; body: unknown };

/** A tiny OpenAI-compatible server (what Colibri, Ollama, LM Studio and vLLM expose). */
export class FakeOpenAI {
  server!: Server;
  base = '';
  requests: { url: string; headers: IncomingMessage['headers']; body: Record<string, unknown> }[] = [];
  /** Decide the reply for each /chat/completions request. Default: call the echo tool. */
  chat: (n: number, body: Record<string, unknown>) => Reply | Promise<Reply> = () => FakeOpenAI.toolCall('echo', { word: 'ping' });
  models = ['alpha', 'beta'];

  static toolCall(name: string, args: unknown, id = 'call_1'): Reply {
    return {
      status: 200,
      body: {
        id: 'cmpl', object: 'chat.completion', created: 1, model: 'm',
        choices: [{ index: 0, finish_reason: 'tool_calls', message: { role: 'assistant', content: null, tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      },
    };
  }

  static text(content: string): Reply {
    return { status: 200, body: { id: 'cmpl', object: 'chat.completion', created: 1, model: 'm', choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } } };
  }

  /** Re-cuts a non-streaming completion into the chunks a streaming client expects. */
  static toStream(c: { id: string; created: number; model: string; choices: { finish_reason: string; message: { content?: string | null; tool_calls?: { id: string; function: { name: string; arguments: string } }[] } }[] }) {
    const base = { id: c.id, object: 'chat.completion.chunk', created: c.created, model: c.model };
    const m = c.choices[0]!.message;
    const out: unknown[] = [{ ...base, choices: [{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }] }];
    for (const [i, t] of (m.tool_calls ?? []).entries()) {
      out.push({ ...base, choices: [{ index: 0, delta: { tool_calls: [{ index: i, id: t.id, type: 'function', function: { name: t.function.name, arguments: '' } }] }, finish_reason: null }] });
      out.push({ ...base, choices: [{ index: 0, delta: { tool_calls: [{ index: i, function: { arguments: t.function.arguments } }] }, finish_reason: null }] });
    }
    if (m.content) out.push({ ...base, choices: [{ index: 0, delta: { content: m.content }, finish_reason: null }] });
    out.push({ ...base, choices: [{ index: 0, delta: {}, finish_reason: c.choices[0]!.finish_reason }] });
    out.push({ ...base, choices: [], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
    return out;
  }

  async start(): Promise<this> {
    this.server = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const raw = Buffer.concat(chunks).toString();
      const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      this.requests.push({ url: req.url ?? '', headers: req.headers, body });
      let reply: Reply = { status: 404, body: { error: { message: 'not found' } } };
      if (req.url?.endsWith('/models')) reply = { status: 200, body: { data: this.models.map((id) => ({ id })) } };
      else if (req.url?.endsWith('/chat/completions')) reply = await this.chat(this.requests.filter((r) => r.url.endsWith('/chat/completions')).length, body);
      if (body.stream === true && reply.status === 200 && req.url?.endsWith('/chat/completions')) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        for (const chunk of FakeOpenAI.toStream(reply.body as never)) res.write(`data: ${JSON.stringify(chunk)}\n\n`);
        res.end('data: [DONE]\n\n');
        return;
      }
      res.writeHead(reply.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(reply.body));
    });
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r));
    this.base = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}/v1`;
    return this;
  }

  stop() {
    this.server.close();
  }
}

