# Tech stack

- Node 24 (minimum 22), npm workspaces. Python 3.12 managed by `uv`.
- Studio: Next.js 16 App Router, React 19, Tailwind 4, TypeScript, shadcn/ui. Based on eve's official `eve-chat-template` layout: the web app and the agent are separate Vercel services joined by `vercel.ts` (`withEve` from `eve/vercel`).
- Agent: eve 1.x (`eve`, `eve/react` `useEveAgent`), on AI SDK v7. `defaultTools: false`. Model built per user from their own key (`createAnthropic`, `createOpenAI`, `createGoogle`, `createOpenAICompatible`). No AI Gateway model strings.
- Long jobs (transcribe, analyze, render) use the job pattern in design 14.6: the MCP tool returns a job id at once, and an eve `defineWorkflowTool` task waits on a signed callback or a poll and yields progress. eve does not forward MCP progress notifications.
- Sign-in: Better Auth, email and password, Drizzle with Neon Postgres. Uploads and clip outputs: Vercel Blob (private), client uploads for large files.
- Visual editors: wavesurfer.js 8 (Regions, Timeline) for ranges and waveforms, `<hyperframes-player>` for previews, `@ui-sdk` `ImageCropper` for the 9:16 crop box. Copy AI Elements components into the repo instead of depending on the package (it is deprecated).
- Rendering: HyperFrames (`hyperframes` CLI, `@hyperframes/core`, `@hyperframes/player`, `@hyperframes/sdk`) renders the Clip_Spec composition. The existing ffmpeg and libass path stays as the `fast` render. Pin HyperFrames to an exact version.
- MCP: official clients and servers only. TypeScript uses `@modelcontextprotocol/server` and `/client` v2 (plus `@modelcontextprotocol/node` for HTTP). Python uses `mcp>=2.3,<3` with `MCPServer`. Do not use the legacy `@modelcontextprotocol/sdk` 1.x or standalone `fastmcp`.
- Validation: Zod 4 (`zod/v4`) in TypeScript, Pydantic in Python.
- Studio database: Postgres (Neon) with SQL migrations, parameterized queries only.
- Server databases: SQLite with `better-sqlite3`, WAL, `foreign_keys=ON`, `busy_timeout=5000`, migrations tracked by `PRAGMA user_version`. In HTTP mode each user has their own data folder and database files.
- Media: `faster-whisper` 1.2.1 with `av>=16,<19`, ffmpeg with `libass` (set `FFMPEG_BIN`), OpenCV YuNet for faces. No librosa, no PySceneDetect, no TransVLM.
- Platform calls use raw `fetch` behind a `Publisher` interface.
- AI SDK v7 differs from older docs: `isStepCount` not `stepCountIs`, `createMCPClient` lives in `@ai-sdk/mcp`, `createGoogle`. Check APIs against the published docs or the package source on the web (eve.dev `.md` pages, unpkg, GitHub) before using remembered APIs. Do not read `node_modules`.
- Run `npm run verify` before reporting a task done.
