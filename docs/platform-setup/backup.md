# Nightly encrypted backup to Google Drive (on the M1)
What it protects: the server data folder on the M1. That is each workspace's SQLite databases (drafts, connected accounts and their encrypted tokens, analytics, séances) and its rendered clips, plus the repo's `.env.local`, which holds `POLTERGEIST_SECRET_KEY`. Without that key the saved platform tokens cannot be read after a restore.

What it does not cover:
- The Studio's own database (accounts, chats, schedules) is on Neon. Neon keeps its own history for point-in-time restore; how long depends on your Neon plan, so check your plan's history retention in the Neon console.
- Uploaded source videos live in the Vercel Blob store and are copied to the M1 on use. They are not backed up unless you set `BACKUP_INCLUDE_UPLOADS=1` (they are large).
- `imports/` is your own files. `cache/` is made again on demand. Neither is backed up.

How it works: `scripts/m1/backup.sh` copies each database with `sqlite3 .backup` (a consistent copy even while the servers run), then uploads through an rclone **crypt** remote. The files are encrypted on the M1 before they leave it, including the file names. Google Drive only ever sees random names. The script refuses to run if the remote is not a crypt remote. launchd runs it every night at 03:15.

Layout in Drive (after encryption, the names look random): `poltergeist-backup/` → `latest/state`, `latest/files`, and `archive/<date>/…` holding what a night's run replaced or deleted. Archives older than 30 days are deleted (`BACKUP_KEEP_DAYS`).

## 1. Install rclone on the M1
In Terminal on the M1:
```
brew install rclone
rclone version
```
It prints a version number (1.65 or newer is fine).

## 2. Sign in to Google Drive (on the M1, in its browser)
Run this **on the M1 itself**, because rclone opens a browser window on the same machine.
```
rclone config
```
Answer the prompts like this. Press Enter alone where it says "Enter".

| Prompt | Type |
| --- | --- |
| `e/n/d/r/c/s/q>` | `n` |
| `name>` | `gdrive` |
| `Storage>` | `drive` (or the number next to "Google Drive") |
| `client_id>` | Enter |
| `client_secret>` | Enter |
| `scope>` | `3` (the line that says `drive.file`, "Access to files created by rclone only") |
| `service_account_file>` | Enter |
| `Edit advanced config?` | `n` |
| `Use web browser to automatically authenticate rclone with remote?` | `y` |

A browser opens. Sign in with the Google account whose Drive should hold the backup, press **Continue** / **Allow** on the permission screen ("rclone wants to see and download the files it created"). The page then says "Success". Go back to Terminal.

| Prompt | Type |
| --- | --- |
| `Configure this as a Shared Drive (Team Drive)?` | `n` |
| `Keep this "gdrive" remote?` | `y` |

You are back at the menu. Do not quit yet.

## 3. Create the encrypted remote on top of it
Still in `rclone config`:

| Prompt | Type |
| --- | --- |
| `e/n/d/r/c/s/q>` | `n` |
| `name>` | `poltergeist-crypt` (this exact name: the script looks for it) |
| `Storage>` | `crypt` |
| `remote>` | `gdrive:poltergeist-backup` |
| `filename_encryption>` | Enter (standard) |
| `directory_name_encryption>` | Enter (true) |
| `y/g/n>` for the password | `g` (generate), then Enter for 1024 bits, then `y` to accept |
| `y/g/n>` for the second password (salt) | `g`, Enter, `y` |
| `Edit advanced config?` | `n` |
| `Keep this "poltergeist-crypt" remote?` | `y` |
| `e/n/d/r/c/s/q>` | `q` |

## 4. Keep the passwords somewhere safe (do not skip this)
The two generated passwords live in rclone's config file. If the M1 dies and you do not have them, **the backup cannot be read by anyone, including you**.
```
rclone config file
```
It prints the path (usually `/Users/<you>/.config/rclone/rclone.conf`). Open that file and copy the whole `[poltergeist-crypt]` block (the lines `password = …` and `password2 = …`) and the `[gdrive]` block into your password manager as a secure note called "Poltergeist rclone config". Do not email it or put it in the repo.

## 5. Install the nightly job and run one backup now
In the repo folder on the M1:
```
bash scripts/m1/backup-setup.sh --now
```
It checks that rclone, the two remotes and the connection work, installs the launchd job `digital.mainichi.poltergeist.backup`, and runs one backup. At the end it prints a line like `ok 2026-12-01T10:00:00Z databases=4`.

Check in Google Drive (drive.google.com, signed in with the same account): there is a folder **poltergeist-backup** with files and folders that have random-looking names. That is the encrypted backup.

Useful commands:
```
cat ~/Library/Logs/poltergeist/backup-last.txt     # last result: "ok …" or "failed …"
tail -30 ~/Library/Logs/poltergeist/backup.log     # what happened last night
launchctl kickstart -k gui/$(id -u)/digital.mainichi.poltergeist.backup   # run it now
```
Options (put them in the job's environment by editing `~/Library/LaunchAgents/digital.mainichi.poltergeist.backup.plist`, or export them before running by hand): `BACKUP_INCLUDE_UPLOADS=1`, `BACKUP_KEEP_DAYS=60`.

## 6. Restore
On a Mac with rclone and the same `rclone.conf` (paste the blocks from your password manager into `~/.config/rclone/rclone.conf`):
```
rclone lsd poltergeist-crypt:latest                     # lists state and files
mkdir -p ~/restore
rclone copy poltergeist-crypt:latest/state ~/restore/state
rclone copy poltergeist-crypt:latest/files ~/restore/files
```
Then put things back:
1. `~/restore/state/env/.env.local` → the repo's `.env.local` (keeps the same `POLTERGEIST_SECRET_KEY`, so saved tokens decrypt).
2. `~/restore/state/data/` → the data folder (`~/poltergeist-data/`), keeping the `workspaces/<id>/…` paths.
3. `~/restore/files/workspaces/<id>/clips/` → `~/poltergeist-data/workspaces/<id>/clips/`.
4. Restart the servers: `bash scripts/m1/update.sh`.
Older versions of a file you changed or deleted are in `poltergeist-crypt:archive/<date>/…`.

## 7. If it fails
| Message in `backup-last.txt` | Fix |
| --- | --- |
| `rclone is not installed` | `brew install rclone`. launchd uses the PATH from `backup-setup.sh`, so run `bash scripts/m1/backup-setup.sh` again after installing. |
| `rclone has no remote called poltergeist-crypt` | Do step 3 again, with that exact name. |
| `… is not a crypt remote` | The remote named `poltergeist-crypt` was made with another type. Delete it (`rclone config` → `d`) and redo step 3. |
| `uploading state` / `uploading files` | Usually the Google sign-in expired or the Drive is full. Run `rclone config reconnect gdrive:` (opens the browser), then `rclone about gdrive:` to see free space. |
| `the data folder … does not exist` | An external disk is not mounted. Mount it, then run the job again. |
