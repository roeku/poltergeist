import type { Metadata } from 'next';
import { contact, LegalPage, operator } from '@/components/legal/LegalPage';
export const metadata: Metadata = { title: 'Privacy policy' };
/**
 * Written from what the code stores and sends (src/lib/db/schema.ts, the MCP servers, the agent). Update it when that changes.
 * Not legal advice; the operator should have it reviewed.
 */
export default function PrivacyPage() {
  const email = contact();
  return (
    <LegalPage title="Privacy policy">
      <p>
        Poltergeist is a studio for making short and long videos from your footage, drafting posts for your social accounts, and publishing them when you approve. It is operated by {operator()} (&quot;we&quot;). This policy explains what we store, why, who else
        receives it, and how to have it removed. Questions and requests: <a href={`mailto:${email}`}>{email}</a>.
      </p>

      <h2>What we store</h2>
      <ul>
        <li><strong>Your account:</strong> name, email address, whether the email is verified, and a hash of your password (never the password itself).</li>
        <li><strong>Sign-in sessions:</strong> a session token, its expiry, and the IP address and browser user agent the session was created from, so you can stay signed in and we can detect misuse.</li>
        <li><strong>Your model settings:</strong> which AI provider and model you chose and the API key you entered, encrypted at rest.</li>
        <li><strong>Connected social accounts</strong> (YouTube, TikTok, Instagram, Facebook, X): the account&apos;s id and display name, and the access and refresh tokens the platform issued, encrypted at rest.</li>
        <li><strong>Content you add:</strong> videos and other media you upload, and what Poltergeist makes from them: transcripts, signal analyses, rendered clips, captions and post drafts.</li>
        <li><strong>Conversations:</strong> your chats with the Poltergeist agent and the results of its tool calls, so a chat can be reopened.</li>
        <li><strong>Preferences</strong> you ask the agent to remember, such as caption tone or clip length.</li>
        <li><strong>Post results:</strong> the ids of posts you published and the metrics the platforms report for them (views, likes and similar), so the agent can compare posts.</li>
      </ul>

      <h2>How we use it</h2>
      <ul>
        <li>To run the studio for you: process your media, keep your chats and drafts, and show your results.</li>
        <li>To publish to your connected accounts, and only after you, or a member of your workspace allowed to publish, press Approve on that draft. The agent cannot approve or publish on its own.</li>
        <li>To read metrics for posts you published through Poltergeist.</li>
        <li>To send account emails: address verification and password resets.</li>
      </ul>
      <p>We do not sell your data, use it for advertising, or use your content to train AI models.</p>

      <h2>Data from social platforms</h2>
      <p>
        When you connect an account we request only the permissions needed to identify the account, upload and publish the videos you approve, and read metrics for those posts. We use platform data only to provide these features to you, and we
        delete a platform&apos;s tokens when you disconnect it.
      </p>
      <ul>
        <li>
          <strong>YouTube:</strong> Poltergeist uses YouTube API Services. By connecting a YouTube channel you agree to the <a href="https://www.youtube.com/t/terms">YouTube Terms of Service</a>, and Google&apos;s use of data is described in the{' '}
          <a href="https://policies.google.com/privacy">Google Privacy Policy</a>. You can revoke Poltergeist&apos;s access at any time at <a href="https://myaccount.google.com/permissions">myaccount.google.com/permissions</a>.
          Poltergeist&apos;s use and transfer to any other app of information received from Google APIs will adhere to the{' '}
          <a href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>, including the Limited Use requirements.
          Analytics numbers for your own videos are sent only to the AI provider you chose, with your own key, to write your own séance report. They are not used to train AI models.
        </li>
        <li><strong>TikTok:</strong> we use your TikTok display name and avatar to show which account is connected, and the Content Posting API to publish videos you approve. You can revoke access in TikTok&apos;s settings under Security, Manage app permissions.</li>
        <li><strong>Instagram and Facebook:</strong> we use the Instagram and Facebook APIs to publish Reels you approve to professional accounts and Pages you connect, and to read their insights. You can remove Poltergeist in your Meta account&apos;s Business Integrations settings.</li>
        <li><strong>X:</strong> we use the X API to publish posts you approve and read their metrics.</li>
      </ul>

      <h2>Who else receives data</h2>
      <ul>
        <li><strong>Vercel</strong> hosts the studio and stores uploads (Vercel Blob).</li>
        <li><strong>Neon</strong> hosts the database with your account, chats and encrypted settings.</li>
        <li><strong>Resend</strong> sends account emails to your address.</li>
        <li>
          <strong>The AI provider you choose</strong> (for example Anthropic, OpenAI or Google) receives your messages, transcripts and the other context the agent needs, using your own API key. Their handling is governed by your agreement with them.
        </li>
        <li><strong>The social platforms you connect</strong> receive the videos and text you approve for publishing.</li>
      </ul>
      <p>Media processing (transcription, analysis and rendering) runs on servers we operate. The optional predicted-response model also runs there; its output is an estimate, not a measurement of real viewers.</p>

      <h2>Teams</h2>
      <p>If you join a workspace, its other members can see the content, chats and drafts in that workspace, according to their role. Your password and personal model key are never shown to them.</p>

      <h2>Keeping and deleting data</h2>
      <ul>
        <li>We keep your data while your account exists. Deleting a chat deletes its conversation. Disconnecting a platform deletes its tokens.</li>
        <li>To get a copy of your data, or to delete your account and everything in it, email <a href={`mailto:${email}`}>{email}</a>. We act on requests within 30 days.</li>
        <li>Sign-in sessions expire on their own; email verification and reset links expire after use or within a day.</li>
      </ul>

      <h2>Your rights under the GDPR</h2>
      <p>{operator()} is the controller of the personal data described here and is based in Belgium, so the EU General Data Protection Regulation applies.</p>
      <ul>
        <li><strong>Legal basis.</strong> We process your account, content, connected accounts and conversations to provide the service you signed up for (performance of a contract). Session details are kept for security and to prevent misuse (legitimate interest). Account emails are sent because the service needs them (contract).</li>
        <li><strong>Your rights.</strong> You can ask for access to your data, a copy in a portable format, correction, deletion, restriction of processing, and you can object to processing based on legitimate interest. Email <a href={`mailto:${email}`}>{email}</a>.</li>
        <li><strong>Complaints.</strong> You can complain to the Belgian Data Protection Authority (Gegevensbeschermingsautoriteit / Autorité de protection des données), <a href="https://www.dataprotectionauthority.be">dataprotectionauthority.be</a>, or to the authority where you live.</li>
        <li><strong>Data outside the EU.</strong> The studio and its database are hosted in Singapore (Vercel and Neon), emails are sent by Resend in the United States, and the AI provider you choose may process data in other countries. These transfers rely on the providers&apos; Standard Contractual Clauses or, where available, the EU-U.S. Data Privacy Framework.</li>
      </ul>

      <h2>Security</h2>
      <p>Connections are encrypted in transit (HTTPS). API keys and platform tokens are encrypted at rest, and the servers that process media are reachable only with service tokens. No system is perfectly secure; tell us at once if you suspect a problem.</p>

      <h2>Children</h2>
      <p>Poltergeist is not meant for anyone under 16, and we do not knowingly collect data from them.</p>

      <h2>Changes</h2>
      <p>We will update this page when what we store or share changes, and change the date at the top. For significant changes we will also tell you by email or in the studio.</p>
    </LegalPage>
  );
}
