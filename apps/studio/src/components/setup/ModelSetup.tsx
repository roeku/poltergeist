'use client';
import { Check, CircleAlert, KeyRound, LoaderCircle, Server, ShieldCheck, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { LlmPublicView, ProviderId, ProviderListItem, VerifyResult } from '@/lib/agent/llm';
import { ApiError, api } from '@/lib/client/api';
import { cn } from '@/lib/utils';

const BLURB: Record<ProviderId, { name: string; line: string }> = {
  anthropic: { name: 'Anthropic', line: 'Claude models' },
  openai: { name: 'OpenAI', line: 'GPT models' },
  google: { name: 'Google', line: 'Gemini models' },
  'openai-compatible': { name: 'Local or custom', line: 'Ollama, LM Studio, vLLM, Colibri' },
};
const KEY_URL: Partial<Record<ProviderId, string>> = {
  anthropic: 'https://console.anthropic.com/settings/keys',
  openai: 'https://platform.openai.com/api-keys',
  google: 'https://aistudio.google.com/apikey',
};

export function SecretKeyMissing() {
  return (
    <div className="rounded-xl border border-destructive/40 bg-destructive/8 p-4 text-sm" role="alert">
      <p className="flex items-center gap-2 font-medium text-destructive"><CircleAlert className="size-4" />The studio has no secret key, so it cannot store anything safely.</p>
      <p className="mt-2 text-muted-foreground">In the project folder, run this once, then restart the Studio:</p>
      <pre className="mt-2 rounded-lg bg-background/70 px-3 py-2 font-mono text-xs text-primary">npm run setup:env</pre>
    </div>
  );
}

/**
 * Choose a provider, paste a key, pick a model, and check it. Saving sends one small request that asks the model to call a tool,
 * because Poltergeist cannot work with a model that cannot.
 */
export function ModelSetup({
  initial,
  providers,
  secretKeyMissing,
  onVerified,
  compact,
}: {
  initial: LlmPublicView | null;
  providers: ProviderListItem[];
  secretKeyMissing: boolean;
  onVerified?: (v: LlmPublicView) => void;
  compact?: boolean;
}) {
  const [view, setView] = useState(initial);
  const [provider, setProvider] = useState<ProviderId>(initial?.provider ?? 'anthropic');
  const [model, setModel] = useState(initial?.model ?? '');
  const [baseURL, setBaseURL] = useState(initial?.baseURL ?? '');
  const [apiKey, setApiKey] = useState('');
  const [models, setModels] = useState<string[]>([]);
  const [busy, setBusy] = useState<'save' | 'models' | 'clear' | null>(null);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const info = providers.find((p) => p.id === provider)!;
  const saved = view?.provider === provider;
  const envKey = saved && view.keySource === 'env';
  const keyHint = saved && view.keyLast4 ? `Saved, ends in ${view.keyLast4}. Leave empty to keep it.` : info.needsKey ? 'Paste your API key' : 'Only if your server asks for one';
  const disabled = secretKeyMissing || busy !== null;

  const choose = (p: ProviderId) => {
    setProvider(p);
    setModels([]);
    setResult(null);
    if (view?.provider !== p) setModel('');
    else setModel(view.model);
  };
  async function loadModels() {
    setBusy('models');
    setResult(null);
    try {
      const r = await api<{ models: string[]; error?: { message: string } }>('/api/settings/models', { method: 'POST', json: { provider, baseURL: baseURL || undefined, apiKey: apiKey || undefined } });
      setModels(r.models);
      if (r.error) setResult({ ok: false, text: r.error.message });
      else if (!r.models.length) setResult({ ok: false, text: 'The provider listed no models.' });
    } catch (e) {
      setResult({ ok: false, text: e instanceof ApiError ? e.message : 'Could not load the models.' });
    } finally {
      setBusy(null);
    }
  }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy('save');
    setResult(null);
    try {
      const r = await api<{ view: LlmPublicView; verify: VerifyResult }>('/api/settings', { method: 'PUT', json: { provider, model, baseURL: baseURL || undefined, apiKey: apiKey || undefined } });
      setView(r.view);
      setApiKey('');
      if (r.verify.ok) {
        setResult({ ok: true, text: `Summoned. ${model} answered in ${(r.verify.ms / 1000).toFixed(1)} s and can use tools.` });
        onVerified?.(r.view);
      } else setResult({ ok: false, text: r.verify.error?.message ?? 'The check failed.' });
    } catch (err) {
      setResult({ ok: false, text: err instanceof ApiError ? err.message : 'Could not save.' });
    } finally {
      setBusy(null);
    }
  }
  async function clear() {
    setBusy('clear');
    try {
      await api('/api/settings', { method: 'DELETE' });
      setView(null);
      setModel('');
      setBaseURL('');
      setApiKey('');
      setResult({ ok: true, text: 'Removed the saved model. A key set in the environment is untouched.' });
    } finally {
      setBusy(null);
    }
  }

  return (
    <form onSubmit={save} className="space-y-6">
      {secretKeyMissing && <SecretKeyMissing />}
      <fieldset className="space-y-2" disabled={secretKeyMissing}>
        <legend className="mb-2 text-sm font-medium">Provider</legend>
        <div className={cn('grid gap-2', compact ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-4')} role="radiogroup" aria-label="Provider">
          {providers.map((p) => {
            const on = p.id === provider;
            return (
              <button
                key={p.id}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => choose(p.id)}
                className={cn(
                  'flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition',
                  on ? 'border-primary/50 bg-primary/8 shadow-[0_0_24px_-10px_var(--primary)]' : 'bg-background/30 hover:border-primary/25',
                )}
              >
                <span className="flex w-full items-center justify-between text-sm font-medium">
                  {BLURB[p.id].name}
                  {on && <Check className="size-4 text-primary" aria-hidden="true" />}
                  {!on && view?.provider === p.id && view.ready && <span className="text-[0.65rem] text-primary">in use</span>}
                </span>
                <span className="text-xs text-muted-foreground">{BLURB[p.id].line}</span>
              </button>
            );
          })}
        </div>
      </fieldset>

      {info.needsBaseURL && (
        <div className="space-y-1.5">
          <Label htmlFor="baseurl" className="flex items-center gap-1.5"><Server className="size-3.5" />Server address</Label>
          <Input id="baseurl" value={baseURL} onChange={(e) => setBaseURL(e.target.value)} placeholder="http://127.0.0.1:8000/v1" inputMode="url" autoComplete="off" disabled={secretKeyMissing} required />
          <p className="text-xs text-muted-foreground">Any server that speaks the OpenAI chat API. Local models can take a few minutes to answer the first time.</p>
        </div>
      )}

      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <Label htmlFor="apikey" className="flex items-center gap-1.5"><KeyRound className="size-3.5" />API key{!info.needsKey && <span className="font-normal text-muted-foreground"> (optional)</span>}</Label>
          {KEY_URL[provider] && (
            <a href={KEY_URL[provider]} target="_blank" rel="noreferrer noopener" className="text-xs text-primary underline-offset-4 hover:underline">Get a key</a>
          )}
        </div>
        <Input id="apikey" type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={envKey ? `Using ${info.envKey} from the environment` : keyHint} autoComplete="off" spellCheck={false} disabled={secretKeyMissing || envKey} />
        <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
          <ShieldCheck className="mt-px size-3.5 shrink-0" aria-hidden="true" />
          <span>{envKey ? <>The key comes from <code className="font-mono">{info.envKey}</code> and wins over anything saved here.</> : <>Encrypted on this machine and never shown again. You can use <code className="font-mono">{info.envKey}</code> in <code className="font-mono">.env.local</code> instead.</>}</span>
        </p>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <Label htmlFor="model">Model</Label>
          <Button type="button" variant="link" size="xs" onClick={() => void loadModels()} disabled={disabled} className="h-auto px-0">
            {busy === 'models' ? <><LoaderCircle className="animate-spin" />Listing…</> : 'List models from the provider'}
          </Button>
        </div>
        <Input id="model" value={model} onChange={(e) => setModel(e.target.value)} list="model-list" placeholder="A model id, for example from the list" autoComplete="off" spellCheck={false} disabled={secretKeyMissing} required />
        <datalist id="model-list">{models.map((m) => <option key={m} value={m} />)}</datalist>
        {models.length > 0 && (
          <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto pt-1">
            {models.slice(0, 40).map((m) => (
              <button key={m} type="button" onClick={() => setModel(m)} className={cn('rounded-full border px-2.5 py-0.5 font-mono text-[0.7rem] transition', m === model ? 'border-primary/60 bg-primary/12 text-primary' : 'text-muted-foreground hover:border-primary/30 hover:text-foreground')}>
                {m}
              </button>
            ))}
          </div>
        )}
        <p className="text-xs text-muted-foreground">It has to support tool calling. Saving asks it to call one small test tool.</p>
      </div>

      <p className="rounded-xl border bg-background/30 px-3.5 py-3 text-xs text-muted-foreground">
        <span className="font-medium text-foreground">Where your words go. </span>
        {saved ? view.disclosure : provider === 'openai-compatible' ? 'Transcripts and clip details go to the server you enter.' : `Transcripts and clip details go to ${info.label} under your key.`}
      </p>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="lg" disabled={disabled || !model.trim()} className="gap-2 px-4 glow-ecto">
          {busy === 'save' ? <><LoaderCircle className="animate-spin" />Asking it to call a tool…</> : <><Sparkles />Save and check</>}
        </Button>
        {view?.provider && !compact && (
          <Button type="button" variant="ghost" onClick={() => void clear()} disabled={busy !== null} className="text-muted-foreground hover:text-destructive">Remove saved model</Button>
        )}
      </div>
      <div aria-live="polite">
        {result && (
          <p className={cn('flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-sm', result.ok ? 'border-primary/40 bg-primary/8 text-primary' : 'border-destructive/40 bg-destructive/8 text-destructive')} role={result.ok ? 'status' : 'alert'}>
            {result.ok ? <Check className="mt-0.5 size-4 shrink-0" /> : <CircleAlert className="mt-0.5 size-4 shrink-0" />}
            {result.text}
          </p>
        )}
      </div>
    </form>
  );
}
