# Run the servers on the M1

The Studio on Vercel needs three servers (media, social, analytics) running somewhere it can reach. This puts them on the M1, starts them at login, restarts them if they crash, and opens them to the internet through Tailscale Funnel on port 8443. About 20 minutes, most of it waiting for installs.

Do every step on the M1, in Terminal, logged in as the user that will run the servers.

## 1. Homebrew

Skip if `brew --version` works.

```
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
```

At the end it prints two `eval ...` lines. Run them, or open a new Terminal window.

## 2. Tailscale

Skip if the Tailscale app is already installed and signed in.

```
brew install --cask tailscale
open -a Tailscale
```

Sign in from the menu bar icon. The setup script asks Tailscale to turn on Funnel; if Tailscale prints a link instead, open it, allow Funnel for this machine, and run the script again.

## 3. Get the code

The repository is private, so sign in to GitHub once:

```
brew install gh
gh auth login          # GitHub.com → HTTPS → Login with a web browser
gh repo clone roeku/poltergeist ~/poltergeist -- -b eve-migration
cd ~/poltergeist
```

## 4. Run the setup

```
bash scripts/m1/setup.sh --push-vercel
```

To keep uploads and clips on an external disk, add `--data /Volumes/<disk name>/poltergeist-data`.

The script:

1. Installs Node 24, uv, ffmpeg (the full build, which can burn captions) and git.
2. Installs the project's dependencies.
3. Creates `.env.local` with fresh secrets and the server settings, then asks for seven platform keys, and for the upload store's token if it is missing. Paste each one and press Enter; nothing you type is shown. Press Enter alone to skip one and add it later (a key already saved is kept and not asked again).
   - **TikTok sandbox client key and secret:** developers.tiktok.com → Manage apps → Poltergeist → Sandbox → the keys at the top.
   - **Google client ID and secret:** console.cloud.google.com → Google Auth platform → Clients → the Web client → Client ID, and Client secret (Add secret if none is shown).
   - **Meta App ID, App secret and configuration ID:** developers.facebook.com → your app → App settings → Basic (App ID; press **Show** for the App secret), and Facebook Login for Business → Configurations (the configuration's ID; optional).
   - **Vercel Blob read-write token** (only if missing): Vercel → Storage → poltergeist-uploads → the `.env.local` tab in the Quickstart box. It starts with `vercel_blob_rw_`.
4. Starts the four servers as launchd services.
5. Checks each one answers on the M1.
6. Opens them through Tailscale Funnel at `https://<this machine>.<tailnet>.ts.net:8443/...` and checks each one answers from the internet.
7. Tells you if sleep is on.
8. Signs you in to Vercel (once, in the browser) and copies the shared tokens and the server address from `.env.local` to the Studio's settings on Vercel. The values go through a pipe and are never printed.

If a step fails, it stops and prints what to do. Fix that and run the same command again: it keeps everything already done.

## 5. Keep it running

```
sudo pmset -a sleep 0 disksleep 0
sudo pmset -a autorestart 1
```

Then System Settings → Users & Groups → **Automatically log in as** this user, so the servers come back after a power cut or restart.

## 6. Tell me it's done

I redeploy the Studio so it uses the new settings, then check the live site end to end. If you'd rather do it, from any machine with the repo and Vercel CLI:

```
vercel deploy --prod --scope mainichi --yes
```

## Later

- **Update to the latest code:** `cd ~/poltergeist && bash scripts/m1/update.sh`
- **Add a key you skipped:** `cd ~/poltergeist && bash scripts/m1/setup.sh`. It asks again only for the keys that are still missing, then restarts the servers.
- **Logs:** `~/Library/Logs/poltergeist/<server>.log`
- **Restart one server:** `launchctl kickstart -k gui/$(id -u)/digital.mainichi.poltergeist.media`
- **Stop everything:** `for s in media social social-studio analytics render; do launchctl bootout gui/$(id -u)/digital.mainichi.poltergeist.$s; done`

## Render worker (HyperFrames) and the V12 timing
The render worker (`servers/render-worker`) renders clips from the visual editor with HyperFrames. It is the fifth server: port 7805, Funnel path `/render`. Clips still render with ffmpeg ("fast") until you switch it on.
1. Update and add it, on the M1, in Terminal:
   ```
   cd ~/poltergeist
   bash scripts/m1/update.sh
   bash scripts/m1/setup.sh
   ```
   `update.sh` says `NOT INSTALLED: render` the first time; that is expected. `setup.sh` adds the launchd job and the Funnel path `/render`, then checks that `https://<this machine>.<tailnet>.ts.net:8443/render/healthz` answers. It keeps everything that is already set up.
2. Check it answers: `curl -fsS http://127.0.0.1:7805/healthz` prints `{"error":"ok"}`.
3. Measure the render speed (V12), still on the M1:
   ```
   cd ~/poltergeist
   node scripts/m1/render-bench.mjs --quick     # one 10 s clip, about a minute: checks the setup
   node scripts/m1/render-bench.mjs             # 30 s and 60 s clips, draft and standard: a few minutes
   ```
   The first run downloads Chrome for HyperFrames once (about 150 MB). Copy the table it prints and send it to me. `x_realtime` under 1 means faster than the clip is long.
4. Switch it on in the Studio: Vercel → team **mainichi** → project **poltergeist** → **Settings** → **Environment Variables** → **Add New**. Key `POLTERGEIST_RENDER_WORKER`, value `1`, environments **Production** (and **Preview** if you use it) → **Save**. Then redeploy (I do this, or `vercel deploy --prod --scope mainichi --yes`).
5. Optional settings in `.env.local` on the M1, then `bash scripts/m1/update.sh`:
   ```
   node scripts/m1/env-set.mjs POLTERGEIST_HF_WORKERS 4            # Chrome processes per render (default auto, about 256 MB each)
   node scripts/m1/env-set.mjs POLTERGEIST_RENDER_TIMEOUT_MS 900000 # per clip, default 10 minutes
   ```
## Import folder: bringing in big files or files from other tools
Each workspace has an `imports/` folder in the server data folder. Put a video there and tell the agent "import my file". The agent runs `list_imports` and `import_file`. Poltergeist only reads this folder. It never downloads anything into it, and it never downloads from YouTube. If you want a video from a link, download it yourself with your own tools and drop the file here.

1. Find the folder. In the Studio chat, ask "where is my imports folder?". The agent answers with the path. By default it is `~/poltergeist-data/workspaces/<workspace id>/imports` (or `<your --data folder>/workspaces/<workspace id>/imports`). You can also look in Finder: the `workspaces` folder has one folder per workspace, and each has an `imports` folder.
2. Put the file in it, with one of these:
   - **Finder, on the M1:** press Cmd+Shift+G in Finder, paste the folder path, press Enter, and drag the file in.
   - **scp, from another Mac:** `scp ~/Movies/podcast.mov <user>@<m1 name>.local:"<folder path>/"`. Use the Tailscale name if you are away from home: `<user>@<m1 name>.<tailnet>.ts.net`.
   - **AirDrop:** AirDrop saves to `~/Downloads` on the M1 by default. Open Finder, go to Downloads, and move the file into the imports folder. (Or: Finder → AirDrop → "Allow me to be discovered by" → Everyone for 10 minutes, send, then move the file.)
3. Wait until the copy finishes. A file changed in the last 15 seconds is shown as `still_copying` and is refused.
4. Tell the agent "import podcast.mov".

Rules the server enforces: video files (mp4, mov, mkv, webm, avi, m4v, mpg, mts), and for long-form lo-fi videos audio files (mp3, wav, m4a, flac, ogg, aac) and images (png, jpg, webp) only, names starting with `.` and half-downloaded files (`.part`, `.crdownload`, `.download`, `.tmp`, `.partial`, `.aria2`) are ignored, folders are read two levels deep, a link that leads outside the folder is ignored, and files over 8 GB are refused. Change the limit with `POLTERGEIST_IMPORT_MAX_BYTES` (bytes) in `.env.local`, then run `bash scripts/m1/update.sh`.

## Disk caps and cleanup
Every workspace has three folders that grow: `uploads/` (videos people uploaded), `clips/` (rendered clips with their `.srt` and `.json` files) and `cache/` (transcripts, analyses, frames). The server keeps each under a cap and removes old files by itself: when the server starts, every 6 hours, and right before an upload or render needs room. `imports/` is yours and is never touched.

| Folder | Default cap | Removed when |
| --- | --- | --- |
| `uploads/` | 40 GB | older than 30 days, then oldest first when over the cap |
| `clips/` | 20 GB | over the cap, oldest first |
| `cache/` | 10 GB | older than 14 days, then oldest first when over the cap |

What is never removed, whatever the cap says:
- A clip (and its caption files) that a draft still needs: any draft that is waiting for approval or approved, and a published draft's clip for 7 more days.
- The upload a protected clip was cut from.
- Any file changed in the last 10 minutes.
- If the drafts cannot be read, no clip is removed.
If the folder is still full after cleaning, the upload or render stops with a message that says what to do (publish or delete drafts, or raise the cap).

To change a cap, add the setting to `.env.local` on the M1, then run `bash scripts/m1/update.sh`:
```
node scripts/m1/env-set.mjs POLTERGEIST_UPLOADS_CAP_GB 100
node scripts/m1/env-set.mjs POLTERGEIST_CLIPS_CAP_GB 50
node scripts/m1/env-set.mjs POLTERGEIST_CACHE_CAP_GB 20
node scripts/m1/env-set.mjs POLTERGEIST_UPLOADS_MAX_AGE_DAYS 60
node scripts/m1/env-set.mjs POLTERGEIST_CACHE_MAX_AGE_DAYS 30
node scripts/m1/env-set.mjs POLTERGEIST_KEEP_PUBLISHED_DAYS 14
```
`0` turns a cap off (for the three `_CAP_GB` settings). In the chat, ask "how full is my disk?": the agent calls `storage_status` and tells you the numbers.

## If something is down
The Studio checks the four servers every 5 minutes. When none of them answers, a red banner "The server host is offline" shows on every page. When they stay down for three checks in a row (15 minutes, so a restart or an update sends nothing), everyone listed in `POLTERGEIST_OWNER_EMAILS` gets one email (then a reminder at most every 6 hours, and a message when it is back). This needs these settings on Vercel (Project → Settings → Environment Variables, Production): `RESEND_API_KEY`, `POLTERGEIST_OWNER_EMAILS` (comma separated), `CRON_SECRET` (any random string of 16 or more characters). Without `RESEND_API_KEY` no mail goes out; the banner still works.

Check in this order, on the M1:
1. It is on and awake: System Settings → Energy, or `pmset -g | grep sleep` shows `sleep 0`. Fix: `sudo pmset -a sleep 0 disksleep 0`.
2. Tailscale is running (menu bar icon is on) and Funnel is up: `tailscale funnel status` lists the paths `/media`, `/social`, `/social-studio`, `/analytics` and, once added, `/render`.
3. The four jobs are loaded: `launchctl list | grep poltergeist`. Restart one: `launchctl kickstart -k gui/$(id -u)/digital.mainichi.poltergeist.media` (or `social`, `social-studio`, `analytics`).
4. Read the logs: `tail -50 ~/Library/Logs/poltergeist/media.log` (same for the others).
5. Answers locally? `curl -fsS http://127.0.0.1:7801/healthz` (7802 social, 7803 social-studio, 7804 analytics, 7805 render).
6. After a restart of the Mac nobody is logged in, so launchd user jobs do not start: turn on automatic login (System Settings → Users & Groups → Automatic login).

## Nightly backup
The data folder is backed up every night at 03:15 to your Google Drive, encrypted. Setup, restore and troubleshooting: `docs/platform-setup/backup.md`.
