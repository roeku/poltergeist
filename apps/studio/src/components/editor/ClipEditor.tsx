'use client';
/**
 * The clip editor (design 14.9): a preview, three editors (range, reframe, captions), Apply and Undo. Edits are made on a copy of the
 * saved revision. Apply sends only what changed as edit ops to `PATCH /api/clips/:id/spec` with the revision the editor is looking at;
 * the server checks the ops again and refuses a stale revision. After a save the chat gets one message that says what changed, with the
 * revision as `clientContext`, so the agent reads the saved spec instead of numbers from chat.
 */
import { Redo2, Save, Undo2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLatest } from '@/lib/editor/use-latest';
import type { ClipSpec } from '@poltergeist/clip-spec';
import { Button } from '@/components/ui/button';
import { api, ApiError } from '@/lib/client/api';
import { appliedMessage, diffSpecs, summarizeOps } from '@/lib/editor/model';
import { CaptionEditor } from './CaptionEditor';
import { PreviewPlayer, type Proxy } from './PreviewPlayer';
import { RangeEditor } from './RangeEditor';
import { ReframeEditor } from './ReframeEditor';
export type EditorKind = 'range' | 'reframe' | 'captions';
export interface Pointing {
  clipId: string;
  playheadS: number;
  editor: EditorKind;
  rev: number;
}
interface Loaded {
  spec: ClipSpec;
  revisions: { rev: number }[];
}
export interface ClipEditorProps {
  clipId: string;
  initial?: EditorKind;
  analysisId?: string | null;
  transcriptId?: string | null;
  /** Called after a change is saved: the sentence for the chat and the context the agent reads. */
  onApplied: (text: string, context: { clipEdit: { clipId: string; rev: number; summary: string } }) => void;
  /** The chat's "where is the person pointing" slot. */
  onPointing?: (p: Pointing | null) => void;
  readOnly?: boolean;
}
const errorText = (e: unknown) => (e instanceof Error ? e.message : 'That did not work.');
export function ClipEditor({ clipId, initial = 'range', analysisId = null, transcriptId = null, onApplied, onPointing, readOnly = false }: ClipEditorProps) {
  const [saved, setSaved] = useState<Loaded | null>(null);
  const [draft, setDraft] = useState<ClipSpec | null>(null);
  const [proxy, setProxy] = useState<Proxy | null>(null);
  const [tab, setTab] = useState<EditorKind>(initial);
  const [playhead, setPlayhead] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const makeProxy = useCallback(async () => {
    try {
      const r = await api<{ proxy: { proxyId: string; relativePath: string; sourceStartS: number; sourceEndS: number } }>(`/api/clips/${clipId}/preview`, { method: 'POST', json: {} });
      setProxy(r.proxy);
    } catch (e) {
      setError(`The preview footage could not be made: ${errorText(e)}`);
    }
  }, [clipId]);
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const r = await api<Loaded>(`/api/clips/${clipId}/spec`);
        if (!alive) return;
        setSaved(r);
        setDraft(r.spec);
        if (!readOnly) await makeProxy();
      } catch (e) {
        if (alive) setError(errorText(e));
      }
    })();
    return () => {
      alive = false;
    };
  }, [clipId, makeProxy, readOnly]);
  const ops = useMemo(() => (saved && draft ? diffSpecs(saved.spec, draft) : []), [saved, draft]);
  const pointing = useLatest(onPointing);
  useEffect(() => {
    if (saved) pointing.current?.({ clipId, playheadS: playhead, editor: tab, rev: saved.spec.rev });
  }, [clipId, playhead, tab, saved, pointing]);
  useEffect(() => {
    const p = pointing;
    return () => p.current?.(null);
  }, [pointing]);
  if (error && !saved) return <p className="text-sm text-destructive" role="alert">{error}</p>;
  if (!saved || !draft) return <p className="text-sm text-muted-foreground" role="status">Opening the clip…</p>;
  const apply = async () => {
    setBusy(true);
    setError(null);
    try {
      const summary = summarizeOps(ops, saved.spec);
      const r = await api<Loaded>(`/api/clips/${clipId}/spec`, { method: 'PATCH', json: { base_rev: saved.spec.rev, ops } });
      setSaved(r);
      setDraft(r.spec);
      if (ops.some((o) => o.op === 'set_range')) void makeProxy();
      onApplied(appliedMessage(clipId, summary, r.spec.rev), { clipEdit: { clipId, rev: r.spec.rev, summary } });
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) setError('This clip was changed somewhere else (by the agent, or in another tab). Your edits are kept below; reload the saved version to see what changed.');
      else setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const undo = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api<Loaded>(`/api/clips/${clipId}/spec/undo`, { method: 'POST', json: { base_rev: saved.spec.rev } });
      setSaved(r);
      setDraft(r.spec);
      void makeProxy();
      onApplied(appliedMessage(clipId, 'undid the last change', r.spec.rev), { clipEdit: { clipId, rev: r.spec.rev, summary: 'undo' } });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-4" data-testid="clip-editor">
      <div className="grid gap-5 md:grid-cols-[16rem_1fr]">
        <PreviewPlayer spec={draft} proxy={proxy} onTime={setPlayhead} />
        <div className="min-w-0 space-y-3">
          <div role="tablist" aria-label="Editors" className="flex gap-1 text-sm">
            {(['range', 'reframe', 'captions'] as const).map((k) => (
              <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`rounded-lg px-3 py-1 ${tab === k ? 'bg-primary/15' : 'text-muted-foreground hover:bg-accent'}`}>
                {k === 'range' ? 'Range' : k === 'reframe' ? 'Framing' : 'Captions'}
              </button>
            ))}
          </div>
          <fieldset disabled={readOnly || busy} className="min-w-0">
            {tab === 'range' && <RangeEditor spec={draft} onChange={setDraft} analysisId={analysisId} transcriptId={transcriptId} playheadS={playhead} />}
            {tab === 'reframe' && <ReframeEditor spec={draft} onChange={setDraft} playheadS={playhead} />}
            {tab === 'captions' && <CaptionEditor spec={draft} saved={saved.spec} onChange={setDraft} />}
          </fieldset>
        </div>
      </div>
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
        <Button type="button" onClick={() => void apply()} disabled={readOnly || busy || ops.length === 0} className="gap-1.5">
          <Save /> Apply{ops.length ? ` (${ops.length} change${ops.length === 1 ? '' : 's'})` : ''}
        </Button>
        <Button type="button" variant="outline" disabled={busy || ops.length === 0} onClick={() => setDraft(saved.spec)} className="gap-1.5">
          <Redo2 /> Discard edits
        </Button>
        <Button type="button" variant="ghost" disabled={readOnly || busy || saved.spec.rev < 2} onClick={() => void undo()} className="gap-1.5">
          <Undo2 /> Undo last change
        </Button>
        <span className="ml-auto text-xs text-muted-foreground">Revision {saved.spec.rev}{readOnly ? ' · you can look but not change' : ''}</span>
      </div>
    </div>
  );
}
