import { APICallError } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LlmNotReady, LlmService, categorizeProviderError, disclosure, effectiveKey, publicView, verifyModel, type StoredLlm } from '../src/lib/agent/llm.ts';
import { withThinkingRecovery } from '../src/lib/agent/providers.ts';
import { SecretKeyMissing, SettingsStore } from '../src/lib/store/settings.ts';
import { FakeOpenAI, SECRET, memDb, memStore } from './helpers.ts';

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 1, text: 1, reasoning: undefined } };
const toolCallModel = (name = 'echo') =>
  new MockLanguageModelV4({
    doGenerate: async () => ({ content: [{ type: 'tool-call', toolCallId: 't1', toolName: name, input: JSON.stringify({ word: 'ping' }) }], finishReason: { unified: 'tool-calls', raw: undefined }, usage, warnings: [] }),
  });
const textModel = () => new MockLanguageModelV4({ doGenerate: async () => ({ content: [{ type: 'text', text: 'ping!' }], finishReason: { unified: 'stop', raw: undefined }, usage, warnings: [] }) });

const apiErr = (statusCode: number, responseBody = '', message = `HTTP ${statusCode}`) => new APICallError({ message, url: 'http://x', requestBodyValues: {}, statusCode, responseBody });

describe('settings store', () => {
  it('encrypts values, binds them to their key name, and never stores plaintext', () => {
    const { db, store } = memStore();
    store.set('llm', { apiKey: 'sk-ant-supersecret-123456' });
    const row = db.prepare('SELECT value_enc FROM settings').get() as { value_enc: Buffer };
    expect(row.value_enc.toString('latin1')).not.toContain('supersecret');
    expect(store.get('llm')).toEqual({ apiKey: 'sk-ant-supersecret-123456' });
    // a value copied under a different name does not decrypt
    db.prepare("INSERT INTO settings (key, value_enc, updated_at) VALUES ('other', ?, 0)").run(row.value_enc);
    expect(store.get('other')).toBeUndefined();
  });

  it('refuses to save anything without POLTERGEIST_SECRET_KEY instead of falling back to plaintext', () => {
    const { store } = memStore({});
    expect(() => store.set('llm', { apiKey: 'k' })).toThrow(SecretKeyMissing);
  });

  it('treats a value written under another key as not set', () => {
    const db = memDb();
    new SettingsStore(db, { POLTERGEIST_SECRET_KEY: SECRET }).set('llm', { a: 1 });
    expect(new SettingsStore(db, { POLTERGEIST_SECRET_KEY: Buffer.alloc(32, 7).toString('base64') }).get('llm')).toBeUndefined();
  });
});

describe('key precedence and the public view', () => {
  const stored: StoredLlm = { provider: 'anthropic', model: 'm', apiKey: 'stored-key-AAAA', verifiedAt: 'now', toolCallingOk: true };
  it('the environment key wins over the saved key', () => {
    expect(effectiveKey('anthropic', stored, { ANTHROPIC_API_KEY: 'env-key-ZZZZ' })).toEqual({ key: 'env-key-ZZZZ', source: 'env' });
    expect(effectiveKey('anthropic', stored, {})).toEqual({ key: 'stored-key-AAAA', source: 'stored' });
    expect(effectiveKey('openai', stored, {})).toEqual({ key: undefined, source: 'none' }); // a saved key is not reused for another provider
  });

  it('shows only the last four characters and never the key', () => {
    const v = publicView(stored, {});
    expect(v).toMatchObject({ keyLast4: 'AAAA', keySource: 'stored', ready: true, blockedReason: null });
    expect(JSON.stringify(v)).not.toContain('stored-key');
    expect(publicView(stored, { ANTHROPIC_API_KEY: 'env-key-ZZZZ' })).toMatchObject({ keyLast4: 'ZZZZ', keySource: 'env' });
  });

  it('reports why chat is blocked', () => {
    expect(publicView(undefined, {})).toMatchObject({ ready: false, blockedReason: 'LLM_NOT_CONFIGURED' });
    expect(publicView({ ...stored, apiKey: undefined }, {}).blockedReason).toBe('LLM_NOT_CONFIGURED');
    expect(publicView({ ...stored, verifiedAt: undefined }, {}).blockedReason).toBe('LLM_NOT_VERIFIED');
    expect(publicView({ ...stored, toolCallingOk: false }, {}).blockedReason).toBe('LLM_NO_TOOL_CALLING');
    expect(publicView({ provider: 'openai-compatible', model: 'm', verifiedAt: 'now', toolCallingOk: true }, {}).blockedReason).toBe('LLM_NOT_CONFIGURED'); // no base URL
    expect(publicView({ provider: 'openai-compatible', model: 'm', baseURL: 'http://127.0.0.1:8000/v1', verifiedAt: 'now', toolCallingOk: true }, {}).ready).toBe(true); // a local server needs no key
  });

  it('says where the transcript goes', () => {
    expect(disclosure('anthropic')).toMatch(/Anthropic.*api\.anthropic\.com/);
    expect(disclosure('openai-compatible', 'http://127.0.0.1:8000/v1')).toMatch(/runs on this machine/);
    expect(disclosure('openai-compatible', 'https://llm.example.com/v1')).toContain('llm.example.com');
    expect(disclosure(null)).toMatch(/Nothing is sent/);
  });
});

