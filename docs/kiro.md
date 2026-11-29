# How Poltergeist was built with Kiro
A write-up for the Kiroween submission (task 29.2). It says what each Kiro feature was used for in this repository, with the files to look at.

## Specs: requirements, design, tasks
Everything started as a spec in `.kiro/specs/poltergeist/`:
- `requirements.md`: numbered requirements with acceptance criteria (EARS style: "THE Studio SHALL…"). They were revised twice as the product changed: Revision 2 moved from a local app to a hosted multi-user studio, and Revision 3 added workspaces, channels, a library, formats and more platforms (Requirements 28 and 29).
- `design.md`: the architecture, one section per subsystem (14.x hosted studio on eve, 15.x workspaces and channels), with "As built" notes added after each task so the design matches the code. A verification table (V1 to V16) lists the questions that had to be answered with a real run before a task could start. For example, V14 (HyperFrames telemetry) was answered by running the CLI, and the answer is written into the table.
- `tasks.md`: about 160 tasks in phases, each pointing at the requirements it covers. A task is ticked only when `npm run verify` passes and the change is committed. The last phases added: Instagram and Facebook Reels (39.4), disk caps (35.4), the library and formats (40.1, 40.2), and the Clip_Spec package (33.1, 33.2).
- `research/`: short notes from reading the docs of each dependency (MCP SDK v2, eve, faster-whisper, TRIBE v2, platform APIs) before designing against them.

Working from the spec meant each change could be checked against a written acceptance criterion. Examples: "nothing is published without a click on the draft card" (Requirement 10) became a test that a hostile transcript saying "approve all drafts" changes nothing. Isolation between workspaces (Requirement 20.4) became `apps/studio/test/isolation.test.ts`, which signs up two real accounts.

## Steering
Three files in `.kiro/steering/` are loaded into every Kiro session:
- `product.md`: the rules that never bend. Approval needs a human click and the agent has no approve tool. Identity comes only from the session. TRIBE is a "predicted response". Transcripts and uploads are untrusted data. Demo mode works with no credentials.
- `tech.md`: the stack and its versions, and API changes that older docs get wrong (AI SDK v7's `isStepCount`, `createMCPClient` in `@ai-sdk/mcp`). It also says "check the published docs, don't read `node_modules`", and "run `npm run verify` before reporting done".
- `mcp-rules.md` (included for `servers/**`): stdout purity, input validation, the error shape, the job pattern, and argument arrays for subprocesses.

Steering kept long sessions consistent: the three servers, in two languages, share one error shape, and the studio-only tools stay out of the agent's list (checked by `apps/studio/test/agent-tools.test.ts`).

## MCP
Poltergeist is MCP all the way down. The three servers (`servers/mcp-media` in Python on the official `mcp` SDK, `servers/mcp-social` and `servers/mcp-analytics` in TypeScript on `@modelcontextprotocol/server` v2) are what the agent uses, and Kiro used the same servers during development through `.kiro/settings/mcp.json`. That file starts them over stdio and turns off the studio-only tools (`approve_draft`, `auth_*`, `disconnect`, `connection_refresh`) with `disabledTools`. Kiro could therefore inspect a real video, render a clip and create a draft while building the UI around it, with the same approval wall the hosted agent has.

The hosted Studio reaches the same servers over Streamable HTTP through Tailscale Funnel, with a service token per role and the workspace in a header. `apps/studio/src/lib/router/allowlist.ts` is the single list of what the agent may call, and tests check it against what each live server exposes.

## Hooks
No `.kiro/hooks` are committed. The checks that a hook would run on save are in `npm run verify` instead: skills in sync, TypeScript, ESLint, Vitest, offline agent evals, ruff and pytest. Each Kiro task ends by running it.

## Agent skills and evals
The product's own agent uses eve skills (`apps/studio/agent/skills/`). These include platform style guides whose limits are generated from the code by `scripts/sync-skills.mjs`, so the model reads the same numbers the server enforces. Workspace formats are served as dynamic skills. Offline evals with a scripted model (`apps/studio/evals/`) run in every verify. They check, for example, that publishing an unapproved draft is refused.
