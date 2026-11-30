'use client';
import { Check, ExternalLink, LoaderCircle, Lock, Pencil, Plug, Send, ShieldCheck, TriangleAlert } from 'lucide-react';
import { useCallback, useState } from 'react';
import { toast } from 'sonner';
import { Ghost } from '@/components/brand/Ghost';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ApiError, api } from '@/lib/client/api';
import { useConnectedPlatforms } from '@/lib/client/connected';
import { useDrafts, type Draft, type Post } from '@/lib/client/drafts';
import { cn } from '@/lib/utils';
import { useChatActions } from './ChatActions';
import { CardFrame, Chip, cardAnchor, clipUrl } from './frame';
import { PLATFORM_NAME, PlatformMark } from './platform';
import { ScheduleControl } from './ScheduleControl';
import { MetaSettings } from './MetaSettings';
import { TikTokSettings } from './TikTokSettings';
import { PRIVACY_LABEL } from '@/lib/tiktok-settings';

export const STATE_LABEL = { PENDING_APPROVAL: 'Waiting for your approval', APPROVED: 'Approved, not published', PUBLISHED: 'Published' } as const;
const hashtagText = (tags: string[]) => tags.map((h) => (h.startsWith('#') ? h : `#${h}`)).join(' ');
const safeUrl = (u: string) => /^https:\/\//.test(u);

function Stepper({ state }: { state: Draft['state'] }) {
  const at = state === 'PENDING_APPROVAL' ? 0 : state === 'APPROVED' ? 1 : 2;
  const steps = ['Drafted', 'Approved by you', 'Published'];
  return (
    <ol className="flex items-center gap-2 text-xs" aria-label="Draft progress">
      {steps.map((s, i) => (
        <li key={s} className="flex items-center gap-2" aria-current={i === at ? 'step' : undefined}>
          <span
            className={cn(
              'grid size-5 place-items-center rounded-full border text-[0.65rem] font-semibold',
              i < at || at === 2 ? 'border-primary/50 bg-primary/15 text-primary' : i === at ? 'border-candle/60 bg-candle/15 text-candle' : 'text-muted-foreground',
            )}
          >
            {i < at || at === 2 ? <Check className="size-3" /> : i + 1}
          </span>
          <span className={i === at ? 'text-foreground' : 'text-muted-foreground'}>{s}</span>
          {i < steps.length - 1 && <span className={cn('h-px w-6', i < at ? 'bg-primary/50' : 'bg-border')} aria-hidden="true" />}
        </li>
      ))}
    </ol>
  );
}

/** What the post will look like on the platform, roughly. */
function Preview({ d }: { d: Draft }) {
  const tags = hashtagText(d.hashtags);
  if (d.platform === 'youtube') {
    return (
      <div className="flex gap-4">
        {d.clipFile && <video controls preload="metadata" playsInline src={`${clipUrl(d.clipFile)}#t=0.1`} className="aspect-[9/16] w-32 shrink-0 rounded-xl bg-black ring-1 ring-white/10" aria-label="Clip for this Short" />}
        <div className="min-w-0 space-y-1.5">
          <p className="text-[0.7rem] tracking-wide text-muted-foreground uppercase">Title</p>
          <p className="font-semibold">{d.title ?? <span className="text-destructive">No title yet</span>}</p>
          <p className="pt-1 text-[0.7rem] tracking-wide text-muted-foreground uppercase">Description</p>
          <p className="text-sm whitespace-pre-wrap">{d.caption}</p>
          {tags && <p className="text-sm text-primary">{tags}</p>}
        </div>
      </div>
    );
  }
  return (
    <div className="flex gap-3 rounded-xl border bg-background/50 p-4">
      <div className="grid size-10 shrink-0 place-items-center rounded-full bg-muted ring-1 ring-white/10"><Ghost className="size-6" /></div>
      <div className="min-w-0 flex-1">
        <p className="text-sm"><span className="font-semibold">{d.accountId === 'simulation' ? 'Your account' : d.accountId}</span> <span className="text-muted-foreground">· now</span></p>
        <p className="mt-1 whitespace-pre-wrap">{d.caption}</p>
        {tags && <p className="mt-1 text-primary">{tags}</p>}
        {d.clipFile && <video controls preload="metadata" playsInline src={`${clipUrl(d.clipFile)}#t=0.1`} className="mt-3 max-h-72 rounded-xl bg-black ring-1 ring-white/10" aria-label="Clip attached to this post" />}
      </div>
    </div>
  );
}

