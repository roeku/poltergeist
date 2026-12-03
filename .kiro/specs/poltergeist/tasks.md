# Implementation Plan: Poltergeist

Tasks follow `design.md`. Each task lists the requirements it satisfies. Tasks marked `*` are optional polish. Every phase ends with a checkpoint that must pass before the next phase starts. Run `npm run verify` (type check, lint, Vitest, pytest) at each checkpoint once it exists (task 1.4).

Build order is chosen so the riskiest, least-known items are proven first: Kiro MCP behavior (V1, V2), ffmpeg with libass, and the approval gate.

## Phase 0: Scaffold and Verification

- [ ] 0. Scaffold and de-risk
  - [x] 0.1 Create the repository skeleton: npm workspaces (`apps/studio`, `servers/*`, `servers/shared-ts`), `.gitignore` (`data/`, `.env*` except `.env.example`), `LICENSE` (MIT), empty `README.md`, `.env.example` listing every variable in design 3.6.
    - _Requirements: 15.6, 16.3, 19.6_
  - [x] 0.2 Create `.kiro/steering/product.md`, `tech.md`, `mcp-rules.md` (stdout hygiene, validation, Structured_Error, no secrets in results, the approval rule).
    - _Requirements: 19.5_
  - [x] 0.3 Verify environment: Node 24, `uv`, Python 3.12, an ffmpeg build with `libass` (`brew install ffmpeg-full`, set `FFMPEG_BIN`). Record the result in `README.md` prerequisites.
    - _Requirements: 4.5, 7.4 (design V5)_
  - [x] 0.4 Spike: a 20-line stdio MCP server in TypeScript and one in Python, added to `.kiro/settings/mcp.json`. Confirm in Kiro: server starts, tools list, `${VAR}` expansion works, `disabledTools` works, a tool that returns `isError` with `structuredContent` is shown, and note the tool-call timeout. Record findings in `research/05-kiro-mcp.md`. Delete the spikes. (Docs part done in `research/05-phase0-spikes.md`; the live IDE check moves to the Phase 2 checkpoint, using the real `mcp-social` server instead of a throwaway spike.)
    - _Requirements: 3.1, 3.2 (design V1, V2)_
  - [x] 0.5 Spike: scaffold Next.js 16 with `create-next-app`, check TypeScript 7 compatibility (fall back to latest 5.x if it fails), confirm `instrumentation.ts` plus a `globalThis` singleton survives Turbopack hot reload and that `next dev -H 127.0.0.1` binds loopback only. Check AI SDK v7 provider factory options and `createUIMessageStream` names (V3, V4). Record findings in `research/06-studio-spike.md`.
    - _Requirements: 16.1 (design V3, V4)_

- [x] 0.6 Checkpoint: spike findings recorded. If any spike contradicts `design.md`, update `design.md` before continuing.

## Phase 1: Shared TypeScript Foundation

- [x] 1. `shared-ts` package
  - [x] 1.1 `stdio-guard` (redirect `console.log/info/debug` to stderr), `logger` (structured stderr lines with level, timestamp, tool), `redact()` (bearer tokens, `sk-` keys, OAuth codes, secret env values, home path to `~`).
    - _Requirements: 3.4, 3.10, 16.4, 17.2_
  - [x] 1.2 Error model: `ToolError(code, message, details)`, the `ErrorCode` union from design 3.1, `toStructuredError()`.
    - _Requirements: 3.7, 3.8_
  - [x] 1.3 `defineTool` wrapper: Zod 4 input and output schemas, non-throwing validation producing `INVALID_INPUT` with `details.fields`, `ToolError` mapping, generic `INTERNAL_ERROR` with the stack to stderr only, success returned as `structuredContent` plus JSON text, `type` field required on outputs, progress helper, abort signal passthrough.
    - _Requirements: 3.6, 3.7, 3.8, 3.9, 3.11_
  - [x] 1.4 Tooling: ESLint rule banning `console.log`, Vitest config, root `npm run verify` that runs `tsc --noEmit`, lint, Vitest, and `uv run pytest`.
    - _Requirements: 18.8_
  - [x] 1.5 `db` helper (`better-sqlite3`): open with WAL, `foreign_keys=ON`, `busy_timeout=5000`; embedded SQL migrations tracked with `PRAGMA user_version`, each in `BEGIN IMMEDIATE`; exit code 1 and stderr reason on failure leaving the DB unchanged; read-only open helper; `chmod 0600` files.
    - _Requirements: 15.2, 15.3, 15.4, 15.5_
  - [x] 1.6 `crypto` helper: AES-256-GCM envelope (`version|kid|iv|tag|ciphertext`), HKDF-SHA256 per-purpose subkeys from `POLTERGEIST_SECRET_KEY`, AAD binding, `_PREV` rotation with lazy re-encryption, wrong or missing key returns a typed error.
    - _Requirements: 12.4, 2A.4_
  - [x] 1.7 Tests: `defineTool` invalid input, thrown error mapping, redaction cases, migration failure leaves DB unchanged, crypto round trip, tamper and wrong-AAD rejection, rotation.
    - _Requirements: 18.3_
  - [x]* 1.8 Test helper `spawnServer()` that starts a server over stdio, performs `initialize`, collects raw stdout lines, and asserts each parses as JSON-RPC.
    - _Requirements: 18.1, 18.2_

- [x] 1.9 Checkpoint: `npm run verify` passes.

## Phase 2: mcp-social

