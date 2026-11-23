'use client';
import { LoaderCircle, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Page, PageHeader, Panel } from '@/components/page/PageHeader';
import { Button } from '@/components/ui/button';
import { ApiError, api } from '@/lib/client/api';
import type { StatusResponse } from '@/lib/client/status-types';
import { cn } from '@/lib/utils';
import { studioChecks } from './setup/checks';
import { StudioChecks } from './setup/StudioChecks';

const DOT: Record<string, string> = { up: 'bg-primary shadow-[0_0_8px_var(--primary)]', connecting: 'bg-candle animate-pulse', reconnecting: 'bg-candle animate-pulse', down: 'bg-destructive', failed: 'bg-destructive' };

export function DiagnosticsView() {
  const [s, setS] = useState<StatusResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const r = await api<StatusResponse>('/api/status?health=1');
        if (alive) {
          setS(r);
          setError(null);
        }
      } catch (e) {
        if (alive) setError(e instanceof ApiError ? e.message : 'Could not read the Studio status.');
      }
    };
    void load();
    const t = setInterval(load, 4000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [tick]);
  async function reconnect(id: string) {
    setBusy(id);
    try {
      await api('/api/status/reconnect', { method: 'POST', json: { id } });
      setTick((n) => n + 1);
    } finally {
      setBusy(null);
    }
  }
  const h = s?.mediaHealth;
  return (
    <Page wide>
      <PageHeader eyebrow="Diagnostics" title="Under the floorboards">What the studio started, what it can reach, and what is missing. This page refreshes itself.</PageHeader>
      {error && <p className="rounded-xl border border-destructive/40 bg-destructive/8 px-4 py-3 text-sm text-destructive" role="alert">{error}</p>}
      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Readiness" description="Each problem comes with its fix.">
          <StudioChecks checks={studioChecks(s)} />
        </Panel>
        <Panel title="This machine">
          <dl className="grid grid-cols-[9rem_1fr] gap-x-3 gap-y-2 text-sm">
            <dt className="text-muted-foreground">Node</dt><dd className="font-mono text-xs">{s?.runtime.node ?? '…'}</dd>
            <dt className="text-muted-foreground">Mode</dt><dd>{s ? (s.demo ? 'Simulation: nothing is posted, metrics are made up' : 'Live: connected accounts can be posted to') : '…'}</dd>
            <dt className="text-muted-foreground">Model</dt><dd>{s?.llm?.ready ? `${s.llm.provider}: ${s.llm.model}` : 'not set up'}</dd>
            <dt className="text-muted-foreground">Readable folders</dt><dd className="font-mono text-xs [overflow-wrap:anywhere]">{h?.allowed_roots.join(' · ') ?? '…'}</dd>
            <dt className="text-muted-foreground">Clips go to</dt><dd className="font-mono text-xs [overflow-wrap:anywhere]">{h?.output_dir ?? '…'}</dd>
            <dt className="text-muted-foreground">ffmpeg</dt><dd className="font-mono text-xs [overflow-wrap:anywhere]">{h?.ffmpeg.path ?? '…'}</dd>
          </dl>
        </Panel>
      </div>
      <Panel title="MCP servers" description="The agent sees only the tools on its allowlist. The studio-role server holds approval and sign-in, and the agent never sees it.">
        <ul className="grid gap-3 md:grid-cols-2">
          {(s?.servers ?? []).map((v) => (
            <li key={v.id} className="rounded-xl border bg-background/30 p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="flex items-center gap-2 font-medium">
                    <span className={cn('size-2 rounded-full', DOT[v.state] ?? 'bg-muted')} aria-hidden="true" />
                    {v.label}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {v.state}{v.state === 'reconnecting' ? ` (attempt ${v.attempt} of ${v.maxAttempts})` : ''} · {v.version ? `v${v.version}` : 'no version'} · {v.audience === 'studio' ? 'studio only' : `${v.agentToolCount} tools for the agent`}
                  </p>
                </div>
                {v.state !== 'up' && (
                  <Button size="sm" variant="outline" onClick={() => void reconnect(v.id)} disabled={busy === v.id} className="gap-1.5">
                    {busy === v.id ? <LoaderCircle className="animate-spin" /> : <RefreshCw />} Reconnect
                  </Button>
                )}
              </div>
              {(v.lastError || v.driftedTools.length > 0 || v.notes.length > 0 || (v.hiddenTools.length > 0 && v.audience === 'agent')) && (
                <div className="mt-3 space-y-1 border-t pt-3 text-xs text-muted-foreground">
                  {v.lastError && <p className="text-destructive">{v.lastError}</p>}
                  {v.driftedTools.length > 0 && <p className="text-destructive">Changed since the first connection, so blocked: {v.driftedTools.join(', ')}. Restart the Studio to accept them.</p>}
                  {v.hiddenTools.length > 0 && v.audience === 'agent' && <p>Hidden from the agent: {v.hiddenTools.join(', ')}</p>}
                  {v.notes.map((n) => <p key={n}>{n}</p>)}
                </div>
              )}
            </li>
          ))}
        </ul>
      </Panel>
    </Page>
  );
}
