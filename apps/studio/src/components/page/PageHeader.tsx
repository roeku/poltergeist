import type { ReactNode } from 'react';

export function PageHeader({ eyebrow, title, children, actions }: { eyebrow?: string; title: ReactNode; children?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="max-w-2xl">
        {eyebrow && <p className="text-[0.7rem] font-medium tracking-[0.2em] text-primary/80 uppercase">{eyebrow}</p>}
        <h1 className="mt-1 font-display text-4xl leading-tight tracking-tight">{title}</h1>
        {children && <div className="mt-2 text-muted-foreground">{children}</div>}
      </div>
      {actions}
    </header>
  );
}

export function Page({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return (
    <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">
      <div className={`mx-auto w-full ${wide ? 'max-w-5xl' : 'max-w-3xl'} space-y-8 px-4 py-10 sm:px-8`}>{children}</div>
    </div>
  );
}

export function Panel({ title, description, children, id }: { title: string; description?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section id={id} aria-labelledby={id ? `${id}-title` : undefined} className="surface rounded-2xl border p-5 sm:p-6">
      <h2 id={id ? `${id}-title` : undefined} className="font-display text-2xl tracking-tight">{title}</h2>
      {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      <div className="mt-5">{children}</div>
    </section>
  );
}
