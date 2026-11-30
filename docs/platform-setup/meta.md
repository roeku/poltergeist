# Instagram and Facebook Reels setup for Poltergeist
Everything to enter at developers.facebook.com, in order. One Meta app handles both Facebook Pages and Instagram accounts. Secrets go on the M1 (`.env.local`), never into chat or Git.

Graph API version the code uses: **v27.0** (current in Meta's changelog when this was written, https://developers.facebook.com/docs/graph-api/changelog/). Meta renames dashboard labels from time to time. Where a label below does not match your screen, pick the closest one and follow the intent in the sentence.

## What Poltergeist does with Meta
- You sign in once with Facebook Login for Business. You pick the Pages (and the Instagram accounts linked to them). Each Page and each Instagram account becomes its own row on the connections card (type `/connections` in a séance).
- After you approve a draft, Poltergeist uploads the clip file from the M1 straight to Meta (resumable upload) and publishes it as a Reel. Nothing is posted without your click on the draft card.
- Limits Poltergeist enforces: Instagram 100 API posts per account per 24 hours, Facebook Reels 30 per Page per 24 hours. A Reel must be 9:16, 24 to 60 fps. Facebook Reels: 3 to 90 seconds.

## Before you start
- A Facebook account that is an admin of the Pages you want to post to.
- Each Instagram account must be a **professional** account (Business or Creator) **linked to a Facebook Page**. In Instagram: Settings → Account type and tools → Switch to professional account. Then Facebook Page → Settings → Linked accounts → Instagram.
- The privacy and terms URLs must open (they are live after deploy):
  - `https://poltergeist.mainichi.digital/privacy`
  - `https://poltergeist.mainichi.digital/terms`
  - `https://poltergeist.mainichi.digital/data-deletion`
- App icon: `apps/studio/public/brand/poltergeist-icon-1024.png` (1024 × 1024).

## 1. Create the app
1. Go to https://developers.facebook.com/apps and press **Create app**.
2. **App name:** `Poltergeist`. **App contact email:** `admin@mainichi.digital`.
3. When asked what the app should do (use cases), choose exactly these two:
   - **Manage everything on your Page** (Page publishing, including Reels).
   - **Manage messaging & content on Instagram** (the Instagram API with Facebook Login, which includes content publishing).
   Do **not** also choose the plain **Authenticate and request data from users with Facebook Login** use case: Meta won't combine it with these two. Facebook Login for Business is added to the app automatically with them.
   If your screen shows app types instead of use cases, choose **Business**.
4. Add the permissions to the use cases (they can't be picked in the configuration in step 3 until they are): left menu → **Use cases** → next to each use case press **Customize** → **Permissions and features** → **Add** for:
   - under **Manage everything on your Page**: `pages_manage_posts`, `pages_read_engagement` (and `pages_show_list`, `business_management` if they are not already listed);
   - under **Manage messaging & content on Instagram**: `instagram_basic`, `instagram_content_publish`.
5. Business portfolio: pick the one you will verify in step 6 (create it first at https://business.facebook.com if you have none, named `Mainichi Digital`).
6. Press **Create app**. Enter your Facebook password if asked. (If Meta only lets you add permissions after the app exists, do step 4 now.)

## 2. Basic settings
App dashboard → **App settings → Basic**.

| Field | Enter |
| --- | --- |
| Display name | `Poltergeist` |
| App domains | `poltergeist.mainichi.digital` |
| Contact email | `admin@mainichi.digital` |
| Privacy Policy URL | `https://poltergeist.mainichi.digital/privacy` |
| Terms of Service URL | `https://poltergeist.mainichi.digital/terms` |
| User data deletion | Choose **Data deletion instructions URL** and enter `https://poltergeist.mainichi.digital/data-deletion` |
| App icon (1024 × 1024) | Upload `poltergeist-icon-1024.png` |
| Category | `Business and pages` (or `Video editing` if offered) |

Press **Add platform** → **Website** → Site URL `https://poltergeist.mainichi.digital`. Press **Save changes**.

Copy these two values for step 5:
- **App ID** (a 15 or 16 digit number, shown at the top).
- **App secret**: press **Show**, enter your password, copy it. Treat it like a password.

## 3. Facebook Login for Business and the configuration
1. Left menu → **Facebook Login for Business → Settings** (add the product with **Add product** if it is not listed).
2. **Valid OAuth Redirect URIs:** `https://poltergeist.mainichi.digital/auth/callback/facebook` (this exact text, no trailing slash). Press **Save changes**.
3. **Client OAuth login:** on. **Web OAuth login:** on. **Enforce HTTPS:** on. **Use Strict Mode for redirect URIs:** on.
4. Left menu → **Facebook Login for Business → Configurations → Create configuration**.
   - **Name:** `Poltergeist Reels`.
   - **Login variation:** `General`.
   - **Access token:** **User access token**. (There is no token-expiration choice any more; Poltergeist turns the user token into a Page token, which does not expire while the app stays authorized.)
   - **Assets:** tick **Pages** and **Instagram accounts**.
   - **Permissions:** tick `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `instagram_basic`, `instagram_content_publish`, `business_management`. If one is missing from the list, it hasn't been added to a use case yet (section 1, step 4).
   - Press **Create**. Copy the **Configuration ID**.
5. The configuration ID is optional. With it, the sign-in uses this configuration. Without it, Poltergeist asks for the same six permissions directly. Use the configuration if Meta shows a "Feature unavailable" or "invalid scope" message on the plain sign-in.

## 4. App roles while the app is in development
Until App Review passes, only people with a role on the app can sign in.
App dashboard → **App roles → Roles → Add people** → add your own Facebook account as **Administrator** (you already are) and anyone else who must test as **Tester**; they accept at https://developers.facebook.com/requests.

## 5. Give the keys to the M1
On the M1, in the repo folder:
```
bash scripts/m1/setup.sh
```
It asks for `Meta App ID`, `Meta App secret` and (optional) the configuration ID. Nothing you type is shown. Press Enter to keep a value already saved. Or set one value yourself:
```
printf '%s' 'PASTE_APP_SECRET_HERE' | node scripts/m1/env-set.mjs META_APP_SECRET -
node scripts/m1/env-set.mjs META_APP_ID 123456789012345
node scripts/m1/env-set.mjs META_CONFIG_ID 987654321098765
```
Then restart the servers: `bash scripts/m1/update.sh`.

On the Studio: open a séance at https://poltergeist.mainichi.digital and type `/connections` (or ask "connect Instagram") → **Instagram and Facebook** → **Connect Facebook and Instagram**. On Meta's screen, press **Continue as …**, select every Page you want, turn on the Instagram account linked to each, and press **Save**. An Instagram account can only be reached through the Page it is linked to: if you select the Instagram account but not its Page, it won't appear in Poltergeist. You return to Connections with each Page and each Instagram account listed. The switch **Post approved Reels for real** turns live posting on (everything is simulated until you do).

## 6. Business Verification
Needed before Meta gives your app Advanced Access (to serve people who are not on the app roles list).
1. https://business.facebook.com → **Business settings** (gear icon) → **Security Center** → **Start verification** (or **Business info → Start verification**).
2. Legal business name: `Mainichi Digital (Furkan Donmez)`. Address: your registered address in Limburg, Belgium. Country: `Belgium`. Phone: your business phone. Website: `https://poltergeist.mainichi.digital`. Email on that domain: `admin@mainichi.digital`.
3. Document: a document that shows the business name and address, for example the KBO/BCE (Crossroads Bank for Enterprises) extract or a recent utility or bank statement in that name. For a sole trader (eenmanszaak) the KBO extract with your name is the usual one.
4. Meta asks you to confirm the business by a code sent to an email at your domain (`admin@mainichi.digital`), by phone, or by a domain verification. If asked to verify the domain, go to **Business settings → Brand safety → Domains → Add**, enter `mainichi.digital`, and add the DNS TXT record Meta shows at your DNS host (or upload the HTML file it offers).
5. Verification can take from a few days to a few weeks. You can submit App Review in parallel, but Advanced Access is granted only after both are done.

## 7. App Review (request Advanced Access)
App dashboard → **App Review → Permissions and Features**. For each permission below press **Request advanced access**, paste the text, and attach the demo video (script in step 8). Fill **Platform settings → Website** first if it asks.

Review notes for all (paste in "Instructions for reviewer"): `Sign in at https://poltergeist.mainichi.digital/sign-in with the test account below. In a séance, type /connections → Instagram and Facebook → Connect. After connecting, upload any video in the chat, ask for a 20 second clip, create a draft for Instagram Reels, press Approve, press Publish. Test account: <email> / <password>. Test Page: <Page name>. Test Instagram account: <@handle>.`

(Create a separate test account in Poltergeist for the reviewer and a test Page with a linked Instagram professional account. Add the reviewer's Facebook test user under **App roles → Roles → Test users** if Meta asks for one.)

| Permission | Text to paste |
| --- | --- |
| `pages_show_list` | `Poltergeist lets a creator publish short vertical videos to their Facebook Pages. After the creator signs in with Facebook Login, we call GET /me/accounts to show the list of Pages they manage and let them choose which Pages to connect. We only list Pages the person can create content on.` |
| `pages_read_engagement` | `Required with pages_manage_posts to read the Page's access token and basic Page information (name, id, the linked Instagram account) returned by GET /me/accounts, and to read the status of a Reel after publishing. We do not read other people's content or the Page's followers.` |
| `pages_manage_posts` | `After the creator approves a draft in Poltergeist (an explicit click on the Approve button), we publish the video as a Reel on the chosen Page using POST /{page-id}/video_reels (start, upload, finish). Nothing is published without that click, and we never post on a schedule the creator did not set.` |
| `instagram_basic` | `Needed to identify the Instagram professional account linked to each connected Page (GET /{page-id}?fields=instagram_business_account{id,username}) and show its username on the connections card so the creator knows which account a post will go to.` |
| `instagram_content_publish` | `After the creator approves a draft (explicit click on Approve), we publish the video as a Reel on their Instagram professional account: POST /{ig-id}/media with media_type=REELS and upload_type=resumable, upload to rupload.facebook.com, then POST /{ig-id}/media_publish. We only publish content the creator made and approved in Poltergeist.` |
| `business_management` | `Facebook Login for Business returns the Pages and Instagram accounts the person owns through their business portfolio. Without business_management, Pages that are owned by a business portfolio (not by the person's profile) are not returned by GET /me/accounts, so creators who manage their Page through Meta Business Suite could not connect it. We do not create or edit any business assets.` |

**Data Use Checkup / "Allowed usage":** answer that data is used only to provide the service to the person who connected the account, is not sold, and is deleted when the person disconnects or deletes their account (https://poltergeist.mainichi.digital/data-deletion).

**App Mode:** when review is approved, switch the toggle at the top of the dashboard from **Development** to **Live**. The toggle is blocked until the privacy policy URL, the category and the data deletion instructions are filled.

## 8. Demo video script (one screen recording, about 3 minutes, no cuts, English)
Record at 1080p with a screen recorder, with your voice or text captions. Show the browser address bar the whole time.
1. (0:00) Show `https://poltergeist.mainichi.digital` signed in with the test account. Say: "This is Poltergeist. It makes short vertical videos and publishes them to Facebook and Instagram only after the creator approves each one."
2. (0:15) In a séance, type `/connections`. Press **Connect Facebook and Instagram**.
3. (0:25) On Meta's screen, show the permissions list (all six) and press **Continue**. Show choosing the Test Page and turning on its linked Instagram account. Press **Save**.
4. (0:50) Back on the connections card, point to the Page row and the Instagram row. Say: "`pages_show_list` and `instagram_basic` are used to list these accounts."
5. (1:05) Open the chat. Upload a short video. Ask: "Make a 20 second clip and draft an Instagram Reel caption."
6. (1:40) When the draft card appears, point out the caption, the account it will post to, and the "AI label" switch. Say: "Nothing is published yet. The draft needs an explicit approval."
7. (1:55) Press **Approve**. In the dialog, show the text. Confirm. Then press **Publish**. Say: "This is where `instagram_content_publish` is used: the clip is uploaded and published as a Reel."
8. (2:15) Open the Instagram account in a second tab and show the new Reel. Say what you see.
9. (2:30) Repeat steps 5 to 8 quickly for the Facebook Page (draft for Facebook Reels, Approve, Publish). Say: "`pages_manage_posts` publishes the Reel on the Page. `pages_read_engagement` and `business_management` return the Page and its access token during sign-in."
10. (3:00) Show the connections card → **Disconnect** on one account and say that the token is deleted.

## 9. When something fails
| What you see | Cause and fix |
| --- | --- |
| "Meta listed no Facebook Page you can post to" | You did not tick a Page, or you lack the CREATE_CONTENT task on it. Page → Settings → Page access → add yourself with full control, then connect again. |
| "Connect again" chip on an account | The token was rejected (you changed your Facebook password, removed the app, or lost the Page role). Press Connect again. |
| `reel_duration_must_be_3_to_90_seconds` | The clip is shorter than 3 s or longer than 90 s. Ask the agent for a 15 to 60 second clip. |
| `reel_resolution_below_540x960` / `reel_aspect_ratio_must_be_9x16` / `reel_frame_rate_must_be_24_to_60` | Render the clip again with the default 1080 × 1920 settings. |
| `still_processing_try_again_in_a_minute` | Instagram is still processing the video. Press Publish again in a minute. It continues without uploading twice. |
| `permission_denied` | The Page or Instagram account is missing a permission. Remove the app in Facebook (Settings → Business integrations), connect again, and accept every permission. |
| Instagram account not listed | It is not professional, or not linked to the Page you picked. See "Before you start". |
| "Page Publishing Authorization" message | Meta requires some Pages to complete Page Publishing Authorization before an app can publish. Do it at https://www.facebook.com/business/m/one-sheeters/page-publishing-authorization |

## 10. Remove Poltergeist from Meta
Facebook → Settings & privacy → Settings → **Business integrations** → **Poltergeist** → **Remove**. Disconnecting in Poltergeist deletes the stored token but cannot revoke it at Meta, so do both.