describe('categorizeProviderError', () => {
  it.each([
    [apiErr(401), 'auth'],
    [apiErr(403), 'auth'],
    [apiErr(402), 'quota'],
    [apiErr(429, '{"error":{"type":"insufficient_quota"}}'), 'quota'],
    [apiErr(429, 'Your credit balance is too low'), 'quota'],
    [apiErr(429, 'slow down'), 'rate_limit'],
    [apiErr(404), 'model_not_found'],
    [apiErr(400, 'this model does not support tools', 'tools are not supported'), 'tool_calling_unsupported'],
    [apiErr(400, 'bad json'), 'bad_request'],
    [apiErr(503), 'other'],
    [Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } }), 'unreachable'],
    [Object.assign(new Error('x'), { name: 'TimeoutError' }), 'timeout'],
    [new Error('who knows'), 'other'],
  ])('%#', (err, category) => {
    expect(categorizeProviderError(err).category).toBe(category);
  });

  it('a 400 about an invalid thinking block or tool history is a bad request with the provider reason, not "no tool support"', () => {
    const body = JSON.stringify({ error: { message: 'messages.3.content.0: Invalid `signature` in `thinking` block. tool_use ids were found without tool_result blocks' } });
    const c = categorizeProviderError(apiErr(400, body));
    expect(c.category).toBe('bad_request');
    expect(c.message).toContain('Invalid `signature`');
  });
  it('the provider reason in a bad request has secrets removed and a length limit', () => {
    const body = JSON.stringify({ error: { message: `bad key sk-ant-abcdefghijklmnop123456 ${'x'.repeat(1000)}` } });
    const m = categorizeProviderError(apiErr(400, body)).message;
    expect(m).not.toContain('abcdefghijklmnop');
    expect(m.length).toBeLessThan(400);
  });
  it('never echoes keys that a provider put in an error message', () => {
    const m = categorizeProviderError(new Error('Incorrect API key provided: sk-ant-abcdefghijklmnop123456')).message;
    expect(m).not.toContain('abcdefghijklmnop');
  });
});

describe('verifyModel', () => {
  it('accepts a model that calls the tool', async () => {
    expect(await verifyModel(toolCallModel(), 5000)).toMatchObject({ ok: true, toolCallingOk: true });
  });
  it('rejects a model that answers in text instead of calling the tool', async () => {
    expect(await verifyModel(textModel(), 5000)).toMatchObject({ ok: false, toolCallingOk: false, error: { category: 'tool_calling_unsupported' } });
  });
  it('reports a connection or key problem separately from missing tool support', async () => {
    const m = new MockLanguageModelV4({ doGenerate: async () => { throw apiErr(401); } });
    expect(await verifyModel(m, 5000)).toMatchObject({ ok: false, toolCallingOk: true, error: { category: 'auth' } });
  });
  it('does not retry (a bad key should fail fast)', async () => {
    let calls = 0;
    const m = new MockLanguageModelV4({ doGenerate: async () => { calls++; throw apiErr(500); } });
    await verifyModel(m, 5000);
    expect(calls).toBe(1);
  });
});