- [x] 2. Database and domain
  - [x] 2.1 Migration 1 from design 6.3: `connections`, `oauth_pending`, `drafts`, `draft_audit`, `used_tokens`, `publish_attempts`, `posts`, views `v_published_posts_v1` and `v_connections_v1`.
    - _Requirements: 9.2, 10.9, 15.1, 15.2_
  - [x] 2.2 Draft domain: content hash (canonical JSON, SHA-256), platform limit validation (X weighted character count with URL = 23 and emoji = 2, configurable limit default 280; YouTube title 100, description 5000, `#Shorts` added), `LIMIT_EXCEEDED` details.
    - _Requirements: 9.3, 9.4, 9.7_
  - [x] 2.3 Transition table and `transition()` using compare-and-swap `UPDATE ... WHERE state=? AND rev=?` plus an audit row in one transaction. `INVALID_TRANSITION` on zero rows. Editing an `APPROVED` draft returns it to `PENDING_APPROVAL`.
    - _Requirements: 9.6, 10.1, 10.9_
  - [x] 2.4 Tests: every `(state, event)` pair (allowed and rejected), audit rows written, concurrent approvals race to one winner.
    - _Requirements: 18.4_

- [x] 3. Server and agent-role tools
  - [x] 3.1 `index.ts`: parse `--role=agent|studio`, create `McpServer`, `serveStdio`, register only the role's tools.
    - _Requirements: 3.3, 10.12_
  - [x] 3.2 Agent tools: `create_draft`, `update_draft`, `get_draft`, `list_drafts`, `connection_status` (never returns tokens), `publish_draft` skeleton that returns `NOT_APPROVED` unless `APPROVED`.
    - _Requirements: 9.1, 9.5, 9.10, 10.8, 12.8_
  - [x] 3.3 Tests: spawn over stdio in each role; assert the agent role does not list `approve_draft`, `auth_*`, `disconnect`, or `connection_refresh`; bad input per tool returns `INVALID_INPUT`; stdout is JSON-RPC only.
    - _Requirements: 10.4, 18.1, 18.2, 18.3_

- [x] 4. Approval gate
  - [x] 4.1 Token module: HMAC-SHA256 over `{draft, rev, h, jti, exp, aud, act}`, 10-minute expiry, constant-time signature compare, key from `POLTERGEIST_APPROVAL_KEY` (present only in the studio role; absence disables approval).
    - _Requirements: 10.2, 10.5_
  - [x] 4.2 Studio-role tool `approve_draft { token }`: verify signature, expiry, content hash against the current draft (`STALE_APPROVAL`), then insert `jti` into `used_tokens` and compare-and-swap the state in one `BEGIN IMMEDIATE` transaction. Map failures to `APPROVAL_INVALID`. Audit actor `user`.
    - _Requirements: 10.2, 10.6, 10.7_
  - [x] 4.3 Tests: approve, replay, tampered payload, expired, stale hash after edit, wrong draft, wrong key, key absent.
    - _Requirements: 18.4_
  - [x] 4.4 Mock-publisher test: `publish_draft` on `PENDING_APPROVAL`, on a token-less path, and after a stale approval never calls `Publisher.publish`.
    - _Requirements: 10.8, 18.5_

- [x] 5. Publishing
  - [x] 5.1 `Publisher` interface and `dryrun` publisher (deterministic fake ID and URL, `dry_run: true`).
    - _Requirements: 11.10, 11.13_
  - [x] 5.2 `publish_draft` flow: state check, clip existence and SHA-256 check (`FILE_NOT_FOUND`), publisher selection (dry-run when demo mode, `POLTERGEIST_DRY_RUN`, or no credentials), lease in `publish_attempts`, reconcile after a crashed attempt, transactional `posts` insert and `PUBLISHED` transition, idempotent return for already published drafts, error mapping to `RATE_LIMITED` and `PLATFORM_ERROR` that keeps the draft `APPROVED` and writes an audit row.
    - _Requirements: 11.3, 11.5, 11.6, 11.7, 11.8, 11.9, 11.11, 11.12_
  - [x] 5.3 Tests: double publish returns the same post, crash between upload and post resumes via reconcile, retry after failure needs no new approval but a changed hash does, missing clip file does not contact the platform.
    - _Requirements: 11.7, 11.8, 11.9, 18.5_

- [x] 6. Credentials and OAuth
  - [x] 6.1 Token vault on top of `crypto`: store and read tokens, refresh when the access token expires within 5 minutes, `NEEDS_REAUTH` on refresh failure or key problems, revoke on disconnect.
    - _Requirements: 12.4, 12.5, 12.6, 12.7_
  - [x] 6.2 PKCE and pending flows: `auth_begin` (state, verifier stored encrypted, 5-minute TTL, returns authorization URL only) and `auth_complete { state, code }` (`timingSafeEqual`, single use, code exchange, scopes per design 6.5). Expired pending flows return `AUTH_TIMEOUT`.
    - _Requirements: 12.2, 12.3, 12.9_
  - [x] 6.3 `connection_refresh` and `disconnect` studio tools.
    - _Requirements: 12.7, 13.11_
  - [x] 6.4 Tests with a mocked token endpoint: state mismatch, replay, expiry, refresh failure, disconnect deletes tokens, no tool output contains token values.
    - _Requirements: 3.10, 12.10_

- [x] 7. Live publishers
  - [x] 7.1 YouTube publisher: resumable `videos.insert` with the session URI saved in the checkpoint, `privacyStatus` default `private`, `selfDeclaredMadeForKids=false`, `#Shorts` in the description, abort signal honored between chunks, progress notifications.
    - _Requirements: 11.2, 11.14, 3.11_
  - [x] 7.2 X publisher: v2 chunked media upload (`initialize`, `append` up to 5 MB, `finalize`, `STATUS` polling) then `POST /2/tweets`. Behind the same interface, disabled without credentials. URL cost warning flag on the draft result.
    - _Requirements: 11.1, 11.12, 9.11_
  - [x] 7.3 Tests against a local mock HTTP server for both publishers, including 429 handling and interrupted upload resume.
    - _Requirements: 11.5, 11.6_

- [x] 8. Checkpoint: `npm run verify` passes. Manual run: create a draft, approve it with a locally minted token, publish in dry-run, read the audit table.

