# TikTok app setup for Poltergeist

Everything to enter at developers.tiktok.com, field by field. The client key and secret go into the M1's `.env.local` (section 5, or `bash scripts/m1/setup.sh`), never into chat or Git.

## Before you start

- The Privacy policy and Terms URLs below must open before you submit (they are live on `poltergeist.mainichi.digital`).
- The production app can't be saved as a draft until the review text and a demo video are filled in. So set up and test in the **Sandbox** first (section 6). When the sandbox works, use **Import → from Sandbox** on the production app to copy its products, scopes and URLs, then add the review text and video (section 7).
- Files you need (in this repo):
  - App icon: `apps/studio/public/brand/poltergeist-icon-1024.png` (1024 × 1024 PNG)
  - Smaller copy, if a form asks: `apps/studio/public/brand/poltergeist-icon-512.png`

## 1. Create the app

developers.tiktok.com → sign in → **Manage apps** → **Connect an app**. If it asks who owns the app, pick your organization, or create one with your business name.

## 2. Basic information

| Field | Enter |
| --- | --- |
| App icon | Upload `poltergeist-icon-1024.png` |
| App name | `Poltergeist` |
| Category | `Video editing` (if missing: `Productivity`) |
| Description | `Poltergeist turns your footage into short videos and posts them to your TikTok only after you approve each one.` |
| Terms of Service URL | `https://poltergeist.mainichi.digital/terms` |
| Privacy Policy URL | `https://poltergeist.mainichi.digital/privacy` |
| Platforms | Tick **Web** only |
| Website URL (Web) | `https://poltergeist.mainichi.digital` |

## 3. Products

Click **Add products** and add both:

**Login Kit**

| Field | Enter |
| --- | --- |
| Redirect URI (Web) | `https://poltergeist.mainichi.digital/auth/callback/tiktok` |

**Content Posting API**

| Field | Enter |
| --- | --- |
| Direct Post | Turn **on** |
| Verify domains / URL prefix | Skip. Poltergeist uploads the file itself (`FILE_UPLOAD`), so it never asks TikTok to pull from a URL. |

## 4. Scopes
Login Kit and Content Posting API add the first three. Add `video.list` yourself: **Scopes → Add scopes → `video.list`** (it reads stats for séances; there is no separate product for it). Make sure all four are listed:

- `user.info.basic`: shows which TikTok account is connected (display name, avatar).
- `video.upload`: sends a video to the creator's TikTok inbox as a draft.
- `video.publish`: posts directly to the profile, after approval in Poltergeist.
- `video.list`: reads the view, like, comment and share counts of videos Poltergeist posted, for séances.

**Accounts connected before `video.list` was added** have tokens without it. Séances then show "TikTok did not grant permission to read video stats" for them. Fix: in a séance, type `/connections` → TikTok → **Disconnect** the account, then **Connect TikTok** again and accept the new permission. The sandbox needs the scope too: Sandbox → **Scopes → Add scopes → `video.list`**.

## 5. Keys

TikTok is called by the social server on the server host (the M1), not by Vercel, so the keys must be in the server host's environment. `scripts/m1/setup.sh` asks for the sandbox keys and writes them there (see `m1-server.md`); the steps below are for doing it by hand. The copies in Vercel are not used for posting; keep them as a backup or remove them.

On the app page, copy **Client key** and **Client secret**. On the server host, add them to the repo's `.env.local` (never commit it):

```
TIKTOK_CLIENT_KEY=<client key>
TIKTOK_CLIENT_SECRET=<client secret>
```

The server host also needs the Studio's public address, so the redirect matches the one registered above:

```
POLTERGEIST_OAUTH_REDIRECT_BASE=https://poltergeist.mainichi.digital
```

Restart the social server after changing `.env.local`.

## 6. Sandbox, for testing before review

The sandbox has its own settings and its own keys, so set it up like the main app:

1. Open the app's **Sandbox** tab → **Create sandbox**.
2. Set **Web/Desktop URL** to `https://poltergeist.mainichi.digital`.
3. Under **Products**, add **Login Kit** (Web redirect URI `https://poltergeist.mainichi.digital/auth/callback/tiktok`) and **Content Posting API** (Direct Post on, no domain verification).
4. Under **Scopes**, make sure these four are listed: `user.info.basic`, `video.upload`, `video.publish` and `video.list` (add the last one with **Add scopes**).
5. Under **Target users**, add the TikTok accounts to test with (up to 10). Only these can connect before review; their posts are private.
6. Save, then add the sandbox keys to `.env.local` on the server host, under their own names so the main keys stay for after review:

```
TIKTOK_SANDBOX_CLIENT_KEY=<sandbox client key>
TIKTOK_SANDBOX_CLIENT_SECRET=<sandbox client secret>
```

While the sandbox keys are set, Poltergeist uses them, and the connections card says "TikTok sandbox". After the app passes review, add `POLTERGEIST_TIKTOK_ENV=production` to switch to `TIKTOK_CLIENT_KEY` and `TIKTOK_CLIENT_SECRET`, and restart the social server. Accounts connected through the sandbox must connect again after the switch.

### Testing in the sandbox

1. In a séance, type `/connections` (or ask "connect TikTok") and press **Connect TikTok**. Sign in with one of the target users from step 5.
2. Turn on **Post approved videos for real** under TikTok.
3. In a séance, ask for a TikTok draft of a rendered clip. On the draft card, choose **Only me** under "Who can see this video" (sandbox and unaudited apps can only post privately), then **Approve this text** and **Publish to TikTok**.
4. The post appears on the TikTok profile as private within a few minutes. To test the inbox instead, choose **Send it to the TikTok inbox** on the card before approving.

## 7. Submit for review (only after the TikTok integration is built and tested in the sandbox)

The form needs a demo video of the real flow, so it can't be submitted until Poltergeist can connect to TikTok and post in the sandbox (section 6). The production app can't be saved without this text and the video either; fill them in once, after the sandbox test, then use **Import → from Sandbox** for the rest.

**"Explain how each product and scope works"** (917 of 1,000 characters; paste as is):

```
Poltergeist is a web studio where creators turn their own footage into short videos and post them to accounts they connect.
Login Kit + user.info.basic: the user taps "Connect TikTok" and signs in. We store tokens encrypted and show the display name and avatar, so the user sees which account a draft posts to.
Content Posting API + video.publish: after a video is rendered, a draft card shows the video, caption and account. We call Query Creator Info to show the nickname, privacy options and interaction settings; the user picks a privacy level and presses Approve. Only then do we upload the MP4 (FILE_UPLOAD) and publish it.
video.upload: instead, the user can choose "Send to TikTok inbox" to finish the post in the app.
video.list: our reports read view, like, comment and share counts of videos posted through Poltergeist so the creator can compare them.
Nothing is sent to TikTok without the user's approval.
```

**Demo video:** one MP4 screen recording, about 2 minutes, recorded in the sandbox:

1. Open `https://poltergeist.mainichi.digital`, sign in, type `/connections` in a séance, press **Connect TikTok**. Show TikTok's consent screen listing the four scopes, then the connected account (name and avatar) in Poltergeist.
2. In a séance, upload a video, ask for one clip, and show the rendered clip card.
3. Ask for a TikTok draft. Show the draft card: caption, account nickname, privacy level choice and the Approve button.
4. Press **Approve**, then **Publish**. Show the confirmation, then the post on the TikTok profile (private while in sandbox).
5. Back on the draft card, use **Send to TikTok inbox** on another clip, and show it in TikTok's inbox.
6. Ask "run a séance on my posts" and show the table with TikTok views and likes (this is `video.list`).
7. Type `/connections` and show **Disconnect**.

## What TikTok will check (from their Content Posting API rules)

- The user chooses the privacy level (no default) and sees the creator's nickname before posting.
- The user explicitly agrees before each post. Poltergeist's Approve button does this.
- Until the audit passes, every post is private (`SELF_ONLY`). TikTok also refuses Direct Post to a public account from an unaudited app (`unaudited_client_can_only_post_to_private_accounts`); set the test account to private, or use the inbox.

## What the draft card shows (for the review video)

- **Posts to**: the account's TikTok nickname, @username and avatar, read fresh from TikTok when the card opens.
- **How it goes to TikTok**: post to the profile, or send to the TikTok inbox.
- **Who can see this video**: only the options this account offers, with nothing chosen. Approve stays disabled until one is chosen.
- **Allow others to**: Comment, Duet, Stitch, all off until turned on; greyed out where the account's TikTok settings turn them off.
- **Disclose video content**: off by default; when on, Your brand and/or Branded content, with the label TikTok will show. Branded content can't be private.
- **Label it as AI-generated**.
- The consent line: "By posting, you agree to TikTok's Music Usage Confirmation" (and Branded Content Policy when branded content is on).
- A clip longer than the account's maximum can't be approved.
- After publishing: "Sent to TikTok. It can take a few minutes to appear on the profile."
