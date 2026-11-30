# Poltergeist
A dark-mode, chat-first studio that turns long-form video into 9:16 captioned clips, drafts posts for each platform, publishes them only after a person approves each one, and analyses how they did in "séances". Built for the Kiroween hackathon.

- Live Studio: https://poltergeist.mainichi.digital
- Specs: `.kiro/specs/poltergeist/` (`requirements.md`, `design.md`, `tasks.md`, `research/`)
- How Kiro was used: [`docs/kiro.md`](docs/kiro.md)

## How it fits together
| Part | Where | What it does |
| --- | --- | --- |
| Studio | `apps/studio`, Next.js 16 on Vercel | Chat with cards for the review queue, schedule, connections, channels, library, formats and invitations: the agent shows them on request and `/` commands open them. Settings, workspace and diagnostics are in the account menu. Sign-in with Better Auth; data in Neon Postgres; uploads in a private Vercel Blob store. |
| Agent | `apps/studio/agent`, eve 1.x | One agent with no shell or file tools. It runs on each user's own LLM key. It can call only the tools in `apps/studio/src/lib/router/allowlist.ts`. |
| mcp-media | `servers/mcp-media`, Python | Ingest (video, and audio and images for long-form), transcribe (faster-whisper), signals, ffmpeg renders (single, split screen, speaker following, brand kit, lo-fi long-form), highlights without speech, proxies for HyperFrames, imports folder, disk caps. |
| mcp-social | `servers/mcp-social`, TypeScript | Drafts, approval tokens, OAuth, publishing to YouTube, TikTok, Instagram, Facebook (X is simulated). Runs twice: an agent role and a studio role that alone can approve and sign in. |
| mcp-analytics | `servers/mcp-analytics`, TypeScript | Metrics and séances. |
| render-worker | `servers/render-worker`, TypeScript | Renders a Clip_Spec with HyperFrames (pinned 0.9.104) as a background job. |
| clip-spec | `packages/clip-spec` | The Clip_Spec schema and edit ops, the HyperFrames composition generator, and the brand kit schema. |
| Server host | The owner's M1 Mac, behind Tailscale Funnel | Runs the servers (five processes: media, social twice, analytics, render) for the hosted Studio. |

The rules that never bend: nothing is published without a click on the draft card (the agent has no approve tool), each workspace's data is separate, identity comes only from the signed-in session, and the TRIBE v2 signal is a "predicted response", never measured retention.

