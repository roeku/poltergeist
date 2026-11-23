'use client';
import { ArrowRight, Check, Clapperboard } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Ghost } from '@/components/brand/Ghost';
import { YouTubeConnect } from '@/components/connections/YouTubeConnect';
import { announceChatsChanged } from '@/components/shell/events';
import { Button } from '@/components/ui/button';
import type { LlmPublicView, ProviderListItem } from '@/lib/agent/llm';
import { api } from '@/lib/client/api';
import type { StatusResponse } from '@/lib/client/status-types';
import type { PlatformSetup } from '@/lib/connections-api';
import type { DemoState } from '@/lib/demo';
import { cn } from '@/lib/utils';
import { checksReady, studioChecks } from './checks';
import { ModelSetup } from './ModelSetup';
import { StudioChecks } from './StudioChecks';

const STEPS = [
  { title: 'Summon a model', line: 'The mind behind the studio' },
  { title: 'Check the instruments', line: 'ffmpeg, Whisper, the servers' },
  { title: 'Connect YouTube', line: 'Optional. Skip to stay in simulation' },
  { title: 'Raise your first clip', line: 'Try it on a real video' },
];

function useHealth() {
  const [s, setS] = useState<StatusResponse | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () => api<StatusResponse>('/api/status?health=1').then((r) => alive && setS(r)).catch(() => undefined);
    void load();
    const t = setInterval(load, 4000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);
  return s;
}

export function Welcome({ initial, providers, secretKeyMissing, hasSample }: { initial: LlmPublicView | null; providers: ProviderListItem[]; secretKeyMissing: boolean; hasSample: boolean }) {
  const router = useRouter();
  const [view, setView] = useState(initial);
  const [step, setStep] = useState(initial?.ready ? 1 : 0);
  const [starting, setStarting] = useState(false);
  const status = useHealth();
  const [youtube, setYoutube] = useState<PlatformSetup | null>(null);
  const [demo, setDemo] = useState<DemoState | null>(null);
  useEffect(() => {
    api<{ platforms: PlatformSetup[] }>('/api/connections').then((r) => setYoutube(r.platforms.find((p) => p.platform === 'youtube') ?? null)).catch(() => undefined);
    api<DemoState>('/api/demo').then(setDemo).catch(() => undefined);
  }, []);
  const checks = studioChecks(status);
  const done = [Boolean(view?.ready), checksReady(checks), youtube?.account.state === 'connected', false];

  const begin = async (sample: boolean) => {
    setStarting(true);
    const { id } = await api<{ id: string }>('/api/chats', { method: 'POST', json: {} });
    announceChatsChanged();
    router.push(sample ? `/?c=${id}&try=sample` : `/?c=${id}`);
  };

  return (
    <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto grid w-full max-w-5xl gap-10 px-4 py-10 sm:px-8 lg:grid-cols-[17rem_1fr]">
        <aside className="lg:sticky lg:top-10 lg:self-start">
          <div className="relative mb-6 inline-grid size-14 place-items-center">
            <div className="absolute inset-0 rounded-full bg-primary/20 blur-xl" aria-hidden="true" />
            <Ghost className="relative size-11 animate-float motion-reduce:animate-none" />
          </div>
          <h1 className="font-display text-4xl leading-tight tracking-tight">Welcome to the <span className="text-ecto-gradient italic">haunted studio</span></h1>
          <p className="mt-3 text-sm text-muted-foreground">Four short steps. You can come back to any of them from Settings.</p>
          <ol className="mt-8 space-y-1" aria-label="Setup steps">
            {STEPS.map((s, i) => (
              <li key={s.title}>
                <button
                  type="button"
                  onClick={() => setStep(i)}
                  aria-current={i === step ? 'step' : undefined}
                  className={cn('flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left transition', i === step ? 'bg-accent/70' : 'hover:bg-accent/40')}
                >
                  <span
                    className={cn(
                      'mt-0.5 grid size-6 shrink-0 place-items-center rounded-full border text-xs font-semibold',
                      done[i] ? 'border-primary/50 bg-primary/15 text-primary' : i === step ? 'border-candle/60 text-candle' : 'text-muted-foreground',
                    )}
                  >
                    {done[i] ? <Check className="size-3.5" /> : i + 1}
                  </span>
                  <span>
                    <span className={cn('block text-sm font-medium', i !== step && !done[i] && 'text-muted-foreground')}>{s.title}</span>
                    <span className="block text-xs text-muted-foreground">{s.line}</span>
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </aside>

        <section className="surface min-w-0 rounded-3xl border p-6 sm:p-8 animate-haunt-in" key={step} aria-labelledby="step-title">
          <p className="text-[0.7rem] font-medium tracking-[0.2em] text-primary/80 uppercase">Step {step + 1} of 4</p>
          <h2 id="step-title" className="mt-1 font-display text-3xl tracking-tight">{STEPS[step]!.title}</h2>

          {step === 0 && (
            <>
              <p className="mt-2 mb-6 text-muted-foreground">Poltergeist runs on your own AI key. Any provider works; the model has to be able to call tools.</p>
              <ModelSetup
                initial={view}
                providers={providers}
                secretKeyMissing={secretKeyMissing}
                onVerified={(v) => {
                  setView(v);
                  window.setTimeout(() => setStep(1), 900);
                }}
              />
            </>
          )}

          {step === 1 && (
            <>
              <p className="mt-2 mb-6 text-muted-foreground">The studio checks its own tools. Fix anything red, and this list updates by itself.</p>
              <StudioChecks checks={checks} />
              <div className="mt-6 flex justify-end">
                <Button onClick={() => setStep(2)} className="gap-1.5">{checksReady(checks) ? 'All set, continue' : 'Continue anyway'} <ArrowRight /></Button>
              </div>
            </>
          )}

          {step === 2 && (
            <>
              <p className="mt-2 mb-6 text-muted-foreground">Sign in with Google to upload Shorts to your channel. Nothing is ever posted without your click on a draft. You can skip this and connect later.</p>
              {youtube ? <YouTubeConnect s={youtube} demo={demo?.on ?? true} onChange={setYoutube} compact /> : <p className="text-sm text-muted-foreground">Asking the social server…</p>}
              <div className="mt-6 flex justify-end">
                <Button variant={youtube?.account.state === 'connected' ? 'default' : 'secondary'} onClick={() => setStep(3)} className="gap-1.5">
                  {youtube?.account.state === 'connected' ? 'Continue' : 'Skip for now'} <ArrowRight />
                </Button>
              </div>
            </>
          )}

          {step === 3 && (
            <>
              <p className="mt-2 mb-6 text-muted-foreground">
                {hasSample ? 'A short sample video ships with the studio. Start with it to see every step, or bring your own.' : 'Give the studio the full path of a video on this computer, and say what you want from it.'}
              </p>
              {!view?.ready && <p className="mb-4 rounded-xl border border-candle/40 bg-candle/8 px-3.5 py-2.5 text-sm text-candle">Summon a model in step 1 first. The studio cannot answer without one.</p>}
              <div className="flex flex-wrap gap-3">
                {hasSample && (
                  <Button size="lg" disabled={!view?.ready || starting} onClick={() => void begin(true)} className="gap-2 px-4 glow-ecto">
                    <Clapperboard /> Try the sample video
                  </Button>
                )}
                <Button size="lg" variant={hasSample ? 'secondary' : 'default'} disabled={starting} onClick={() => void begin(false)} className="gap-2 px-4">
                  Open the studio <ArrowRight />
                </Button>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