describe('LlmService with an OpenAI-compatible server (stand-in for a local model)', () => {
  const fake = new FakeOpenAI();
  beforeAll(async () => void (await fake.start()));
  afterAll(() => fake.stop());
  const mk = (env: Record<string, string | undefined> = { POLTERGEIST_SECRET_KEY: SECRET }) => {
    const { store } = memStore(env);
    return { svc: new LlmService(store, env, undefined, () => new Date('2026-11-22T12:00:00Z')), store };
  };

  it('saves, verifies against the server, and then resolves a model', async () => {
    fake.requests.length = 0;
    fake.chat = () => FakeOpenAI.toolCall('echo', { word: 'ping' });
    const { svc } = mk();
    await expect(svc.resolve()).rejects.toThrow(LlmNotReady);
    const r = await svc.saveAndVerify({ provider: 'openai-compatible', model: 'local-model', baseURL: fake.base });
    expect(r.verify).toMatchObject({ ok: true, toolCallingOk: true });
    expect(r.view).toMatchObject({ ready: true, verifiedAt: '2026-11-22T12:00:00.000Z', keySource: 'none', blockedReason: null });
    const sent = fake.requests.find((q) => q.url.endsWith('/chat/completions'))!;
    expect(sent.body.model).toBe('local-model');
    expect(sent.body.tools).toBeTruthy(); // the probe really offered a tool
    expect(sent.headers.authorization).toBeUndefined(); // no key, no header
    expect((await svc.resolve()).provider).toBe('openai-compatible');
  });

  it('sends the key as a bearer token when one is given and never returns it', async () => {
    fake.requests.length = 0;
    const { svc } = mk();
    const r = await svc.saveAndVerify({ provider: 'openai-compatible', model: 'm', baseURL: fake.base, apiKey: 'local-token-1234' });
    expect(fake.requests[0]!.headers.authorization).toBe('Bearer local-token-1234');
    expect(JSON.stringify(r)).not.toContain('local-token');
    expect(r.view.keyLast4).toBe('1234');
  });

  it('blocks a model that cannot call tools and says so', async () => {
    fake.chat = () => FakeOpenAI.text('I would rather just talk.');
    const { svc } = mk();
    const r = await svc.saveAndVerify({ provider: 'openai-compatible', model: 'chatty', baseURL: fake.base });
    expect(r.verify.error?.category).toBe('tool_calling_unsupported');
    expect(r.view).toMatchObject({ ready: false, blockedReason: 'LLM_NO_TOOL_CALLING', toolCallingOk: false });
    await expect(svc.resolve()).rejects.toThrowError(/does not support tool calling/);
  });

  it('keeps the settings but stays unverified when the server cannot be reached', async () => {
    const { svc } = mk();
    const r = await svc.saveAndVerify({ provider: 'openai-compatible', model: 'm', baseURL: 'http://127.0.0.1:1/v1' });
    expect(r.verify.error?.category).toBe('unreachable');
    expect(r.view).toMatchObject({ ready: false, blockedReason: 'LLM_NOT_VERIFIED', model: 'm' });
  });

  it('maps provider errors from a real HTTP response', async () => {
    const { svc } = mk();
    fake.chat = () => ({ status: 401, body: { error: { message: 'bad key' } } });
    expect((await svc.saveAndVerify({ provider: 'openai-compatible', model: 'm', baseURL: fake.base })).verify.error?.category).toBe('auth');
    fake.chat = () => ({ status: 404, body: { error: { message: 'no such model' } } });
    expect((await svc.saveAndVerify({ provider: 'openai-compatible', model: 'm', baseURL: fake.base })).verify.error?.category).toBe('model_not_found');
    fake.chat = () => ({ status: 429, body: { error: { message: 'You exceeded your current quota' } } });
    expect((await svc.saveAndVerify({ provider: 'openai-compatible', model: 'm', baseURL: fake.base })).verify.error?.category).toBe('quota');
  });

  it('changing the model clears the earlier verification', async () => {
    fake.chat = () => FakeOpenAI.toolCall('echo', { word: 'ping' });
    const { svc } = mk();
    await svc.saveAndVerify({ provider: 'openai-compatible', model: 'a', baseURL: fake.base });
    expect((await svc.view()).ready).toBe(true);
    fake.chat = () => ({ status: 500, body: {} });
    await svc.saveAndVerify({ provider: 'openai-compatible', model: 'b', baseURL: fake.base });
    expect(await svc.view()).toMatchObject({ ready: false, verifiedAt: null, model: 'b' });
  });

  it('keeps a saved key when settings are saved again without one, but not across providers', async () => {
    fake.chat = () => FakeOpenAI.toolCall('echo', { word: 'ping' });
    const { svc } = mk();
    await svc.saveAndVerify({ provider: 'openai-compatible', model: 'a', baseURL: fake.base, apiKey: 'keep-me-WXYZ' });
    expect((await svc.saveAndVerify({ provider: 'openai-compatible', model: 'b', baseURL: fake.base })).view.keyLast4).toBe('WXYZ');
    const other = await svc.saveAndVerify({ provider: 'anthropic', model: 'x' });
    expect(other.view.keyLast4).toBeNull();
    expect(other.verify.error?.message).toMatch(/No API key yet/);
  });

  it('lists models from the server', async () => {
    const { svc } = mk();
    expect(await svc.listModels('openai-compatible', fake.base)).toEqual({ models: ['alpha', 'beta'] });
    expect((await svc.listModels('openai-compatible', 'http://127.0.0.1:1/v1')).error?.category).toBe('unreachable');
    expect((await svc.listModels('anthropic')).error?.message).toMatch(/API key/);
    // a key typed but not saved is used for this request only
    expect(await svc.listModels('openai-compatible', fake.base, 'typed-key-1234')).toEqual({ models: ['alpha', 'beta'] });
    expect(fake.requests.at(-1)!.headers.authorization).toBe('Bearer typed-key-1234');
  });

  it('refuses to save a key at all when POLTERGEIST_SECRET_KEY is missing', async () => {
    const { svc } = mk({});
    await expect(svc.saveAndVerify({ provider: 'openai-compatible', model: 'm', baseURL: fake.base, apiKey: 'k' })).rejects.toBeInstanceOf(SecretKeyMissing);
  });
});