## Prerequisites
- macOS or Linux, Node 24 (22 minimum) and npm.
- Python 3.12 and [`uv`](https://docs.astral.sh/uv/getting-started/installation/).
- ffmpeg **with libass** (to burn captions). Homebrew's default `ffmpeg` lacks it:
  ```bash
  brew install ffmpeg-full      # keg-only, does not replace your ffmpeg
  ```
  `mcp-media` finds `/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg` by itself. Elsewhere set `FFMPEG_BIN` and `FFPROBE_BIN`.
- An API key for an LLM with tool calling (Anthropic, OpenAI, Google, or any OpenAI-compatible server). Each user brings their own.

## Run it locally
```bash
npm install
npm run setup:env            # creates .env.local with fresh secrets; never overwrites a value you set
npm run build:servers        # builds mcp-social and mcp-analytics
(cd servers/mcp-media && uv sync)
npm run verify               # type checks, lint and every test (about 8 minutes)
npm run dev:servers          # terminal 1: the five servers on 127.0.0.1:7801..7805
npm run dev                  # terminal 2: the Studio on http://127.0.0.1:3000
```
1. Open http://127.0.0.1:3000. Local development needs no sign-in (you are the `local` user).
2. Open **Settings**, pick a provider, paste your key, choose a model, press **Save and verify**. The key is stored encrypted and never shown again. An OpenAI-compatible server works too: choose "OpenAI-compatible" and enter its base URL, for example `http://127.0.0.1:11434/v1` for Ollama.
3. In the chat, type "use the sample video". It is `fixtures/sample.mp4` (made by `scripts/make-fixture.sh`).

### Demo mode (no platform accounts at all)
Set `POLTERGEIST_DEMO=1` in `.env.local` and restart both terminals. Publishing is simulated, séances use made-up numbers marked as such, and a badge says so in the sidebar. Only your LLM key is needed.

Scripted demo, in the chat: "Use the sample video and find the best 20 second moment." → pick a hook on the card → "Render it" → "Write a YouTube Shorts post" → press **Approve** on the draft card → **Publish (simulation)** → "Run a séance on my last posts".

## What you can make
- **Clips from long videos.** Upload, then ask for the best moments. The agent transcribes, reads the signals, proposes hooks on a card, and renders 9:16 clips with word-highlighted captions.
- **Edit a clip by hand.** Ask "let me adjust it" and the agent opens the editor in the chat: drag the range on the waveform (with signal lanes, the neural one labelled "predicted response"), drag a 9:16 crop box over frames, edit caption words, timing and style. **Apply** saves a new revision; **Undo last change** goes back. The agent then renders the saved revision: `fast` (ffmpeg, seconds) or HyperFrames (`draft` or `standard`, the full caption animation).
- **Brand kit per channel.** In a séance, type `/channel` (or ask to see the channel), then scroll to **Brand kit**: caption font (a built-in one, or upload a .ttf/.otf), size, colours, outline or box, position, the spoken-word highlight, a logo or watermark (PNG, JPEG or WebP, with corner, opacity and width), and an intro and outro from the library. Owners edit it; every render in that channel uses it unless you ask for something else.
- **Built-in formats** (type `/formats` in a séance and switch them on per channel): *Podcast over gameplay* (split screen), *Podcast, follow the speaker* (the crop follows whoever talks, from mouth movement matched to the transcript), *Gameplay highlights* (no speech needed: loudness peaks, motion and scene changes), *Lo-fi long-form* (several tracks over a looping picture, 16:9, with the tracklist as YouTube chapters).
## Cards and commands
The sidebar holds the séances and an account menu (Settings, Workspace & team, Diagnostics, Sign out). Everything else is a card in the chat. Ask for it ("what is waiting for approval?", "connect TikTok", "what is scheduled?") and the agent shows the card, or type `/` in the message box: `/review`, `/schedule`, `/connections`, `/channel`, `/channels`, `/library [query]`, `/formats`, `/invite [email]`, `/new`, `/help`. Commands open the card without calling the model, and each role sees only the commands it can use. The cards only show and prefill: approving, publishing, scheduling, connecting, inviting and every setting stay with the person's own click, and only the roles that could do it before can. The old page addresses (`/review`, `/schedule`, `/channels`, `/library`, `/formats`, `/connections`) redirect to `/?show=<card>`.
## Environment variables
`npm run setup:env` writes the generated ones. Everything else is optional; leave a platform unset and it stays in simulation. Full list with comments: [`.env.example`](.env.example).

| Variable | Where | What it is |
| --- | --- | --- |
| `POLTERGEIST_SECRET_KEY` | servers, Studio | Encrypts tokens and saved keys. Generated. Losing it means reconnecting every account. |
| `POLTERGEIST_APPROVAL_KEY` | Studio, studio-role social | Signs the single-use approval tokens. Generated. |
| `POLTERGEIST_AGENT_TOKEN`, `POLTERGEIST_STUDIO_TOKEN` | servers, Studio | Service tokens for the agent role and the studio role. Generated. |
| `POLTERGEIST_INTERNAL_TOKEN` | Studio | The agent's token for `/api/internal/*`. Generated. |
| `POLTERGEIST_CALLBACK_KEY` | media server, Studio | Signs job progress callbacks. Generated. |
| `POLTERGEIST_SERVER_ORIGIN` | Studio | Where the servers are, for example `https://m1-server.taile17a6e.ts.net:8443`. |
| `POLTERGEIST_PUBLIC_ORIGIN`, `BETTER_AUTH_URL` | Studio | The Studio's address, `https://poltergeist.mainichi.digital`. |
| `BETTER_AUTH_SECRET`, `DATABASE_URL` | Studio | Sign-in secret and the Neon connection string. Without `DATABASE_URL` an embedded Postgres (PGlite) under `data/` is used. |
| `BLOB_READ_WRITE_TOKEN`, `POLTERGEIST_BLOB_HOST` | Studio, media server | The private upload store and the only host uploads may come from. |
| `POLTERGEIST_OWNER_EMAILS` | Studio | Who may sign up while sign-up is invite-only, and who gets server host alerts. |
| `RESEND_API_KEY`, `RESEND_FROM` | Studio | Email (verification, password reset, invitations, notifications, alerts). |
| `CRON_SECRET` | Studio | Vercel Cron's bearer token for `/api/cron/publish`, `/api/cron/health`, `/api/cron/notify`. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | social server | YouTube. |
| `TIKTOK_SANDBOX_CLIENT_KEY`, `TIKTOK_SANDBOX_CLIENT_SECRET`, `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET`, `POLTERGEIST_TIKTOK_ENV` | social server | TikTok (sandbox keys until TikTok's audit). |
| `META_APP_ID`, `META_APP_SECRET`, `META_CONFIG_ID` | social server | Instagram and Facebook Reels. |
| `X_CLIENT_ID`, `X_CLIENT_SECRET`, `POLTERGEIST_X_LIVE` | social server | X. Off unless `POLTERGEIST_X_LIVE=1`, because X bills every post. |
| `POLTERGEIST_DEMO`, `POLTERGEIST_DRY_RUN` | servers | `1` = nothing is ever posted. |
| `FFMPEG_BIN`, `FFPROBE_BIN` | media server | ffmpeg with libass. |
| `POLTERGEIST_DATA_DIR` | servers | The data folder (default `./data`; on the M1 `~/poltergeist-data`). |
| `POLTERGEIST_IMPORT_MAX_BYTES`, `POLTERGEIST_*_CAP_GB`, `POLTERGEIST_*_MAX_AGE_DAYS`, `POLTERGEIST_KEEP_PUBLISHED_DAYS` | media server | Imports size limit and disk caps per workspace. |
| `POLTERGEIST_TRIBE_PYTHON` | media server | Optional TRIBE v2 worker (see below). |
| `POLTERGEIST_RENDER_WORKER` | Studio | `1` = render Clip_Specs with HyperFrames on the server host. Local development always does. |
| `POLTERGEIST_RENDER_TIMEOUT_MS`, `POLTERGEIST_HF_WORKERS`, `POLTERGEIST_HF_PRECHECK` | render worker | Per-clip time limit, Chrome workers, and `lint` or `check` before rendering. |

## The server host (M1) and the hosted Studio
Step-by-step guides, with every click and field:
- [`docs/platform-setup/m1-server.md`](docs/platform-setup/m1-server.md): set up the M1 (`bash scripts/m1/setup.sh`), keep it running, the imports folder, disk caps, what to do when it is down. Update it with `bash scripts/m1/update.sh`.
- [`docs/platform-setup/backup.md`](docs/platform-setup/backup.md): nightly encrypted backup to Google Drive with rclone, and how to restore.
- [`docs/google-app-setup.md`](docs/google-app-setup.md) and [`docs/platform-setup/google-verification.md`](docs/platform-setup/google-verification.md): the Google app for YouTube, and getting it verified (Testing to In production, quota extension).
- [`docs/platform-setup/tiktok.md`](docs/platform-setup/tiktok.md): the TikTok app, sandbox and audit.
- [`docs/platform-setup/meta.md`](docs/platform-setup/meta.md): the Meta app for Instagram and Facebook Reels, Business Verification and App Review.

YouTube note: while the Google app is in **Testing**, only listed test users can connect and each sign-in expires after 7 days; the guide explains how to publish and verify it. X note: posting needs an X developer account with credit and the redirect URI `https://poltergeist.mainichi.digital/auth/callback/x`; it stays simulated unless `POLTERGEIST_X_LIVE=1`.

Formats: put Markdown files in `formats-inbox/` and run `node scripts/import-formats.mjs --workspace <id>` (see `formats-inbox/README.md`).

## Optional: TRIBE v2 neural signal
Opt-in and unverified on real hardware. It is a **predicted brain-response proxy** for an average viewer, not measured retention, and every editor labels its lane "predicted response". TRIBE v2 is licensed CC BY-NC 4.0 (non-commercial only). Read `tools/tribe-worker/README.md` before installing, then set `POLTERGEIST_TRIBE_PYTHON`.

## Known limitations
- HyperFrames render speed on the M1 is not measured yet (V12): run `node scripts/m1/render-bench.mjs` there. Until `POLTERGEIST_RENDER_WORKER=1` is set on Vercel, the hosted Studio renders Clip_Specs with ffmpeg (`fast`), which leaves out overlays, per-word colours and upper case.
- The HyperFrames render uses the brand kit's built-in caption font only. The logo, an uploaded font, and the intro and outro are added by the ffmpeg render.
- Speaker following matches mouth movement to speech. It does not recognise voices, and a laugh or someone talking over another can pull the crop to the wrong face. Gameplay highlights rank loud, busy stretches; they do not know what happens in the game.
- Lo-fi long-form uses the tracks you upload: use only music you have the right to post.
- Live metrics come from YouTube, X and TikTok (TikTok needs the `video.list` scope: accounts connected earlier must reconnect once). Instagram and Facebook posts get stored or simulated numbers.
- In split screen the gameplay half is chosen by on-screen motion.
- Disconnecting a Meta account deletes its token here but cannot revoke it at Meta; remove the app in Facebook's settings too.
- Open verification items are listed in `.kiro/specs/poltergeist/design.md` (the V table): V12 (render time on the M1) waits on the owner.