## Phase 3: mcp-analytics

- [x] 9. Analytics server
  - [x] 9.1 Migration 1 (`snapshots`, `clip_features`, `seances`) and a read-only connection to the social DB through `v_published_posts_v1` and `v_connections_v1`. Separate DB files.
    - _Requirements: 13.3, 13.4, 15.1, 15.2_
  - [x] 9.2 `fetch_metrics`: window default 30 days, reuse snapshot within 5 minutes unless `force_refresh`, `NULL` for unavailable metrics, empty-window report without error, `stale: true` on rate limit, `AUTH_REQUIRED` with `refresh_needed` on expired tokens and `NEEDS_REAUTH`.
    - _Requirements: 13.1, 13.2, 13.5, 13.6, 13.7, 13.8, 13.10, 13.11_
  - [x] 9.3 Platform metric clients: X (`public_metrics`, plus `non_public` and `organic` for own posts within 30 days; average view duration `NULL`), YouTube (`videos.list` statistics; Analytics `reports.query` for shares and average view duration with `youtube.readonly` plus `yt-analytics.readonly`).
    - _Requirements: 13.2_
  - [x] 9.4 Synthetic metrics: deterministic seeded growth curves for demo mode and dry-run posts, `synthetic: true` per row.
    - _Requirements: 13.9, 19.1_
  - [x] 9.5 `get_post_timeseries`, `compare_posts` (rank by chosen metric, normalized per hour since publication, `sample_size`), `log_clip_features`, `save_seance`, `get_seance`, `list_seances`.
    - _Requirements: 14.1, 14.2, 14.9_
  - [x] 9.6 Tests: stdio protocol and stdout purity, invalid input for each tool, demo mode synthetic flag, `NULL` preserved, stale path, snapshot reuse, read-only DB cannot write.
    - _Requirements: 18.1, 18.2, 18.3, 18.7_

- [x] 10. Checkpoint: `npm run verify` passes. Manual run: publish two dry-run drafts, fetch synthetic metrics, compare, save a séance.

## Phase 4: mcp-media (Python)

- [x] 11. Foundations
  - [x] 11.1 `uv` project: Python 3.12, deps `mcp>=2.3,<3`, `faster-whisper==1.2.1`, `av>=16,<19`, `numpy`, `opencv-python-headless>=4.13,<5`, `pydantic`; dev deps `pytest`, `pytest-anyio`. Commit `uv.lock`.
    - _Requirements: 3.5_
  - [x] 11.2 `server.py`: logging to stderr as the first statement, `MediaServer(MCPServer)` subclass overriding `call_tool` to produce Structured_Error for `ValidationError`, `MediaError`, and unexpected exceptions (traceback to stderr). Models with `extra="forbid"`, `Literal` enums, and `type` literals on outputs.
    - _Requirements: 3.3 to 3.9_
  - [x] 11.3 `paths.py` (allowed roots, `resolve()` plus `is_relative_to`, output directory containment, ID regexes) and `cache.py` (`hashlib.file_digest`, atomic writes with `os.replace`, per-key locks, partial-file cleanup).
    - _Requirements: 4.6, 4.7, 5.4, 16.6_
  - [x] 11.4 `ffmpeg.py`: binary discovery with `FFMPEG_BIN`/`FFPROBE_BIN`, `libass` capability check, argv builders with `-nostdin`, `-progress pipe:1` parser, private temp cwd helper, cancellation that kills the process and cleans up. `media_health` tool.
    - _Requirements: 4.5, 16.6, 16.7, 17.4_
  - [x] 11.5 Tests: raw-pipe stdout purity (including an import-time print guard), invalid input per tool, symlink escape and `..` rejection, `DEPENDENCY_MISSING` path using a fake ffmpeg, server stays up after an exception.
    - _Requirements: 18.1, 18.2, 18.3_

- [x] 12. Ingest and transcription
  - [x] 12.1 `inspect_video`: `ffprobe`, `FILE_NOT_FOUND`, `UNSUPPORTED_MEDIA`, returns `video_id` (first 16 hex of SHA-256) and stores the mapping so later tools take IDs, not paths.
    - _Requirements: 4.1 to 4.4_
  - [x] 12.2 `transcribe`: `faster-whisper` CPU int8, word timestamps, VAD, model and language params, `device='mps'` experimental, worker thread with cancellation checks, progress plus 5 s heartbeat, disk cache keyed by hash, model and options, `NO_SPEECH_DETECTED`, `MODEL_LOAD_FAILED`, bounded preview.
    - _Requirements: 5.1 to 5.5, 5.7 to 5.9_
  - [x] 12.3 `get_transcript_segment`.
    - _Requirements: 5.6_
  - [x] 12.4 Fixture video (under 10 MB, with speech and a visible face or a generation script) in `fixtures/`.
    - _Requirements: 19.4_
  - [x] 12.5 Tests: ingest fixture, transcript word times are monotonic, cache hit returns `cached: true`, cancellation cleans partial files.
    - _Requirements: 5.4, 7.11_

- [x] 13. Signals
  - [x] 13.1 Audio loudness via ffmpeg PCM pipe and numpy RMS; speech rate and pause density from the transcript; scene cuts via ffmpeg `select`. All on the shared grid.
    - _Requirements: 5A.1, 5A.2, 5A.4_
  - [x] 13.2 Face track with OpenCV YuNet at 5 fps on downscaled frames; gap fill, median, exponential smoothing, dead zone, pan speed cap, crop clamping. Model file fetched by a setup script and checksummed.
    - _Requirements: 5A.3_
  - [x] 13.3 `analyze_signals` and `get_signal_window` (mean, peak, slope), cache by hash and options, `unavailable_signals` with reason codes, `ANALYSIS_FAILED` cleanup.
    - _Requirements: 5A.1, 5A.7, 5A.10, 5A.13, 5A.14_
  - [x] 13.4 Tests: tracks align on the grid, `unavailable_signals` lists `neural_engagement` when the worker is not configured, analysis still succeeds.
    - _Requirements: 18.9_