export function DraftCard({ data }: { data: Draft }) {
  const store = useDrafts();
  const d = store.get(data.draftId) ?? data;
  const post: Post | undefined = store.post(d.draftId);
  const name = PLATFORM_NAME[d.platform];
  const [editing, setEditing] = useState(false);
  const [caption, setCaption] = useState(d.caption);
  const [tags, setTags] = useState(hashtagText(d.hashtags));
  const [title, setTitle] = useState(d.title ?? '');
  const [ask, setAsk] = useState<null | 'approve' | 'publish'>(null);
  const [working, setWorking] = useState<null | 'save' | 'approve' | 'publish'>(null);
  const [error, setError] = useState<string | null>(null);
  const [tiktokBlocker, setTiktokBlocker] = useState<string | null>(null);
  const onTiktokBlocker = useCallback((b: string | null) => setTiktokBlocker(b), []);
  const tk = d.platform === 'tiktok' ? d.tiktok : null;
  const connected = useConnectedPlatforms();
  const { show, readOnly } = useChatActions();
  // No account is connected for this platform (X is not connectable): offer to open the connections card.
  const needsConnect = connected !== null && show !== undefined && !readOnly && d.platform !== 'x' && d.state !== 'PUBLISHED' && !connected.has(d.platform);
  const run = async (what: 'save' | 'approve' | 'publish', fn: () => Promise<void>) => {
    setWorking(what);
    setError(null);
    try {
      await fn();
      setAsk(null);
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : 'That did not work. Try again.';
      setError(msg);
      toast.error(msg);
      if (e instanceof ApiError && e.status === 409) void store.refresh(d.draftId); // it changed: show the current text before the person decides again
      setAsk(null);
    } finally {
      setWorking(null);
    }
  };
  const startEdit = () => {
    setCaption(d.caption);
    setTags(hashtagText(d.hashtags));
    setTitle(d.title ?? '');
    setEditing(true);
  };
  const save = () =>
    run('save', async () => {
      const hashtags = tags.split(/[\s,]+/).map((t) => t.replace(/^#/, '')).filter(Boolean);
      const r = await api<{ draft: Draft }>(`/api/drafts/${d.draftId}`, { method: 'PATCH', json: { caption, hashtags, ...(d.platform === 'youtube' && title.trim() ? { title: title.trim() } : {}) } });
      store.update(r.draft);
      setEditing(false);
      if (d.state === 'APPROVED') toast.info('Edited. It needs your approval again.');
    });
  const approve = () =>
    run('approve', async () => {
      const r = await api<{ draft: Draft }>('/api/approvals', { method: 'POST', json: { draftId: d.draftId, rev: d.rev, contentHash: d.contentHash } });
      store.update(r.draft);
      toast.success('Approved. It is ready to publish.');
    });
  const publish = () =>
    run('publish', async () => {
      const r = await api<{ post: Post }>(`/api/drafts/${d.draftId}/publish`, { method: 'POST', json: {} });
      store.setPost(r.post);
      await store.refresh(d.draftId);
      toast.success(
        r.post.dryRun
          ? 'Simulated post recorded. Nothing was sent.'
          : d.platform === 'tiktok'
            ? tk?.mode === 'inbox'
              ? 'Sent to the TikTok inbox. Finish the post in the TikTok app.'
              : 'Sent to TikTok. It can take a few minutes to appear on the profile.'
            : d.platform === 'instagram' || d.platform === 'facebook'
              ? `Sent to ${name}. It can take a few minutes to appear.`
              : `Published to ${name}.`,
      );
    });

  const refreshDraft = useCallback(() => void store.refresh(d.draftId), [store, d.draftId]);
  const over = d.charCount > d.charLimit;
  const needsTitle = d.platform === 'youtube' && !d.title;
  const waiting = d.state !== 'PUBLISHED';
  return (
    <CardFrame
      label={`${d.platform === 'x' ? 'X' : name} draft`}
      anchor={cardAnchor('draft', d.draftId)}
      attention={waiting && !editing}
      icon={<PlatformMark platform={d.platform} className="size-4" />}
      title={`${name} draft`}
      subtitle={d.state === 'PENDING_APPROVAL' ? 'Read it, change anything, then approve it. Nothing is posted without you.' : d.state === 'APPROVED' ? 'You approved this exact text. Publish when you are ready.' : 'Done. The post is out.'}
      badges={
        <>
          {d.simulated && <Chip tone="candle">simulation</Chip>}
          <Chip tone={d.state === 'PENDING_APPROVAL' ? 'candle' : 'ecto'}>{STATE_LABEL[d.state]}</Chip>
        </>
      }
      footer={
        editing ? null : (
          <>
            {waiting && (
              <Button variant="ghost" disabled={working !== null} onClick={startEdit} className="gap-1.5">
                <Pencil /> Edit
              </Button>
            )}
            {needsConnect && (
              <Button variant="outline" onClick={() => show?.({ kind: 'connections' })} className="gap-1.5">
                <Plug /> Connect {name}
              </Button>
            )}
            <span className="flex-1" />
            {d.state === 'PENDING_APPROVAL' && (
              <Button disabled={working !== null || over || needsTitle || (tk !== null && tiktokBlocker !== null)} onClick={() => setAsk('approve')} className="gap-1.5 glow-ecto">
                <ShieldCheck /> Approve this text
              </Button>
            )}
            {d.state === 'APPROVED' && (
              <Button disabled={working !== null} onClick={() => setAsk('publish')} className="gap-1.5 glow-ecto">
                <Send /> {d.simulated ? 'Publish (simulation)' : tk?.mode === 'inbox' ? 'Send to TikTok inbox' : `Publish to ${name}`}
              </Button>
            )}
            {d.state === 'PUBLISHED' && post && !post.dryRun && safeUrl(post.url) && (
              <Button variant="outline" render={<a href={post.url} target="_blank" rel="noreferrer noopener" />} nativeButton={false} className="gap-1.5">
                <ExternalLink /> Open post
              </Button>
            )}
          </>
        )
      }
    >
      <div className="space-y-4">
        <Stepper state={d.state} />
        {d.state === 'APPROVED' && <ScheduleControl draftId={d.draftId} approved disabled={working !== null} onPublished={refreshDraft} />}
        {editing ? (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            {d.platform === 'youtube' && (
              <div className="space-y-1.5">
                <Label htmlFor={`title-${d.draftId}`}>Title</Label>
                <Input id={`title-${d.draftId}`} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={100} />
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor={`caption-${d.draftId}`}>Caption</Label>
              <Textarea id={`caption-${d.draftId}`} value={caption} onChange={(e) => setCaption(e.target.value)} className="min-h-24" autoFocus />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`tags-${d.draftId}`}>Hashtags</Label>
              <Input id={`tags-${d.draftId}`} value={tags} onChange={(e) => setTags(e.target.value)} placeholder="#shorts #story" />
            </div>
            {d.state === 'APPROVED' && <p className="flex items-center gap-1.5 text-xs text-candle"><Lock className="size-3.5" />Saving a change takes back your approval. You approve the new text again.</p>}
            <div className="flex gap-2">
              <Button type="submit" disabled={working !== null || !caption.trim()}>{working === 'save' ? <LoaderCircle className="animate-spin" /> : null}Save</Button>
              <Button type="button" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
            </div>
          </form>
        ) : (
          <>
            <Preview d={d} />
            {d.meta && <MetaSettings d={d} onSaved={(n) => store.update(n)} />}
            {tk && <TikTokSettings d={d} onSaved={(n) => store.update(n)} onBlocker={onTiktokBlocker} />}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
              <span className={cn('font-mono tabular-nums', over && 'text-destructive')}>{d.charCount}/{d.charLimit} characters</span>
              {!tk && !d.meta && <span>Privacy: {d.privacy}</span>}
              <span>Account: {d.accountId}</span>
            </div>
            {over && <p className="flex items-center gap-1.5 text-sm text-destructive"><TriangleAlert className="size-4" />Too long for {name}. Edit it or ask for a shorter version.</p>}
            {needsTitle && <p className="flex items-center gap-1.5 text-sm text-destructive"><TriangleAlert className="size-4" />YouTube needs a title. Edit the draft to add one.</p>}
            {d.warnings.includes('x_url_costs_more') && <p className="flex items-center gap-1.5 text-xs text-candle"><TriangleAlert className="size-3.5" />This caption has a link. X charges more for posts with links.</p>}
            {post && (
              <p className="flex flex-wrap items-center gap-1.5 text-sm text-primary" role="status">
                <Check className="size-4" />
                {post.dryRun ? (
                  <>Simulated post recorded. Nothing was sent to {name}.</>
                ) : (
                  <>Published: {safeUrl(post.url) ? <a className="underline underline-offset-4" href={post.url} target="_blank" rel="noreferrer noopener">{post.url}</a> : <span className="font-mono">{post.url}</span>}</>
                )}
              </p>
            )}
            {d.state === 'PUBLISHED' && !post && <p className="text-sm text-primary">Published{d.simulated ? ' in simulation. Nothing was sent to the platform.' : '.'}</p>}
          </>
        )}
        {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      </div>

      <AlertDialog open={ask !== null} onOpenChange={(o) => !o && working === null && setAsk(null)}>
        <AlertDialogContent className="sm:max-w-lg">
          <AlertDialogHeader>
            <AlertDialogTitle className="font-display text-2xl font-normal">
              {ask === 'approve' ? `Approve this ${name} post?` : d.simulated ? 'Run a simulated post?' : `Publish to ${name} now?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {ask === 'approve'
                ? 'You approve this exact text. If it changes later, it needs your approval again before it can go out.'
                : d.simulated
                  ? `Simulation is on, so nothing is sent to ${name}. Poltergeist records a fake post you can analyse in a séance.`
                  : tk
                    ? tk.mode === 'inbox'
                      ? 'This sends the video to the account’s TikTok inbox. Nothing is public until you finish and post it in the TikTok app.'
                      : `This posts to TikTok, visible to: ${tk.privacyLevel ? PRIVACY_LABEL[tk.privacyLevel] : 'not chosen'}. Deleting it later has to be done in TikTok.`
                    : d.meta
                      ? `This posts to ${name} as ${d.accountId}. ${d.meta.aiGenerated ? 'It is labelled as made or edited with AI. ' : ''}It is public. Deleting it later has to be done on ${d.platform === 'instagram' ? 'Instagram' : 'Facebook'}.`
                      : `This posts to ${name} as ${d.accountId}${d.platform === 'youtube' ? ` with privacy “${d.privacy}”` : ''}. Deleting it later has to be done on ${name}.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="max-h-56 overflow-y-auto rounded-lg border bg-background/60 p-3 text-sm">
            {d.title && <p className="mb-1 font-semibold">{d.title}</p>}
            <p className="whitespace-pre-wrap">{d.caption}</p>
            {d.hashtags.length > 0 && <p className="mt-1 text-primary">{hashtagText(d.hashtags)}</p>}
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={working !== null}>Not yet</AlertDialogCancel>
            <AlertDialogAction disabled={working !== null} onClick={() => void (ask === 'approve' ? approve() : publish())} className="gap-1.5">
              {working ? <LoaderCircle className="animate-spin" /> : ask === 'approve' ? <ShieldCheck /> : <Send />}
              {ask === 'approve' ? 'Approve' : d.simulated ? 'Simulate post' : 'Publish now'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </CardFrame>
  );
}
