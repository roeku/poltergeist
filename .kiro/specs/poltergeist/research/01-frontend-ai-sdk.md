# 01 – Frontend, AI SDK, MCP client, Next.js research

Date of verification: 2026-11-22 (npm registry + ai-sdk.dev docs + vercel/next.js docs at tag v16.4.6 + package source inspected from the npm tarballs).
Scope: Requirements 1, 2, 2A, 8, 10, 16 of `../requirements.md`.

> **Warning for design.md authors:** the AI SDK is now **v7**. Several APIs differ from v5/v6 that most tutorials and model knowledge describe (`isStepCount` replaces `stepCountIs`, `onEnd` replaces `onFinish`, `toolApproval` replaces `needsApproval`, `toUIMessageStream({stream})` / `createUIMessageStreamResponse`, MCP client moved to `@ai-sdk/mcp`, Google factory is `createGoogle`). Every API below was checked against the v7 docs or the installed package source. Do not copy v5/v6 snippets.

---

## 1. Verified versions (npm `dist-tags.latest`, 2026-11-22)

| Package | Version | Notes / source |
|---|---|---|
| `next` | **16.4.6** | engines node >=20.9.0; peer react `^18.2 \|\| ^19`; `npm view next` |
| `react` / `react-dom` | **19.3.1** | `npm view react` |
| `tailwindcss` | **4.3.5** | Next 16 `create-next-app` defaults include Tailwind, Turbopack; `@tailwindcss/postcss` 8.5.23 is a different package (postcss) — check `@tailwindcss/postcss` own version at install time (my npm query printed 4.3.5 for `tailwindcss` and the second line belonged to `next`'s postcss dep; **`@tailwindcss/postcss` version not separately verified**) |
| `typescript` | **7.0.2** (latest tag) | Next docs state "Minimum TypeScript version v5.1.0" (docs/01-app/01-getting-started/01-installation.mdx @v16.4.6). **Compatibility of Next 16.4.6 + TS 7 not verified**; see decision D1. |
| `ai` | **7.0.179** | engines **node >=22**; peer `zod ^3.25.76 \|\| ^4.1.8`. dist-tags also `ai-v6: 6.0.333`, `ai-v5: 5.0.292` |
| `@ai-sdk/react` | **4.0.183** | peer react `^18 \|\| ~19.0.1 \|\| ~19.1.2 \|\| ^19.2.1` (React 19.3.1 satisfies `^19.2.1`) |
| `@ai-sdk/anthropic` | 4.0.107 | |
| `@ai-sdk/openai` | 4.0.122 | |
| `@ai-sdk/google` | 4.0.124 | |
| `@ai-sdk/openai-compatible` | 3.0.94 | |
| `@ai-sdk/mcp` | **2.0.102** | node >=22. This is where `createMCPClient` lives now. |
| `@modelcontextprotocol/sdk` | **1.32.2** | `npm view` |
| `zod` | **4.6.7** | AI SDK accepts zod 3.25.76+ or 4.1.8+ |

Runtime floor: **Node 22+** (AI SDK), Next needs 20.9+. Document Node >=22 in README/engines.

Sources: `npm view <pkg> dist-tags.latest|engines|peerDependencies`; https://ai-sdk.dev/docs/getting-started/nextjs-app-router ("Node.js 22+"); https://raw.githubusercontent.com/vercel/next.js/v16.4.6/docs/01-app/01-getting-started/01-installation.mdx

---

## 2. Streaming chat, typed parts, tool loop, approvals (Req 1, 2.4, 10)

### 2.1 Route handler (v7 shape)
Source: https://ai-sdk.dev/docs/getting-started/nextjs-app-router, https://ai-sdk.dev/docs/ai-sdk-ui/chatbot-message-persistence, https://ai-sdk.dev/docs/advanced/stopping-streams, https://ai-sdk.dev/docs/reference/ai-sdk-core/stream-text

```ts
// app/api/chat/route.ts  (runtime = 'nodejs')
import {
  streamText, convertToModelMessages, validateUIMessages,
  createUIMessageStream, createUIMessageStreamResponse,
  toUIMessageStream, isStepCount,
} from 'ai';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  const { id, message } = await req.json();           // client sends only the last message (see 2.4)
  const history = await loadChat(id);                  // server-side store (Req 1.7)
  const messages = await validateUIMessages({
    messages: [...history, message], tools, dataSchemas, metadataSchema,
  });

  const stream = createUIMessageStream<PoltergeistUIMessage>({
    originalMessages: messages,
    execute: ({ writer }) => {
      const result = streamText({
        model: await resolveModel(),                   // BYOK, see section 4
        messages: await convertToModelMessages(messages),
        tools,                                         // MCP tools + local tools
        stopWhen: isStepCount(12),                     // default is 1 step; must be raised for chains (Req 2.4)
        abortSignal: req.signal,                       // Req 1.9 stop button
        timeout: { totalMs: 10 * 60_000, stepMs: 120_000, chunkMs: 60_000 },
        maxRetries: 2,                                 // Req 2A.9 "no more than 2 retries" (SDK default is 2)
        onAbort: ({ steps }) => { /* persist partial */ },
      });
      writer.merge(toUIMessageStream({ stream: result.stream, sendStart: false }));
    },
    onEnd: ({ messages }) => saveChat(id, messages),   // option name per persistence doc; see pitfall P2
  });
  return createUIMessageStreamResponse({ stream });
}
```
Facts (all from docs above):
- `stopWhen` default is `isStepCount(1)`; `ToolLoopAgent` defaults to 20. `stopWhen` is only evaluated when the last step had tool results.
- `streamText` has `timeout: number | { totalMs, stepMs, firstChunkMs, chunkMs, toolMs, tools:{[name+'Ms']} }`, `maxRetries` (default 2), `abortSignal`, `onAbort`, `onEnd` (alias `onFinish` deprecated), `onToolExecutionStart/End`, `prepareStep`, `activeTools`.
- Per-tool timeout: `timeout.tools.<toolName>Ms` — this can implement Req 2.7 at the LLM-loop level, but the router should still own the authoritative timeout (see 3).
- The result object still has `toUIMessageStreamResponse()` and `toUIMessageStream()` (reference page), and the quickstart uses the standalone `toUIMessageStream({stream: result.stream})` + `createUIMessageStreamResponse`. Both forms are documented; pick the standalone form because it composes with `createUIMessageStream`.
- Server must propagate client disconnect to `req.signal` and forward it as `abortSignal` for Stop to stop the model request. (stopping-streams doc.) The AI SDK MCP tool wrapper forwards the tool's `abortSignal` to `callTool` (verified in `@ai-sdk/mcp@2.0.102/dist/index.js` line ~2951: `options: { signal: options?.abortSignal }`).
- `stop()` and `resume: true` are incompatible (stopping-streams doc). We do not need resume; do not enable it.
- Error masking: stream errors are masked ("An error occurred.") unless an `onError` is supplied to the UI-stream helper; failed tool-call error text is forwarded. Use `onError` to map to a redacted, categorized message (Req 2A.9, 16.4). Source: https://ai-sdk.dev/docs/ai-sdk-ui/chatbot (error section).

### 2.2 Client
```tsx
'use client';
import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport, lastAssistantMessageIsCompleteWithApprovalResponses } from 'ai';

const { messages, sendMessage, status, stop, error, regenerate } = useChat<PoltergeistUIMessage>({
  id,
  messages: initialMessages,                    // restores history incl. data parts after reload (Req 1.7)
  transport: new DefaultChatTransport({
    api: '/api/chat',
    prepareSendMessagesRequest: ({ id, messages }) => ({ body: { id, message: messages.at(-1) } }),
  }),
  onData: (part) => { /* transient parts only reachable here */ },
});
```
- `status`: `submitted | streaming | ready | error`; `stop()`, `regenerate()` (retry control, Req 1.8), `error` provided. (https://ai-sdk.dev/docs/ai-sdk-ui/chatbot)
- Tool parts render with `part.type === 'tool-<name>'` (`'dynamic-tool'` for dynamic/MCP-discovered tools) and states including `input-streaming`, `input-available`, `output-available`, `output-error`, `approval-requested`. This maps to Req 1.5/1.6 (running / success / failure indicators). (https://ai-sdk.dev/docs/ai-sdk-ui/chatbot-tool-usage) — exact state list for dynamic tools: **not fully re-verified**, confirm in the doc when implementing.

### 2.3 Custom typed data parts for Generative_UI_Cards
Source: https://ai-sdk.dev/docs/ai-sdk-ui/streaming-data
```ts
export type PoltergeistUIMessage = UIMessage<
  MessageMetadata,
  {
    clipCard:  { clipId: string; path: string; title: string; durationS: number; sizeBytes: number; startS: number; endS: number; score: number; status: 'rendering'|'ready'|'lost' };
    draftCard: { draftId: string; revision: number; platform: 'x'|'youtube'; account: string; caption: string; hashtags: string[]; contentHash: string; state: string };
    serverStatus: { server: string; status: 'up'|'down'|'reconnecting'; attempt?: number };
  },
  InferUITools<typeof tools>
>;
writer.write({ type: 'data-clipCard', id: clip.clipId, data: {...} });   // same id => client reconciles/updates in place
writer.write({ type: 'data-serverStatus', data: {...}, transient: true }); // not persisted, only via onData
```
- Persistent data parts land in `message.parts` and are persisted with the message (Req 1.7). Same `id` updates the part (use for render progress → ready; "clip lost" state, Req 8.6).
- `transient: true` parts are not in history; use for toasts such as MCP server down notices (Req 2.5) — but then persist a normal part too if the notice must survive reload.
- `validateUIMessages({ messages, tools, dataSchemas, metadataSchema })` should run on every load (persistence doc). Provide Zod `dataSchemas` for `clipCard`, `draftCard`.
- Group ordering by Hook_Candidate score (Req 8.7) is a render-time sort over `data-clipCard` parts of one message; no SDK support needed.

### 2.4 Persistence
Doc pattern (https://ai-sdk.dev/docs/ai-sdk-ui/chatbot-message-persistence): send only the last message from the client (`prepareSendMessagesRequest`), load history server-side, validate, and save in `toUIMessageStream({... onEnd})` / `createUIMessageStream({ onEnd })`. The doc's file store validates chat IDs against `^[A-Za-z0-9_-]+$` and checks the resolved path; copy that. Persist the *complete* UI message including `input-streaming` `rawInput`. Server-side history also removes client control of approval history (see 2.5).

### 2.5 Tool approval: can the built-in mechanism satisfy Req 10?
Sources: https://ai-sdk.dev/docs/agents/tool-approvals, https://ai-sdk.dev/docs/ai-sdk-core/tools-and-tool-calling

What v7 provides:
- `toolApproval` option on `streamText` / `generateText` / `ToolLoopAgent`: a per-tool map or a generic function returning `'not-applicable' | 'approved' | 'denied' | 'user-approval'` (or `{type, reason}`). `needsApproval` on `tool()` is **deprecated**.
- With `'user-approval'`, the stream emits a `tool-approval-request`; in `useChat` the tool part goes to `state: 'approval-requested'`; the UI answers with `addToolApprovalResponse({ id: part.approval.id, approved })` and `sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses` continues the turn.
- Trust model (explicit in the docs): in the standard pattern the **message history is client-controlled**; a client can craft an approval for a schema-valid input. Mitigation is `experimental_toolApprovalSecret` (HMAC over tool name + toolCallId + input; unsigned/tampered approvals rejected fail-closed). It is marked **experimental**.
- Approval is a boolean + reason bound to a *tool call*; it carries no token, no expiry, no content hash, no single-use guarantee, and it is evaluated by the host app, not by the MCP server.

Verdict: **The built-in approval cannot by itself satisfy Req 10.** Gaps:
1. Req 10.2/10.5/10.7: the Social_Server must verify a single-use token bound to Draft ID + content hash with a 10 min expiry. The SDK approval is never transmitted to the MCP server and has none of those properties.
2. Req 10.3/10.4: the *agent* must have no tool or parameter that can produce a token or approve. With SDK approval the flow is "agent calls tool, host pauses, user clicks". If we exposed an `approve_draft` MCP tool to the agent gated by `toolApproval`, the agent would be the caller of the approving tool (it chooses draft id and arguments), and the token would have to pass through the agent's tool arguments, which violates 10.4.
3. The SDK approval response lives in client-supplied message history; without the experimental secret it is forgeable by a crafted request.

Recommended design (custom token layer, SDK approval optional as UX only):
- The agent's toolset **does not include** `approve_draft` (the MCP_Router filters it out of what it exposes to the model; allowlist by name, not denylist). The agent can call `create_draft`, `edit_draft`, `request_publish`, etc.; the agent's "publish/approve" path returns the draft card (Req 10.11).
- Draft approval card posts to a Studio-only route, e.g. `POST /api/approvals` `{draftId, revision}` from a real user click. The server (a) loads the draft via Social_Server read tool, (b) computes/reads the content hash of caption+hashtags+clip, (c) mints a random token (≥128 bit), stores `{tokenHash, draftId, contentHash, exp: now+10m, used: false}` in the Studio DB, and (d) **itself** calls the Social_Server `approve` MCP tool via the router with the token. The token never enters the LLM context, the UI message stream, or the browser beyond the HTTP response (can even be kept server-side entirely).
- The Social_Server remains the authority: it validates and consumes the token (single-use), compares hashes (`STALE_APPROVAL`), expiry/invalid → `APPROVAL_INVALID`. Shared secret/HMAC or a DB shared between Studio and Social_Server is needed so the server can validate Studio-issued tokens (design item for the Social_Server research file).
- Route CSRF/origin: the approvals route must only accept same-origin requests (check `Origin`/`Sec-Fetch-Site`, custom header) since any local webpage could otherwise POST to `127.0.0.1` (Req 16.1 is not sufficient alone). Not an AI SDK point; standard practice (marked as my recommendation, not a doc claim).
- Use SDK `toolApproval` **only** as defense in depth for other sensitive tools (e.g., `publish` → `'user-approval'` plus deterministic server check; destructive tools). If used, set `experimental_toolApprovalSecret` (env, 32+ random bytes) and keep server-side message history so approvals are not replayed from the client. Be aware the secret option is experimental.
- MCP tool annotations (`readOnlyHint`, `destructiveHint`) are exposed at `tool.metadata.annotations` / `toolCall.toolMetadata.annotations` but are untrusted server hints and not auto-converted to a policy (https://ai-sdk.dev/docs/ai-sdk-core/mcp-tools "Tool Annotations and Approval"). Here the servers are first-party, so use a static allowlist instead.

---

## 3. MCP client: AI SDK `@ai-sdk/mcp` vs official `@modelcontextprotocol/sdk` (Req 2)

### 3.1 What the AI SDK client does (v2.0.102)
Sources: https://ai-sdk.dev/docs/ai-sdk-core/mcp-tools, https://ai-sdk.dev/docs/reference/ai-sdk-core/create-mcp-client, package source inspected in `node_modules/@ai-sdk/mcp/dist/index.js`.
- `import { createMCPClient } from '@ai-sdk/mcp'` (the `experimental_createMCPClient` in `ai` is gone from the v7 docs; not verified whether a deprecated alias still exists).
- Stdio: pass `new StdioClientTransport({command, args})` from `@modelcontextprotocol/sdk/client/stdio.js`, **or** `StdioMCPTransport` from `@ai-sdk/mcp/mcp-stdio`. Docs say stdio is "for local development only" (about deployment, ok for a local studio).
- Discovery: `await client.tools()` lists tools and builds AI SDK `dynamicTool`s from server JSON Schema (forces `additionalProperties: false`). Or `tools({ schemas: { name: { inputSchema: z..., outputSchema: z... } } })` for typed, and then **only the listed tools are loaded**. Also `listTools()`, `callTool({name, arguments, options})`, `toolsFromDefinitions`. `options` is MCP `RequestOptions` (signal, timeout).
- Structured results: with `outputSchema` it extracts `structuredContent` and validates (falls back to parsing JSON text content, throws otherwise). Without it you get the raw `CallToolResult` (`content[]`, `isError`). `isError: true` results are returned to the model without retry. This fits our Structured_Error convention if servers return `isError: true` with `structuredContent: { code, message, ... }`; **the router should normalize this itself** instead of letting raw `CallToolResult` reach the model.
- Cancellation: tool `execute` forwards `abortSignal` → `callTool({options:{signal}})`. Good for Req 1.9 (as long as the MCP server honors `notifications/cancelled`; the official SDK sends it on abort).
- Timeouts: `initializationOptions` (startup), `RequestOptions.timeout/maxTotalTimeout` on `callTool`, but the generated tool `execute` does **not** pass any timeout (only `signal`). So per-call timeouts (Req 2.7) must come from `streamText({ timeout: { tools: { name+'Ms' } } })` or by wrapping tools. The default per-request timeout of this client: **not verified**.
- Retries: `maxRetries` (default 0) retries transient HTTP/network failures on `tools/call` only; warns about non-idempotent tools. Irrelevant for stdio; keep 0.
- **Not supported** (reference page: "It currently does not support in-band notifications from an MCP server" and the tools page: "lightweight client … does not support … receiving notifications"): **progress notifications are not surfaced**, no `onprogress`, no reconnection, no per-server status API beyond `onUncaughtError` and `transport.onclose`. `StdioMCPTransport` calls `onclose` on process `close`/`error`, but nothing restarts it.
- Extras that are useful: `fingerprintTools` / `detectToolDrift` (exported from `ai`) to pin tool definitions; `onElicitationRequest`; `serverInfo`, `instructions`.
- v7 note: client defaults to probing `server/discover` (MCP 2026-07-28 stateless) then falls back to legacy `initialize` for stdio. First-party servers built with the official SDK should connect; verify once with the actual servers. Set `protocolVersionDiscovery: false` if the probe causes noise.

### 3.2 Official SDK client (`@modelcontextprotocol/sdk@1.32.2`)
Source: package types inspected (`dist/esm/shared/protocol.d.ts`, `client/stdio.d.ts`); https://github.com/modelcontextprotocol/typescript-sdk (not fetched; type declarations used instead).
- `Client` + `StdioClientTransport({ command, args, env, cwd, stderr })`. `env` default is a safe allowlist (`getDefaultEnvironment()`), so secrets are not inherited unless passed; good for Req 16.
- `client.callTool(params, resultSchema?, options)` with `RequestOptions`: `onprogress`, `signal`, `timeout` (default 60 000 ms `DEFAULT_REQUEST_TIMEOUT_MSEC`), `resetTimeoutOnProgress`, `maxTotalTimeout`. These cover Req 2.7 (`TIMEOUT`), progress cards (Req 1.5, render progress), cancellation.
- Lifecycle hooks `client.onclose`, `client.onerror`, transport `onclose`/`stderr` stream for detecting unexpected exits (Req 2.5). Reconnect/backoff is **not built in**; we write it (new `Client` + transport per attempt).
- Tool list changes: `notifications/tools/list_changed` handler can be set; not needed initially.

### 3.3 Recommendation
Use the **official `Client` + `StdioClientTransport` as the MCP_Router base** and build AI SDK tools from it ourselves (`dynamicTool`/`jsonSchema` from `ai`, or `@ai-sdk/mcp`'s `toolsFromDefinitions` is bound to its own client so do not mix). Reasons: progress, per-call timeout with `resetTimeoutOnProgress`, cancellation, exit detection, and env isolation are first-class there, while `@ai-sdk/mcp` explicitly lacks notifications and reconnection. Cost: ~100 lines to adapt a tool definition to an AI SDK tool:

```ts
import { dynamicTool, jsonSchema } from 'ai';
function toAiTool(server: ManagedServer, def: Tool) {
  return dynamicTool({
    description: def.description ?? '',
    inputSchema: jsonSchema({ ...def.inputSchema, additionalProperties: false }),
    execute: async (args, { abortSignal, toolCallId }) => {
      server.assertUp();                                       // Req 2.8: unavailable => Structured_Error, no call
      try {
        const res = await server.client.callTool(
          { name: def.name, arguments: args as Record<string, unknown> },
          undefined,
          { signal: abortSignal, timeout: cfg.timeoutMs(def.name), resetTimeoutOnProgress: true,
            maxTotalTimeout: cfg.maxMs(def.name),
            onprogress: (p) => progressBus.emit(toolCallId, p) }, // forward as data-part (writer is per request)
        );
        return normalize(res);                                  // CallToolResult -> {ok|structured error}
      } catch (e) { return toStructuredError(e);               // McpError RequestTimeout -> {code:'TIMEOUT'}
      }
    },
    toModelOutput: ...,                                         // keep paths/ids, drop large payloads
  });
}
```
(`dynamicTool`, `jsonSchema`, `execute(args, {abortSignal, toolCallId})` verified in the `@ai-sdk/mcp` source above; the `callTool` signature from the SDK `.d.ts`. `toModelOutput` exists on tools per the same source. Exact `dynamicTool` option names should be re-checked against `ai` types at implementation time.)

Progress → UI: the tool `execute` can instead be an `AsyncIterable` that yields **preliminary results** (documented in tool-calling doc "Preliminary Tool Results"), which streams interim outputs to the UI as the tool part updates. That is a documented, supported way to display progress without needing the UI-stream writer inside the tool: bridge `onprogress` into an async generator (queue). Alternatively write `data-toolProgress` parts with the request-scoped `writer` (create tools per request closing over `writer`). Prefer the second for typed cards; the first for simple status.

Router responsibilities (all custom, none provided by either SDK):
- Parse `.kiro/settings/mcp.json` (Req 2.1; schema `{mcpServers:{name:{command,args,env}}}` — **format not verified against Kiro docs here**; check).
- Per-server state machine: `connecting | up | down | reconnecting(n/5) | failed`, backoff e.g. 1s,2s,4s,8s,16s with jitter (Req 2.5), emit status to the UI via SSE/poll route (Req 2.9) and write a chat notice part.
- Tool registry: `Map<toolName, serverName>`; refuse name collisions (prefix `server__tool` if needed). Exclude servers that are down from the tool set given to `streamText` for that turn (Req 2.8) — use `activeTools` or build the set per request. Exclude `approve_*` tools always (see 2.5).
- Re-list tools after reconnect and run `fingerprintTools`/`detectToolDrift` (optional, cheap).
- On abort, `signal` aborts the request; the SDK sends `notifications/cancelled`. The servers must stop work (e.g. kill ffmpeg child) – requirement for server design files.

---

## 4. BYOK providers (Req 2A)

Sources: https://ai-sdk.dev/providers/ai-sdk-providers/anthropic, `/openai`, `/google-generative-ai`, https://ai-sdk.dev/providers/ai-sdk-providers/openai-compatible (page also reachable at /providers/openai-compatible-providers), https://ai-sdk.dev/docs/ai-sdk-core/provider-management

Factories (v7 names):
```ts
import { createAnthropic } from '@ai-sdk/anthropic';
import { createOpenAI } from '@ai-sdk/openai';
import { createGoogle } from '@ai-sdk/google';            // NOTE: createGoogle, not createGoogleGenerativeAI (v7 docs)
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';

export function resolveModel(s: ProviderSettings) {       // s read server-side per request; key from env first (Req 2A.5)
  switch (s.provider) {
    case 'anthropic': return createAnthropic({ apiKey: s.apiKey })(s.model);
    case 'openai':    return createOpenAI({ apiKey: s.apiKey })(s.model);
    case 'google':    return createGoogle({ apiKey: s.apiKey })(s.model);
    case 'openai-compatible':
      return createOpenAICompatible({ name: 'local', baseURL: s.baseURL, apiKey: s.apiKey, includeUsage: true })(s.model);
  }
}
```
- `apiKey` also accepts a function/promise (compatible provider doc) – useful for decrypt-on-demand. For first-party providers: `apiKey` option exists (docs show `createOpenAI({ ... })`, `createAnthropic({ ... })` "custom settings"; the exact `apiKey` option is standard but the fetched snippets only show `headers` examples — **`apiKey` option for these three not re-verified in this pass**; confirm in types).
- Provider-specific env var names are read by the default instances (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`) — **env var names not re-verified in v7 docs**; for Req 2A.5 read our own env names explicitly and pass `apiKey`, which removes the dependency.
- Model string: ID is a plain string, so runtime switching is just re-creating the model per request from settings; no registry needed. `customProvider` / `createProviderRegistry` (provider-management doc) are optional sugar if we want `"anthropic:claude-…"` strings; skip for YAGNI.
- Settings test request (Req 2A.6): `generateText({ model, prompt: 'ping', maxOutputTokens: 5, maxRetries: 0 })` and map `APICallError` `statusCode` 401/403 → auth, 429 → rate limit/quota, others → provider error. `error.statusCode` and `error.isRetryable` are shown in the error-handling doc (https://ai-sdk.dev/docs/ai-sdk-core/error-handling). Quota vs rate-limit distinction is provider specific and must be parsed from body/message (not verified).
- **Tool-calling capability detection:** I found **no SDK API** that reports whether a model supports tools (searched provider docs and `llms.txt`; **not found**). The OpenAI-compatible doc lists "Tool calling" as a capability of the provider class, but per model support is up to the endpoint (local models vary). Options: (1) static allowlist/catalog of known model-ID patterns per provider, (2) active probe at save time: send a one-step `generateText` with a trivial `tool({ execute })` and `toolChoice: 'required'` and check for a tool call; cache result per `provider+baseURL+model` and show "does not support tool calling" (Req 2A.8). Recommend (2) with (1) as hint, and make "unknown/untested" block the Agent turn only after a failed probe. Probe behavior against real local models is **unverified**.
- Local models: `createOpenAICompatible({ baseURL: 'http://127.0.0.1:11434/v1' })` (Ollama/LM Studio examples; LM Studio has its own doc page). Note SSRF doc: if a guarded fetch is used for untrusted URLs, localhost base URLs are rejected unless added to `trustedOrigins` (https://ai-sdk.dev/docs/advanced/secure-url-fetching, via compatible provider doc). We do not use guarded fetch for the user's own base URL; show the base URL host in the privacy notice (Req 2A.10). `supportsMultiPartToolContent` is off by default (tool results are stringified) which is fine.
- Keep Agent logic provider-neutral (Req 2A.11): only `providerOptions` (e.g. Anthropic caching) are provider-specific; leave them out of v1.
- Encryption at rest of keys (Req 2A.4) is app-level (Node `crypto` AES-256-GCM with a key from env or OS keychain); no SDK involvement. Return only last 4 chars via the settings API.

---

## 5. Next.js specifics (Req 8, 16, long-lived MCP children)

Sources: https://raw.githubusercontent.com/vercel/next.js/v16.4.6/docs/01-app/ … (route.mdx, serverExternalPackages.mdx, instrumentation.mdx, 02-guides/streaming.mdx, self-hosting.mdx, 03-api-reference/06-cli/next.mdx).

- **Bind to localhost (Req 16.1):** the Next CLI default hostname is **0.0.0.0** (`next dev`/`next start` docs: "`-H, --hostname` … Default: 0.0.0.0"). Scripts must be `next dev -H 127.0.0.1` and `next start -H 127.0.0.1`. Add a startup assertion that refuses to start otherwise. Source: .../03-api-reference/06-cli/next.mdx.
- **Route handlers:** Web `Request`/`Response`; `export const runtime = 'nodejs'` (default; needed for `child_process`/`fs`). GET handlers are dynamic by default since v15 RC (route.mdx version table). Streaming `Response` bodies work; behind proxies disable buffering (`X-Accel-Buffering: no`) and note compression can delay chunks (guides/streaming.mdx, self-hosting.mdx). Not an issue on bare localhost.
- **Range requests for clips (Req 8.2/8.3):** Next provides no static helper for arbitrary external file paths; `public/` is not suitable (output dir is configurable). Implement `app/api/clips/[...]/route.ts` (or `?id=`):
  1. Resolve by **clip ID** from the DB rather than accepting a raw path; if a path is accepted, `path.resolve(OUT_DIR, p)` then `fs.realpath` and require `realPath.startsWith(realOutDir + path.sep)`, else **403** (Req 8.3). Reject NUL bytes. Symlinks must be resolved before the prefix check.
  2. `fs.stat`; `Accept-Ranges: bytes`; parse a single `Range: bytes=a-b` / suffix `bytes=-n` per RFC 9110 §14 (https://www.rfc-editor.org/rfc/rfc9110#name-range-requests); `206` + `Content-Range: bytes a-b/size`, `Content-Length`; unsatisfiable → `416` with `Content-Range: bytes */size`; no/invalid single range → 200 full (multi-range: respond 200 full or 416 – simplest).
  3. Stream with `fs.createReadStream(path,{start,end})` converted via `Readable.toWeb(...)` and `new Response(webStream, {status, headers})`; destroy the stream on `request.signal` abort. `Content-Type: video/mp4`; `X-Content-Type-Options: nosniff`.
  4. Handle `HEAD`. Missing file → 404 (card shows "clip lost", Req 8.6).
  The RFC is the primary source for the semantics; the Node/Next code is my sketch, **not verified against a Next doc example**.
- **Long-lived stdio children:** route handlers and the module graph are re-evaluated on dev HMR, so module-level singletons are duplicated and children leak. Next docs describe `instrumentation.ts` `register()` as called **once when a new Next.js server instance starts** and before it serves requests (instrumentation.mdx); use it with `if (process.env.NEXT_RUNTIME === 'nodejs')` to start the router. For hot-reload survival store the singleton on `globalThis` (e.g. `globalThis.__poltergeistRouter ??= createRouter()`). The `globalThis` pattern is the common community/Prisma practice; **I did not find it in the Next.js docs** (unverified as official guidance). Also register `process.on('exit'|'SIGINT'|'SIGTERM')` to kill children, and make servers exit when stdin closes. Lazy init on first request (`getRouter()` with the globalThis guard) is the safe fallback if `register()` runs in a different module instance than route handlers (a known class of Next issue; **not verified here**, test it).
- **`serverExternalPackages`:** opts packages out of server bundling so native `require` is used. Next's built-in list includes `better-sqlite3`, `@libsql/client`, `@prisma/client`, `argon2`, `bcrypt`, `canvas`, etc. It does **not** list `@modelcontextprotocol/sdk` or `@ai-sdk/*` in the portion I read (the list is truncated in my fetch; **full list not checked**). Add `serverExternalPackages: ['better-sqlite3' /* if used, already default */, ...]` only if a native/ESM-interop problem appears with `@modelcontextprotocol/sdk` under Turbopack; start without it. Child processes spawned with `child_process` need no config.
- Turbopack is default in Next 16 (`create-next-app` defaults list "Turbopack"). Check that `instrumentation.ts` + `globalThis` singleton behave under Turbopack dev; **not tested**.

---

## 6. Pitfalls and known issues

- P1. v7 API drift: tutorials use `stepCountIs`, `onFinish`, `needsApproval`, `experimental_createMCPClient`, `result.toUIMessageStreamResponse()` only. v7 uses `isStepCount`, `onEnd` (`onFinish` is a deprecated alias), `toolApproval` (`needsApproval` deprecated), `@ai-sdk/mcp`'s `createMCPClient`. Pin `ai@7`, `@ai-sdk/react@4`, `@ai-sdk/mcp@2` together; do not mix with provider packages from the `ai-v6` tag (provider spec version `4.x` provider/provider-utils deps come with v7 provider packages).
- P2. `onEnd` placement: docs show `onEnd` on `toUIMessageStream({stream, originalMessages, onEnd})` for persistence and `createUIMessageStream`'s option names should be confirmed against types (the persistence doc uses the former; the streaming-data doc uses `execute: ({writer})`). Verify when coding.
- P3. Default `stopWhen` is a single step, so multi-step chains silently stop after the first tool result (Req 2.4). Set `isStepCount(n)` explicitly and add a stop condition / max steps UI message.
- P4. Approval security: see 2.5. Client message history is untrusted; keep history server-side and never rely on `approved: true` coming from the client for publishing.
- P5. MCP prompt-injection / "rug pull": transcript and platform text are untrusted (Req 16.5). Tool descriptions can change between sessions; use `fingerprintTools` + `detectToolDrift` (exported by `ai`, docs: mcp-tools "Detecting tool-definition drift").
- P6. `@ai-sdk/mcp` lacks notifications (no progress), reconnection, and per-call timeout through generated tools (section 3.1).
- P7. `stop()` + `resume` incompatible; and the server only stops the model if `req.signal` is forwarded.
- P8. Masked stream errors by default; add `onError` that redacts secrets (Req 16.4) and maps to categories (2A.9).
- P9. `useChat` `error` state after a dropped stream: `regenerate()` is the documented retry (Req 1.8). A half-written assistant message with an `input-streaming` tool part is persisted unless handled; validate on load.
- P10. Node 22+ required by `ai` and `@ai-sdk/mcp`; Next accepts 20.9+. CI/dev docs must say 22+.
- P11. TypeScript 7.0.2 is `latest`; Next docs minimum is 5.1. Compatibility of Next 16.4.6 tooling (its TS plugin / `next build` type-check) with TS 7 is unverified. Pin whatever `create-next-app` installs, and run `next build` early.
- P12. React peer range of `@ai-sdk/react` is `~19.0.1 || ~19.1.2 || ^19.2.1`; React 19.3.1 is fine, but 19.1.0/19.2.0 would not be.
- P13. Safari buffers tiny streaming responses until 1024 bytes (Next streaming guide); irrelevant for chat but affects very small test streams.
- P14. Default Next dev/start hostname 0.0.0.0 contradicts Req 16.1 unless `-H 127.0.0.1` is set.
- P15. Webhook/Origin: any website open in the user's browser can send requests to `127.0.0.1:3000`. Enforce Origin/Host checks on state-changing routes (especially approvals and settings) (my recommendation).

---

## 7. Decisions to carry into design.md

1. **D1 Versions:** Next 16.4.6 (App Router, Turbopack), React 19.3.1, Tailwind 4.3.5, Zod 4.6.7, `ai@7.0.179`, `@ai-sdk/react@4.0.183`, `@ai-sdk/anthropic@4.0.107`, `@ai-sdk/openai@4.0.122`, `@ai-sdk/google@4.0.124`, `@ai-sdk/openai-compatible@3.0.94`, `@modelcontextprotocol/sdk@1.32.2`. TypeScript: pin to what Next scaffolds/officially supports; TS 7.0.2 is latest but unverified with Next 16.4.6 (try it, fall back to a 5.x). Node >=22.
2. **D2 Chat transport:** `useChat` + `DefaultChatTransport` posting only the last message; server-side history store; `validateUIMessages` on load; persist via UI-stream `onEnd`; `stopWhen: isStepCount(N)`; forward `req.signal`.
3. **D3 Generative UI:** one `PoltergeistUIMessage` type with typed data parts (`data-clipCard`, `data-draftCard`, `data-serverStatus`, `data-toolProgress`), Zod `dataSchemas`; same-`id` reconciliation for progress→ready; transient only for ephemeral toasts.
4. **D4 Approvals:** SDK `toolApproval` is NOT the Req 10 mechanism. Build the custom token layer: Studio-only `POST /api/approvals` from the card click mints a single-use, 10-min, draft-id+content-hash-bound token and Studio itself calls Social_Server `approve`. No `approve`/token tool is ever exposed to the model (router allowlist). Social_Server validates/consumes. Optional SDK `toolApproval` + `experimental_toolApprovalSecret` only as defense in depth.
5. **D5 MCP_Router base:** official `Client` + `StdioClientTransport` (not `@ai-sdk/mcp`) for progress, timeouts (`resetTimeoutOnProgress`), cancellation, exit detection, env control; adapt to AI SDK tools with `dynamicTool` + `jsonSchema`; normalize `CallToolResult`/`McpError` into Structured_Error (`TIMEOUT` etc.); custom state machine with backoff (5 attempts), status route for UI, tools of down servers excluded from the turn.
6. **D6 Progress:** forward `onprogress` to the UI as `data-toolProgress` (request-scoped writer) or as preliminary tool results (AsyncIterable `execute`).
7. **D7 BYOK:** per-request `resolveModel(settings)` with `createAnthropic/createOpenAI/createGoogle/createOpenAICompatible`; env keys override stored keys; AES-GCM at rest; settings API returns last-4 only; save-time `generateText` ping + tool-call probe; no SDK capability API exists, so cache probe results and block Agent turns for non-tool models.
8. **D8 Errors/retries:** `maxRetries: 2`, `onError` redaction and categorization (auth/quota/rate-limit/other); no further retries on 401/403.
9. **D9 Clip route:** `/api/clips/...` resolves by ID or realpath-checked path inside `OUTPUT_DIR`, 403 outside, correct 200/206/416 Range semantics (RFC 9110 §14), HEAD support, stream cleanup on abort, `nosniff`.
10. **D10 Process model:** scripts use `-H 127.0.0.1`; router singleton on `globalThis`, started via `instrumentation.ts` `register()` (nodejs runtime only) with lazy-init fallback; kill children on exit; test under Turbopack dev HMR. `serverExternalPackages` only if a concrete bundling problem appears (not needed by default per docs reviewed).
11. **D11 Same-origin protection** on `/api/approvals`, `/api/settings`, `/api/chat` (Origin/Host check, custom header).
12. **D12 Tool-definition pinning:** store `fingerprintTools` baseline per server; block/alert on drift.

## 8. Not verified / open items
- `apiKey` option and default env var names for `createAnthropic/createOpenAI/createGoogle` in v7 (only `createGoogle` rename verified).
- Exact option names for `createUIMessageStream` (`onEnd` vs `onFinish`) and `dynamicTool` generic signature; confirm via types.
- Default per-request timeout in `@ai-sdk/mcp` client.
- Whether a deprecated `experimental_createMCPClient` alias still exists in `ai@7`.
- Next 16.4.6 compatibility with TypeScript 7.0.2; Turbopack + instrumentation + `globalThis` singleton behavior.
- Format of `.kiro/settings/mcp.json` (Kiro-specific; not researched).
- `@tailwindcss/postcss` version (npm lookup output was ambiguous).
- Full `serverExternalPackages` default list (only the first ~35 entries read).
- Behaviour of tool-calling probes with real local models; Anthropic/OpenAI quota-vs-rate-limit error mapping.
- Official MCP TS SDK docs on GitHub were not fetched; behavior inferred from the shipped `.d.ts` of 1.32.2 and from `@ai-sdk/mcp` source.
