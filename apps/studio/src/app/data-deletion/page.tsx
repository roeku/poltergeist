import type { Metadata } from 'next';
import { contact, LegalPage } from '@/components/legal/LegalPage';
import { LEGAL } from '@/lib/legal';

export const metadata: Metadata = { title: 'Delete your data' };

/** The "Data deletion instructions URL" Meta asks for in the app settings. Public, so Meta's reviewers can open it. */
export default function DataDeletionPage() {
  const email = contact();
  return (
    <LegalPage title="Delete your data">
      <p>
        This page explains how to remove the data Poltergeist holds about your Facebook Pages and Instagram accounts. It also applies to TikTok and YouTube connections.
      </p>
      <h2>Remove a connected account yourself</h2>
      <ol>
        <li>Sign in at <a href={LEGAL.site}>{LEGAL.site}</a> and open <strong>Connections</strong> in the menu.</li>
        <li>Next to the Facebook Page or Instagram account, press <strong>Disconnect</strong>. Poltergeist deletes the stored access token for that account at once.</li>
        <li>To end Meta&apos;s side of the connection as well, open Facebook, go to <strong>Settings &amp; privacy → Settings → Business integrations</strong> (or <strong>Apps and websites</strong>), choose <strong>Poltergeist</strong> and press <strong>Remove</strong>.</li>
      </ol>
      <h2>Delete everything we hold</h2>
      <p>
        Posts and clips you made stay in your workspace until you delete them there. To delete your whole account, workspace, uploaded videos, clips, drafts and analytics, email{' '}
        <a href={`mailto:${email}`}>{email}</a> from the address you signed up with, with the subject &quot;Delete my Poltergeist data&quot;. We delete it within 30 days and reply when it is done.
      </p>
      <h2>What Meta data we keep</h2>
      <ul>
        <li>The Page or Instagram account id and display name, and its access token (encrypted). Removed when you disconnect the account.</li>
        <li>Records of posts we published for you (the post id and link), kept in your workspace so analytics keep working. Removed when your workspace is deleted.</li>
      </ul>
      <p>Posts already published on Instagram or Facebook are not deleted by this. Delete them in Instagram or Facebook.</p>
    </LegalPage>
  );
}
