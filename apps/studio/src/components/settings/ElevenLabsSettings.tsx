'use client';
import { Check, CircleAlert, KeyRound, LoaderCircle, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiError, api } from '@/lib/client/api';
import { cn } from '@/lib/utils';

interface ElevenLabsPublicView {
  configured: boolean;
  keyLast4: string | null;
}

/**
 * The person's own ElevenLabs API key, for story video narration (design 14.17). Mirrors ModelSetup's save pattern:
 * paste a key, save it, it is never shown back. A channel's voice is picked separately, in that channel's brand kit.
 */
export function ElevenLabsSettings() {
  const [view, setView] = useState<ElevenLabsPublicView | null>(null);
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState<'save' | 'clear' | null>(null);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    api<{ view: ElevenLabsPublicView }>('/api/settings/elevenlabs')
      .then((r) => setView(r.view))
      .catch(() => setView(null))
      .finally(() => setLoaded(true));
  }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy('save');
    setResult(null);
    try {
      const r = await api<{ view: ElevenLabsPublicView }>('/api/settings/elevenlabs', { method: 'PUT', json: { apiKey } });
      setView(r.view);
      setApiKey('');
      setResult({ ok: true, text: 'Saved. Story videos can narrate once a channel has a voice picked in its brand kit.' });
    } catch (err) {
      setResult({ ok: false, text: err instanceof ApiError ? err.message : 'Could not save the key.' });
    } finally {
      setBusy(null);
    }
  }

  async function clear() {
    setBusy('clear');
    setResult(null);
    try {
      await api('/api/settings/elevenlabs', { method: 'DELETE' });
      setView({ configured: false, keyLast4: null });
      setApiKey('');
      setResult({ ok: true, text: 'Removed the saved key.' });
    } catch (err) {
      setResult({ ok: false, text: err instanceof ApiError ? err.message : 'Could not remove the key.' });
    } finally {
      setBusy(null);
    }
  }

  const disabled = !loaded || busy !== null;

  return (
    <form onSubmit={save} className="space-y-4">
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <Label htmlFor="elevenlabs-key" className="flex items-center gap-1.5"><KeyRound className="size-3.5" />API key</Label>
          <a href="https://elevenlabs.io/app/settings/api-keys" target="_blank" rel="noreferrer noopener" className="text-xs text-primary underline-offset-4 hover:underline">Get a key</a>
        </div>
        <Input
          id="elevenlabs-key"
          type="password"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder={view?.configured && view.keyLast4 ? `Saved, ends in ${view.keyLast4}. Leave empty to keep it.` : 'Paste your ElevenLabs API key'}
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
        />
        <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
          <ShieldCheck className="mt-px size-3.5 shrink-0" aria-hidden="true" />
          <span>Encrypted on this machine and never shown again. Used only for story video narration: it reaches ElevenLabs, never the model.</span>
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={disabled || !apiKey.trim()} className="gap-2">
          {busy === 'save' ? <><LoaderCircle className="animate-spin" />Saving…</> : 'Save key'}
        </Button>
        {view?.configured && (
          <Button type="button" variant="ghost" onClick={() => void clear()} disabled={busy !== null} className="text-muted-foreground hover:text-destructive">Remove saved key</Button>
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
