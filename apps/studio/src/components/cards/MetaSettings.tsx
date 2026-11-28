'use client';
import { LoaderCircle } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { ApiError, api } from '@/lib/client/api';
import type { Draft } from '@/lib/client/drafts';

/**
 * Settings for an Instagram or Facebook Reel. Meta lets an app disclose that a reel was made or edited with AI, and
 * the person decides: the agent cannot. A Page Reel and an Instagram Reel are public, so there is no privacy choice.
 */
export function MetaSettings({ d, onSaved }: { d: Draft; onSaved: (d: Draft) => void }) {
  const [saving, setSaving] = useState(false);
  const editable = d.state !== 'PUBLISHED';
  const on = d.meta?.aiGenerated === true;
  const where = d.platform === 'instagram' ? 'Instagram' : 'Facebook';
  if (!editable) return <p className="text-xs text-muted-foreground">{on ? `Labelled on ${where} as made or edited with AI.` : 'Not labelled as made with AI.'}</p>;
  const save = async (aiGenerated: boolean) => {
    setSaving(true);
    try {
      const r = await api<{ draft: Draft }>(`/api/drafts/${d.draftId}`, { method: 'PATCH', json: { meta: { aiGenerated } } });
      onSaved(r.draft);
      if (d.state === 'APPROVED') toast.info('Changed. It needs your approval again.');
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'That did not save. Try again.');
    } finally {
      setSaving(false);
    }
  };
  return (
    <section className="flex items-start gap-3 rounded-xl border bg-background/40 p-4" aria-label={`${where} settings`}>
      <Switch id={`ai-${d.draftId}`} checked={on} disabled={saving} onCheckedChange={(v) => void save(v)} className="mt-0.5" />
      <div className="min-w-0 flex-1 text-sm">
        <Label htmlFor={`ai-${d.draftId}`}>Label this reel as made or edited with AI</Label>
        <p className="mt-1 text-xs text-muted-foreground">
          {where} shows an &ldquo;AI info&rdquo; label. Turn it on if AI made or changed what viewers see or hear. Posted publicly to the account on the draft.
        </p>
      </div>
      {saving && <LoaderCircle className="size-4 animate-spin text-muted-foreground" aria-label="Saving" />}
    </section>
  );
}
