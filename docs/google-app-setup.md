# The Poltergeist Google app (one-time, for the maintainer)

Poltergeist ships with one Google app so that people who run it can click **Sign in with Google** and upload Shorts to
their own channel, without creating anything themselves. You set this up once. It costs nothing: the YouTube Data API
has a free daily quota.

The app is a Google **Desktop app** client. Google treats desktop clients as public: their secret is not confidential
and may ship with the software ([Google: OAuth 2.0 for desktop apps](https://developers.google.com/identity/protocols/oauth2/native-app)).
They sign in through `http://127.0.0.1:<port>`, on any port, so there is no redirect address to register.

## 1. Create the project and turn on the APIs

1. Open [Create a project](https://console.cloud.google.com/projectcreate), name it `Poltergeist`, and create it.
2. With that project selected, open each API and click **Enable**:
   - [YouTube Data API v3](https://console.cloud.google.com/apis/library/youtube.googleapis.com) (uploads)
   - [YouTube Analytics API](https://console.cloud.google.com/apis/library/youtubeanalytics.googleapis.com) (séance numbers)

## 2. Set up the Google Auth platform

1. Open [Google Auth platform → Branding](https://console.cloud.google.com/auth/branding). If it says
   *Google Auth platform not configured yet*, click **Get started**.
2. App information: app name `Poltergeist`, and your email as the support email. **Next**.
3. Audience: **External**. **Next**.
4. Contact information: your email. **Next**.
5. Agree to the Google API Services User Data Policy, then **Continue** and **Create**.
6. Open [Data Access](https://console.cloud.google.com/auth/scopes), click **Add or remove scopes**, and add:
   - `https://www.googleapis.com/auth/youtube.upload`
   - `https://www.googleapis.com/auth/youtube.readonly`
   - `https://www.googleapis.com/auth/yt-analytics.readonly`

   Click **Update**, then **Save**.

## 3. Create the Desktop client

1. Open [Clients](https://console.cloud.google.com/auth/clients) and click **Create client**.
2. Application type: **Desktop app**. Name: `Poltergeist`. Click **Create**.
3. Copy the **Client ID** and **Client secret** from the dialog (you can download the JSON too).

## 4. Put it in Poltergeist

Copy `config/oauth-apps.example.json` to `config/oauth-apps.json` and paste the two values:

```json
{
  "youtube": {
    "client_id": "…apps.googleusercontent.com",
    "client_secret": "GOCSPX-…"
  }
}
```

Restart the Studio. The connections card (type `/connections` in a séance) now shows **Sign in with Google**. Commit `config/oauth-apps.json` so everyone who runs
Poltergeist gets it. GitHub may flag the `GOCSPX-` value when you push. For a Desktop client that is expected, and you can
allow it.

## 5. Who can sign in

Google limits apps that ask for YouTube upload access until Google has verified them
([Google: app verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/overview)):

| Publishing status (on [Audience](https://console.cloud.google.com/auth/audience)) | Who can sign in | Notes |
|---|---|---|
| **Testing** (the default) | Only Google accounts you add under **Test users**, up to 100 | Each sign-in expires after 7 days. Poltergeist asks people to sign in again. |
| **In production**, not verified | Anyone, up to 100 accounts over the app's lifetime | Google shows "Google hasn't verified this app". People click **Advanced**, then **Go to Poltergeist**. |
| **In production**, verified | Anyone | Needs Google's review: a homepage, a privacy policy, and a demo video. It can take weeks. |

For a hackathon, either add the judges' and testers' Google accounts as test users, or click **Publish app** on the
Audience page and tell people about the warning screen. Everyone can always use demo mode, which needs no account.

The free YouTube quota is shared by everyone who uses this app: by default 100 uploads a day across all of them, plus 10,000 units a day for reads such as séance numbers ([Google: quota costs](https://developers.google.com/youtube/v3/determine_quota_cost)).
Anyone who wants their own quota can use their own Desktop client under **Advanced** on the connections card (`/connections`).

## X

Posting to X is off. X bills the app owner for every post made through its API
([X API pricing](https://docs.x.com/x-api/getting-started/pricing)), so a shared X app would put everyone's posts on your
bill. The X code is still in the project; `POLTERGEIST_X_LIVE=1` turns it back on for your own X developer app.
