import type { Metadata } from 'next';
import Link from 'next/link';
import { Ghost } from '@/components/brand/Ghost';
import { buttonVariants } from '@/components/ui/button';
import { contact, operator } from '@/components/legal/LegalPage';
import { cn } from '@/lib/utils';

export const metadata: Metadata = {
  title: 'Short videos from your footage, posted when you approve',
  description: 'Poltergeist turns your long videos into captioned short clips, drafts the posts, and publishes to YouTube, TikTok, Instagram and Facebook only after you approve each one.',
};

const STEPS = [
  { title: 'Bring your footage', text: 'Upload a recording, a podcast episode or gameplay. Poltergeist transcribes it and looks for the moments worth sharing.' },
  { title: 'Get clips and drafts', text: 'Ask in plain words, for example "three 30-second clips with captions" or "podcast on top, gameplay below". You get vertical clips and a draft post for each platform.' },
  { title: 'Approve, then publish', text: 'Read each draft, change anything, and press Approve. Only then can it be published, now or at a time you pick. The agent cannot approve or post on its own.' },
  { title: 'See what worked', text: 'A séance compares how your posts did, using the numbers the platforms report for your own posts, and suggests what to try next.' },
];

const PLATFORMS: { name: string; does: string }[] = [
  { name: 'YouTube', does: 'uploads the Shorts you approve to the channel you connect, and reads view and watch-time numbers for those videos so your séance report can compare them.' },
  { name: 'TikTok', does: 'posts the videos you approve, or sends them to your TikTok inbox to finish in the app, with the privacy and interaction settings you choose on each draft.' },
  { name: 'Instagram and Facebook', does: 'publishes the Reels you approve to the professional accounts and Pages you connect, and reads their insights.' },
];

/** The public home page: what Poltergeist does and how it uses connected accounts (Google, TikTok and Meta app reviews). */
export default function HomePage() {
  const email = contact();
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-4xl flex-col px-6">
      <header className="flex items-center gap-3 py-6">
        <Ghost className="size-8" />
        <span className="font-display text-2xl tracking-tight">Poltergeist</span>
        <span className="flex-1" />
        <Link href="/sign-in" className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }))}>Sign in</Link>
      </header>

      <main className="flex-1">
        <section className="py-14 sm:py-20">
          <h1 className="max-w-3xl font-display text-5xl leading-[1.05] tracking-tight sm:text-6xl">Short videos from your footage, posted only when you approve.</h1>
          <p className="mt-6 max-w-2xl text-lg text-muted-foreground">
            Poltergeist is a video studio for creators and teams running several brands. It cuts long videos into captioned clips for YouTube Shorts, TikTok, Instagram and Facebook Reels, writes a draft post for each, and publishes a draft only after a person on your team approves it.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/sign-in" className={cn(buttonVariants({ size: 'lg' }), 'glow-ecto')}>Sign in</Link>
            <a href={`mailto:${email}?subject=Poltergeist%20access`} className={cn(buttonVariants({ variant: 'outline', size: 'lg' }))}>Ask for access</a>
          </div>
          <p className="mt-3 text-sm text-muted-foreground">Accounts are by invitation while Poltergeist is in early access.</p>
        </section>

        <section aria-labelledby="how" className="py-10">
          <h2 id="how" className="font-display text-3xl">How it works</h2>
          <ol className="mt-6 grid gap-4 sm:grid-cols-2">
            {STEPS.map((s, i) => (
              <li key={s.title} className="surface rounded-2xl border p-5">
                <p className="text-xs tracking-wide text-muted-foreground uppercase">Step {i + 1}</p>
                <h3 className="mt-1 text-lg font-medium">{s.title}</h3>
                <p className="mt-2 text-sm text-muted-foreground">{s.text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="accounts" className="py-10">
          <h2 id="accounts" className="font-display text-3xl">What Poltergeist does with your accounts</h2>
          <p className="mt-4 max-w-2xl text-muted-foreground">
            You connect each account yourself and can disconnect it at any time on the connections card (type /connections in a séance), which deletes its stored sign-in. Poltergeist asks only for the permissions these features need:
          </p>
          <ul className="mt-5 space-y-3">
            {PLATFORMS.map((p) => (
              <li key={p.name} className="surface rounded-xl border px-5 py-4 text-sm">
                <span className="font-medium text-foreground">{p.name}:</span> <span className="text-muted-foreground">Poltergeist {p.does}</span>
              </li>
            ))}
          </ul>
          <p className="mt-5 max-w-2xl text-sm text-muted-foreground">
            Nothing is posted without an approval click. Platform data is used only to run these features for you. It is never sold, never used for advertising and never used to train AI models. The AI model in the studio is one you choose, with your own key. The full details are in the{' '}
            <Link href="/privacy" className="text-primary underline underline-offset-4">privacy policy</Link>.
          </p>
        </section>
      </main>

      <footer className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border py-6 text-sm text-muted-foreground">
        <span>© {operator()}</span>
        <Link href="/privacy" className="hover:text-foreground">Privacy policy</Link>
        <Link href="/terms" className="hover:text-foreground">Terms of service</Link>
        <Link href="/data-deletion" className="hover:text-foreground">Delete your data</Link>
        <a href={`mailto:${email}`} className="hover:text-foreground">{email}</a>
      </footer>
    </div>
  );
}
