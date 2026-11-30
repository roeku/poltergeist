# Handoff: get the Google, TikTok and Meta apps approved and live

**For:** the IT and Marketing teams at Mainichi Digital
**Owner of this handoff:** Furkan Donmez (admin@mainichi.digital)
**Goal:** Poltergeist's apps on Google (YouTube), TikTok and Meta (Instagram and Facebook) are approved and public, so any team member can connect their accounts and post. This must be done before Poltergeist is submitted to Kiro.

Right now all three apps are in test mode:

| Platform | What test mode means today |
| --- | --- |
| Google (YouTube) | Only people on the app's test-user list can connect a channel, and their sign-in expires after 7 days. |
| TikTok | Only sandbox test accounts can connect, and every post is visible only to the account owner. |
| Meta | Only people with a role on the app can connect a Page or Instagram account. |

Each platform reviews the app before it goes public. Reviews take **days to weeks** and often come back with questions, so start as soon as this handoff lands.

---

## How to use this document

- Each task has an ID, an owner team, its dependencies, and a "done when" line. Work through them in the order of the timeline below. Tasks without dependencies can run in parallel.
- The detailed, click-by-click steps live in the platform guides in this repository. This document tells you **which section to follow** and what to hand back.
  - Google: `docs/platform-setup/google-verification.md`
  - TikTok: `docs/platform-setup/tiktok.md`
  - Meta: `docs/platform-setup/meta.md`
  - Server host (M1): `docs/platform-setup/m1-server.md`
- If a screen at Google, TikTok or Meta doesn't match the guide (they change their consoles often), follow the platform's own current page, note the difference in the tracker, and tell Furkan.

## Rules for credentials (read before you start)

1. **App secrets and client secrets never go into email, chat, tickets or documents.** They are entered only on the M1 server, with `bash scripts/m1/setup.sh`, which hides what you type. App IDs and client IDs are not secret and can go in the tracker.
2. Use shared company accounts for every developer console, never a personal account that might leave:
   - Google Cloud project owner: `admin@mainichi.digital`
   - TikTok for Developers organization: Mainichi Digital
   - Meta business portfolio: Mainichi Digital
3. Add at least two people from IT as admins on each console, so access doesn't depend on one person.
4. Reviewer test accounts (below) get their own passwords, stored in the company password manager.

---

## Before anything else: check the site is live (IT, 5 minutes)

**G-0. Check the public pages.** Open each in a private browser window, without signing in. Every one must load:
- `https://poltergeist.mainichi.digital/home` (public home page)
- `https://poltergeist.mainichi.digital/privacy`
- `https://poltergeist.mainichi.digital/terms`
- `https://poltergeist.mainichi.digital/data-deletion`

Done when all four open without a sign-in. If any shows a sign-in screen or an error, stop and tell Furkan: the latest version isn't deployed yet.

---

## Shared tasks (needed by all three platforms)

### S-1. Reviewer test accounts (IT)
Reviewers at each platform sign in to Poltergeist and try the flow themselves.
1. Create a mailbox or alias: `review@mainichi.digital`.
2. Furkan (or another workspace owner) invites it: Poltergeist → **Workspace** → **Invite someone** → `review@mainichi.digital`, role **publisher**. Sign-up is invite-only, so this step is required.
3. Accept the invitation from that mailbox, set a strong password, and store it in the password manager.

Done when you can sign in to Poltergeist as `review@mainichi.digital` and see the chat.

### S-2. Test social accounts (Marketing)
Reviewers must be able to post somewhere harmless. Create, with company email addresses:

| Account | Settings |
| --- | --- |
| YouTube channel | `Poltergeist Test` |
| TikTok account | Set to **private** (TikTok refuses public posts from an app that hasn't been reviewed yet) |
| Facebook Page | `Poltergeist Test` |
| Instagram account | Switched to a **professional** account and linked to that Page (Instagram → Settings → Account type and tools → Switch to professional account; then Facebook Page → Settings → Linked accounts → Instagram) |

Record each handle in the tracker. Done when all four exist and the Instagram account shows as linked on the Page.

### S-3. Sample footage for demo videos (Marketing)
One or two short videos (30 seconds to 2 minutes) that we own outright, with someone speaking. A podcast snippet or a talking-head clip works. No third-party music or footage, because reviewers reject apps whose demo shows content the company may not have rights to.

Done when the files are in the shared drive folder `Poltergeist/Review videos/source`.

---

## Google (YouTube)

Guide: `docs/platform-setup/google-verification.md`

| ID | Task | Owner | Depends on | Guide section | Done when |
| --- | --- | --- | --- | --- | --- |
| GO-1 | Verify the domain `mainichi.digital` in Google Search Console: add a DNS TXT record and keep it forever. | IT (whoever manages DNS) | – | §1 | Search Console shows `mainichi.digital` as verified for the account that owns the Google Cloud project. |
| GO-2 | Fill in the consent screen: app name, logo (`apps/studio/public/brand/poltergeist-icon-512.png`), home page **`https://poltergeist.mainichi.digital/home`**, privacy and terms links, authorized domain `mainichi.digital`, contacts `admin@mainichi.digital`. Check the **Web application** client has `https://poltergeist.mainichi.digital` (bare origin, no path) as an Authorized redirect URI. | IT | GO-1, G-0 | §2 | Every field matches the guide's table, and connecting YouTube doesn't stop with `redirect_uri_mismatch`. |
| GO-3 | Add `review@mainichi.digital` and the test channel's Google account as **test users**, so the demo can be recorded before approval. | IT | S-1, S-2 | §2 (Audience) | Both can connect YouTube on Poltergeist's connections card (type `/connections` in a séance). |
| GO-4 | Record the demo video: one screen recording, about 4 minutes, English narration, following the script exactly. Upload it to YouTube as **Unlisted**. | Marketing (with IT on the call for sign-ins) | GO-3, S-3 | §4 | The unlisted link opens and shows every step in the script, including the consent screen with the scopes visible. |
| GO-5 | Publish the app and submit for verification: paste the scope justifications, the demo link and the reviewer note with the test account. | IT | GO-2, GO-4 | §3 and §5 | The console shows "Verification in progress". |
| GO-6 | Watch `admin@mainichi.digital` and answer Google within the deadline in each email. Forward any request for code or privacy-text changes to Furkan. | IT | GO-5 | §5 step 5 | The console shows "Verified" and the 7-day sign-in expiry is gone. |
| GO-7 | *(Only when needed)* YouTube API quota extension. The default allows about 100 uploads a day for the whole app. Apply when the team gets close to that. | IT | GO-6 | §6 | YouTube confirms the new quota by email. |

---

## TikTok

Guide: `docs/platform-setup/tiktok.md`

| ID | Task | Owner | Depends on | Guide section | Done when |
| --- | --- | --- | --- | --- | --- |
| TT-1 | Set up the **Sandbox** first (the production app can't be saved as a draft until the review text and demo video exist). In the sandbox add Login Kit and Content Posting API, then **Scopes → Add scopes → `video.list`** (it reads video stats for séance reports; there is no separate product for it). | IT | – | Before you start, §3, §4, §6 | `user.info.basic`, `video.upload`, `video.publish` and `video.list` are listed under the sandbox's Scopes. |
| TT-2 | Add the private test TikTok account from S-2 as a **Target user** in the sandbox. | IT | S-2 | §6 step 5 | The account is listed under Target users. |
| TT-3 | Sandbox test, end to end: connect the test account in Poltergeist (in a séance, type `/connections` → Connect TikTok), switch TikTok to live, make a TikTok draft from the sample footage, choose **Only me**, approve, publish. Then repeat with **Send to TikTok inbox**. | IT | TT-1, TT-2, S-1, S-3 | §6 "Testing in the sandbox" | Both posts appear on the test account (private, and in the inbox). Note anything that failed in the tracker and send it to Furkan. |
| TT-4 | Record the demo video: one MP4, about 2 minutes, recorded in the sandbox, following the seven steps in the guide. The consent screen and the draft card's privacy, interaction and disclosure settings must be clearly visible. | Marketing (with IT) | TT-3 | §7 "Demo video" | The MP4 is in `Poltergeist/Review videos/tiktok`. |
| TT-5 | On the production app use **Import → from Sandbox**, then paste the "Explain how each product and scope works" text from the guide (keep it under 1,000 characters), upload the demo video, and submit. | IT | TT-4, G-0 | Before you start, §7 | The portal shows "In review". |
| TT-6 | Answer TikTok's review emails. When approved, tell Furkan: the server switches from the sandbox keys to the main keys (`POLTERGEIST_TIKTOK_ENV=production` on the M1), and accounts then connect once more. | IT | TT-5 | §6 last paragraph | The app shows "Live" in the portal and a public test post works. |

---

## Meta (Instagram and Facebook)

Guide: `docs/platform-setup/meta.md`

| ID | Task | Owner | Depends on | Guide section | Done when |
| --- | --- | --- | --- | --- | --- |
| ME-1 | Create the business portfolio **Mainichi Digital** at business.facebook.com, if it doesn't exist yet. Add two IT admins. | IT | – | §1 step 4 | The portfolio exists, with at least two admins. |
| ME-2 | **Business Verification**: legal name `Mainichi Digital (Furkan Donmez)`, registered address in Limburg, Belgium, website `https://poltergeist.mainichi.digital`, email `admin@mainichi.digital`, and a document such as the KBO/BCE extract. This often takes the longest, so start it on day one. | Furkan provides the document, IT submits | ME-1 | §6 | Security Center shows the business as **Verified**. |
| ME-3 | Create the Meta app **Poltergeist** with the three use cases, fill in basic settings (icon, privacy, terms, data-deletion URLs, category), and set up Facebook Login for Business with the exact redirect URI `https://poltergeist.mainichi.digital/auth/callback/facebook`. | IT | ME-1, G-0 | §1, §2, §3 | The app dashboard shows no missing basic settings. |
| ME-4 | Put the Meta keys on the M1: run `bash scripts/m1/setup.sh` on the M1 and enter the App ID, App secret and configuration ID when asked. **Never send the App secret by email or chat.** | IT, at the M1 (with Furkan if needed) | ME-3 | §5 | In a séance, `/connections` shows **Connect Facebook and Instagram**. |
| ME-5 | Give the test Facebook user and `review@mainichi.digital`'s Facebook account (if it has one) the **Tester** role on the app. | IT | ME-3, S-2 | §4 | They accepted at developers.facebook.com/requests. |
| ME-6 | Test end to end with the test Page and Instagram account: connect, switch live posting on, make a 20-second clip, post it as an Instagram Reel and as a Facebook Reel. | IT | ME-4, ME-5, S-3 | §5, §9 | Both Reels appear on the test accounts. Note any failure in the tracker and send it to Furkan. |
| ME-7 | Record the demo video: one screen recording, about 3 minutes, no cuts, English narration, following the script. | Marketing (with IT) | ME-6 | §8 | The MP4 is in `Poltergeist/Review videos/meta`. |
| ME-8 | App Review: for each of the six permissions, press **Request advanced access**, paste that permission's text from the guide, attach the demo video, and add the reviewer instructions with the test account details. Answer the Data Use Checkup as the guide says. | IT | ME-7, S-1 | §7 | All six permissions show "In review". |
| ME-9 | When the review and Business Verification are both approved, switch the app from **Development** to **Live**. | IT | ME-2, ME-8 | §7 "App Mode" | The dashboard toggle shows **Live**, and someone without an app role can connect their Page. |

---

## Suggested timeline

| When | IT | Marketing | Furkan |
| --- | --- | --- | --- |
| Day 1 | G-0, S-1, GO-1, ME-1, TT-1 | S-2, S-3 | Send the KBO extract for ME-2 |
| Days 1–3 | GO-2, GO-3, ME-2 submit, ME-3, ME-4, ME-5, TT-2, TT-3 | — | Be available for M1 access (ME-4) |
| Days 3–5 | ME-6 | GO-4, TT-4, ME-7 (one recording session for all three) | Review the three videos before submission |
| Day 5 | GO-5, TT-5, ME-8 | — | — |
| After that | Answer review emails within their deadlines (GO-6, TT-6), ME-9 when approved | Re-record a video if a reviewer asks | Make any code or text changes reviewers ask for |

Plan for 2 to 6 weeks in total. Business Verification and Google's review are usually the slowest.

## Tips for the demo recordings (Marketing)

- Record at 1080p or higher, with the browser zoomed so text is readable. Hide bookmarks and other tabs.
- Narrate in English. Name each permission when it's used, as the scripts do ("this is where `youtube.upload` is used").
- Show every platform's consent screen in full, with the requested permissions visible. Reviewers reject videos that skip it.
- Always show the **Approve** click before publishing. That's the core of Poltergeist's case: nothing is posted without a person approving it.
- Use only the footage from S-3. Use no copyrighted music.
- One take per platform, no cuts, unless the guide says otherwise.

## What to send back to Furkan

- The tracker (below), filled in.
- Every message from a reviewer asking for changes, forwarded as-is.
- Anything that failed during TT-3 or ME-6: what you clicked, what you saw, and the time it happened.
- Non-secret IDs: Google Cloud project number, TikTok app ID, Meta App ID and configuration ID.

## Tracker

| ID | Owner | Status (not started, in progress, waiting on platform, done) | Date | Notes and links |
| --- | --- | --- | --- | --- |
| G-0 | IT | | | |
| S-1 | IT | | | |
| S-2 | Marketing | | | Handles: |
| S-3 | Marketing | | | |
| GO-1 | IT | | | |
| GO-2 | IT | | | |
| GO-3 | IT | | | |
| GO-4 | Marketing | | | Unlisted link: |
| GO-5 | IT | | | |
| GO-6 | IT | | | |
| GO-7 | IT | | | Only when needed |
| TT-1 | IT | | | |
| TT-2 | IT | | | |
| TT-3 | IT | | | |
| TT-4 | Marketing | | | |
| TT-5 | IT | | | |
| TT-6 | IT | | | |
| ME-1 | IT | | | |
| ME-2 | Furkan, IT | | | |
| ME-3 | IT | | | App ID: |
| ME-4 | IT | | | |
| ME-5 | IT | | | |
| ME-6 | IT | | | |
| ME-7 | Marketing | | | |
| ME-8 | IT | | | |
| ME-9 | IT | | | |

## Out of scope

- **X (Twitter):** posting to X stays off on purpose, because X charges for every API post. No X app review is needed.
- **Kiro submission:** that happens after all three platforms are live, and is handled separately.
