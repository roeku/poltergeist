'use client';
import { ExternalLink, LoaderCircle, Lock, TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { ApiError, api } from '@/lib/client/api';
import type { Draft } from '@/lib/client/drafts';
import type { CreatorInfo } from '@/lib/drafts-api';
import { PRIVACY_LABEL, tiktokBlocker, type TikTokCardSettings } from '@/lib/tiktok-settings';
import { cn } from '@/lib/utils';
import { clipUrl } from './frame';

type Settings = TikTokCardSettings;
const MUSIC_URL = 'https://www.tiktok.com/legal/page/global/music-usage-confirmation/en';
const BRANDED_URL = 'https://www.tiktok.com/legal/page/global/bc-policy/en';

/** Length of the clip in seconds, read from its metadata in the browser. */
function useClipDuration(file: string | null): number | null {
  const [s, setS] = useState<number | null>(null);
  useEffect(() => {
    if (!file) return;
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.onloadedmetadata = () => setS(Number.isFinite(v.duration) ? v.duration : null);
    v.src = clipUrl(file);
    return () => {
      v.removeAttribute('src');
      v.load();
    };
  }, [file]);
  return s;
}

/**
 * The settings TikTok's Content Posting API rules ask the person to choose before each post: the account it goes to,
 * who can see it (no default), interactions (off until turned on), commercial content disclosure, and the consent line.
 */
export function TikTokSettings({ d, onSaved, onBlocker }: { d: Draft; onSaved: (d: Draft) => void; onBlocker: (b: string | null) => void }) {
  const t = d.tiktok!;
  const editable = d.state !== 'PUBLISHED';
  const [info, setInfo] = useState<CreatorInfo | null>(null);
  const [infoError, setInfoError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [discloseOn, setDiscloseOn] = useState(t.brandOrganic || t.brandContent);
  const disclose = discloseOn || t.brandOrganic || t.brandContent;
  const durationS = useClipDuration(d.clipFile);
  useEffect(() => {
    if (!editable) return;
    let live = true;
    api<{ creator: CreatorInfo }>(`/api/drafts/${d.draftId}/tiktok`)
      .then((r) => live && setInfo(r.creator))
      .catch((e: unknown) => live && setInfoError(e instanceof ApiError ? e.message : 'Could not reach TikTok. Reload to try again.'));
    return () => {
      live = false;
    };
  }, [d.draftId, editable]);
  const blocker = editable ? tiktokBlocker(t, info, infoError, disclose, durationS) : null;
  useEffect(() => onBlocker(blocker), [blocker, onBlocker]);
  const save = async (patch: Partial<Settings>) => {
    setSaving(true);
    try {
      const r = await api<{ draft: Draft }>(`/api/drafts/${d.draftId}`, { method: 'PATCH', json: { tiktok: patch } });
      onSaved(r.draft);
      if (d.state === 'APPROVED') toast.info('Changed. It needs your approval again.');
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'That did not save. Try again.');
    } finally {
      setSaving(false);
    }
  };
  const off = !editable || saving || !info;
  const interaction = (key: 'allowComment' | 'allowDuet' | 'allowStitch', label: string, disabledByCreator: boolean) => (
    <label className={cn('flex items-center gap-2 text-sm', (off || disabledByCreator) && 'opacity-60')}>
      <input type="checkbox" className="size-4 accent-primary" checked={t[key] && !disabledByCreator} disabled={off || disabledByCreator} onChange={(e) => void save({ [key]: e.target.checked })} />
      {label}
      {disabledByCreator && <span className="text-xs text-muted-foreground">(off in this account&apos;s TikTok settings)</span>}
    </label>
  );
  if (!editable) {
    return (
      <p className="text-xs text-muted-foreground">
        {t.mode === 'inbox' ? 'Sent to the TikTok inbox.' : `Who could see it: ${t.privacyLevel ? PRIVACY_LABEL[t.privacyLevel] : 'not set'}.`}
      </p>
    );
  }
  return (
    <section className="space-y-4 rounded-xl border bg-background/40 p-4" aria-label="TikTok settings">
      <div className="flex items-center gap-3 text-sm">
        {info?.avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- a short-lived TikTok CDN address; next/image would proxy it
          <img src={info.avatarUrl} alt="" referrerPolicy="no-referrer" className="size-8 rounded-full ring-1 ring-white/10" />
        ) : (
          <span className="size-8 rounded-full bg-muted ring-1 ring-white/10" aria-hidden="true" />
        )}
        <div className="min-w-0 flex-1">
          {info ? (
            <p>
              Posts to <span className="font-medium">{info.nickname}</span>
              {info.username && <span className="text-muted-foreground"> @{info.username}</span>}
              {info.simulated && <span className="text-muted-foreground"> (simulated)</span>}
            </p>
          ) : infoError ? (
            <p className="flex items-center gap-1.5 text-destructive"><TriangleAlert className="size-4" />{infoError}</p>
          ) : (
            <p className="flex items-center gap-1.5 text-muted-foreground"><LoaderCircle className="size-4 animate-spin" />Reading the TikTok account…</p>
          )}
        </div>
        {saving && <LoaderCircle className="size-4 animate-spin text-muted-foreground" aria-label="Saving" />}
      </div>

      <fieldset className="space-y-2" disabled={off}>
        <legend className="mb-1 text-xs tracking-wide text-muted-foreground uppercase">How it goes to TikTok</legend>
        {(['direct', 'inbox'] as const).map((m) => (
          <label key={m} className="flex items-start gap-2 text-sm">
            <input type="radio" name={`mode-${d.draftId}`} className="mt-0.5 size-4 accent-primary" checked={t.mode === m} onChange={() => void save({ mode: m })} />
            <span>{m === 'direct' ? 'Post it to the profile' : 'Send it to the TikTok inbox, to finish and post in the TikTok app'}</span>
          </label>
        ))}
      </fieldset>

      {t.mode === 'direct' && (
        <>
          <fieldset className="space-y-2" disabled={off}>
            <legend className="mb-1 text-xs tracking-wide text-muted-foreground uppercase">Who can see this video</legend>
            {!t.privacyLevel && <p className="text-xs text-candle">Choose one. Nothing is picked for you.</p>}
            {(info?.privacyOptions ?? []).map((p) => {
              const blocked = p === 'SELF_ONLY' && t.brandContent;
              return (
                <label key={p} className={cn('flex items-center gap-2 text-sm', blocked && 'opacity-60')}>
                  <input type="radio" name={`privacy-${d.draftId}`} className="size-4 accent-primary" checked={t.privacyLevel === p} disabled={blocked} onChange={() => void save({ privacyLevel: p })} />
                  {PRIVACY_LABEL[p]}
                  {blocked && <span className="text-xs text-muted-foreground">(branded content can&apos;t be private)</span>}
                </label>
              );
            })}
          </fieldset>

          <fieldset className="space-y-2">
            <legend className="mb-1 text-xs tracking-wide text-muted-foreground uppercase">Allow others to</legend>
            {interaction('allowComment', 'Comment', info?.commentDisabled ?? false)}
            {interaction('allowDuet', 'Duet', info?.duetDisabled ?? false)}
            {interaction('allowStitch', 'Stitch', info?.stitchDisabled ?? false)}
          </fieldset>

          <div className="space-y-3">
            <div className="flex items-start gap-3">
              <Switch
                id={`disclose-${d.draftId}`}
                checked={disclose}
                disabled={off}
                onCheckedChange={(v) => {
                  setDiscloseOn(v);
                  if (!v && (t.brandOrganic || t.brandContent)) void save({ brandOrganic: false, brandContent: false });
                }}
              />
              <div className="text-sm">
                <Label htmlFor={`disclose-${d.draftId}`}>Disclose video content</Label>
                <p className="text-xs text-muted-foreground">Turn on if this video promotes a brand, product or service.</p>
              </div>
            </div>
            {disclose && (
              <div className="space-y-2 pl-12">
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" className="mt-0.5 size-4 accent-primary" checked={t.brandOrganic} disabled={off} onChange={(e) => void save({ brandOrganic: e.target.checked })} />
                  <span>Your brand <span className="block text-xs text-muted-foreground">You are promoting yourself or your own business.</span></span>
                </label>
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" className="mt-0.5 size-4 accent-primary" checked={t.brandContent} disabled={off || t.privacyLevel === 'SELF_ONLY'} onChange={(e) => void save({ brandContent: e.target.checked })} />
                  <span>
                    Branded content <span className="block text-xs text-muted-foreground">You are promoting another brand or a third party.{t.privacyLevel === 'SELF_ONLY' && ' Not available while only you can see it.'}</span>
                  </span>
                </label>
                {(t.brandOrganic || t.brandContent) && (
                  <p className="text-xs text-candle">Your video will be labeled &ldquo;{t.brandContent ? 'Paid partnership' : 'Promotional content'}&rdquo;.</p>
                )}
              </div>
            )}
          </div>

          <label className={cn('flex items-center gap-2 text-sm', off && 'opacity-60')}>
            <input type="checkbox" className="size-4 accent-primary" checked={t.isAigc} disabled={off} onChange={(e) => void save({ isAigc: e.target.checked })} />
            Label it as AI-generated
          </label>
        </>
      )}

      {d.state === 'APPROVED' && <p className="flex items-center gap-1.5 text-xs text-candle"><Lock className="size-3.5" />Changing a setting takes back your approval.</p>}
      <p className="text-xs text-muted-foreground">
        By posting, you agree to TikTok&apos;s{' '}
        {t.mode === 'direct' && t.brandContent && (
          <>
            <a className="inline-flex items-center gap-0.5 text-primary underline-offset-4 hover:underline" href={BRANDED_URL} target="_blank" rel="noreferrer noopener">Branded Content Policy<ExternalLink className="size-3" aria-hidden="true" /></a>{' '}
            and{' '}
          </>
        )}
        <a className="inline-flex items-center gap-0.5 text-primary underline-offset-4 hover:underline" href={MUSIC_URL} target="_blank" rel="noreferrer noopener">Music Usage Confirmation<ExternalLink className="size-3" aria-hidden="true" /></a>.
      </p>
      {blocker && info && <p className="flex items-center gap-1.5 text-sm text-candle"><TriangleAlert className="size-4 shrink-0" />{blocker}</p>}
    </section>
  );
}
