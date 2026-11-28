# Google verification: move Poltergeist from Testing to In production
Goal: anyone can connect a YouTube channel without being on your Test users list, and sign-ins no longer expire after 7 days. Sources checked when this was written: Google's help pages "Submitting your app for verification" (https://support.google.com/cloud/answer/13461325), "Verification requirements" (https://support.google.com/cloud/answer/13464321) and YouTube's "Quota and compliance audits" (https://developers.google.com/youtube/v3/guides/quota_and_compliance_audits). Google changes these pages. If a step below does not match your screen, follow Google's current page.

The three scopes Poltergeist asks for are **sensitive**, not restricted. That means verification needs a demo video and written justifications, and **no** paid annual security assessment. (The Cloud Console shows each scope's category when you add it, under Google Auth platform → Data Access. Check that none shows "Restricted".)

## What to expect
| Step | Who | Typical time |
| --- | --- | --- |
| 1 Domain verification (Search Console) | You, 10 minutes + DNS wait | minutes to a day |
| 2 Branding and consent screen fields | You | 20 minutes |
| 3 Demo video | You | 1 hour |
| 4 Publish to production, submit for verification | You | 10 minutes |
| 5 Google's review, with emails to ask for changes | Google | days to several weeks |
| 6 YouTube API quota extension (only if you need more than the default quota) | You and YouTube | weeks |

While you wait you can already publish to production without verification. Google then shows "Google hasn't verified this app" and caps the app at 100 sign-ins over its lifetime. Do not publish before you are ready to submit.

## 0. Before you start
- Use the same Google account that owns the Cloud project. Open https://console.cloud.google.com and select the project (called `Poltergeist` in `docs/google-app-setup.md`).
- Both pages must open without signing in: `https://poltergeist.mainichi.digital/privacy` and `https://poltergeist.mainichi.digital/terms`.
- The home page `https://poltergeist.mainichi.digital` must describe what the app does and link to the privacy policy. The sign-in page alone is not enough for Google ("can not be only a login page"). If the home page requires sign-in, add a public landing page first (open question for the owner: see the end of this file).
- The Poltergeist privacy policy must say how Google user data is used and must contain the Limited Use sentence. The privacy page (`apps/studio/src/app/privacy/page.tsx`) now contains this sentence in its YouTube section. Keep it: "Poltergeist's use and transfer to any other app of information received from Google APIs will adhere to the Google API Services User Data Policy, including the Limited Use requirements."

## 1. Verify the domain in Search Console
Google requires that you own every domain in "Authorized domains". The project owner or editor must verify it.
1. Open https://search.google.com/search-console and sign in with the Google account that is **Owner or Editor of the Cloud project**.
2. Press **Add property**. Choose **Domain** (left box). Enter `mainichi.digital`. Press **Continue**.
3. Search Console shows a TXT record that starts with `google-site-verification=`. Copy it.
4. At your DNS host (where `mainichi.digital` is managed) add a record: Type `TXT`, Name/Host `@` (or leave empty), Value the copied text, TTL default. Save.
5. Back in Search Console press **Verify**. If it says it cannot find the record, wait 5 to 30 minutes and press Verify again. Keep the record forever: Google re-checks it.

## 2. Configure the consent screen (Google Auth platform)
Open https://console.cloud.google.com/auth/branding.

| Field | Enter |
| --- | --- |
| App name | `Poltergeist` |
| User support email | `admin@mainichi.digital` |
| App logo | `apps/studio/public/brand/poltergeist-icon-512.png` (a logo makes Google do the brand check, which takes extra days. It is required for your name to show on the consent screen.) |
| App home page | `https://poltergeist.mainichi.digital` |
| App privacy policy link | `https://poltergeist.mainichi.digital/privacy` |
| App terms of service link | `https://poltergeist.mainichi.digital/terms` |
| Authorized domains | `mainichi.digital` (Google needs the registered domain, not the subdomain) |
| Developer contact information | `admin@mainichi.digital` (read every mail from Google there) |

Press **Save**. Then open https://console.cloud.google.com/auth/scopes → **Add or remove scopes** and make sure exactly these three are ticked, and nothing else:
- `https://www.googleapis.com/auth/youtube.upload`
- `https://www.googleapis.com/auth/youtube.readonly`
- `https://www.googleapis.com/auth/yt-analytics.readonly`

Press **Update**, then **Save**.

Check the OAuth client at https://console.cloud.google.com/auth/clients. The hosted Studio redirects back to `https://poltergeist.mainichi.digital` (the home page hands the response to `/auth/callback/youtube`). A **Desktop app** client only accepts loopback addresses, so if you see "redirect_uri_mismatch" when connecting on the live site, create a **Web application** client with **Authorized redirect URI** `https://poltergeist.mainichi.digital` and **Authorized JavaScript origin** `https://poltergeist.mainichi.digital`, and put its ID and secret in the M1's `.env.local` as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` (`bash scripts/m1/setup.sh`).

## 3. Scope justifications (paste into the form)
Google asks for each sensitive scope: how it is used, and why a narrower scope would not work. Use these.

**`https://www.googleapis.com/auth/youtube.upload`**
> Poltergeist is a video studio for creators. After the creator makes a short vertical clip and presses Approve on a draft card inside Poltergeist, the app uploads that clip to the creator's own YouTube channel as a Short (videos.insert, resumable upload) with the title and description the creator approved. This is the app's core feature. Nothing is uploaded without the creator's explicit approval click. A narrower scope does not exist for uploading videos: youtube.upload is the narrowest scope that allows videos.insert, and it does not allow reading, editing or deleting existing videos.

**`https://www.googleapis.com/auth/youtube.readonly`**
> Used to read the name of the creator's channel (channels.list with mine=true) so that Poltergeist can show which channel a draft will be uploaded to, and to read the video IDs and basic public statistics of videos that Poltergeist itself uploaded (videos.list), so the creator can open them and see how they performed. It is read-only. A narrower scope is not available for channels.list with mine=true: youtube.readonly is the narrowest scope that returns the creator's own channel. We never read other people's private data and never modify anything with this scope.

**`https://www.googleapis.com/auth/yt-analytics.readonly`**
> Used for the "séance" feature: the creator asks Poltergeist to compare the performance of their own Shorts that were uploaded through Poltergeist (views, likes, comments, shares, average view duration and average view percentage from youtubeAnalytics reports.query). Poltergeist shows these numbers next to what was in each clip, so the creator can decide what to make next. The data is read-only, belongs to the creator, is shown only to them (and to members of their own workspace), and is not used for advertising or sold. yt-analytics.readonly is the narrowest scope that grants access to the analytics reports; monetary reports (yt-analytics-monetary.readonly) are not requested.

**"How will the app use, store and share the data?"**
> The data is used only to provide the features above to the creator who connected the account. OAuth tokens are stored encrypted on the app's server and deleted when the creator disconnects the channel (or deletes the workspace). Analytics numbers are stored in the creator's workspace to build their reports. Data is not shared with third parties, not sold, not used for advertising, and not used to train AI models. Humans do not read it except when the creator asks for support and agrees, or where required for security or by law. Use of data follows the Google API Services User Data Policy, including the Limited Use requirements.

(Check the last claim before you submit: Poltergeist sends transcripts and clip metadata to the AI provider the user chose. YouTube account data (tokens, channel name, analytics numbers) is used in séance reports that the user's own AI provider reads. If you want to keep the "not used with AI" wording true, say instead: "Analytics numbers for the creator's own videos are included in the prompt to the AI provider that the creator chose themselves, to write the creator's own report. They are not used to train models." Decide which statement is true for your deployment and keep it consistent with the privacy page.)

## 4. Demo video script
Google needs a link (YouTube, unlisted is fine) to a screen recording that shows the whole OAuth flow and every scope in use. Rules from Google's page: show the app with the same name and branding that you submit, show the **complete consent screen with the exact scopes**, set the consent screen language (bottom-left of the Google screen) to **English**, and show the app functions that use each scope. Record in English at 1080p. Show the address bar. About 4 minutes.

1. (0:00) Say: "This is Poltergeist, at poltergeist.mainichi.digital. It turns long videos into short clips and uploads them to YouTube after the creator approves each one." Show the home page and the privacy policy link.
2. (0:20) Sign in to Poltergeist with the test account. Open **Connections**.
3. (0:30) Press **Connect YouTube**. On the Google screen, pause 5 seconds on the **full consent screen**. Scroll so every one of the three permissions is readable. Say what each is for (one sentence each). Press **Continue**.
4. (1:00) Back on Connections, show the connected channel name. Say: "`youtube.readonly` is used to show the channel name."
5. (1:10) Upload a short video in the chat. Ask: "Make a 20 second clip and write a YouTube Shorts draft."
6. (1:50) When the draft card appears show the title, description and the channel it will go to. Say: "Nothing is uploaded yet."
7. (2:05) Press **Approve**, then **Publish**. Say: "This is where `youtube.upload` is used." When it finishes, open the YouTube video link in a new tab and show it on the channel (YouTube Studio → Content).
8. (2:45) Back in Poltergeist ask for a séance: "Compare how my Shorts did." Show the table with views, likes and average view duration. Say: "`yt-analytics.readonly` is used for this report, read-only."
9. (3:30) Open Connections and press **Disconnect**. Say: "This deletes the stored tokens." Then open https://myaccount.google.com/permissions and show Poltergeist listed, press **Delete all connections** to show how to revoke.
10. (3:50) Close with the privacy policy page and the sentence about Google API Services User Data Policy.

## 5. Publish and submit
1. Open https://console.cloud.google.com/auth/audience. Under **Publishing status** press **Publish app** and confirm. Status becomes **In production**.
2. Press **Prepare for verification** (the button appears after publishing). Read the summary. Press **Save and continue**.
3. Paste the scope justifications from step 3 into each scope's box. Paste the demo video link. Paste into "Additional info" a short note: `Poltergeist is a video studio. Every upload to YouTube happens only after the creator presses Approve on a draft card. Test account for reviewers: <email> / <password> (sign in at https://poltergeist.mainichi.digital/sign-in).` (Create a throwaway Poltergeist account for this and a test YouTube channel.)
4. Press **Submit for verification**.
5. Watch `admin@mainichi.digital`. Google replies by email to the project owners and editors. Answer within the time they give (usually a few days) or the review is closed. Typical requests: a clearer demo video, a privacy policy sentence, a missing Search Console verification, or a narrower scope.
6. After approval the consent screen shows "Poltergeist" with your logo and the 100 sign-in cap is lifted. Do not change scopes later without re-verification: adding a scope means a new review.

## 6. YouTube API quota extension and compliance audit
Separate from OAuth verification. The YouTube Data API gives every project a default quota, and Google's page says it is 100 `videos.insert` calls and 10,000 units a day for other calls (check https://developers.google.com/youtube/v3/guides/quota_and_compliance_audits, the numbers can change). Poltergeist uploads one video per approved post. Every user of the hosted app shares this project quota, so 100 uploads per day across all users is the limit.
- You do **not** need an audit to upload `public` or `unlisted` videos within the default quota (Google's page says uploads from unverified API projects are not restricted to private).
- To go beyond the default quota you must pass the **YouTube API Services compliance audit** and then request an extension with the **Audit and Quota Extension Form**: https://support.google.com/youtube/contact/yt_api_form
  1. Make sure Poltergeist follows the YouTube API Services Terms of Service and Developer Policies (https://developers.google.com/youtube/terms/developer-policies and the guide https://developers.google.com/youtube/terms/developer-policies-guide). The main points for you: the privacy policy links to the YouTube Terms of Service (Poltergeist's privacy page already does), users can revoke access (Connections → Disconnect, and https://myaccount.google.com/permissions), and you do not store YouTube API data longer than needed.
  2. Fill in the form with: project number (Cloud console → Dashboard → Project info), the app URL, a description (use the Poltergeist description from step 3), the daily quota you need and how you calculated it (for example: "up to N active creators, each uploading up to 5 Shorts a day, 1 `videos.insert` each"), and a link to the demo video.
  3. Submit it and wait for a YouTube API Services team member to email `admin@mainichi.digital`. They may ask for screenshots of your privacy policy and how a user revokes access.
- Do this only when you are near the cap: a quota extension is evaluated on real usage. The app already shows "quota exceeded" to the user if the cap is hit (the error category is `quota`).
- Periodic audits can follow; answer the Periodic Audit Form if YouTube contacts you.

## 7. After approval
- Tell the owners of the workspaces that the "7 days" sign-in expiry is gone for new connections. Existing connections made while the app was in Testing keep their 7 day refresh tokens and must be connected again once.
- Keep `admin@mainichi.digital` monitored. Google can pause access if a notice is ignored.

## Open questions for the owner
1. Home page: `https://poltergeist.mainichi.digital/` needs sign-in. Google wants a home page that describes the app without a login. Do you want a public landing page at `/`? (A small task; say so and it will be added.)
2. Which statement about AI providers (step 3, last paragraph) is true for you? It must match the privacy page.
