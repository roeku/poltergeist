# Research 04: mcp-social and mcp-analytics (TypeScript, SQLite, X, YouTube, OAuth, approval gate)

Verified on 2026-11-22 (system date) against primary sources: official docs, official GitHub repos, the npm registry, and local experiments (Node v24.19.0, macOS arm64). Requirements covered: 3, 9, 10, 11, 12, 13, 14, 15.

Legend: **[V]** verified from a primary source or a local run. **[U]** unverified or inferred. Source URLs follow each claim.

---

## 0. Findings that change assumptions in the task brief

1. **MCP TypeScript SDK v2 is the stable line.** `@modelcontextprotocol/server` and `@modelcontextprotocol/client` are at 2.4.0. The old `@modelcontextprotocol/sdk` is still on npm at 1.32.2 [V]. The v2 README says: "This is v2 of the MCP TypeScript SDK, the stable release line... It replaces the single `@modelcontextprotocol/sdk` package from v1" (https://www.npmjs.com/package/@modelcontextprotocol/server, README in package).
2. **X API has no Free, Basic or Pro tiers in the current docs.** Pricing is pay-per-usage with prepaid credits and "no subscriptions" (https://docs.x.com/x-api/getting-started/pricing). A post with a URL costs 13x more than a post without one.
3. **YouTube no longer locks unverified-project uploads to private.** The policy from 28 July 2020 was reversed on 2 November 2026 (https://developers.google.com/youtube/v3/revision_history). Default `privacyStatus` is now `public` when unspecified. Requirement 11.14 ("verified Google OAuth client", default `private`) still makes sense as a product choice, but the stated technical reason is outdated.
4. **A `videos.insert` costs 1 unit in its own bucket, with a default of 100 calls/day.** It is no longer about 1600 units out of 10,000 (https://developers.google.com/youtube/v3/determine_quota_cost; https://developers.google.com/youtube/v3/revision_history, entries 1 June 2026 and 4 Dec 2025).
5. **YouTube Analytics `reports.query` now requires the `youtube.readonly` scope** in addition to `yt-analytics.readonly` (https://developers.google.com/youtube/analytics/reference/reports/query).
6. **`googleapis` is 246 MB unpacked and needs Node >=22.** Raw `fetch` is recommended for the 4 YouTube calls we need (npm registry, `googleapis@190.0.0`).

---

## 1. `@modelcontextprotocol/sdk` (TypeScript)

### 1.1 Version and API choice

| Item | Value | Source |
|---|---|---|
| Current | `@modelcontextprotocol/server` / `client` / `core` **2.4.0**, engines Node >=20 | `npm view` [V] |
| Legacy | `@modelcontextprotocol/sdk` 1.32.2 (peer `zod ^3.25 \|\| ^4.0`) | `npm view` [V] |
| Spec implemented | MCP 2026-07-28; serves older (2025-era) clients by default from the same factory | https://ts.sdk.modelcontextprotocol.io/v2/serving/stdio [V] |
| Zod | `@modelcontextprotocol/server` depends on `zod ^4.2.0`; docs import `zod/v4`. Zod 4.6.7 is current. | package.json in tarball, https://ts.sdk.modelcontextprotocol.io/v2/servers/tools [V] |
| High-level API | `McpServer.registerTool(name, {description, inputSchema, outputSchema, annotations}, handler)`. `inputSchema` is a Zod object schema. The v1 raw-shape form is deprecated. | https://ts.sdk.modelcontextprotocol.io/v2/servers/tools [V] |
| Low-level | `server.server` (underlying `Server`) is still reachable, e.g. `server.server.onclose`. Not needed for our tools. | https://ts.sdk.modelcontextprotocol.io/v2/serving/stdio [V] |

**Recommendation:** use v2 (`McpServer` + `registerTool` + `serveStdio`). Zod v3 is only relevant for the v1 package, so use **Zod 4** (`import * as z from 'zod/v4'`).

[U] Whether Kiro's MCP client negotiates the 2025-era or 2026 protocol. The SDK serves both from one factory, so this should not matter. Test against Kiro as part of acceptance.

### 1.2 stdio and "nothing but protocol on stdout"

- Entry point: `serveStdio(() => new McpServer(...))` from `@modelcontextprotocol/server/stdio`. It replaces `new StdioServerTransport()` + `connect()`.
- The docs show that a single `console.log` on stdout corrupts the stream ahead of the `initialize` response. Use `console.error` only (https://ts.sdk.modelcontextprotocol.io/v2/serving/stdio) [V].
- When stdin reaches EOF the transport closes itself. Requests in flight are aborted and never answered. Release timers and DB handles in `server.server.onclose` [V].

Hardening for Requirement 3.4 and 3.10:

```ts
// src/stdout-guard.ts — import FIRST in the entry file (before any dependency that might log)
import { format } from 'node:util';
const toStderr = (...a: unknown[]) => process.stderr.write(format(...a) + '\n');
console.log = console.info = console.debug = toStderr;   // third-party libs cannot corrupt stdout
// Redact secrets in a single logger used by the whole server
export const log = (level: string, msg: string, extra?: unknown) =>
  process.stderr.write(JSON.stringify({ t: new Date().toISOString(), level, msg: redact(msg), extra: redact(extra) }) + '\n');
```

Add a CI test that spawns the built server with `StdioClientTransport` and asserts that the process completes `initialize`, `tools/list` and a failing call (a stdout parse error would throw in the client). Also grep the source for `console.log` and `process.stdout.write` with a lint rule (`no-console` with `allow: ['error']`).

### 1.3 Progress, cancellation (verified by running a stdio server and client)

Local experiment (SDK 2.4.0, Node 24.19.0):

- The handler signature is `(args, ctx)`. `ctx.mcpReq` has `id, method, _meta, signal, send, notify, log, elicitInput, requestSampling, requestState`.
- **Progress:** the client passes `onprogress` to `callTool`; the SDK puts a `progressToken` into `ctx.mcpReq._meta.progressToken`. The server sends progress with `ctx.mcpReq.notify({method:'notifications/progress', params:{progressToken, progress, total}})`. The client received `[{progress:1,total:3},{progress:2,total:3},{progress:3,total:3}]` [V, local run].
- **Cancellation:** the client passes `{signal}` to `callTool`. After `abort()`, the server handler observed `ctx.mcpReq.signal.aborted === true` within the next loop iteration, and the client call rejected with `AbortError` [V, local run]. Pass `ctx.mcpReq.signal` to every `fetch(..., {signal})`, `AbortSignal.any([...])` for timeouts, and check it between upload chunks (Requirement 3.11).
- Client `RequestOptions` include `timeout`, `resetTimeoutOnProgress`, `maxTotalTimeout`, `signal`, `onprogress` (type definitions in `@modelcontextprotocol/client` 2.4.0) [V]. This maps to MCP_Router timeout handling (Requirement 2.7: `TIMEOUT`).
- `ctx.mcpReq.log()` is deprecated as of protocol 2026-07-28 in favor of stderr logging for stdio servers [V, type docs in `mcp-*.d.mts`]. Use stderr.

```ts
function progress(ctx: ServerContext) {
  const token = ctx.mcpReq._meta?.progressToken;
  return async (done: number, total?: number) => {
    if (token !== undefined) await ctx.mcpReq.notify({ method: 'notifications/progress', params: { progressToken: token, progress: done, total } });
  };
}
```

### 1.4 `isError`, `structuredContent`, `outputSchema`

From https://ts.sdk.modelcontextprotocol.io/v2/servers/tools and /errors [V]:

- With `outputSchema`, the handler returns `structuredContent`. The SDK validates it at runtime before sending, and advertises the JSON Schema in `tools/list`. With a typed `outputSchema`, `content` may be omitted and the SDK sends `JSON.stringify(structuredContent)` as a text block. My run confirmed `{"content":[],"structuredContent":{...}}` is what the client sees when `content` is omitted with `structuredContent` in a handler returning only structuredContent [V, local run].
- **Output validation is skipped for `isError: true` results.** So a Structured_Error does not have to match the success `outputSchema`.
- Anything a tool handler throws becomes `{content:[{type:'text', text: error.message}], isError:true}`. **This leaks `error.message` to the model** (I confirmed `secret stack` was echoed back) [V, local run]. Wrap every handler so that unexpected exceptions are replaced by a generic `INTERNAL_ERROR` (Requirements 3.8, 3.10).
- Protocol errors (`ProtocolError`) are for resources/prompts. Tools produce only tool errors; the SDK converts a thrown `ProtocolError` into `isError` too.

**Success result shape (Requirement 3.9):** every `outputSchema` has `type: z.literal('draft' | 'post' | ...)`. Since each tool returns one shape, define one output schema per tool. A tool that can return several shapes (list of drafts vs. a single draft) should use `z.discriminatedUnion('type', [...])`.

### 1.5 Zod validation failures: default behavior and conversion to Structured_Error

Default behavior (SDK 2.4.0, run locally and read in `mcp-oHn3ureC.mjs`) [V]:

```json
{"content":[{"type":"text","text":"Input validation error: Invalid arguments for tool slow: n: Too big: expected number to be <=5, t: Invalid option: expected one of \"a\"|\"b\""}],"isError":true}
```

It is a plain text string. The handler does not run. There is no structured `details`, and no way to hook the message format with `registerTool` options.

**Working technique (tested end-to-end through `StdioClientTransport`):** the SDK accepts any Standard Schema (`~standard` interface with `validate` and JSON Schema generation) as `inputSchema`. Wrap the Zod schema so `validate` never fails; it returns a sentinel instead. The advertised JSON Schema stays identical to the Zod one, because only `validate` is overridden. The handler then converts the sentinel into a Structured_Error. Output from my run:

```json
{"content":[{"type":"text","text":"x"}],"structuredContent":{"type":"error","error":{"code":"INVALID_INPUT","message":"Invalid input","details":[{"field":"n","reason":"Too big: expected number to be <=5"},{"field":"t","reason":"Invalid option: expected one of \"a\"|\"b\""}]}},"isError":true}
```

Sketch (this is the tested code, generalized into a `defineTool` helper):

```ts
import * as z from 'zod/v4';
import { McpServer, type ServerContext } from '@modelcontextprotocol/server';

export type StructuredError = { code: string; message: string; details?: unknown };
export class ToolError extends Error { constructor(public code: string, message: string, public details?: unknown) { super(message); } }

const INVALID = Symbol('invalid');
function guarded<S extends z.ZodObject<any>>(schema: S) {
  const std = (schema as any)['~standard'];
  return { '~standard': { ...std, validate: async (v: unknown) => {
    const r = await std.validate(v);
    if (!r.issues) return r;
    return { value: { [INVALID]: r.issues.map((i: any) => ({
      field: (i.path ?? []).map((p: any) => (typeof p === 'object' ? p.key : p)).join('.') || '(root)',
      reason: i.message })) } };
  } } } as unknown as S;      // type-cast keeps handler arg types and JSON Schema
}

const errResult = (e: StructuredError) => ({
  isError: true as const,
  content: [{ type: 'text' as const, text: JSON.stringify({ type: 'error', error: e }) }],
  structuredContent: { type: 'error', error: e },
});

export function defineTool<I extends z.ZodObject<any>, O extends z.ZodType>(
  server: McpServer, name: string,
  cfg: { description: string; input: I; output: O; annotations?: any },
  run: (args: z.infer<I>, ctx: ServerContext) => Promise<z.infer<O>>) {
  server.registerTool(name, { description: cfg.description, inputSchema: guarded(cfg.input), outputSchema: cfg.output, annotations: cfg.annotations },
    async (args: any, ctx: ServerContext) => {
      if (args && args[INVALID]) return errResult({ code: 'INVALID_INPUT', message: 'Invalid tool input', details: args[INVALID] });
      try {
        const out = await run(args, ctx);
        return { content: [{ type: 'text', text: JSON.stringify(out) }], structuredContent: out };
      } catch (e) {
        if (e instanceof ToolError) return errResult({ code: e.code, message: e.message, details: e.details });
        if (ctx.mcpReq.signal.aborted) return errResult({ code: 'CANCELLED', message: 'Request cancelled' });
        console.error('tool failed', name, (e as Error).stack);           // stack to stderr only
        return errResult({ code: 'INTERNAL_ERROR', message: 'Unexpected error' });
      }
    });
}
```

Notes:
- `structuredContent` for errors has `type:'error'`, which is not in the success `outputSchema`; this is fine because output validation is skipped when `isError` is true [V].
- [U] TypeScript may need the `as unknown as S` cast; compile-check when implementing.
- The `inputSchema` JSON Schema from Zod 4 is `$schema` 2020-12 with `minimum: -9007199254740991` on `int()` fields. Harmless, but the model sees it. Prefer `.int().min(0)` where applicable [V, local run].
- Set `maxToolInputElements` on `McpServer` options to bound argument size (default off) [V].

### 1.6 Testing with `Client` + `StdioClientTransport`

```ts
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const client = new Client({ name: 'test', version: '1.0.0' });
await client.connect(new StdioClientTransport({
  command: 'node', args: ['dist/server.js'], stderr: 'pipe',
  env: { POLTERGEIST_DB: tmp + '/social.db', POLTERGEIST_DRY_RUN: '1' } }));
const res = await client.callTool({ name: 'draft_create', arguments: { /* ... */ } });
expect(res.isError).not.toBe(true);
await client.close();            // shuts down the child process
```

Verified: `StdioClientTransport` is imported from `@modelcontextprotocol/client/stdio`; `client.close()` stops the child (https://ts.sdk.modelcontextprotocol.io/v2/testing) [V]. It spawns the child with a default safe subset of env vars (`getDefaultEnvironment()` in `stdio.mjs`) plus the `env` you pass [V, source]. This matters in §6: a child launched without `POLTERGEIST_SECRET_KEY` in `env` will not see it, unless the parent's shell exported it and it is in the default list (it is not).

In-memory option for fast unit tests of 2025-era behavior: `InMemoryTransport.createLinkedPair()`. For 2026-era coverage the docs use `createMcpHandler(...).fetch` with `StreamableHTTPClientTransport` [V]. We only need stdio, so run the child process.

---

## 2. SQLite for Node

### 2.1 Comparison

| | `better-sqlite3` | `node:sqlite` | `libsql` |
|---|---|---|---|
| Version | 13.2.0 (2026-11-14), engines Node >=22 | built in | 0.5.29 (2026-09-29) |
| Stability | Mature third-party; synchronous API | **Stability 1.2 "Release candidate"** in Node v24 docs (https://nodejs.org/docs/latest-v24.x/api/sqlite.html) [V]. No experimental flag needed in 24.19.0 (no warning printed in my run). | Maintained, but the README says "new features are being developed in Turso" and libSQL inherits SQLite's single-writer model (https://github.com/tursodatabase/libsql-js) [V] |
| Install | Prebuilds shipped inside the npm package: `darwin-arm64.node`, `darwin-x64`, `linux-x64/arm64` (+musl), `win32-x64/arm64`; `gypfile:false`, no compiler needed. Installed in <1s on this M-series Mac [V, local run]. | Nothing to install | Platform optional packages (`@libsql/darwin-arm64`, ...) [V] |
| Bundled SQLite | 3.54.1 [V, run] | 3.53.3 in Node 24.19.0 [V, run] | libSQL fork |
| Read-only open | `new Database(p,{readonly:true,fileMustExist:true})` [V] | `new DatabaseSync(p,{readOnly:true})` [V] | compatible with better-sqlite3 API |
| Helpers | `.pragma()`, `.transaction().immediate()` | none; use `exec('BEGIN IMMEDIATE')` | same as better-sqlite3 |
| Verdict | **Recommended** | Good fallback once it reaches Stability 2 | No benefit for local files |

Node LTS lines today: v24.22.3 "Krypton" and v26.13.1 "Lithium" (https://nodejs.org/dist/index.json) [V].

**Recommendation:** `better-sqlite3@^13` on Node 24 LTS. Reasons: stable API, transaction helper with `.immediate()`, `pragma()` helper, prebuilt binaries for Apple Silicon (no Xcode CLT or node-gyp). Put it behind a 30-line `db.ts` module (`openDb`, `migrate`, `tx`), so switching to `node:sqlite` later touches one file. Set `"engines": {"node": ">=22"}` in both packages (better-sqlite3 13 and `googleapis` need >=22; we don't use the latter).

Native-build notes: if the prebuild is missing for the platform (e.g. unusual libc), `npm rebuild better-sqlite3` needs a compiler toolchain (https://github.com/WiseLibs/better-sqlite3/blob/master/docs/troubleshooting.md) [V]. Avoid spaces and special characters in the project path (same doc). If the Studio is packaged with Electron, `electron-rebuild` is required [V, same doc]. Not our case.

### 2.2 Pragmas on open (every connection)

```ts
db.pragma('journal_mode = WAL');   // persistent in the file
db.pragma('foreign_keys = ON');    // per connection, must be set each time (Req 15.4)
db.pragma('busy_timeout = 5000');  // Studio, agent-role and studio-role social processes may write concurrently
db.pragma('synchronous = NORMAL'); // safe with WAL; optional
```

Verified locally: `journal_mode=wal`, `foreign_keys=1`, `user_version` round trip [V, run].

### 2.3 Versioned migrations (Requirement 15.2, 15.5)

Use **plain SQL embedded as TypeScript strings + `PRAGMA user_version`**, no library. Embedding avoids copying `.sql` files into `dist/`. DDL is transactional in SQLite, so a failed migration rolls back and leaves the DB unchanged. Tested:

```ts
const MIGRATIONS = [{ version: 1, sql: `CREATE TABLE ...` }, { version: 2, sql: `...` }];
export function openAndMigrate(path: string) {
  const db = new Database(path);
  db.pragma('journal_mode = WAL'); db.pragma('foreign_keys = ON'); db.pragma('busy_timeout = 5000');
  const cur = db.pragma('user_version', { simple: true }) as number;
  for (const m of MIGRATIONS.filter(m => m.version > cur)) {
    db.transaction(() => { db.exec(m.sql); db.pragma(`user_version = ${m.version}`); }).immediate();
  }
  return db;
}
// entry file:
try { db = openAndMigrate(path); } catch (e) { console.error('migration failed:', (e as Error).message); process.exit(1); }
```

Local test: a deliberately failing migration left `user_version` unchanged and the half-created table absent [V, run]. `.immediate()` takes the write lock first, so two processes starting at once serialize rather than both migrating. Add a guard: if `cur > MIGRATIONS.at(-1).version`, exit with "database is newer than this server".

### 2.4 mcp-analytics reads the social DB read-only (Requirement 13.4)

Options considered: (a) direct read-only connection to the social DB file; (b) a "documented shared read interface"; (c) social exposes a `list_posts` tool and analytics calls it (needs server-to-server MCP; rejected, adds a process dependency).

Recommend (a) + (b): analytics opens the file read-only and queries only a **versioned SQL view** `v_published_posts_v1` that mcp-social owns and creates in a migration. Social can change tables without breaking analytics. Document the view columns in the design.

```ts
const ro = new Database(SOCIAL_DB_PATH, { readonly: true, fileMustExist: true });
ro.pragma('query_only = ON'); ro.pragma('busy_timeout = 5000');
const posts = ro.prepare(`SELECT * FROM v_published_posts_v1 WHERE published_at >= ?`).all(sinceIso);
```

Verified: a read-only connection reads while a writer holds the WAL DB open, and writes fail with `attempt to write a readonly database` (both libraries) [V, run]. Handle: file missing (`fileMustExist` throws) → return "no posts" per Requirement 13.7; schema newer than expected (`user_version` of the social DB) → `INTERNAL_ERROR`-class error with a clear message. [U] WAL readers need write access to the directory for the `-shm` file, or the DB opened with `immutable=1` (unsafe while writers exist). Both servers run as the same user in the same `data/` directory, so this holds.

Requirement 15.1 (separate DB files) is respected: analytics has its own read-write DB (`analytics.db`) for snapshots and séance reports, and the social DB read-only connection is separate.

---

## 3. X API (v2) for posting a video

All X docs: https://docs.x.com (index: https://docs.x.com/llms.txt).

### 3.1 Access, tiers, pricing [V]

Source: https://docs.x.com/x-api/getting-started/pricing

- **Pay-per-usage only.** "No subscriptions—pay only for what you use." Credits are bought in the Developer Console (https://console.x.com); spending limits and auto-recharge exist.
- I found **no Free, Basic or Pro tier** in the current docs. Whether a legacy free write tier still exists for old accounts is [U]; do not design around it. "Free" in the old sense (~500 posts/month) is not documented anymore.
- Write costs: **Post: Create $0.015/request; Post: Create (with URL) $0.200/request**; Media Metadata $0.005/request. The docs' "Write operations" table does not list media upload endpoints as billable [U: confirm in the Developer Console rate card; the table lists "Media Metadata" only].
- Read costs: Posts read $0.005/resource; **"Owned Reads" $0.001/resource** for `GET /2/users/{id}/tweets` and similar when `{id}` is the authenticated user who owns the app. Same resource within a UTC day is charged once (deduplication, soft guarantee).
- New developers earn $20 in free credits after saving a payment card and the first credit purchase, plus a match of the first auto-recharge up to $50 (https://docs.x.com/x-api/getting-started/free-credits.md; summary on the pricing page) [V].
- Quote posts require Enterprise (https://docs.x.com/x-api/posts/create-post.md) [V]. Not needed.

**Design implications:**
- Captions must not contain URLs (13x price, and the X caption is a hook, not a link). Add a draft validator warning (`details.url_surcharge`) rather than blocking.
- Metrics polling: use `GET /2/users/:id/tweets` with `tweet.fields=public_metrics,non_public_metrics,organic_metrics,attachments` and `expansions=attachments.media_keys&media.fields=public_metrics,non_public_metrics` (one call, $0.001 per returned post) instead of `GET /2/tweets/:id` ($0.005 each). [U] Whether `non_public_metrics` fields are accepted on the `/users/:id/tweets` endpoint; the metrics doc only shows `GET /2/tweets/:id` examples.

### 3.2 What a developer with no account must do [V]

Source: https://docs.x.com/x-api/getting-started/getting-access.md

1. Sign in at https://console.x.com with an X account (create one if needed); accept the Developer Agreement; fill in the profile.
2. Create an app (name, description, use case). Credentials are **shown once**; save them.
3. For posting on behalf of a user: enable **OAuth 2.0** in the app's authentication settings, choose a client type (Native/SPA = public client, Web/Automated = confidential client with secret), and register the **callback URL** (exact match required).
4. Buy credits (pricing page). Without credits, requests are blocked.
5. Provide `X_CLIENT_ID` (and `X_CLIENT_SECRET` if confidential). Without these, Requirement 11.12 applies: dry-run only.

[U] Whether `http://127.0.0.1:<port>/...` or `http://localhost:<port>/...` is accepted as an X callback URL. The docs only say the redirect must match exactly and give `https://www.example.com`. Confirm in the Developer Console during setup; record the result in `docs/setup-x.md`. If rejected, the fallback is an HTTPS tunnel, which conflicts with the local-only goal. Escalate to the user if this fails.

### 3.3 Media upload for video [V]

Source: https://docs.x.com/x-api/media/quickstart/media-upload-chunked.md

The v2 flow uses dedicated paths. Do not send `command=INIT/APPEND/FINALIZE` to `POST /2/media/upload`; that is the "previous upload protocol".

1. `POST https://api.x.com/2/media/upload/initialize` JSON `{media_type:"video/mp4", total_bytes, media_category:"tweet_video"}` → `data.id`, `media_key`, `expires_after_secs: 86400`.
2. `POST /2/media/upload/{id}/append` multipart with `segment_index` (from 0) and `media` (chunk). **Keep each segment <= 5 MB (server maximum is 8 MB).**
3. `POST /2/media/upload/{id}/finalize` → optional `processing_info {state: pending, check_after_secs}`.
4. If `processing_info` is returned, poll `GET /2/media/upload?command=STATUS&media_id=...` until `succeeded` or `failed`.
5. `POST /2/tweets` JSON `{text, media:{media_ids:[id]}}` (Bearer = user access token).

Legacy v1.1 media upload endpoints still exist but are described as legacy (https://docs.x.com/x-api/getting-started/about-x-api.md: "Some media upload endpoints" remain in v1.1). Use v2 only.

Scopes for this flow: `media.write` (listed as "Upload media"), `tweet.write`, `tweet.read`, `users.read`, `offline.access` (https://docs.x.com/resources/fundamentals/authentication/oauth-2-0/authorization-code.md) [V]. [U] The doc does not state per endpoint that `media.write` is required for the v2 upload; the scope table says "Upload media". Request it.

Video limits and format (https://docs.x.com/x-api/media/quickstart/best-practices.md) [V]:
- Limits follow the **authenticated user's Premium/verified status, not the API plan**. Default accounts: video on a Post 0.5 s to **20 min**, 8 GB. Premium/verified: up to 125 min, 16 GB. Checked at upload and again at post creation (403 "not allowed to post a video longer than N minutes").
- Up to 4 photos, or 1 GIF, or 1 video per post.
- Recommended: H.264 High profile, AAC-LC audio (HE-AAC not supported), 30/60 fps (max 60), YUV 4:2:0, progressive, no open GOP, mono/stereo, 720x1280 portrait, aspect ratio between 1:3 and 3:1, dimensions between 32x32 and 1280x1024. Min bitrates suggested 5,000 kbps video / 128 kbps audio.
- **Consequence for mcp-media:** the export profile for X should be 720x1280, H.264 High, AAC-LC stereo, <= 60 fps. 1080x1920 exceeds the "1280x1024" advanced dimension bound; [U] whether 1080p portrait is accepted (the doc also says subscribed users can upload 1080p). Treat 720x1280 as the safe default.

### 3.4 Character limit [V]

Source: https://docs.x.com/fundamentals/counting-characters.md and the Create Post schema ("At most 280 characters unless the account has X Premium", https://docs.x.com/x-api/posts/create-post.md)

- 280 weighted units. Latin/punctuation = 1, **emoji = 2**, CJK = 2. Every URL = **23** (t.co). Hashtags count normally (`#` + tag). Normalization NFC. Official counter: `twitter-text` (https://github.com/twitter/twitter-text).
- The limit for Premium accounts is higher; the exact number is not in the pages I fetched [U]. Make the limit configurable (Requirement 9.3: "limit configured in the Social_Server": `X_POST_CHAR_LIMIT`, default 280) and count with `twitter-text`'s `parseTweet` (weighted length). [U] `twitter-text` npm package maintenance status was not checked; if it is unmaintained, implement the weights from the doc table (it is a 20-line function) and test against doc examples.

### 3.5 OAuth 2.0 PKCE [V]

Source: https://docs.x.com/resources/fundamentals/authentication/oauth-2-0/authorization-code.md

- Authorize URL: `https://x.com/i/oauth2/authorize?response_type=code&client_id=...&redirect_uri=...&scope=...&state=...&code_challenge=...&code_challenge_method=S256` (`S256` or `plain`; use S256). `state` up to 500 chars.
- Token endpoint: `POST https://api.x.com/2/oauth2/token` (form-encoded). Confidential clients send `Authorization: Basic base64(client_id:client_secret)`; public clients put `client_id` in the body.
- **Authorization code lifetime is 30 seconds**: exchange immediately in the callback handler.
- **Access token lifetime: 2 hours** by default. A refresh token is issued only if scope `offline.access` is requested. Refresh: `grant_type=refresh_token&refresh_token=...&client_id=...` to the same token endpoint.
- [U] Refresh token lifetime and **whether refresh tokens rotate on each use**. The page does not say. The xdk and twitter-api-v2 code both store the new `refresh_token` from the response; treat it as rotating: persist the new refresh token **in the same SQLite transaction** before using the new access token, and serialize refreshes with a per-platform mutex (two concurrent refreshes would invalidate each other).
- Revocation: `POST https://api.x.com/2/oauth2/revoke` appears in `twitter-api-v2`'s source (`revokeOAuth2Token`); I did not find it in the official docs pages fetched [U: official docs]. Treat revoke as best-effort (Requirement 12.7).
- Minimal scope set for posting + metrics: `tweet.read tweet.write users.read media.write offline.access`. `users.read` is needed to fetch the account handle (`GET /2/users/me`).

### 3.6 Metrics and which access allows them [V]

Source: https://docs.x.com/x-api/fundamentals/metrics.md

| Metric | Field | Auth |
|---|---|---|
| likes, replies, reposts, quotes, bookmarks, impressions | `public_metrics.{like_count, reply_count, retweet_count, quote_count, bookmark_count, impression_count}` | any |
| clicks, engagements | `non_public_metrics.*`, `organic_metrics.*` | user context, **own posts only, last 30 days only** |
| video views | `media.public_metrics.view_count` (via `expansions=attachments.media_keys&media.fields=...`) | any |
| video quartiles | `media.non_public_metrics.playback_{0,25,50,75,100}_count` | user context, own posts |

There are no tier gates in the current docs; access is by auth type and ownership. The 30-day window affects Requirement 13.1 (30 days) nicely. **Average view duration is not provided by X** → store `null` (Requirement 13.5). Derive a proxy only with the quartile counts, labelled as a derived estimate. Do not present it as a platform metric.

### 3.7 Rate limits [V]

Source: https://docs.x.com/x-api/fundamentals/rate-limits.md

- `POST /2/tweets`: 100 / 15 min per user, 10,000 / 24 h per app.
- `POST /2/media/upload/initialize`, `/append`, `/finalize`: 1,875 / 15 min per user (180,000 / 24 h per app); `GET /2/media/upload` (status): 1,000 / 15 min.
- `GET /2/tweets/:id`: 900 / 15 min per user. `GET /2/users/:id/tweets`: 900 / 15 min per user.
- Headers: `x-rate-limit-limit`, `x-rate-limit-remaining`, `x-rate-limit-reset` (Unix seconds). Map HTTP 429 to `RATE_LIMITED` with `retry_after = reset - now` (Requirements 11.6, 13.6). Also handle "credits exhausted" (blocked requests) as `PLATFORM_ERROR` with category `credits_exhausted` [U: exact status code and body not verified].

### 3.8 SDK choice

| | `@xdevplatform/xdk` | `twitter-api-v2` | raw `fetch` |
|---|---|---|---|
| Version | 0.7.0 (pre-1.0), published 2026-11-20; repo `xdevplatform/xdk-typescript` pushed 2026-11-21, not archived, MIT; official X SDK, "SDK generator for the X APIs" | 1.31.0 (2026-10-25), repo not archived, 1,555 stars; 1.31.0 notes include fixes for the v2 types and OAuth 1.0a exchange | none |
| v2 chunked upload | Yes (`media.initializeUpload/appendUpload/finalizeUpload/getUploadStatus` in the docs) | Yes: `v2.uploadMedia` calls `media/upload/initialize` (found in `dist/cjs/v2/client.v2.write.js`), reports progress | You write 4 calls |
| OAuth2 PKCE helpers | Yes (token exchange in `dist/index.js`) | Yes, plus `revokeOAuth2Token` | Needed anyway for state/PKCE control |
| Risk | Pre-1.0 API churn | Unofficial; slower to follow new endpoints | More code, but we control cancellation, retries, redaction |

Sources: `npm view`, GitHub API (`api.github.com/repos/xdevplatform/xdk`, `.../PLhery/node-twitter-api-v2`), package source in `node_modules` [V].

**Recommendation:** raw `fetch` behind the `Publisher` interface (Requirement 11.13). It is ~5 endpoints (token, refresh, initialize/append/finalize/status, create post, user lookup). That gives us: `AbortSignal` on every request, our own redaction, our own rate-limit mapping, no dependency churn from a 0.x SDK, and a trivial dry-run implementation. Keep `twitter-api-v2` as the fallback if the upload protocol proves fiddly (its `v2.uploadMedia` already implements the v2 flow).

---

## 4. YouTube

### 4.1 Shorts via `videos.insert` [V]

- Endpoint: `POST https://www.googleapis.com/upload/youtube/v3/videos` (https://developers.google.com/youtube/v3/docs/videos/insert). Max file 256 GB. Scope: `https://www.googleapis.com/auth/youtube.upload` (also `youtube`, `youtube.force-ssl`, `youtubepartner` accepted).
- **There is no Shorts flag in the API.** YouTube classifies a video as a Short by its properties: "Videos uploaded after December 8, 2025 [with] a square or vertical aspect ratio up to three minutes in length will be categorized as Shorts" (https://support.google.com/youtube/answer/10059070). So: **max 3 minutes, vertical or square**. Including `#Shorts` in the description is not required by this page but harmless; Requirement 9.4 asks for it. Keep it.
- Max resolution for Shorts: 1080p (same page).
- Title <= 100 chars; description <= 5000 bytes [U: the docs state 5000 bytes for `snippet.description`; check "bytes vs characters" in the `videos` resource doc before enforcing 5000 chars].
- Resumable upload (https://developers.google.com/youtube/v3/guides/using_resumable_upload_protocol) [V]:
  1. `POST https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status` with headers `Authorization: Bearer`, `Content-Type: application/json; charset=UTF-8`, `X-Upload-Content-Length`, `X-Upload-Content-Type: video/*`, JSON body `{snippet:{title,description,categoryId,tags}, status:{privacyStatus, selfDeclaredMadeForKids}}`. Response `200` with `Location` = session URI.
  2. `PUT <session URI>` with the bytes (single request, or chunks whose size is a multiple of 256 KB with `Content-Range: bytes a-b/total`; `308` = more needed). Final response `201` with the video resource (`id`).
  3. Resume: `PUT` with `Content-Range: bytes */TOTAL` returns `308` with a `Range` header telling what was received. The session URI "has a finite lifetime"; an expired one returns `404` (lifetime value not stated in the text I extracted [U]).
- `status.privacyStatus`: `public | unlisted | private`. If omitted, **default is public**; some uploads default to private depending on creator account settings. Always send it explicitly (Requirement 11.14).
- `status.selfDeclaredMadeForKids` is effectively mandatory in practice (audience choice in YouTube Studio); send `false` explicitly [U: not re-verified on the current insert page]. Also, from the 2026 revision history: `paidProductPlacementDetails.hasPaidProductPlacement` no longer defaults to false; send `{hasPaidProductPlacement:false}` explicitly (https://developers.google.com/youtube/v3/revision_history, entry above 3 Nov 2026) [V].

### 4.2 Quota and the "unverified project" policy [V]

- Default quota: **100 `videos.insert` calls/day** (own bucket, cost 1 each), **100 `search.list`/day**, and **10,000 units/day** for everything else; resets at midnight Pacific Time (https://developers.google.com/youtube/v3/determine_quota_cost). `videos.list` = 1 unit.
- History: 4 Dec 2025 changed upload cost from ~1600 to ~100 units; 1 Jun 2026 moved `videos.insert` and `search.list` to granular buckets (revision history).
- **2 Nov 2026: "Videos uploaded through `videos.insert` from unverified API projects are no longer restricted to private viewing mode. This change reverses the policy announced on July 28, 2020."** (revision history). The `insert` page repeats it: "Videos uploaded from unverified API projects are not restricted to private viewing mode."
- More than the default quota requires the API Compliance Audit / Quota Extension Form (revision history, 2021 entry; https://developers.google.com/youtube/v3/guides/quota_and_compliance_audits [U: page not fetched]). We do not need it: 100 uploads/day is plenty for this product.
- **OAuth consent screen verification is a separate thing** from the API audit. With publishing status "Testing", a refresh token for an external app **expires in 7 days** unless only basic profile scopes are used. Limit: 100 refresh tokens per Google account per client ID, the oldest is silently invalidated beyond that (https://developers.google.com/identity/protocols/oauth2) [V]. Also tokens unused for 6 months expire (same page).
  - For a hackathon/demo: in Testing mode the user must be listed as a **test user** and must re-connect weekly. `NEEDS_REAUTH` (Requirement 12.6) will trigger after 7 days; surface that clearly. "In production" status without verification shows the "unverified app" warning but works [U: exact current behavior of the warning and the 100-user cap for unverified apps; check https://support.google.com/cloud/answer/7454865].
  - `youtube.upload` and `yt-analytics.readonly`, `youtube.readonly` are sensitive/restricted-class scopes that need Google verification for production [U: sensitivity classification not shown on the scopes page I fetched (https://developers.google.com/identity/protocols/oauth2/scopes); verify in the Cloud console consent-screen UI].

### 4.3 OAuth 2.0 for desktop (loopback) with PKCE [V]

Source: https://developers.google.com/identity/protocols/oauth2/native-app

- "Always use PKCE" for installed apps. Parameters: `code_challenge`, `code_challenge_method=S256` (only supported values are S256 and plain), `state` (validate on response).
- **Loopback IP redirect:** `http://127.0.0.1:port` or `http://[::1]:port`; start an HTTP listener on a random available port and substitute the port. Loopback redirect is deprecated only for mobile apps. Custom URI schemes are not supported on Android/Chrome apps; the OOB flow is deprecated.
- Token request: `POST https://oauth2.googleapis.com/token` with `client_id`, `client_secret` (documented as optional for public clients), `code`, `code_verifier`, `grant_type=authorization_code`, `redirect_uri`.
- Refresh token is returned on first consent with `access_type=offline`; to re-obtain one, use `prompt=consent` (same page, line ~551) [V].
- Revoke: `POST https://oauth2.googleapis.com/revoke?token={token}` (same page) [V].
- For a client created as **Desktop app** in Google Cloud, loopback with any port works. If the Studio callback must be a fixed Studio URL (see §5), the client type must be **Web application** with `http://localhost:3000/api/oauth/google/callback` registered. [U] Whether Google accepts `http://localhost` redirect URIs for a Web client in Testing status: Google's policies allow http for localhost; verify in Console.

### 4.4 Metrics: Data API vs Analytics API [V]

| | Data API `videos.list?part=statistics` | YouTube Analytics API `reports.query` |
|---|---|---|
| Fields | `viewCount`, `likeCount`, `commentCount`, `favoriteCount` (https://developers.google.com/youtube/v3/docs/videos) | `views`, `likes`, `comments`, `shares`, `averageViewDuration`, `averageViewPercentage`, `engagedViews` (https://developers.google.com/youtube/analytics/metrics) |
| Latency | near real-time (the Analytics doc recommends `videos.list` for real-time stats) | **48 to 72 hours** processing delay; response omits the most recent days (https://developers.google.com/youtube/analytics/data_model; revision history "Data freshness and latency SLA") |
| Quota | 1 unit per `videos.list` (up to 50 ids per call) | separate Analytics API quota; query cost varies by report (https://developers.google.com/youtube/analytics/revision_history, "understanding quota usage") [U: daily default number not found] |
| Scope | `youtube.readonly` | `yt-analytics.readonly` **and now also `youtube.readonly`** |
| Shorts note | `viewCount` counts when a video begins to play (since 31 Mar 2025) | `engagedViews` retains the old "engaged" metric; `views` is the new start-to-play count |

`reports.query` example for one video: `GET https://youtubeanalytics.googleapis.com/v2/reports?ids=channel==MINE&startDate=YYYY-MM-DD&endDate=YYYY-MM-DD&metrics=views,likes,comments,shares,averageViewDuration,averageViewPercentage&filters=video==VIDEO_ID` [U: exact host/version path not re-fetched; confirmed `ids=channel==MINE` and `filters=video==...` syntax in the reference].

**Plan for Requirement 13/14:**
- Fast path: `videos.list` for views/likes/comments (shares and average view duration → `null`).
- Slow path: Analytics API for `shares`, `averageViewDuration`, `averageViewPercentage`; record `data_through` date in the snapshot. For posts < 3 days old, store `null` for these and set `analytics_pending: true`. Never substitute zero (Requirement 13.5).

### 4.5 `googleapis` vs raw fetch [V]

`googleapis@190.0.0`: 246 MB unpacked, engines Node >=22; repo `googleapis/google-api-nodejs-client` pushed 2026-11-18 (active). `google-auth-library@11.3.4`, Node >=22. Our surface is: token exchange, refresh, revoke, resumable insert, `videos.list`, `reports.query`, `channels.list?mine=true` (account handle). **Recommend raw `fetch`**: smaller install, `AbortSignal` on every call, full control of the resumable session persistence (needed for idempotency, §7). If the team prefers a library, use `google-auth-library` only for OAuth.

---

## 5. Local OAuth callback pattern (Next.js Studio + stdio MCP server)

### 5.1 Who owns the HTTP callback

| Option | Pros | Cons |
|---|---|---|
| A. mcp-social opens a temporary loopback listener (`127.0.0.1:random`) | Stdio server owns the whole flow (matches Requirement 12.2 wording); Google loopback pattern is official | Needs an HTTP surface in the stdio process (spec says it has none); **X requires an exactly matching registered callback**, so a random port does not work and a fixed port can collide [U]; two processes (agent-role and studio-role) would both try to bind; the listener stays open to any local process during the flow |
| B. Studio route `/api/oauth/[platform]/callback` receives the redirect and hands `{state, code}` to mcp-social via a privileged tool | Fixed, registrable callback URL (works for X and Google web clients); reuses the Studio's already-running HTTP server; the user's browser is already on the Studio; mcp-social needs no HTTP | The route is reachable by any page in the user's browser (CSRF/login-CSRF) → fully mitigated by `state` + PKCE held by mcp-social |

**Recommendation: B.** mcp-social still "runs the flow and validates `state`" (Requirement 12.2) because state generation, PKCE verifier storage, `state` comparison, code exchange, token encryption and storage all happen inside mcp-social. The Studio route is only a courier. Record this as an explicit design interpretation of Requirement 12.2.

Flow:

1. User clicks Connect. Studio backend calls privileged tool `auth_begin({platform})` on mcp-social (studio-role connection, §6).
2. mcp-social generates `state` (32 random bytes, base64url), `code_verifier` (32 random bytes, base64url, 43 chars) and `code_challenge = base64url(sha256(verifier))`. It stores `{platform, sha256(state), verifier (encrypted), redirect_uri, expires_at = now+5min}` in `oauth_pending` (SQLite) and returns **only** `{authorize_url, expires_at}`. The verifier never leaves mcp-social.
3. Studio opens `authorize_url` in the browser.
4. Provider redirects the browser to `http://localhost:3000/api/oauth/<platform>/callback?code=...&state=...`.
5. The route handler calls privileged tool `auth_complete({platform, state, code})`; it never logs `code`. It renders a plain "You can close this tab" page, and the UI polls `connection_status`.
6. mcp-social: looks up `sha256(state)` via `timingSafeEqual`, checks platform match, not expired, **deletes the row first (single-use)**, exchanges the code (30 s window for X) with the verifier, fetches the account handle, encrypts and stores tokens, writes `connections` row state `CONNECTED`.
7. Expiry: pending rows older than 5 minutes are rejected with `AUTH_TIMEOUT` and purged (Requirement 12.9). A timer in mcp-social also cleans up. `auth_complete` after expiry returns `AUTH_TIMEOUT`; `auth_cancel` exists for the UI Cancel button.

Hardening:
- Bind Next.js to `127.0.0.1` for the dev/demo server. Validate `Host` is `localhost:3000`/`127.0.0.1:3000` in the route.
- `state` check is the CSRF defense; also require the callback request to carry no `Origin` from a foreign site where present [U: browsers don't send Origin on top-level GET navigations; rely on state].
- Do not put `code` or `state` into any tool result shown to the Agent. `auth_*` tools are not in the Agent's tool list (§6).
- Redirect URIs must match exactly (X: https://docs.x.com/resources/fundamentals/authentication/oauth-2-0/authorization-code.md; Google web client: Console).
- Log redaction: never log URLs containing `code=` or `state=`.

### 5.2 Token storage and encryption at rest (Requirement 12.4)

Where: in mcp-social's own SQLite DB, table `connections(platform PK, account_id, handle, state, access_token_enc, refresh_token_enc, expires_at, scopes, updated_at)`. File mode `0600` for `data/` files (`fs.chmodSync`). mcp-analytics needs tokens for live metrics. **Do not give analytics the social DB's token columns**: the read-only view (§2.4) excludes them. For live fetches, analytics needs its own access. Options: (1) analytics asks mcp-social through the Studio (tool `get_access_token`; violates "no tool returns raw tokens", rejected); (2) mcp-social exposes a studio-role/agent-hidden tool `fetch_metrics_raw(platform, post_ids)` that performs the platform GET and returns metrics only; analytics calls it... but servers don't call each other; (3) analytics decrypts tokens itself with the same `POLTERGEIST_SECRET_KEY` from a read-only `connections` view that exposes encrypted tokens. Option 3 is simplest, but then analytics would refresh tokens (write) and conflict with social. **Recommended design decision (open, needs your call):** put platform *read* calls for metrics inside mcp-social as the studio-role-only/agent-visible tool `platform_metrics_fetch` and let mcp-analytics receive the numbers through the Studio's MCP_Router (router passes result between servers) or, simpler, treat mcp-analytics as the owner of metric fetching and give it read-only access to `connections` rows with tokens encrypted, with refresh performed only by mcp-social (analytics returns `AUTH_REQUIRED` when the stored access token is expired and asks the router to call `connection_refresh` on mcp-social). I list this under "Open questions" below because it affects the design more than any other item in this document.

Encryption (Node `node:crypto`, https://nodejs.org/api/crypto.html; tested on Node 24.19.0):

- **AES-256-GCM**, random 12-byte IV per encryption, 16-byte auth tag, **AAD = `"poltergeist:v1:" + platform + ":" + account_id`** so ciphertext cannot be swapped between rows.
- Key: `POLTERGEIST_SECRET_KEY` = 32 random bytes in base64 (`openssl rand -base64 32`). Derive purpose-specific subkeys with **HKDF-SHA256** (`crypto.hkdfSync('sha256', master, salt, info, 32)`) with `info = 'token-encryption'` for AES and `'approval-token'` for HMAC. This prevents key reuse across purposes. If a user supplies a passphrase instead, run it through `crypto.scryptSync` first; reject keys shorter than 32 bytes at startup with a clear error (Requirement 12.4 requires the env var; fail closed if missing: connections unavailable, dry-run still works).
- Envelope: `base64url( version(1) | kid(1) | iv(12) | tag(16) | ciphertext )`.

```ts
const kEnc = Buffer.from(hkdfSync('sha256', MASTER, Buffer.from('poltergeist/v1'), 'token-encryption', 32));
export function encrypt(plain: string, aad: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', kEnc, iv, { authTagLength: 16 });
  c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return Buffer.concat([Buffer.from([1]), iv, c.getAuthTag(), ct]).toString('base64url');
}
export function decrypt(blob: string, aad: string): string {
  const b = Buffer.from(blob, 'base64url');
  const d = createDecipheriv('aes-256-gcm', kEnc, b.subarray(1, 13), { authTagLength: 16 });
  d.setAAD(Buffer.from(aad)); d.setAuthTag(b.subarray(13, 29));
  return Buffer.concat([d.update(b.subarray(29)), d.final()]).toString('utf8');
}
```

Tested: round trip works; decrypting with a different AAD fails with `Unsupported state or unable to authenticate data` [V, run].

Key rotation: add a `kid` byte to the envelope and accept `POLTERGEIST_SECRET_KEY` (current) and `POLTERGEIST_SECRET_KEY_PREV` (old). On startup, decrypt with whichever kid matches and re-encrypt rows with the current key inside one transaction. Rotating the HMAC subkey only invalidates outstanding approval tokens (10 min TTL), which is harmless. Changing the key without `_PREV` makes stored tokens unreadable: the server must mark connections `NEEDS_REAUTH` instead of crashing.

---

## 6. Approval-token design (Requirements 10.2 to 10.7, 10.11, 12.10)

### 6.1 Core weakness and the structural fix

If the approve tool is in the same tool list as everything else, the LLM can call it with any arguments. A token check alone does not help if the LLM can also obtain a token. Defense must be structural:

1. The LLM never sees a tool that mints, accepts or verifies approval, or touches OAuth/connections.
2. The secret needed to mint tokens exists only in the Studio backend process; the process that serves the LLM does not have it.

**Two-role design, one binary:** mcp-social starts with `POLTERGEIST_ROLE=agent|studio` (env or `--role`).

| Tool | `agent` role | `studio` role |
|---|---|---|
| `draft_create`, `draft_update`, `draft_list`, `draft_get` | yes | yes |
| `publish` (requires state `APPROVED`) | yes | yes |
| `connection_status` (no tokens) | yes | yes |
| `draft_approve({draft_id, approval_token})` | **not registered** | yes |
| `auth_begin`, `auth_complete`, `auth_cancel`, `connection_disconnect` | **not registered** | yes |

- Tools not registered cannot be called: the SDK returns an unknown-tool error, and `tools/list` omits them. They exist neither in the schema nor in the process.
- The Studio's MCP_Router spawns **two** stdio connections to the same server file: the `agent` connection (its tools are exposed to the LLM) and the `studio` connection (used only by Studio backend code: approve button handler, OAuth route handlers). Only the `studio` child gets `POLTERGEIST_SECRET_KEY` (for the HMAC subkey and token decryption) in its `env`; `StdioClientTransport` passes only a safe default env plus what you list [V, source]. The `agent` child still needs the encryption key for platform calls in `publish` (it must decrypt access tokens), but it does **not need the approval HMAC subkey**. Derive subkeys so the agent role can compute only `token-encryption` from a separate env var: `POLTERGEIST_SECRET_KEY` (encryption master, both roles) vs `POLTERGEIST_APPROVAL_KEY` (HMAC, Studio + studio-role only). Spec says one key env var for encryption (12.4); the approval secret is a second env var, not in `.kiro/settings/mcp.json` (Requirement 3.2: names only).
- Both processes write to the same SQLite file; WAL + `busy_timeout` + `BEGIN IMMEDIATE` handle this.
- `.kiro/settings/mcp.json` (used when Kiro IDE runs the servers directly, Requirement 3.1) defines only the `agent` role. Kiro also supports `disabledTools` to omit tools from the agent (https://kiro.dev/docs/mcp/configuration/) [V] as defense in depth.
- Residual risk [accepted]: if the Studio's LLM runner had shell access it could read `.env`. The Studio agent has no shell tool (Requirement 16 should state this).

### 6.2 MCP_Router filtering

```ts
// Studio backend
const agentConn  = await connect('social', { env: { POLTERGEIST_ROLE: 'agent',  POLTERGEIST_SECRET_KEY, ... } });
const studioConn = await connect('social', { env: { POLTERGEIST_ROLE: 'studio', POLTERGEIST_SECRET_KEY, POLTERGEIST_APPROVAL_KEY, ... } });

// LLM-visible tools = union of tools/list from the agent connections, additionally filtered by an allowlist:
const AGENT_TOOLS = new Set(['draft_create','draft_update','draft_list','draft_get','publish','connection_status', /* media + analytics tools */]);
const llmTools = (await agentConn.listTools()).tools.filter(t => AGENT_TOOLS.has(t.name));
// Dispatch: the LLM's tool call is routed ONLY via agent connections; names not in AGENT_TOOLS are rejected by the router before dispatch.
// Studio-only calls (approve, auth_*) are plain TypeScript functions in Studio route handlers using studioConn; they are never in the model's tool list.
```

Two layers: (1) role-based registration inside the server; (2) router-side allowlist. Both must fail independently.

### 6.3 Token format (HMAC, single-use, content-bound)

`token = base64url(JSON(claims)) + "." + base64url(HMAC-SHA256(approvalKey, "approve.v1." + base64url(JSON(claims))))`

Claims: `{ v:1, aud:"poltergeist-social", act:"approve", draft: <id>, rev: <draft revision int>, h: <content hash hex>, jti: <uuid>, iat, exp = iat + 600_000 ms }`.

Content hash: SHA-256 of canonical JSON of `{platform, caption, hashtags (ordered), clip}` where `clip` = `{realpath, size, mtimeMs}` [decision: hashing the whole video on each approval is slow; if you want byte-level binding, store `clip_sha256` computed once at draft creation and re-verified at publish time; recommended for the final design, cost ≈ 1 s per 100 MB]. Include the target account id (Requirement 10.10 shows the account on the card; bind it too).

Verification in `draft_approve` (all inside one `BEGIN IMMEDIATE` transaction, tested locally):

1. Recompute HMAC; compare with `timingSafeEqual` (check lengths first). Fail → `APPROVAL_INVALID`.
2. `exp < now` → `APPROVAL_INVALID` (expired).
3. Load draft; if hash/rev differ from current → `STALE_APPROVAL` (Requirement 10.6). Order: signature, expiry, then staleness, so stale ≠ forged.
4. Draft state must be `PENDING_APPROVAL` else `INVALID_TRANSITION`.
5. `INSERT INTO approval_tokens(jti, draft_id, used_at)`: a primary-key collision means replay → `APPROVAL_INVALID` (used). The token is consumed only after steps 1 to 4 pass.
6. `UPDATE drafts SET state='APPROVED' WHERE id=? AND state='PENDING_APPROVAL' AND revision=?` (compare-and-swap) and insert the audit row (`actor='user'`).

Local test results [V, run]: approve OK → replay rejected (`used`) → tampered signature rejected → changed caption rejected as `STALE_APPROVAL`.

Edge behaviors:
- Editing an APPROVED draft: `UPDATE ... SET revision = revision+1, state='PENDING_APPROVAL'` and audit (Requirement 9.6). Old tokens fail at step 3 (rev/hash mismatch).
- Purge `approval_tokens` rows older than 24 h (expired tokens cannot be replayed anyway because `exp` is checked first).
- Token is minted by the Studio only inside the HTTP handler for the card's Approve button (a real user event; require same-origin `POST` + a per-session CSRF token for the Studio's own API). The model's message stream has no path to this handler.
- The Studio mints a token for exactly the revision/hash it rendered on the card (Requirement 10.10), by reading the draft through `studioConn` immediately before minting and echoing the exact fields shown to the user.

---

## 7. Idempotency, audit, and state machine

### 7.1 State machine in TypeScript

Keep states as a closed union and a single transition table. All writes go through one function.

```ts
type DraftState = 'PENDING_APPROVAL' | 'APPROVED' | 'PUBLISHED';
type Actor = 'user' | 'system';
const TRANSITIONS: Record<string, { from: DraftState; to: DraftState }> = {
  approve:    { from: 'PENDING_APPROVAL', to: 'APPROVED' },     // Req 10.1
  publish:    { from: 'APPROVED',        to: 'PUBLISHED' },    // Req 10.1
  edit_reset: { from: 'APPROVED',        to: 'PENDING_APPROVAL' }, // Req 9.6
  // Req 11.7 (retry) keeps APPROVED -> APPROVED, so it is not a transition.
};
function transition(db: Database, draftId: string, event: keyof typeof TRANSITIONS, actor: Actor, detail?: unknown) {
  const t = TRANSITIONS[event];
  const r = db.prepare(`UPDATE drafts SET state=?, updated_at=? WHERE id=? AND state=?`).run(t.to, now(), draftId, t.from);
  if (r.changes !== 1) throw new ToolError('INVALID_TRANSITION', `Cannot ${event} from current state`);
  db.prepare(`INSERT INTO audit(draft_id, prev_state, new_state, actor, at, detail) VALUES (?,?,?,?,?,?)`)
    .run(draftId, t.from, t.to, actor, now(), detail ? JSON.stringify(redact(detail)) : null);
}
```

Add a SQLite `CHECK(state IN (...))` and a trigger that rejects direct `UPDATE ... SET state` not matching the table is optional [U: defense in depth; a trigger encoding the allowed pairs is ~8 lines of SQL]. No XState needed for 3 states; a library adds weight for no gain. Property-test the table: every (from, event) pair outside the table throws.

Audit: `audit` is append-only (no UPDATE/DELETE statements anywhere; optionally `CREATE TRIGGER ... BEFORE UPDATE/DELETE ... RAISE(ABORT)`). Failure records (Requirement 11.5) use the same table with `prev_state = new_state = 'APPROVED'` and `detail` = `{event:'publish_failed', category, status}`; note "platform's error category", never raw tokens or full response bodies. Redact with a shared `redact()` (regex for `access_token`, `refresh_token`, `Bearer ...`, `code=`, user home path).

### 7.2 Publish idempotency (Requirement 11.8)

Key: `idempotency_key = "publish:" + draft_id` (one key per draft; Requirement 11.8). Because content edits reset to `PENDING_APPROVAL` and a new approval happens before the next publish, one key per draft is sufficient while state is the guard.

```
publish(draftId):
  BEGIN IMMEDIATE
    d = SELECT ... FROM drafts WHERE id=?
    if d.state == PUBLISHED:            return existing post (type "post")            -- 11.8
    if d.state != APPROVED:             return NOT_APPROVED  (no platform contact)    -- 10.8
    if !exists(clip_path):              return FILE_NOT_FOUND                         -- 11.9
    a = SELECT * FROM publish_attempts WHERE idempotency_key=?
    if a is null:       INSERT (key, draft_id, status='IN_PROGRESS', lease_until = now+15min)
    elif a.status == 'IN_PROGRESS' and a.lease_until > now:  return PUBLISH_IN_PROGRESS (retryable)
    else:               reuse a, set lease (resume)
  COMMIT
  -- outside the transaction (network):
  run platform publish, persisting checkpoints into publish_attempts as they appear:
     X:       media_id (after initialize), media_ready (after finalize/status), then create post
     YouTube: resumable session URI (after initiate), bytes_uploaded, then video id
  BEGIN IMMEDIATE
    UPDATE publish_attempts SET status='SUCCEEDED', platform_post_id, url
    transition(draft, 'publish', 'system')  + INSERT posts(...)
  COMMIT
  on platform error: UPDATE publish_attempts SET status='FAILED', error_category=...; audit failure; draft stays APPROVED (11.5)
```

Crash windows and mitigations:
- Platform created the post but the process died before the second transaction: on the next `publish`, the attempt row is stale `IN_PROGRESS`. Reconcile before re-posting:
  - YouTube: if a session URI is stored, `PUT Content-Range: bytes */TOTAL` returns the received range; if complete, the response carries the video resource [V, resumable protocol doc]. If the session expired (404), list the channel's recent uploads ([U]: `playlistItems.list` on the uploads playlist, 1 unit) and match by title and `publishedAt` window before uploading again.
  - X: `POST /2/tweets` has no documented idempotency key [U]. Before re-posting a stale attempt that reached the "create post" step, look at your own recent posts (`GET /2/users/:id/tweets`, owned-read price $0.001/resource) for matching text and `created_at >= attempt.started_at`; if found, adopt it. The `media_id` from step 1 is reusable for 24 h (`expires_after_secs: 86400`) [V], so a retry need not re-upload.
- Duplicate content rejections from the platform should be treated as `PLATFORM_ERROR` category `duplicate`; [U] exact X error shape for duplicate posts not verified.
- Concurrent publish calls for the same draft: the second sees a fresh lease and returns `PUBLISH_IN_PROGRESS`; no second platform call.
- Retry after failure (Requirement 11.7): allowed while state is `APPROVED`; hash was not changed or the edit would have reset the state.
- Dry-run (Requirement 11.10 to 11.12): the `DryRunPublisher` goes through the same flow, writes a `posts` row with `dry_run=1` and a synthetic id (`dryrun_<uuid>`), and the same state transition (the draft becomes `PUBLISHED`). Metrics for these are `synthetic:true` (Requirement 13.9). Keep `dry_run` in the `posts` table so analytics can distinguish.

### 7.3 Publisher interface (Requirement 11.13)

```ts
interface Publisher {
  platform: 'x' | 'youtube';
  ensureAuth(signal: AbortSignal): Promise<void>;          // refresh when within 5 min of expiry (12.5); throws ToolError('AUTH_REQUIRED')
  publish(d: DraftSnapshot, ck: Checkpoint, ctx: { signal: AbortSignal; progress: (done: number, total?: number) => Promise<void> }): Promise<{ postId: string; url: string }>;
}
// Implementations: XPublisher, YouTubePublisher, DryRunPublisher. The factory picks DryRun when DEMO/DRY_RUN is set, or when X creds are absent.
```

Map platform errors to `PLATFORM_ERROR {category}`: `auth`, `rate_limit` (→ `RATE_LIMITED` with `retry_after_seconds`), `invalid_media`, `forbidden_duration` (X 403 for video length), `quota` (YouTube `quotaExceeded`), `network`, `credits_exhausted` (X), `unknown`.

---

## 8. Decisions to carry into design.md

1. **SDK:** `@modelcontextprotocol/server@^2.4` and `@modelcontextprotocol/client@^2.4` (stable v2 line, spec 2026-07-28; serves older clients). `McpServer.registerTool` + `serveStdio`. Zod 4 (`zod/v4`). Do not use the v1 package.
2. **Tool helper `defineTool`:** wraps the Zod schema with a never-failing `~standard.validate` so invalid input becomes `INVALID_INPUT` with `details:[{field,reason}]`; catches `ToolError` → Structured_Error; catches everything else → `INTERNAL_ERROR` (stack to stderr, generic message to the model, since the SDK echoes thrown messages).
3. **Result shapes:** each tool declares an `outputSchema` with a `type` literal; success returns `structuredContent` (+ JSON text); errors return `isError:true` with `structuredContent:{type:'error', error:{code,message,details}}` (output validation is skipped for errors).
4. **stdout hygiene:** redirect `console.log/info/debug` to stderr in the first import; lint ban; CI spawn test; one `redact()` for all logs and errors.
5. **Cancellation/progress:** honor `ctx.mcpReq.signal` in every `fetch` and between upload chunks; send progress via `ctx.mcpReq.notify` when `_meta.progressToken` exists. Router uses client `timeout`, `resetTimeoutOnProgress`, `signal`.
6. **SQLite:** `better-sqlite3@^13` on Node 24 LTS (>=22); WAL, `foreign_keys=ON`, `busy_timeout=5000` on every connection; embedded migrations + `PRAGMA user_version`, each in `BEGIN IMMEDIATE`; exit(1) on failure; `node:sqlite` is the swap-in option when it leaves "release candidate". Isolate behind `db.ts`.
7. **Analytics reads social data** through a read-only connection to a versioned view `v_published_posts_v1` (no token columns, no drafts bodies beyond what séance needs). Separate `analytics.db` for snapshots and séances.
8. **X:** pay-per-usage only; costs $0.015/post, **$0.20 with a URL**: warn on URLs in captions. Use v2 chunked upload (`/2/media/upload/initialize|append|finalize`, `GET ...?command=STATUS`), chunks <= 5 MB, `media_category=tweet_video`. Scopes: `tweet.read tweet.write users.read media.write offline.access`. Raw `fetch` behind `Publisher`. Export profile for X: 720x1280, H.264 High, AAC-LC, <= 60 fps, <= 20 min (default accounts; configurable). Count characters with the weighted rules (emoji 2, URL 23); limit configurable, default 280.
9. **X metrics:** public metrics from any auth; `non_public`/`organic` only for own posts in the last 30 days. Average view duration is not available from X → `null`. Prefer `GET /2/users/:id/tweets` (owned read $0.001) for batches.
10. **YouTube:** raw `fetch`; resumable upload with the session URI persisted in `publish_attempts`; always send `privacyStatus`, `selfDeclaredMadeForKids`, and `paidProductPlacementDetails.hasPaidProductPlacement:false`. Shorts = vertical or square, <= 3 min (no API flag); keep `#Shorts` in the description. Default quota 100 uploads/day. Unverified projects are no longer private-locked (since 2 Nov 2026); keep `private` as the product default.
11. **YouTube scopes:** `youtube.upload` + `youtube.readonly` + `yt-analytics.readonly` (Analytics `reports.query` needs `youtube.readonly` as well). Metrics: `videos.list` (fast; views/likes/comments) plus Analytics API (shares, average view duration/percentage, 48 to 72 h latency → `null` until available).
12. **Consent screen in Testing mode:** refresh tokens expire after 7 days → expect `NEEDS_REAUTH` weekly; document test-user setup. Desktop client: loopback + PKCE; or Web client with the Studio callback.
13. **OAuth ownership:** Studio route is the HTTP courier; mcp-social owns `state`, PKCE verifier, code exchange and token storage (pending flow in SQLite, 5-minute TTL, single-use, `timingSafeEqual`). Verifier never leaves mcp-social. `auth_*` tools exist only in the studio role.
14. **Token encryption:** AES-256-GCM, 12-byte IV, AAD binds platform+account, HKDF-SHA256 subkeys from a 32-byte `POLTERGEIST_SECRET_KEY`, envelope with version+kid, `_PREV` key for rotation with lazy re-encryption; missing/wrong key → `NEEDS_REAUTH`, never a crash.
15. **Approval tokens:** HMAC-SHA256 over claims `{draft, rev, h (content hash), jti, exp = 10 min, aud, act}`, `jti` consumed in the same SQLite transaction as the CAS state update; error precedence: signature → expiry → stale → state. Content hash covers platform, caption, hashtags, clip (path+size+mtime, or stored `clip_sha256`) and target account.
16. **Role separation:** mcp-social runs as `agent` (LLM-visible tools) and `studio` (approve, auth, disconnect) roles from one binary; the approval HMAC key (`POLTERGEIST_APPROVAL_KEY`) is only in the studio-role process env. The MCP_Router never exposes studio-role tools to the model, and also applies an allowlist. Add "agent has no shell/file tools" to Requirement 16.
17. **Idempotency:** per-draft key; `publish_attempts` with lease and checkpoints (X `media_id`, YouTube session URI); reconcile before re-posting after a crash; `PUBLISHED` returns the existing post.
18. **State machine:** 3 states, one transition table, CAS `UPDATE ... WHERE state=?`, audit row in the same transaction; no state-machine library.

### Open questions for the user or for setup-time verification

- Does X accept `http://localhost`/`127.0.0.1` callback URLs for OAuth 2.0 apps? [U]
- Does X rotate refresh tokens on use, and what is their lifetime? [U]
- How should mcp-analytics get live-metrics access without raw tokens passing through the agent? (§5.2: read-only encrypted `connections` view + refresh only in social, versus moving platform metric reads into mcp-social.) Needs a decision in design.md.
- Does a credit-less or Free account still allow `POST /2/tweets`? Docs show pay-per-use only [U]; the demo needs at least a small credit purchase (the $20 starter credit may cover it).
- Google: sensitivity class of the three scopes and consent-screen verification requirements for production [U].

### Sources (primary)

- MCP TS SDK v2 docs: https://ts.sdk.modelcontextprotocol.io/v2/ (servers/tools, servers/errors, serving/stdio, serving/http, testing, migration/upgrade-to-v2); npm `@modelcontextprotocol/server|client|core|sdk`; repo https://github.com/modelcontextprotocol/typescript-sdk
- Node: https://nodejs.org/docs/latest-v24.x/api/sqlite.html, https://nodejs.org/dist/index.json, https://nodejs.org/api/crypto.html
- better-sqlite3: https://github.com/WiseLibs/better-sqlite3 (README, docs/troubleshooting.md); libsql: https://github.com/tursodatabase/libsql-js
- X: https://docs.x.com/x-api/getting-started/pricing, /getting-access.md, /about-x-api.md; https://docs.x.com/x-api/media/quickstart/media-upload-chunked.md, /best-practices.md; https://docs.x.com/x-api/fundamentals/metrics.md, /rate-limits.md; https://docs.x.com/fundamentals/counting-characters.md; https://docs.x.com/x-api/posts/create-post.md; https://docs.x.com/resources/fundamentals/authentication/oauth-2-0/authorization-code.md; SDKs https://github.com/xdevplatform/xdk-typescript, https://github.com/PLhery/node-twitter-api-v2
- YouTube: https://developers.google.com/youtube/v3/docs/videos/insert, /determine_quota_cost, /revision_history, /guides/using_resumable_upload_protocol, /guides/uploading_a_video; https://developers.google.com/youtube/analytics/reference/reports/query, /metrics, /data_model; https://support.google.com/youtube/answer/10059070
- Google OAuth: https://developers.google.com/identity/protocols/oauth2, /native-app, /scopes
- Kiro MCP config (`disabledTools`): https://kiro.dev/docs/mcp/configuration/
- Local experiments: `/tmp/sdk/server.mjs`, `client.mjs`, `server2.mjs`, `c2.mjs` (SDK behavior); `/tmp/sk/sketch.mjs` (migrations, AES-GCM, approval token, read-only DB). Not committed; the code above is the tested content.
