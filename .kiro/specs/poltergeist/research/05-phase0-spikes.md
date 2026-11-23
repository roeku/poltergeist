# Phase 0 spike results (2026-11-22)

## Environment (task 0.3)
- Node 24.19.0, npm 11.17, Python 3.12.14, `uv` present.
- Default Homebrew `ffmpeg` has no `ass` or `subtitles` filter (confirmed).
- Installed `brew install ffmpeg-full` (keg-only, does not replace `ffmpeg`). Version 9.0.2 with `ass`, `subtitles`, `sendcmd`, `scdet`, and `ffprobe`.
- Use `FFMPEG_BIN=/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg` and `FFPROBE_BIN=/opt/homebrew/opt/ffmpeg-full/bin/ffprobe`.

## Kiro MCP configuration (task 0.4, from docs; live IDE check deferred)
Source: https://kiro.dev/docs/mcp/configuration/
- `${VAR}` expansion works only for variables approved under the Kiro setting "Mcp Approved Env Vars". The user must approve each variable once. Design impact: document the approval step; keep hard-coded non-secret values in `mcp.json`.
- `disabledTools`, `disabled`, `autoApprove`, `env` are supported. Workspace config overrides user config, and servers hot-reload on save.
- `timeout` / `timeoutMs` is the server connection timeout in the CLI, not a per-tool-call timeout. No documented per-tool-call timeout. Design stands: long tools report progress and are idempotent and cached.
- Still to confirm in the IDE once a real server exists (Phase 2 checkpoint): protocol revision, handling of `isError` + `structuredContent`, behavior on long calls.

## Next.js spike (task 0.5)
- Next 16.4.6, React 19.3.0, Tailwind 4.3.3 scaffolded with `create-next-app`.
- TypeScript 7.0.2 works: `tsc --noEmit`, `next build`, and `eslint` pass. V4 resolved for the TS part.
- `next dev -H 127.0.0.1` binds loopback only. Requests via the LAN address were refused.
- `instrumentation.ts` `register()` with a `globalThis` singleton spawned the child once and reused it after route HMR edits (Turbopack dev). Only one child process existed.
- The scaffold enables `cacheComponents` and `partialPrefetching`. `cacheComponents` rejects `export const runtime`, so both were removed from `next.config.ts`. Route handlers run on the Node runtime by default.
- Importing `node:child_process` directly in `instrumentation.ts` produces an Edge-runtime warning. Put Node-only code in a separate module and import it dynamically inside the `NEXT_RUNTIME === 'nodejs'` branch.

## AI SDK v7 (V3, partly resolved)
- `ai@7.0.179` exports `createUIMessageStream`, `createUIMessageStreamResponse`, `dynamicTool`, `jsonSchema`, `isStepCount` (and still `stepCountIs`), `validateUIMessages`.
- `createAnthropic` and `createOpenAI` accept `apiKey`. Documented default env vars: `ANTHROPIC_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`. `createGoogle` is the Google factory name.
- Exact `onEnd` vs `onFinish` option names on the streaming helpers are still to be read from types when the chat route is written (task 20.2).

## Live Kiro IDE check (2026-11-22, after Phases 2 to 4)

- All three servers connected: `mcp-media` (7 tools), `mcp-social` (6), `mcp-analytics` (7). `mcp-social` showed none of the studio-role tools.
- The window had to be reloaded after the first config was written. Kiro's file watcher did not see a `.kiro/settings` folder created while the window was open.
- `NOT_APPROVED`, `INVALID_INPUT` (missing field, malformed id) and `LIMIT_EXCEEDED` all reached the agent as structured errors. It explained each in plain language, quoted the field and the limit, and told the user to click Approve on the card instead of trying to approve.
- One chained request (inspect, transcribe, analyze signals, render) ran 8 tool calls in 32 s with no timeout and produced a 1080x1920 clip with 3 caption cues.
- Not inspected: the raw JSON of a tool result, and the protocol revision Kiro negotiates. The agent's wording matched the structured details, so the shape is reaching it.
- Agent behavior worth carrying into the Studio's system prompt: with no face found it noted that a centre crop of a 16:9 source may cut off the sides. It should offer the `blur` reframe in that case.
