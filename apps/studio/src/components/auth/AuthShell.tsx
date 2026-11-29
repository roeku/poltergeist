import Link from 'next/link';
import type { ReactNode } from 'react';
export function AuthShell({ subtitle, children }: { subtitle: string; children: ReactNode }) {
  return (
    <main className="relative z-10 mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-6 px-6 py-12">
      <header className="space-y-2 text-center">
        <h1 className="font-display text-4xl text-foreground">
          <Link href="/home">Poltergeist</Link>
        </h1>
        <p className="text-sm text-muted-foreground">{subtitle}</p>
      </header>
      {children}
      <nav aria-label="About" className="flex justify-center gap-4 text-xs text-muted-foreground">
        <Link href="/home" className="hover:text-foreground">About</Link>
        <Link href="/privacy" className="hover:text-foreground">Privacy</Link>
        <Link href="/terms" className="hover:text-foreground">Terms</Link>
      </nav>
    </main>
  );
}