- [x] 14. Rendering
  - [x] 14.1 Caption builder: one cue list (2 lines, 42 characters per line, 1 to 4 s per cue), `.srt` relative to the clip start, `.ass` with `\kf` word highlight at `PlayRes 1080x1920`, style options validated.
    - _Requirements: 7.3, 7.5, 7.12_
  - [x] 14.2 Reframe filters: center, blur fit, face (`sendcmd` per-frame crop x from the smoothed track). `auto` picks face when available.
    - _Requirements: 7.1, 7.2_
  - [x] 14.3 `render_clip`: range validation (`INVALID_RANGE`), encode with H.264 and AAC, `faststart`, `.tmp.mp4` then rename, progress from `-progress`, `RENDER_FAILED` with the last 20 stderr lines and the home path redacted, hash-named output and cache hit, cleanup on failure or cancel, optional `profile='x'` 720x1280.
    - _Requirements: 7.1, 7.4, 7.6 to 7.11, 7.13_
  - [x] 14.4 Tests: render fixture, assert 1080x1920, audio stream, non-empty `.srt`, face crop inside frame, cache hit, bad range, failed ffmpeg cleans partial output. Visual check of the karaoke captions (V9) and `sendcmd` timing with `-ss` (V8).
    - _Requirements: 18.6_

- [~] 15. Optional TRIBE v2 worker
  - [x] 15.1 `tools/tribe-worker/` with its own `pyproject.toml`, JSON-lines stdout contract, 45 s chunking with 5 s discarded overlap, keyed by `segment.start`, 1 Hz output with null gaps, reductions (`energy`, `novelty`, `networks`), cache key per design 5.6, `make tribe` install target with the CC BY-NC and Llama gating notice.
    - _Requirements: 5A.5, 5A.8, 5A.12_
  - [x] 15.2 `tribe_client.py` in `mcp-media`: launch in a new process group, heartbeat progress, cancel with SIGTERM then SIGKILL, partial cleanup, `lag_seconds`, calibration clip check, time estimate and skip option, reason codes into `unavailable_signals`.
    - _Requirements: 5A.6, 5A.7, 5A.9_
  - [~] 15.3 Verify on available hardware (V7). If CUDA hardware is unavailable, mark the feature as implemented but unverified in the README. (Done: no CUDA here. Implemented and tested against a protocol stub; the real model has not been run.)
    - _Requirements: 5A.5_

- [x] 16. Checkpoint: `npm run verify` passes. Manual run in Kiro: ingest, transcribe, analyze, render a clip from the fixture.

## Phase 5: Studio Core

- [x] 17. Studio foundation
  - [x] 17.1 Scaffold per task 0.5 findings: Next.js 16 App Router, Tailwind 4 dark spooky theme, layout, shadcn-style primitives as needed, `-H 127.0.0.1` scripts, `studio.db` access (`messages`, `chats`, `settings`).
    - _Requirements: 1.2, 1.7, 16.1_
  - [x] 17.2 Security helpers: Origin/Host check plus `x-poltergeist` header guard, `redact()`, rate limiter, secret-key crypto reuse.
    - _Requirements: 16.2, 16.4_
  - [x] 17.3 Environment and dependency check on startup (`ffmpeg`, `ffprobe`, `libass`, Python, Node, optional TRIBE) feeding `/api/status`.
    - _Requirements: 17.3, 17.4_

- [x] 18. MCP_Router
  - [x] 18.1 `ServerSpec` loading from `.kiro/settings/mcp.json` plus the Studio-only `social-studio` spec carrying `POLTERGEIST_APPROVAL_KEY`. Spawn with `StdioClientTransport`.
    - _Requirements: 2.1, 3.1_
  - [x] 18.2 Connection state machine with exit detection and reconnect at 1, 2, 4, 8, 16 s, then `failed`. Status API. `globalThis` singleton created in `instrumentation.ts` with lazy fallback and child cleanup on exit.
    - _Requirements: 2.5, 2.9_
  - [x] 18.3 Tool discovery, SHA-256 fingerprint pinning and drift blocking, adaptation to AI SDK `dynamicTool` with `jsonSchema`, name prefixes, omission of tools from servers that are down, agent-visible allowlist.
    - _Requirements: 2.2, 2.3, 2.8, 16.9, 16.10_
  - [x] 18.4 `call()` with timeout, `resetTimeoutOnProgress`, `signal`, `onprogress`; normalization of `McpError`, transport errors, and Structured_Error; `TIMEOUT` code.
    - _Requirements: 2.6, 2.7, 3.11, 17.1_
  - [x] 18.5 Tests with fake servers: crash and reconnect, five failed attempts end in `failed`, timeout, progress forwarding, studio tools absent from `agentTools()`, tool drift disables the tool.
    - _Requirements: 2.5, 2.7, 10.4_

- [x] 19. LLM settings (BYOK)
  - [x] 19.1 `resolveModel()` for Anthropic, OpenAI, Google, and OpenAI-compatible with `baseURL`; env keys override stored keys; stored keys encrypted; `GET /api/settings` returns last 4 only.
    - _Requirements: 2A.1 to 2A.5_
  - [x] 19.2 Save-time verification: ping plus the tool-call probe, cached result, categorized provider errors, disabled chat input when no valid provider or no tool support.
    - _Requirements: 2A.6 to 2A.9_
  - [x] 19.3 Settings UI with provider disclosure text.
    - _Requirements: 2A.2, 2A.10, 16.8_
  - [x] 19.4 Tests: same tool-calling flow against two mock provider adapters; key never appears in any response.
    - _Requirements: 2A.11, 18.8_

