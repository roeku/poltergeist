# Research 06: Vercel and HeyGen repositories (2026-11-23)

Reviewed with `gh` and the published docs. Nothing was installed or run unless stated. Claims marked **unverified** must be checked before code depends on them (Verification Checklist V11 to V16 in `design.md`).

## 1. eve (vercel/eve 1.3.0)

- **Official Next.js chat template** `vercel/eve/apps/templates/eve-chat-template`. Next.js app in `apps/web`, the agent in `agent/`, joined by `vercel.ts` (`withEve` from `eve/vercel`, Vercel services). Better Auth with Drizzle and Neon. `agent/channels/eve.ts` maps the Better Auth session to the eve principal (`apps/web/lib/eve-auth.ts`: `principalType: "user"`, `principalId: session.user.id`). Chats persist in Postgres: `chat` (`id`, `userId`, `title`, `eveSession` jsonb) and `chat_event` (`chatId`, `eventIndex`, `event` jsonb, unique per chat and index), written in stream order. Tool calls render from `part.type === "tool"` in `components/chat/message.tsx`; approvals and questions render from `part.interaction` and are answered with `agent.respond`. It shows no live progress and sets `uploadPolicy: "disabled"`. Its production sign-in is Sign in with Vercel, which a public product cannot require.
- **MCP progress is not forwarded.** `docs/concepts/sessions-runs-and-streaming.md`: "MCP progress notifications don't appear as `call.progress`." The MCP client (`packages/eve/src/runtime/connections/mcp-client.ts`) passes only an abort signal. MCP connection calls have no timeout; the limit is the Vercel Function (about 30 minutes).
- **Long work:** `defineWorkflowTool` with `task` returns a receipt at once and delivers the result later as a message (`docs/tools/tasks.md`: tasks have no timeout of their own, at most 32 per session). An `async *task` generator's `yield` becomes `call.progress`. A workflow pauses without compute on a hook, webhook or `sleep` (`docs/tools/workflows.mdx`). Hook tokens are not authentication (Workflow SDK hooks docs), so callbacks need their own signature check.
- **Structured data from the browser:** `send(message, { clientContext })` carries JSON the model sees for that turn only; it is not saved in history. `ctx.ask` answers carry only an option id or text. No client `invokeTool` was found.
- **Files:** `send` accepts file parts (data URL or URL). Inline bytes count toward the 4.5 MB request limit, so videos go to Blob first and the message carries a URL.

## 2. eve templates: marketing team and content agent

Patterns adopted:
- **Allow-listed connection tools with fail-closed approval functions, tested as a table** (`marketing-team-eve-template/.../typefully.ts`, `tests/typefully-approval.test.mjs`). An approval rule that names the wrong tool fails open silently, so the test runs against the live server's tool list.
- **Offline evals with a scripted mock model** (`evals/offline/*.eval.ts`, `agent/lib/mock-model.ts`): a JSON user message makes the mock call one tool, so tools, approvals and refusals are tested without an LLM. Live evals use `t.judge` for quality.
- **Skills** as `agent/skills/<name>/SKILL.md` with a trigger-style `description`, short imperative bullets, and long material in `references/`. A script generates TypeScript constants (platform enum, banned words) from the skill folders so code and prose cannot drift (`scripts/sync-shared.mjs`).
- **Style check in three layers** (`eve-content-agent-template/agent/tools/check_style.ts`): deterministic banned-word and spec checks, then a model judge, then a reviewer when the judge is unsure. Their judge uses eve `decide`, which needs a decision model through AI Gateway; with bring-your-own-key we use AI SDK structured output on the user's model instead.
- **Per-user memory** with `defineMemory({ provider: fileMemory(), scope: byPrincipal })`. Stored text is read as notes, never as instructions.
- **Hidden specialists behind typed workflow tools** (`tool: false` subagents called with an `outputSchema`). Deferred: start with one agent and split only where tool lists differ.

Not adopted: Slack channels, Typefully, Resend, Notion, global brand documents, decision models as approval gates, `auto()` approval.

## 3. Visual tools

- No Vercel or HeyGen repository offers an embeddable video timeline trimmer or waveform.
- **wavesurfer.js 8** (BSD-3) with the Regions and Timeline plugins: draggable ranges, `minLength`/`maxLength`, renders from precomputed `peaks` plus `duration`, React 19 compatible through `@wavesurfer/react`.
- **vercel-labs/ui** (`@ui-sdk`, beta): headless `ImageCropper` with `aspectRatio` and `onCropCommit`; range `Slider`. Its `Timeline` is an activity feed, not a video timeline.
- **AI Elements:** `transcription` (segments, `currentTime`, `onSeek`), `confirmation`, `tool`. The README says the package is deprecated at the end of November 2026 and moves to shadcn; copy components instead of depending on it.
- **json-render** (0.23, Apache-2.0): catalog-constrained generative UI. Possible later for agent-composed cards. Not needed for the editors.
- **visual-json** (0.4): schema-aware JSON editor with a diff view, useful as an advanced caption tab.
- Skipped: tersa and workflow-builder-template (node canvases), webreel (browser recording), reel0's UI (a plain `<video>`).

## 4. HyperFrames (heygen-com/hyperframes 0.9.84, Apache-2.0)