describe('hosted providers are wired to the right host and credentials', () => {
  function recorder(status = 401) {
    const seen: { url: string; headers: Headers }[] = [];
    const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push({ url: String(input), headers: new Headers(init?.headers) });
      return new Response(JSON.stringify({ error: { message: 'nope' } }), { status, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    return { seen, f };
  }

  it.each([
    ['anthropic', 'api.anthropic.com', 'x-api-key'],
    ['openai', 'api.openai.com', 'authorization'],
    ['google', 'generativelanguage.googleapis.com', 'x-goog-api-key'],
  ] as const)('%s', async (provider, host, header) => {
    const { seen, f } = recorder();
    const env = { POLTERGEIST_SECRET_KEY: SECRET };
    const svc = new LlmService(memStore(env).store, env, f);
    const r = await svc.saveAndVerify({ provider, model: 'some-model', apiKey: 'test-key-QRST' });
    expect(r.verify.error?.category).toBe('auth');
    expect(seen.length).toBeGreaterThan(0);
    expect(new URL(seen[0]!.url).host).toBe(host);
    expect(seen[0]!.headers.get(header)).toContain('test-key-QRST');
  });

  it('an environment key is used instead of the saved one', async () => {
    const { seen, f } = recorder();
    const env = { POLTERGEIST_SECRET_KEY: SECRET, ANTHROPIC_API_KEY: 'env-key-ENVV' };
    const svc = new LlmService(memStore(env).store, env, f);
    await svc.saveAndVerify({ provider: 'anthropic', model: 'm', apiKey: 'saved-key-SAVD' });
    expect(seen[0]!.headers.get('x-api-key')).toBe('env-key-ENVV');
  });

  it('Anthropic: a tool_use reply verifies the model', async () => {
    const f = (async () =>
      new Response(JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model: 'm', content: [{ type: 'tool_use', id: 'tu_1', name: 'echo', input: { word: 'ping' } }], stop_reason: 'tool_use', usage: { input_tokens: 1, output_tokens: 1 } }), { status: 200, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch;
    const env = { POLTERGEIST_SECRET_KEY: SECRET };
    const r = await new LlmService(memStore(env).store, env, f).saveAndVerify({ provider: 'anthropic', model: 'm', apiKey: 'k-1234' });
    expect(r.verify).toMatchObject({ ok: true, toolCallingOk: true });
  });

  it('lists Anthropic models with the right headers', async () => {
    const seen: Headers[] = [];
    const f = (async (_u: unknown, init?: RequestInit) => {
      seen.push(new Headers(init?.headers));
      return new Response(JSON.stringify({ data: [{ id: 'm-b' }, { id: 'm-a' }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const env = { POLTERGEIST_SECRET_KEY: SECRET, ANTHROPIC_API_KEY: 'k-9999' };
    expect(await new LlmService(memStore(env).store, env, f).listModels('anthropic')).toEqual({ models: ['m-a', 'm-b'] });
    expect(seen[0]!.get('anthropic-version')).toBe('2023-06-01');
  });

  it('lists Google models that can generate content, without the models/ prefix', async () => {
    const f = (async () => new Response(JSON.stringify({ models: [{ name: 'models/g-1', supportedGenerationMethods: ['generateContent'] }, { name: 'models/embed', supportedGenerationMethods: ['embedContent'] }] }), { status: 200 })) as unknown as typeof fetch;
    const env = { POLTERGEIST_SECRET_KEY: SECRET, GOOGLE_GENERATIVE_AI_API_KEY: 'k' };
    expect(await new LlmService(memStore(env).store, env, f).listModels('google')).toEqual({ models: ['g-1'] });
  });
});
describe('withThinkingRecovery', () => {
  const bad = () => new Response(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'messages.1.content.0: Invalid `signature` in `thinking` block: bound to a different conversation' } }), { status: 400 });
  const body = { thinking: { type: 'enabled', budget_tokens: 1024 }, messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }, { role: 'assistant', content: [{ type: 'thinking', thinking: 'x', signature: 's' }, { type: 'tool_use', id: 't', name: 'offer_choices', input: {} }] }, { role: 'assistant', content: [{ type: 'redacted_thinking', data: 'z' }] }] };
  it('retries once without thinking blocks when Anthropic refuses their signature, so the séance continues', async () => {
    const seen: string[] = [];
    const f = withThinkingRecovery((async (_u: unknown, init?: RequestInit) => {
      seen.push(String(init?.body));
      return seen.length === 1 ? bad() : new Response('{"ok":true}', { status: 200 });
    }) as typeof fetch);
    const r = await f('https://api.anthropic.com/v1/messages', { method: 'POST', body: JSON.stringify(body) });
    expect(r.status).toBe(200);
    expect(seen).toHaveLength(2);
    const second = JSON.parse(seen[1]!) as typeof body;
    expect(second.thinking).toBeUndefined();
    expect(second.messages).toHaveLength(2); // the message that held only a redacted block is gone
    expect(JSON.stringify(second)).not.toMatch(/thinking|signature/);
    expect(JSON.stringify(second)).toContain('offer_choices');
  });
  it('leaves every other answer alone, and gives up after one retry', async () => {
    let n = 0;
    const other = withThinkingRecovery((async () => (n++, new Response('{"error":{"message":"overloaded"}}', { status: 400 }))) as typeof fetch);
    expect((await other('https://x', { method: 'POST', body: JSON.stringify(body) })).status).toBe(400);
    expect(n).toBe(1);
    let m = 0;
    const always = withThinkingRecovery((async () => (m++, bad())) as typeof fetch);
    expect((await always('https://x', { method: 'POST', body: JSON.stringify(body) })).status).toBe(400);
    expect(m).toBe(2);
  });
});
