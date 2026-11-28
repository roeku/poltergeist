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
3. Creates `.env.local` with fresh secrets and the server settings, then asks for four platform keys. Paste each one and press Enter; nothing you type is shown. Press Enter alone to skip one and add it later.
   - **TikTok sandbox client key and secret:** developers.tiktok.com → Manage apps → Poltergeist → Sandbox → the keys at the top.
   - **Google client ID and secret:** console.cloud.google.com → Google Auth platform → Clients → the Web client → Client ID, and Client secret (Add secret if none is shown).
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
- **Stop everything:** `for s in media social social-studio analytics; do launchctl bootout gui/$(id -u)/digital.mainichi.poltergeist.$s; done`

## Import folder: bringing in big files or files from other tools
Each workspace has an `imports/` folder in the server data folder. Put a video there and tell the agent "import my file". The agent runs `list_imports` and `import_file`. Poltergeist only reads this folder. It never downloads anything into it, and it never downloads from YouTube. If you want a video from a link, download it yourself with your own tools and drop the file here.

1. Find the folder. In the Studio chat, ask "where is my imports folder?". The agent answers with the path. By default it is `~/poltergeist-data/workspaces/<workspace id>/imports` (or `<your --data folder>/workspaces/<workspace id>/imports`). You can also look in Finder: the `workspaces` folder has one folder per workspace, and each has an `imports` folder.
2. Put the file in it, with one of these:
   - **Finder, on the M1:** press Cmd+Shift+G in Finder, paste the folder path, press Enter, and drag the file in.
   - **scp, from another Mac:** `scp ~/Movies/podcast.mov <user>@<m1 name>.local:"<folder path>/"`. Use the Tailscale name if you are away from home: `<user>@<m1 name>.<tailnet>.ts.net`.
   - **AirDrop:** AirDrop saves to `~/Downloads` on the M1 by default. Open Finder, go to Downloads, and move the file into the imports folder. (Or: Finder → AirDrop → "Allow me to be discovered by" → Everyone for 10 minutes, send, then move the file.)
3. Wait until the copy finishes. A file changed in the last 15 seconds is shown as `still_copying` and is refused.
4. Tell the agent "import podcast.mov".

Rules the server enforces: video file types only (mp4, mov, mkv, webm, avi, m4v, mpg, mts), names starting with `.` and half-downloaded files (`.part`, `.crdownload`, `.download`, `.tmp`, `.partial`, `.aria2`) are ignored, folders are read two levels deep, a link that leads outside the folder is ignored, and files over 8 GB are refused. Change the limit with `POLTERGEIST_IMPORT_MAX_BYTES` (bytes) in `.env.local`, then run `bash scripts/m1/update.sh`.
