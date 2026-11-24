# TikTok app setup for Poltergeist

Everything to enter at developers.tiktok.com, field by field. Secrets go into Vercel with `vercel env add`, never into chat or Git.

## Before you start

- The Privacy policy and Terms URLs below go live when the Studio is deployed to `poltergeist.mainichi.digital`. You can save the app as a draft before that, but don't submit it for review until both URLs open.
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

Make sure these three are listed (Login Kit and Content Posting add them):

- `user.info.basic`: shows which TikTok account is connected (display name, avatar).
- `video.upload`: sends a video to the creator's TikTok inbox as a draft.
- `video.publish`: posts directly to the profile, after approval in Poltergeist.

## 5. Keys into Vercel

On the app page, copy **Client key** and **Client secret**. Then, in a terminal at the repo root:

```
vercel env add TIKTOK_CLIENT_KEY production --scope mainichi
vercel env add TIKTOK_CLIENT_SECRET production --scope mainichi
```

Each command asks you to paste the value.

## 6. Sandbox, for testing before review

Open the app's **Sandbox** tab → **Create sandbox** → **Target users** → add your own TikTok accounts (up to 10). Until the review passes, only these accounts can connect, and their posts are private. That's enough to test the whole flow.

## 7. Submit for review (after the Studio is live)

In **App review**, TikTok asks how each product and scope is used, and for a demo video. Paste these answers.

**How the app works (overview)**

> Poltergeist is a web studio for creators and media teams. A user uploads their own footage, the Poltergeist agent finds the strongest moments and renders vertical videos with captions, and drafts the post text. Each draft is shown on a card with the video, caption and target account. Nothing is posted until a person presses Approve on that card. The user can then publish to their connected TikTok account.

**Login Kit / `user.info.basic`**

> Used when the user connects their TikTok account in Poltergeist's Connections page. We show the account's display name and avatar so the user can see which account a draft will be posted to. We do not read followers, videos or messages.

**Content Posting API / `video.upload`, `video.publish`**

> After the user approves a draft in Poltergeist, we call Query Creator Info to show the account's allowed privacy levels and interaction settings on the approval card, and the user picks them. We then upload the rendered MP4 with FILE_UPLOAD and publish it with the caption the user approved. The user sees a confirmation that the content may take a few minutes to appear on their profile. Unapproved drafts are never sent to TikTok.

**Demo video** (record a screen capture, about 2 minutes, MP4):

1. Open `https://poltergeist.mainichi.digital`, sign in, open **Connections**, connect TikTok. Show the TikTok consent screen with the three scopes, then the connected account in Poltergeist.
2. In a séance, upload a video, ask for one clip, and show the rendered clip card.
3. Ask for a TikTok draft. Show the draft card: caption, account, privacy level choice, and the Approve button.
4. Press **Approve**, then **Publish**. Show the confirmation, then the post on the TikTok profile (private while in sandbox).
5. Open **Connections** and show **Disconnect**.

Poltergeist doesn't connect to TikTok yet: the TikTok publisher and the Connections button are still to be built. Record this video after they are; I will tell you when.

## What TikTok will check (from their Content Posting API rules)

- The user chooses the privacy level (no default) and sees the creator's nickname before posting.
- The user explicitly agrees before each post. Poltergeist's Approve button does this.
- Until the audit passes, every post is private (`SELF_ONLY`).
