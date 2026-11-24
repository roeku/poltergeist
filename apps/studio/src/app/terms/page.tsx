import type { Metadata } from 'next';
import { contact, LegalPage, operator } from '@/components/legal/LegalPage';
import { LEGAL } from '@/lib/legal';
export const metadata: Metadata = { title: 'Terms of service' };
/** Not legal advice; the operator should have it reviewed. */
export default function TermsPage() {
  const email = contact();
  return (
    <LegalPage title="Terms of service">
      <p>
        These terms apply to your use of Poltergeist, a studio for making videos, drafting posts and publishing them to social accounts you connect. It is operated by {operator()} (&quot;we&quot;). By creating an account or using Poltergeist you agree
        to these terms. Questions: <a href={`mailto:${email}`}>{email}</a>.
      </p>

      <h2>Your account and workspace</h2>
      <ul>
        <li>Keep your sign-in details to yourself and tell us if you think your account was used without permission.</li>
        <li>A workspace owner decides who joins it and which role each member has. Members with the publisher role can approve and publish on the workspace&apos;s connected accounts.</li>
        <li>You must be at least 16 and allowed to agree to these terms where you live.</li>
      </ul>

      <h2>Your content</h2>
      <ul>
        <li>You keep all rights to what you upload and to what Poltergeist makes for you.</li>
        <li>You give us permission to store, process and transmit that content only as needed to run Poltergeist for you, including sending it to the AI provider you choose and to the platforms you publish to.</li>
        <li>You confirm you have the rights to the footage, music and other material you upload and publish, and that publishing it does not break any law or anyone else&apos;s rights.</li>
      </ul>

      <h2>Publishing</h2>
      <ul>
        <li>Nothing is published until a person with permission presses Approve on the draft. You are responsible for what you approve.</li>
        <li>When you publish to YouTube, TikTok, Instagram, Facebook or X you must also follow that platform&apos;s terms and community rules. By connecting YouTube you agree to the <a href="https://www.youtube.com/t/terms">YouTube Terms of Service</a>.</li>
      </ul>

      <h2>AI-generated suggestions</h2>
      <p>
        The agent suggests hooks, edits, captions and analysis. Suggestions can be wrong. Hook scores and the predicted-response signal are estimates, not measurements of how real viewers will behave. Check what you publish.
      </p>

      <h2>Your AI provider</h2>
      <p>Poltergeist uses the AI model and API key you provide. Your use of that provider, and its charges, are between you and them.</p>

      <h2>What you may not do</h2>
      <ul>
        <li>Use Poltergeist to publish spam, deceptive content, or content that infringes others&apos; rights or breaks the law or a platform&apos;s rules.</li>
        <li>Try to get into other people&apos;s workspaces, get around the approval step, or disrupt the service.</li>
        <li>Resell access to Poltergeist without our written permission.</li>
      </ul>

      <h2>Availability</h2>
      <p>
        Poltergeist is provided as it is and as available. We work to keep it running and your data safe, but we do not promise it will be uninterrupted or error-free, or that platforms will accept every upload. Keep your own copies of important footage.
      </p>

      <h2>Liability</h2>
      <p>To the extent the law allows, we are not liable for indirect or consequential losses, lost profits, or content a platform removes, and our total liability is limited to what you paid us for Poltergeist in the 12 months before the claim.</p>

      <h2>Ending your use</h2>
      <p>You can stop using Poltergeist and ask us to delete your account at any time. We may suspend accounts that break these terms. When an account is deleted, we delete its data as described in the privacy policy.</p>

      <h2>Changes and law</h2>
      <p>We may update these terms and will change the date at the top; significant changes are announced by email or in the studio. These terms are governed by the law of {LEGAL.jurisdiction ?? '[jurisdiction]'}, and disputes go to {LEGAL.courts}. If you use Poltergeist as a consumer, you keep the protection of the mandatory consumer laws of the country where you live.</p>
    </LegalPage>
  );
}