- HTML, CSS and seekable animation rendered to deterministic MP4: headless Chrome seeks frame by frame (BeginFrame, screenshot fallback) and FFmpeg encodes (`packages/engine`, `packages/producer`). Node 22 or newer and FFmpeg. macOS, Linux and Docker. About 256 MB per Chrome worker; low-memory mode at 8 GB or less; `--gpu` uses VideoToolbox on macOS; `--docker` pins Chrome, fonts and FFmpeg for byte-stable output. Releases ship several times a day (0.9.79 to 0.9.84 in three days), so versions are pinned.
- **Composition model:** a root `<div data-composition-id data-width="1080" data-height="1920" data-duration>`; footage as `<video data-start data-duration data-media-start>` (`data-media-start` is the in-point into the source); audio as `<audio>`; sub-compositions with `data-composition-src`; declared variables (`data-composition-variables`) overridable at render time. Reframing is CSS (`object-position`, `transform`, `clip-path`); the Studio crop tool writes `clip-path: inset(...)` with 9:16 presets. No face-tracked reframe.
- **Captions:** word arrays `[{ id, text, start, end }]`; 17 `caption-*` registry components (karaoke pill, highlight, kinetic and others), mostly authored at 1920x1080. Portrait rules: 1080x1920, caption bottom edge at least 672 px from the bottom, 2 to 3 words per group for high energy; `check` reports `outside_safe_zone`. Studio caption styles (`CaptionStyle`: font, size, weight, active and dim colors, gradient, shadow, glow) and per-word overrides (`wordId`, `x`, `y`, `scale`, `rotation`, `activeColor`).
- **Player:** `<hyperframes-player>` web component (`@hyperframes/player`, about 580 KB): `src` or `srcdoc`, `controls`, `seek()`, `range-start`/`range-end`, `playback-rate`; renders the composition in an iframe. Loaded with a dynamic import in a client component (it cannot run during SSR).
- **Headless editing:** `@hyperframes/sdk` `openComposition(html)` with `dispatch(EditOp)`, `batch()`, `can()` dry runs, and `serialize()`; ops need explicit target ids. CLI: `timeline --json`, `move|trim|split|set`, `apply plan.json`, `check --json` (lint, layout, contrast), `snapshot` (PNG frames), `history` (trial).
- **Studio editor:** the exported React components "are building blocks, not a drop-in embedded editor" and need `studio-server`. Not embedded.
- **Analysis overlap:** `transcribe` (whisper.cpp), `beats`, `measure cuts|face|energy`. Ours stay: they lack per-window loudness, speech rate and a per-frame face track.
- **Safety controls for untrusted content:** outside-folder scripts excluded by default, an env allowlist for Chrome, `PRODUCER_RESTRICT_PAGE_NETWORK`.
- **Telemetry:** skills send usage telemetry with an opt-out; the CLI's behaviour is **unverified**.

## 5. HyperFrames deployment templates

- **hyperframes-vercel-template** (Next 15): preview via `<hyperframes-player src="/api/preview">` with a dynamic import; the composition is bundled to one HTML file (`bundleToSingleHtml` from `@hyperframes/core`). Render on Vercel Sandbox from a snapshot built after `next build` (Chromium libraries, `hyperframes`, ffmpeg, `browser ensure`, about 1.1 GB, 7-day expiry), `writeFiles`, `hyperframes render`, `readFileToBuffer`, Blob `put`. One blocking request with `maxDuration=300`, no auth, no progress. About 2 minutes for an 11 s 1080p composition on 4 vCPUs (README).
- **hyperframes-cloudflare-template:** a `Dockerfile` plus `container/server.mjs` (POST `/render`, spawns `hyperframes render`, 10-minute timeout, SIGTERM then SIGKILL, path checks, 200 MB cap). The most portable render service: runs unchanged on the M1 under Docker, Fly, Cloud Run or Modal. A bring-your-own-key composition generator lints and retries twice before preview.
- **hyperframes-modal-template:** spawn and poll (`call_id`, 202 while running), 15-minute timeout, `--no-browser-gpu` required on GPU-less hosts (otherwise a 180 s GPU probe hang).
- **stripe-projects-templates `styles/social`:** the only ready 1080x1920 captioned layout: words from `transcript.json` grouped by at most 3 with keyword emphasis, animated on the `hf-seek` event (GSAP `onUpdate` does not fire while rendering), scalar variables via `getVariables()`. Source footage is re-encoded with a keyframe every 12 frames before rendering, because seeking sparse keyframes freezes frames.
- **hyperframes-launches:** patterns only (assets may not be redistributable): `data-media-start` trims, a separate captions sub-composition, container-query sizing, a paused timeline seekable with `?t=` for QC, per-caption override files, hook text over footage.
- **hyperframes-community-skills:** only `camera-3d-captions` (words behind the speaker using `remove-background`) touches our use; a possible premium style later.

## 6. Other HeyGen repositories

- **TransVLM** (shot transitions, Apache-2.0): CUDA-only 4B vision-language model, about RTF 0.5 on a GPU. No MPS or CPU path. Skipped; ffmpeg scene detection stays.
- **heygen-cli, skills, LiveAvatar, TAVR, openclaw plugin:** need a paid HeyGen account. Skipped.
- **hyperframes-gemini-agent** (design only): the agent never writes free HTML. It picks a template from a manifest, fills declared variables, and a validator returns precise errors that the agent fixes. Working files persist across turns, so a follow-up such as "make it shorter" changes only that field. A hard usage cap lives outside the model. Environmental failures are retried; composition bugs are fixed, not retried.
- **auto-model-optim:** a frozen evaluator with commit-on-improve and revert-on-regress, suitable later for tuning hook weights against a labeled set.