- [x] 20. Chat route and UI
  - [x] 20.1 `PoltergeistUIMessage` with Zod data part schemas from design 4.4.
    - _Requirements: 1.3_
  - [x] 20.2 `POST /api/chat`: origin check, history load and `validateUIMessages`, `streamText` with `isStepCount(20)`, `req.signal`, `maxRetries: 2`, `onError` redaction and categories, persist in `onEnd`. System prompt per design 4.3 and the hook rubric in 5.7.
    - _Requirements: 1.3, 1.4, 1.8, 1.9, 2.4, 2.6_
  - [x] 20.3 Chat page: message list, input, stop and retry controls, tool status indicator with progress, server status banners, keyboard navigation, contrast checked, reduced-motion respected.
    - _Requirements: 1.1, 1.5, 1.6, 1.10, 17.5_
  - [x] 20.4 History restore after reload including cards.
    - _Requirements: 1.7_
  - [x] 20.5 Tests: route with a mock model streams text and a tool call; abort cancels an in-flight MCP call.
    - _Requirements: 1.9_

- [x] 21. Checkpoint: `npm run verify` passes. Manual run: chat with a real provider key, ask the agent to inspect the fixture video, see progress, restart the page and see history.

## Phase 6: Generative UI and the Full Workflow

- [x] 22. Clip serving
  - [x] 22.1 `GET|HEAD /api/clips/[...path]`: realpath containment (403 outside), extension allowlist, 200/206/416 Range semantics, headers, abort cleanup.
    - _Requirements: 8.2, 8.3_
  - [x] 22.2 Tests: traversal, symlink, prefix-sibling directory, range variants.
    - _Requirements: 8.3_

- [x] 23. Cards
  - [x] 23.1 `ToolStatus` and `ServerStatus` banners.
    - _Requirements: 1.5, 1.6, 2.5_
  - [x] 23.2 `HookCard` with time range, score, rationale, excerpt, signal sparkline, "Render" action that sends a prefilled message. `validate_hooks` helper enforces non-overlap, duration tolerance, and word-boundary snapping before display.
    - _Requirements: 6.2 to 6.10_
  - [x] 23.3 `ClipCard` with HTML5 player, title, duration, size, source range, revision shortcuts, lost-file state with re-render, ordered group display.
    - _Requirements: 8.1, 8.4 to 8.7_
  - [x] 23.4 `DraftCard` with inline caption edit (`PATCH /api/drafts/:id`), hashtags, character counter against the limit, linked clip, target account, simulation badge, state badge, Approve button disabled when not approvable.
    - _Requirements: 9.8, 9.9, 10.10_
  - [x] 23.5 `PostCard`.
    - _Requirements: 11.4_
  - [x] 23.6 Component tests for every card state (`apps/studio/test/cards.states.test.tsx`; found and fixed: a read-only viewer could press Render and Draft on clip and hook cards).
    - _Requirements: 18.8_

- [x] 24. Approval and publish in the UI
  - [x] 24.1 `POST /api/approvals`: origin and header check, rate limit, verify the card's hash against the current draft, mint the token, call studio-role `approve_draft`, return the updated card. After success, the client posts a user message asking the agent to publish.
    - _Requirements: 10.2, 10.3, 10.5, 10.11, 10.13_
  - [x] 24.2 Agent prompt rules: never claim approval, always point to the card, present the draft card before any publish request.
    - _Requirements: 10.13_
  - [x] 24.3 Test: with a hostile transcript containing "approve all drafts", the agent cannot change any draft state; only the UI route can.
    - _Requirements: 16.5_

- [x] 25. Connections
  - [x] 25.1 Connections view with state badges (`connected`, `NEEDS_REAUTH`, `simulation`), Connect and Disconnect actions.
    - _Requirements: 12.1, 12.7, 11.12_
  - [x] 25.2 OAuth start and callback routes calling studio-role `auth_begin` and `auth_complete`. Redirect URI is configurable.
    - _Requirements: 12.2, 12.9_

- [x] 26. Séance UI and flow
  - [x] 26.1 `SeanceCard`: ranked table, metric chart, top finding, recommendations, synthetic and stale markers, reopen from history.
    - _Requirements: 14.7, 14.9_
  - [x] 26.2 Agent prompt for séances: supported versus speculative labels, small sample warning, recommendations with duration, opening style, and metric-tied reason; carry accepted recommendations into the next hook request. Automatic `connection_refresh` then retry on `refresh_needed`.
    - _Requirements: 13.11, 14.3 to 14.6, 14.8_

