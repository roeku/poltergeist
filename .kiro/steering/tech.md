# Tech stack

- Node 24 (minimum 22), npm workspaces. Python 3.12 managed by `uv`.
- Studio: Next.js 16 App Router, React 19, Tailwind 4, TypeScript, Vercel AI SDK v7 (`ai`, `@ai-sdk/react`, provider packages). Bring-your-own-key LLMs.
- MCP: official clients and servers only. TypeScript uses `@modelcontextprotocol/server` and `/client` v2. Python uses `mcp>=2.3,<3` with `MCPServer`. Do not use the legacy `@modelcontextprotocol/sdk` 1.x or standalone `fastmcp`.
- Validation: Zod 4 (`zod/v4`) in TypeScript, Pydantic in Python.
- SQLite: `better-sqlite3` with WAL, `foreign_keys=ON`, `busy_timeout=5000`, SQL migrations tracked by `PRAGMA user_version`, parameterized queries only.
- Media: `faster-whisper` 1.2.1 with `av>=16,<19`, ffmpeg with `libass` (set `FFMPEG_BIN`), OpenCV YuNet for faces. No librosa, no PySceneDetect.
- Platform calls use raw `fetch` behind a `Publisher` interface.
- AI SDK v7 differs from older docs: `isStepCount` not `stepCountIs`, `createMCPClient` lives in `@ai-sdk/mcp`, `createGoogle`. Check the installed types before using remembered APIs.
- Run `npm run verify` before reporting a task done.
