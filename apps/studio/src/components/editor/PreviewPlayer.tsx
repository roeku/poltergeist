'use client';
/**
 * The preview of a clip (design 14.9): `<hyperframes-player>` playing the composition the generator makes from the spec, over the
 * proxy footage. The element is loaded with a dynamic import, so the page does not pay for it until an editor opens. The
 * composition goes in as `srcdoc`, and changes to it replace `srcdoc` on the same element without a reload of the page.
 */
import { useEffect, useMemo, useState } from 'react';
import { toComposition } from '@poltergeist/clip-spec/compose';
import type { ClipSpec } from '@poltergeist/clip-spec';
export interface Proxy {
  proxyId: string;
  relativePath: string;
  /** The source time the proxy file starts at, and where it ends. */
  sourceStartS: number;
  sourceEndS: number;
}
/** The composition for the spec over the proxy, or null when the range reaches outside what the proxy holds. */
export function previewHtml(spec: ClipSpec, proxy: Proxy): string | null {
  if (spec.range.startS < proxy.sourceStartS - 0.05 || spec.range.endS > proxy.sourceEndS + 0.05) return null;
  try {
    return toComposition(spec, { video: `/api/clips/${proxy.relativePath}`, gsap: '/vendor/gsap.min.js', mediaStartS: Math.max(0, spec.range.startS - proxy.sourceStartS) }).files['index.html']!;
  } catch {
    return null;
  }
}
type PlayerEl = HTMLElement & { currentTime: number };
export function PreviewPlayer({ spec, proxy, onTime }: { spec: ClipSpec; proxy: Proxy | null; onTime?: (t: number) => void }) {
  const [el, setEl] = useState<PlayerEl | null>(null);
  const [ready, setReady] = useState(false);
  const [debounced, setDebounced] = useState(spec);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(spec), 250);
    return () => clearTimeout(t);
  }, [spec]);
  const html = useMemo(() => (proxy ? previewHtml(debounced, proxy) : null), [debounced, proxy]);
  // Keep showing the last composition that could be made while the new one cannot (a range past the footage).
  const [shown, setShown] = useState<string | null>(null);
  if (html && html !== shown) setShown(html);
  useEffect(() => {
    let alive = true;
    void import('@hyperframes/player').then(() => alive && setReady(true));
    return () => {
      alive = false;
    };
  }, []);
  const startS = spec.range.startS;
  useEffect(() => {
    if (!el || !onTime) return;
    const h = (e: Event) => onTime((e as CustomEvent<{ currentTime: number }>).detail.currentTime + startS);
    el.addEventListener('timeupdate', h);
    return () => el.removeEventListener('timeupdate', h);
  }, [el, onTime, startS]);
  const Player = 'hyperframes-player' as unknown as React.ElementType;
  return (
    <div className="mx-auto w-full max-w-[16rem]" data-testid="preview">
      {!proxy ? (
        <p className="grid aspect-[9/16] place-items-center rounded-2xl border border-dashed p-4 text-center text-sm text-muted-foreground" role="status">
          Making the preview footage…
        </p>
      ) : !ready || !shown ? (
        <p className="grid aspect-[9/16] place-items-center rounded-2xl border border-dashed p-4 text-center text-sm text-muted-foreground" role="status">
          {html === null && shown === null ? 'This range is outside the preview footage. Apply the change to preview it.' : 'Loading the player…'}
        </p>
      ) : (
        <Player ref={setEl} srcdoc={shown} width={1080} height={1920} controls className="block aspect-[9/16] w-full overflow-hidden rounded-2xl bg-black ring-1 ring-white/10" aria-label="Clip preview" />
      )}
      {proxy && html === null && shown !== null && <p className="mt-2 text-xs text-muted-foreground">The new range goes past the preview footage. Apply it to see it.</p>}
    </div>
  );
}