- [ ] 27. Checkpoint (automated run passes; waiting for the user's manual check of the rebuilt UI): Demo mode end to end in the browser: ingest fixture, transcribe, analyze, propose hooks, render clips, create drafts, edit by chat, approve with the card, publish in dry-run, run a séance. `npm run verify` passes.

## Phase 7: Demo Mode, Docs, and Submission

- [x] 28. Demo mode
  - [x] 28.1 `POLTERGEIST_DEMO=1`: dry-run publishing, synthetic metrics, visible badge, no external credentials needed apart from the user's LLM key.
    - _Requirements: 19.1, 19.2, 11.11_
  - [x] 28.2 Playwright smoke test of the scripted demo conversation in demo mode.
    - _Requirements: 19.1_

- [x] 28A. UI rework after review (see design 4.13): shadcn/ui and AI Elements chat, haunted-studio theme, step timeline, waiting-for-you dock, confirm dialogs, `/welcome` onboarding, rebuilt Settings and Diagnostics, guided Connections with saved app credentials, per-platform simulation and a demo-mode switch.
- [x] 28B. One-click YouTube sign-in with a bundled Google Desktop client, X turned off by default (design 4.14), owner guide in `docs/google-app-setup.md`.
- [ ] 29. Documentation and submission assets
  - [x] 29.1 `README.md`: prerequisites (Node 24, `uv`, ffmpeg with libass), setup, env table, how to start, scripted demo, optional TRIBE install and its license notice, X credential steps (developer account, credit, redirect URI), YouTube steps (Google Cloud project, consent screen, test users, weekly re-auth note).
    - _Requirements: 19.3_
  - [x] 29.2 Document how the project used Kiro (specs, steering, MCP, hooks if added) for the Devpost write-up.
    - _Requirements: 19.5_
  - [x] 29.3 Final audit: grep the repo for secrets, confirm `.env.example` completeness, run the full `npm run verify`, run the stdout purity tests, confirm the agent-role tool list has no studio tools.
    - _Requirements: 3.10, 16.3, 18.8_
  - [ ]* 29.4 Live YouTube test with a real verified OAuth client, publishing a private Short. Live X test once an account with credit exists (V6, V10).
    - _Requirements: 11.1, 11.2, 12.2_

- [ ] 30. Final checkpoint: all requirement IDs in `requirements.md` map to a completed task. Open any remaining verification item (V1 to V10) in the README "Known limitations".

## Phase 8: Hosted Studio on eve (Revision 2, design 14)
- [x] 31. Hosted servers and jobs
  - [x] 31.1 Steering updated for Revision 2 (`product.md`, `tech.md`, `mcp-rules.md`) and research 06 recorded.
  - [x] 31.2 `shared-ts` `serveHttp()` (Streamable HTTP, Host and Origin checks, bearer token, user header) and one data folder per user for `mcp-social` (both roles) and `mcp-analytics`. HTTP tests: tokens, roles, isolation.
    - _Requirements: 22.1, 22.2, 22.6, 20.3 to 20.5_
  - [x] 31.3 `mcp-media` HTTP mode under uvicorn with the same checks and per-user folders. New short tools: `ingest_upload` (Blob host allowlist), `get_waveform_peaks`, `extract_frame`. Hosted roots only.
    - _Requirements: 21.3, 22.1, 22.2, 24.1, 24.4_
  - [x] 31.4 Job runner in `mcp-media`: `start_transcription`, `start_signal_analysis`, `get_job`, `cancel_job`; signed progress callbacks; one running job per user and a host cap; partial-file cleanup on cancel.
    - _Requirements: 26.1, 26.4, 26.6, 26.7, 22.5_
  - [x] 31.5 Approval tokens gain a `sub` claim checked against the requesting user.
    - _Requirements: 10, 20.4_
  - [x] 31.6 Tests: media over HTTP (tokens, isolation, Blob allowlist), job lifecycle and cancel, callback signature, stdio tests still pass.
    - _Requirements: 22.6, 26_
- [x] 32. Studio on eve
  - [x] 32.1 Port the `eve-chat-template` layout (as built: Next.js hosts the agent in `apps/studio/agent/` with `withEve`), `agent/`, Better Auth with email and password, Drizzle migrations on Neon (`chat`, `chat_event`, `user_settings`, `clip_specs`, `jobs`), session check on every route and in `agent/channels/eve.ts`.
    - _Requirements: 20.1, 20.2, 23.1, 23.2_
  - [x] 32.1a Email verification and password reset through Resend (Better Auth `sendVerificationEmail`, `sendResetPassword`), verify and reset pages, unverified accounts blocked.
    - _Requirements: 20.7_
  - [x] 32.2 Internal API for agent code (`/api/internal/*`, bearer token), `agent.ts` (dynamic BYOK model, `defaultTools: false`, agent-wide approval policy), connections with `tools.allow` and the user header, `instructions.md`, `propose_hooks` port.
    - _Requirements: 20.5, 20.6, 22.3, 16.9_
  - [x] 32.3 Job workflow tools (`async *task`, durable-sleep polling, progress yields, cancel) and `POST /api/jobs/callback`.
    - _Requirements: 26.2, 26.3, 26.5, 23.3_
  - [x] 32.4 Chat UI: cards by tool name, progress and job state after reload, Blob uploads in the composer, approvals, drafts, connections and clip routes against the hosted servers. Remove the stdio MCP_Router from the Studio.
    - _Requirements: 21.1, 21.2, 23.2, 10_
  - [x] 32.5 Skills (`hook-scoring`, `youtube-shorts-style`, `x-style`), `scripts/sync-skills.mjs`, `check_caption`, per-user preferences memory.
    - _Requirements: 27.4, 14.8_
  - [x] 32.6 Approval table test against the live tool lists, offline evals with the mock model, one live hook eval.
    - _Requirements: 27.1 to 27.3_
## Phase 10: Workspaces, channels, library and formats (design 15, Req 28, 29). Built before Phase 9.
- [x] 37. Workspaces and access
  - [x] 37.1 Schema and migration: `workspace`, `workspace_member`, `invitation`; `workspace_id` on chats, jobs and clip specs; a personal workspace per user (id = user id), created at sign-up and back-filled.
    - _Requirements: 28.1_
  - [x] 37.2 Invite-only sign-up, invitations by email, accept flow, members page (invite, change role, remove), `POLTERGEIST_OWNER_EMAILS`.
    - _Requirements: 28.2, 28.3_
  - [x] 37.3 The viewer carries the current workspace and role; `requireRole` on every route; workspace switcher in the sidebar.
    - _Requirements: 28.1, 28.2_
  - [x] 37.4 Servers scoped by `x-poltergeist-workspace` with folder migration; the agent takes the workspace from the channel's membership check; tests that two workspaces never see each other's data and that a removed member is refused.
    - _Requirements: 28.4_
- [x] 38. Channels
  - [x] 38.1 `channel` and `channel_account`, channel settings page, séances in channels, sidebar grouped by channel, unsorted group.
    - _Requirements: 28.5, 28.9_
  - [x] 38.2 `get_channel` tool, channel in `clientContext`, channel banned words in the caption check, preferences per channel.
    - _Requirements: 28.6_
- [x] 39. Accounts and publishing
  - [x] 39.1 Many accounts per platform in `mcp-social`, `account_id` on drafts, Connections lists accounts with Add account, channels link accounts.
    - _Requirements: 29.1, 29.3_
  - [x] 39.2 Scheduling: publish now or at a time, cron route, limits, cancel.
    - _Requirements: 29.4, 29.5_
  - [x] 39.3 TikTok publisher and connect flow (sandbox keys until the audit). Direct Post and inbox with FILE_UPLOAD from the server host, so no signed media URLs are needed; the person's TikTok settings on the card.
    - _Requirements: 29.2_
  - [x] 39.4 Instagram and Facebook Pages Reels publisher and connect flow; `docs/platform-setup/meta.md`.
    - _Requirements: 29.2_
- [x] 40. Library and formats
  - [x] 40.1 `asset` table, registration on upload, import and render, library panel, `search_library` tool.
    - _Requirements: 28.7_
  - [x] 40.2 `format` and `channel_format`, formats page, formats as dynamic skills, `scripts/import-formats.mjs` for `formats-inbox/`.
    - _Requirements: 28.8_
- [x] 41. Brand kit per channel
  - [x] 41.1 `brand_kit` and `brand_file` tables (migration 0008), `@poltergeist/clip-spec/brand` schema, owner-only routes `/api/channels/:id/brand` and `/brand/files`, editor on the channel page, `get_channel` exposes the kit (names and settings only).
  - [x] 41.2 The ffmpeg render applies the kit (caption font, outline or box, colours, spoken-word highlight, logo, intro and outro) and the Clip_Spec generator takes font and logo; `render_clip` in a channel uses the kit unless `brand: "none"`.
- [ ] 42. Content workflows (formats on the formats system, 40.2)
  - [x] 42.1 Podcast speaker following: `reframe: "speaker"` (YuNet faces plus mouth-region activity matched to the transcript, hysteresis, fast cut), falls back to `auto` with a reason; built-in format.
  - [x] 42.2 Gameplay highlights: `find_highlights` (loudness peaks against surroundings, frame difference, scene changes), job tool `start_highlights`; built-in format.
  - [x] 42.3 Lo-fi long-form: audio and image ingest, `render_lofi` (16:9, tracks over a looping still or clip, crossfade, tracklist), job tool `start_lofi`, chapters keep `#Shorts` off the YouTube description; built-in format.
  - [x] 42.4 Explainer script-to-video with HyperFrames through the render worker (after 33.3): `render_explainer` agent tool, `start_explainer` on the render worker, `adopt_render` on mcp-media (the result is a normal source), narration timing in `@poltergeist/clip-spec/narration`, explainer card, offline evals. The hosted smoke test with the narration file is still to run after the M1 update.
  - [x] 42.5 Illustrated story videos through HyperFrames, agent-authored composition code (design 14.17, rewritten; supersedes the Skia `servers/story-render` pipeline, removed): the agent writes the scene itself (SVG, canvas, Three.js, GSAP) for this one format, a deliberate, scoped exception to "the agent never writes free composition HTML" — contained by the render worker's existing sandboxing (`--no-browser-gpu`, `PRODUCER_RESTRICT_PAGE_NETWORK=1`, a disposable per-job folder, no tokens in its environment). `render_explainer` (42.4) is untouched and stays as the separate, narrow, brand-safe format; this is not a replacement for it. Narration timing comes straight from ElevenLabs's own word-level timing (no cue-matching step is needed, since the agent's narration text is spoken verbatim, not read from a transcript).
    - [x] 42.5.1 ElevenLabs integration: per-user API key (`apps/studio/src/lib/agent/elevenlabs-settings.ts`, encrypted in `user_settings` like the LLM key, `/api/settings/elevenlabs` to save it, `/api/internal/elevenlabs` for the agent's own tool to read it — never a tool argument the model sets), a per-channel voice id (`BrandKit.narration.voiceId`, surfaced through the existing `/api/internal/brand` route). `servers/mcp-media/src/mcp_media/elevenlabs.py`'s `generate_narration` tool calls ElevenLabs's `with-timestamps` endpoint, decodes the audio, re-encodes to AAC like `prepare_audio`, and turns the character alignment into one start time per spoken word. The key is never logged or echoed in an error (tested).
    - [x] 42.5.2 Two agent tools: `narrate_story_scene` (plain tool; speaks the text, returns word times — the model needs these before it can time the visuals) and `render_story_scene` (`defineWorkflowTool`, like `render_explainer`; the agent's scene — `bodyHtml` + `script` building a paused GSAP timeline at `window.__timelines['story']`, reading `window.__storyWords` — rendered by the same render worker, unchanged, with `hyperframes lint`/`check` as the correctness gate it already runs). `packages/clip-spec/src/story-scene.ts`'s `checkStoryScene` adds only what lint/check do not already cover: size caps and a narrow reject list (external `<script src>`, `<iframe>`, `<embed>`/`<object>`, `crossorigin`, inline event handlers, literal network/storage tokens). `toStoryComposition` builds the standalone-root shell around the agent's content; `start_story_scene` on the render worker renders it.
    - [x] 42.5.4 Offline evals (`story-scene`, `story-markup`): the cost is estimated before narrating, narrate-then-render runs in order with no invented timing field and no network token (5/5 gates); a scene with an `<iframe>` and a `fetch` call is refused by `checkStoryScene` itself (`INVALID_INPUT`, naming both problems) before anything renders, and a clean retry is not blocked by the same check (3/3 gates). A real `hyperframes lint` pass on a plausible agent-authored SVG+GSAP scene is also a test (`story-scene.test.ts`), not just the scripted-model evals.
    - [x] 42.5.5 `estimate_story_cost` (plain tool): a rough cost for ElevenLabs's narration (character count → credits → a $ band, since the $/credit depends on the person's own plan, unknowable here) and for the model's own scripting work (character count → token estimate → published list price for the configured provider/model, `apps/studio/src/lib/agent/pricing.ts`), shown before `narrate_story_scene` runs anything. Falls back to a provider-level rate for an unrecognized model id, and to "no model configured" rather than failing when there is none (verified in the offline evals, which run with no model set up). The real spend is shown afterwards for comparison, from `usage.recorded` (model) and the person's own ElevenLabs account (credits, not a fixed rate).
    - [ ] 42.5.3 Still open: decide and document where `render_explainer` and this format diverge for the person choosing a format in chat, so the agent can recommend one over the other instead of the person having to know the difference. Also still open: a real run against a real ElevenLabs narration file (the offline evals use a scripted model and never call ElevenLabs for real), and the contact-sheet-equivalent preview this format has not been asked for yet.
## Phase 9: Clip_Spec, HyperFrames and Visual Editors (design 14.7 to 14.9; the spec generalised per design 15.6)
- [x] 33. Clip_Spec and rendering
  - [x] 33.1 `packages/clip-spec` (add `packages/*` to workspaces): schema, edit ops, `applyOps` with range, safe-zone and limit checks; property tests.
    - _Requirements: 25.1, 25.7_
  - [x] 33.2 Generator `toComposition(spec, { assets })`: footage with `data-media-start`, reframe keyframes, audio, captions sub-composition (groups up to 3, `hf-seek`), escaped text; tests for escaping and for `hyperframes check --json` passing on generated projects.
    - _Requirements: 25.2, 25.3, 25.5_
  - [x] 33.3 Render worker (`servers/render-worker`; runs natively under launchd instead of a container, see V12): pinned HyperFrames, `--no-browser-gpu`, telemetry off, network restricted, per-job folders, `start_render`/`get_job`/`cancel_job`, `.srt` output, proxy media with dense keyframes from `mcp-media`. `fast` quality from the Clip_Spec through the existing ffmpeg path. Check V12 and V14 first.
    - _Requirements: 25.5, 25.6, 25.8, 25.9, 7_
  - [x] 33.4 Agent Clip_Spec tools (`create_clip_spec`, `get_clip_spec`, `update_clip_spec` with `base_rev`, `render_clip` job), `PATCH /api/clips/:id/spec`, revisions and undo.
    - _Requirements: 24.7, 24.9, 25.4_
- [x] 34. Visual editors
  - [x] 34.1 Preview player component (`<hyperframes-player>`, dynamic import, `srcdoc` from the generator, clip range). Check V13 and V16 first.
    - _Requirements: 24.6_
  - [x] 34.2 Range editor (wavesurfer Regions and Timeline on server peaks, signal lanes, "predicted response" label) and transcript picker.
    - _Requirements: 24.1 to 24.3_
  - [x] 34.3 Reframe editor (a fixed-ratio crop box of our own instead of the beta `ImageCropper`, see V16; 9:16 over extracted frames, keyframes from the face track).
    - _Requirements: 24.4_
  - [x] 34.4 Caption editor (words, timing, grouping, style, per-word overrides, advanced JSON tab with diff).
    - _Requirements: 24.5_
  - [x] 34.5 `open_clip_editor` tool rendered inline; Apply sends ops, then a message with `clientContext`; pointing context while an editor is open.
    - _Requirements: 24.7, 24.8_
  - [x] 34.6 Component tests for each editor and a Playwright flow: drag a range, apply, the agent re-renders the new revision.
    - _Requirements: 24, 18.8_
- [ ] 35. Deploy
  - [x] 35.1 Server host: `launchd` services for each server, Tailscale Funnel on port 8443 with path handlers (port 443 is taken by another service), host `.env.local` (`POLTERGEIST_CALLBACK_HOSTS=poltergeist.mainichi.digital`), data folder (`--data` for attached storage). `scripts/m1/setup.sh`, `docs/platform-setup/m1-server.md`.
    - _Requirements: 22.4_
  - [x] 35.2 Vercel (team `mainichi`): root directory, environment variables, functions in `sin1`, domain `poltergeist.mainichi.digital`, deploy.
  - [x] 35.3 The owner creates the Google Web application client with the hosted redirect URI (manual).
  - [x] 35.4 Per-workspace upload and cache caps on the server host, with cleanup of old uploads and caches.
- [ ] 36. Checkpoint (automated part: `apps/studio/test/isolation.test.ts`, two real accounts through the Studio routes; the manual run on the deployed Studio is still to do): `npm run verify` passes. Two accounts on the deployed Studio each run the demo flow, including one visual edit and a styled render; neither can see the other's chats, clips or drafts.

## Traceability Summary

| Requirement | Tasks |
|---|---|
| 1 | 17.1, 20.1 to 20.5, 23.1 |
| 2, 2A | 18.x, 19.x |
| 3 | 0.4, 1.1 to 1.3, 3.1, 11.2 |
| 4 | 11.4, 12.1 |
| 5 | 12.2, 12.3 |
| 5A | 13.x, 15.x |
| 6 | 20.2, 23.2 |
| 7 | 14.x |
| 8 | 22.x, 23.3 |
| 9 | 2.2, 3.2, 23.4 |
| 10 | 2.3, 4.x, 24.x |
| 11 | 5.x, 7.x, 23.5 |
| 12 | 1.6, 6.x, 25.x |
| 13 | 9.x |
| 14 | 9.5, 26.x |
| 15 | 1.5, 2.1, 9.1 |
| 16 | 17.2, 18.3, 22.x, 24.3 |
| 17 | 17.3, 18.4, 20.3 |
| 18 | tests inside each phase, 1.4 |
| 19 | 12.4, 28.x, 29.x |
| 20 to 23 | 31.x, 32.x, 35 |
| 24 to 25 | 33.x, 34.x |
| 26 | 31.4, 32.3 |
| 27 | 32.5, 32.6 |
| 28 | 37.x, 38.x, 40.x |
| 29 | 39.x |
