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
Three files in `.kiro/steering/` guide every Kiro session. Two are always included and one is included only when Kiro works on matching files:
- `product.md`: the rules that never bend. Approval needs a human click and the agent has no approve tool. Identity comes only from the session. TRIBE is a "predicted response". Transcripts and uploads are untrusted data. Demo mode works with no credentials.
- `tech.md`: the stack and its versions, and API changes that older docs get wrong (AI SDK v7's `isStepCount`, `createMCPClient` in `@ai-sdk/mcp`). It also says "check the published docs, don't read `node_modules`", and "run `npm run verify` before reporting done".
- `mcp-rules.md` (`inclusion: fileMatch`, pattern `servers/**`, so it loads only when Kiro touches server code): stdout purity, input validation, the error shape, the job pattern, and argument arrays for subprocesses.

Steering kept long sessions consistent: the three servers, in two languages, share one error shape, and the studio-only tools stay out of the agent's list (checked by `apps/studio/test/agent-tools.test.ts`).

## MCP
Poltergeist is MCP all the way down. The three servers (`servers/mcp-media` in Python on the official `mcp` SDK, `servers/mcp-social` and `servers/mcp-analytics` in TypeScript on `@modelcontextprotocol/server` v2) are what the agent uses, and Kiro used the same servers during development through `.kiro/settings/mcp.json`. That file starts them over stdio and turns off the studio-only tools (`approve_draft`, `auth_*`, `disconnect`, `connection_refresh`) with `disabledTools`. Kiro could therefore inspect a real video, render a clip and create a draft while building the UI around it, with the same approval wall the hosted agent has.

The hosted Studio reaches the same servers over Streamable HTTP through Tailscale Funnel, with a service token per role and the workspace in a header. `apps/studio/src/lib/router/allowlist.ts` is the single list of what the agent may call, and tests check it against what each live server exposes.

## Hooks
No `.kiro/hooks` are committed, and none were used. The checks a hook would run are all in one command, `npm run verify` (`scripts/verify.mjs`): skills in sync, TypeScript, ESLint, Vitest (79 files, 726 tests), the offline agent evals, ruff and pytest (255 tests). Steering tells Kiro to run it before reporting a task done, and a task is ticked only after it passes. A save-time hook would run a subset of the same checks and would not replace it, because the slow parts (the Python server tests take about three minutes) do not fit a save hook.

## Agent skills and evals
The product's own agent uses eve skills (`apps/studio/agent/skills/`). These include platform style guides whose limits are generated from the code by `scripts/sync-skills.mjs`, so the model reads the same numbers the server enforces. Workspace formats are served as dynamic skills. Offline evals with a scripted model (`apps/studio/evals/`) run in every verify. They check, for example, that publishing an unapproved draft is refused.

## Custom agents and Kiro powers
None were used in this repository. `.kiro/agents` does not exist and no power is installed for the project. The agent inside the product is a different thing: it is an eve agent (`apps/studio/agent/`), not a Kiro custom agent.
## Property-based testing
There is one property test and no PBT library. `packages/clip-spec/test/clip-spec.test.ts` runs 400 sequences of up to six random edit operations (range, caption style, overlays, reframe mode) from a fixed-seed generator, so every run is the same. After each operation it checks the invariant the editors rely on: `applyOps` either refuses the edit and leaves the spec unchanged, or returns a spec that passes the schema and every limit (clip length 1 to 180 seconds, range inside the source, revision number up by one). The invariant matters because the spec is the only way the agent or the browser changes a clip, and both are untrusted. The rest of the suite uses example-based tests.
## Spec-driven development in this project
The spec was revised as the product changed, and the revisions are visible in the files: Revision 2 (hosted, multi-user, eve) and Revision 3 (workspaces, channels, library, formats). The `V` table in `design.md` held every question that needed a real run before a task could start, and each answer is written next to the question. `tasks.md` has 180 ticked tasks and 9 open lines. They are the manual checks on the demo flow and the deployed Studio (27, 36), the final checkpoint (30), the live platform tests (29.4), the explainer workflow (42.4), and four parent tasks (0, 29, 35, 42) that stay open while those are.
