import Link from 'next/link';
import type { ReactNode } from 'react';
import { Ghost } from '@/components/brand/Ghost';
import { LEGAL, legalComplete } from '@/lib/legal';
export function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <article className="mx-auto w-full max-w-2xl px-6 py-12 text-[0.95rem] leading-relaxed text-foreground/90 [&_h2]:mt-9 [&_h2]:mb-3 [&_h2]:font-display [&_h2]:text-2xl [&_h2]:text-foreground [&_li]:mt-1.5 [&_p]:mt-3 [&_ul]:mt-3 [&_ul]:list-disc [&_ul]:pl-6 [&_a]:text-primary [&_a]:underline">
      <header className="flex items-center gap-3">
        <Ghost className="size-9" />
        <div>
          <h1 className="font-display text-4xl text-foreground">{title}</h1>
          <p className="text-sm text-muted-foreground">Poltergeist · last updated {LEGAL.updated}</p>
        </div>
      </header>
      {!legalComplete() && (
        <p role="alert" className="mt-6 rounded-lg border border-destructive/40 p-4 text-sm text-destructive">
          Draft: the operator&apos;s name, jurisdiction and contact email are not filled in yet (src/lib/legal.ts).
        </p>
      )}
      {children}
      <footer className="mt-12 border-t border-border pt-6 text-sm text-muted-foreground">
        <Link href="/home">About Poltergeist</Link> · <Link href="/privacy">Privacy policy</Link> · <Link href="/terms">Terms of service</Link> · <Link href="/data-deletion">Delete your data</Link> · <Link href="/sign-in">Sign in</Link>
      </footer>
    </article>
  );
}
export const operator = () => LEGAL.operator ?? '[operator]';
export const contact = () => LEGAL.contactEmail ?? '[contact email]';
