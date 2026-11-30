'use client';

import { MessageSquarePlus, Settings2, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useEveAgent } from 'eve/react';
import { Button } from '@/components/ui/button';
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from '@/components/ui/message-scroller';
import { DraftsProvider } from '@/lib/client/drafts';
import { adaptMessages, sessionGone, useCards, type EveMessageLike } from '@/lib/client/eve-adapter';
import { resolveSlash } from '@/lib/client/slash';
import { uploadMessage, uploadVideo } from '@/lib/client/upload';
import type { UploadMode } from '@/lib/uploads';
import { toast } from 'sonner';
import { api } from '@/lib/client/api';
import type { RoleName } from '@/lib/roles';
import type { ShowCardData } from '@/lib/show-cards';
import type { PoltergeistUIMessage } from '@/lib/ui-types';
import { ChatActionsContext } from '../cards/ChatActions';
import { announceChatsChanged, CHAT_CHANNEL_CHANGED, SHOW_CARD } from '../shell/events';
import { ActionDock } from './ActionDock';
import { Composer } from './Composer';
import { EmptyState, type Starter } from './EmptyState';
import { MessageView } from './MessageView';

const HEADERS = { 'content-type': 'application/json', 'x-poltergeist': '1' };
/** A message carried into a new chat when the old chat's session can no longer take it. */
const pendingKey = (chatId: string) => `poltergeist:pending:${chatId}`;

function startersFor(hasSample: boolean): Starter[] {
  return [
    hasSample
      ? { icon: 'clip', title: 'Try the sample video', text: 'Find the best hook in the sample video and render it as a captioned vertical clip.', send: true }
      : { icon: 'clip', title: 'Cut clips from a video', text: 'Upload a video, then ask for the 3 punchiest 30-second hooks rendered with captions.' },
    { icon: 'clip', title: 'Your own video', text: 'Find the 3 punchiest 30-second hooks in my video and render them for Shorts.' },
    { icon: 'seance', title: 'Hold a séance', text: 'Run a séance on what I published in the last 7 days. What worked, and what should I try next?', send: true },
    { icon: 'check', title: 'Check the studio', text: 'Check that everything this studio needs is installed and working.', send: true },
  ];
}

/** Settings problems show a way to fix them instead of a bare error. */
function needsSettings(message: string): boolean {
  return /MODEL_NOT_CONFIGURED|LLM_NOT_|Settings|API key|rejected the API key|tool calling/i.test(message);
}

/** Writes stream events in order. A failed write keeps its events and tries again, so the saved history has no gaps. */
class EventWriter {
  private next: number;
  private queue: { index: number; event: unknown }[] = [];
  private timer: number | undefined;
  private flushing = false;

  constructor(
    private readonly chatId: string,
    startIndex: number,
  ) {
    this.next = startIndex;
  }

  push(event: unknown): void {
    this.queue.push({ index: this.next++, event });
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.flush(), 250);
  }

  async flush(): Promise<void> {
    if (this.flushing || this.queue.length === 0) return;
    this.flushing = true;
    const batch = this.queue.slice(0, 200);
    try {
      const r = await fetch(`/api/chats/${this.chatId}/events`, { method: 'POST', headers: HEADERS, body: JSON.stringify({ events: batch }) });
      if (r.ok) this.queue.splice(0, batch.length);
    } catch {
      // keep the batch; the timer retries
    } finally {
      this.flushing = false;
      if (this.queue.length) this.timer = window.setTimeout(() => void this.flush(), 1_000);
    }
  }
}

export function ChatApp({
  chatId,
  initialEvents,
  initialSession,
  llmReady,
  llmBlocked,
  hasSample,
  autoStart,
  uploadMode,
  userId,
  channelId,
  role,
  show,
}: {
  chatId: string;
  initialEvents: unknown[];
  initialSession: { sessionId: string; streamIndex: number } | null;
  llmReady: boolean;
  llmBlocked: string | null;
  hasSample: boolean;
  autoStart?: boolean;
  uploadMode: UploadMode;
  userId: string;
  /** The séance's channel; sent with every agent request so the agent reads the right style guide (Req 28.6). */
  channelId: string | null;
  /** The person's role here; commands and buttons a role cannot use are hidden (the server checks again). */
  role: RoleName;
  /** A card to open on arrival (from `?show=` or a sign-in result), without calling the model. */
  show?: ShowCardData | null;
}) {
  const [input, setInput] = useState('');
  const composer = useRef<HTMLTextAreaElement>(null);
  const [writer] = useState(() => new EventWriter(chatId, initialEvents.length));
  useEffect(() => () => void writer.flush(), [writer]);
  const titled = useRef(initialEvents.length > 0);
  const [uploading, setUploading] = useState<number | null>(null);
  // Cards the person opened here (the waiting chip, "/" commands, ?show=). They live in this view only: they are not sent to the model
  // and are not saved in the séance's event log, so a reload shows the conversation without them. Opening one again moves it to the end.
  const [local, setLocal] = useState<PoltergeistUIMessage[]>([]);
  const openCard = useCallback((card: ShowCardData) => {
    const id = `local-${card.kind}${'platform' in card ? `-${card.platform}` : ''}${'channelId' in card && card.channelId ? `-${card.channelId}` : ''}`;
    const msg = { id, role: 'assistant', parts: [{ type: 'data-showCard', id, data: card }] } as PoltergeistUIMessage;
    setLocal((xs) => [...xs.filter((x) => x.id !== id), msg]);
  }, []);
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<ShowCardData & { chatId?: string }>).detail;
      if (d && (!d.chatId || d.chatId === chatId)) openCard(d);
    };
    window.addEventListener(SHOW_CARD, on);
    return () => window.removeEventListener(SHOW_CARD, on);
  }, [chatId, openCard]);
  const arrived = useRef(false);
  useEffect(() => {
    if (!show || arrived.current) return;
    arrived.current = true;
    openCard(show);
    window.history.replaceState(null, '', `/?c=${chatId}`);
  }, [show, chatId, openCard]);

  const channel = useRef(channelId);
  useEffect(() => {
    const moved = (e: Event) => {
      const d = (e as CustomEvent<{ chatId: string; channelId: string | null }>).detail;
      if (d?.chatId === chatId) channel.current = d.channelId;
    };
    window.addEventListener(CHAT_CHANNEL_CHANGED, moved);
    return () => window.removeEventListener(CHAT_CHANNEL_CHANGED, moved);
  }, [chatId]);
  const pointing = useRef<{ clipId: string; playheadS: number; editor: string; rev: number } | null>(null);
  const setPointing = useCallback((p: typeof pointing.current) => {
    pointing.current = p;
  }, []);
  const agent = useEveAgent({
    headers: (): Record<string, string> => (channel.current ? { 'x-poltergeist-channel': channel.current } : {}),
    initialEvents: initialEvents as never,
    initialSession: initialSession ?? undefined,
    resume: initialSession !== null,
    onEvent: (event) => writer.push(event),
    onSessionChange: (session) => {
      void fetch(`/api/chats/${chatId}`, { method: 'PATCH', headers: HEADERS, body: JSON.stringify({ session: session ?? null }) });
    },
    onFinish: () => announceChatsChanged(),
    // While an editor is open the agent is told what it is showing, so "make this the hook" refers to the playhead. One turn only; never saved.
    prepareSend: (input) => (pointing.current ? { ...input, clientContext: { ...(typeof input.clientContext === 'object' && input.clientContext !== null && !Array.isArray(input.clientContext) ? input.clientContext : {}), ui: pointing.current } } : input),
  });

  const eveMessages = agent.messages as unknown as EveMessageLike[];
  const cards = useCards(eveMessages);
  const { messages, progress } = useMemo(() => adaptMessages(eveMessages, cards), [eveMessages, cards]);
  const resuming = agent.status === 'resuming';
  const busy = agent.status === 'busy';
  // A restored chat whose session cannot take messages any more (see sessionGone). The text is kept for a new chat.
  const [stale, setStale] = useState<string | null>(null);
  const sentOnce = useRef(false);
  const router = useRouter();
  const errorMessage = stale ? null : agent.error ? (agent.error as Error).message || 'Something went wrong.' : null;

  const send = useCallback(
    (text: string, options?: { clientContext?: Record<string, unknown> }) => {
      const t = text.trim();
      if (!t || resuming || !llmReady) return;
      agent.send(t, options as never).then(
        () => {
          sentOnce.current = true;
        },
        (e: unknown) => {
          if (initialSession && !sentOnce.current && sessionGone(e)) setStale(t);
          else toast.error(e instanceof Error && e.message ? e.message : 'The message was not sent.');
        },
      );
      if (!titled.current) {
        titled.current = true;
        void fetch(`/api/chats/${chatId}`, { method: 'PATCH', headers: HEADERS, body: JSON.stringify({ title: t.slice(0, 80) }) }).then(() => announceChatsChanged());
      }
    },
    [agent, resuming, llmReady, chatId, initialSession],
  );

  const attach = useCallback(
    async (file: File) => {
      setUploading(0);
      try {
        const u = await uploadVideo(file, uploadMode, userId, setUploading);
        const note = input.trim();
        send(note ? `${uploadMessage(u)}\n\n${note}` : uploadMessage(u));
        setInput('');
      } catch (e) {
        toast.error(e instanceof Error ? e.message : 'The upload failed.');
      } finally {
        setUploading(null);
      }
    },
    [uploadMode, userId, input, send],
  );

  const newChat = useCallback(async () => {
    try {
      const { id } = await api<{ id: string }>('/api/chats', { method: 'POST', json: {} });
      announceChatsChanged();
      router.push(`/?c=${id}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'A new séance could not be started.');
    }
  }, [router]);
  /**
   * A "/" command opens a card here, or starts a séance. It never reaches the model, and the card is not saved in the
   * séance's history. Anything that starts with "/" but is not a command this role may use goes on as an ordinary message.
   */
  const runSlash = useCallback(
    (text: string): boolean => {
      const a = resolveSlash(text, role);
      if (a.type === 'send') return false;
      setInput('');
      if (a.type === 'card') openCard(a.card);
      else void newChat();
      return true;
    },
    [role, openCard, newChat],
  );
  const submit = useCallback(() => {
    if (!input.trim() || resuming) return;
    if (runSlash(input)) return;
    if (!llmReady) return;
    send(input);
    setInput('');
  }, [input, resuming, llmReady, send, runSlash]);

  const prefill = useCallback((text: string) => {
    setInput(text);
    requestAnimationFrame(() => {
      const el = composer.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(text.length, text.length);
    });
  }, []);

  // Coming from the welcome: start on the sample once, then drop the flag from the address.
  const started = useRef(false);
  useEffect(() => {
    if (!autoStart || started.current || !hasSample || !llmReady || initialEvents.length > 0) return;
    const t = window.setTimeout(() => {
      if (started.current) return;
      started.current = true;
      window.history.replaceState(null, '', `/?c=${chatId}`);
      send(startersFor(true)[0]!.text);
    }, 60);
    return () => window.clearTimeout(t);
  }, [autoStart, hasSample, llmReady, initialEvents.length, send, chatId]);

  const continueInNewChat = useCallback(async () => {
    if (!stale) return;
    const res = await fetch('/api/chats', { method: 'POST', headers: HEADERS, body: '{}' });
    const body = (await res.json().catch(() => null)) as { id?: string } | null;
    if (!res.ok || !body?.id) {
      toast.error('A new séance could not be started.');
      return;
    }
    sessionStorage.setItem(pendingKey(body.id), stale);
    announceChatsChanged();
    router.push(`/?c=${body.id}`);
  }, [stale, router]);
  // Arriving from a chat that could not continue: send the carried message once.
  const carried = useRef(false);
  useEffect(() => {
    if (carried.current || !llmReady || initialEvents.length > 0) return;
    const text = sessionStorage.getItem(pendingKey(chatId));
    if (!text) return;
    carried.current = true;
    sessionStorage.removeItem(pendingKey(chatId));
    send(text);
  }, [chatId, llmReady, initialEvents.length, send]);
  const actions = useMemo(() => ({ busy: resuming || !llmReady, readOnly: llmBlocked === 'READ_ONLY', send, prefill, setPointing, chatId, show: openCard, channelId: () => channel.current }), [resuming, llmReady, llmBlocked, send, prefill, setPointing, chatId, openCard]);
  const last = messages.at(-1);

  return (
    <DraftsProvider messages={messages}>
      <ChatActionsContext.Provider value={actions}>
        <MessageScrollerProvider autoScroll defaultScrollPosition="end">
          <section className="flex min-h-0 flex-1 flex-col" aria-label="Conversation">
            {messages.length === 0 && local.length === 0 && !resuming ? (
              <div className="scrollbar-thin flex min-h-0 flex-1 flex-col overflow-y-auto">
                <EmptyState starters={startersFor(hasSample)} onPick={(s) => (s.send && llmReady ? send(s.text) : prefill(s.text))} />
              </div>
            ) : (
              <MessageScroller className="relative min-h-0 flex-1">
                <MessageScrollerViewport className="scrollbar-thin h-full" aria-label="Messages">
                  <MessageScrollerContent aria-busy={busy} className="mx-auto w-full max-w-3xl gap-7 px-4 pt-8 pb-10 sm:px-6">
                    {messages.map((m) => (
                      <MessageScrollerItem key={m.id} messageId={m.id} scrollAnchor={m.role === 'user'}>
                        <MessageView message={m} progress={progress} live={busy && m === last} open={!busy && m === last} />
                      </MessageScrollerItem>
                    ))}
                    {local.map((m) => (
                      <MessageScrollerItem key={m.id} messageId={m.id}>
                        <MessageView message={m} progress={progress} live={false} />
                      </MessageScrollerItem>
                    ))}
                    {busy && last?.role === 'user' && (
                      <MessageScrollerItem messageId="pending">
                        <p className="flex items-center gap-2.5 pl-0 text-sm text-muted-foreground sm:pl-11" role="status">
                          <span className="relative flex size-2.5">
                            <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary/60 motion-reduce:animate-none" />
                            <span className="relative inline-flex size-2.5 rounded-full bg-primary" />
                          </span>
                          <span className="shimmer">Summoning an answer…</span>
                        </p>
                      </MessageScrollerItem>
                    )}
                    {stale && (
                      <MessageScrollerItem messageId="stale">
                        <div className="rounded-xl border border-candle/40 bg-candle/8 p-4 text-sm sm:ml-11" role="alert">
                          <p className="flex items-start gap-2">
                            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-candle" aria-hidden="true" />
                            This séance can&apos;t take new messages: its session ended, or the Studio was restarted since it began. Its cards stay here to read. Continue in a new séance and your message goes with it.
                          </p>
                          <div className="mt-3">
                            <Button size="sm" onClick={() => void continueInNewChat()} className="gap-1.5">
                              <MessageSquarePlus /> Continue in a new séance
                            </Button>
                          </div>
                        </div>
                      </MessageScrollerItem>
                    )}
                    {errorMessage && (
                      <MessageScrollerItem messageId="error">
                        <div className="rounded-xl border border-destructive/40 bg-destructive/8 p-4 text-sm sm:ml-11" role="alert">
                          <p className="flex items-start gap-2 text-destructive">
                            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                            {errorMessage}
                          </p>
                          {needsSettings(errorMessage) && (
                            <div className="mt-3">
                              <Button size="sm" variant="outline" render={<Link href="/settings" />} nativeButton={false} className="gap-1.5">
                                <Settings2 /> Open settings
                              </Button>
                            </div>
                          )}
                        </div>
                      </MessageScrollerItem>
                    )}
                  </MessageScrollerContent>
                </MessageScrollerViewport>
                <MessageScrollerButton className="surface absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full border shadow-lg" aria-label="Jump to the latest message" />
              </MessageScroller>
            )}
            <div className="relative px-4 pt-2 pb-4 sm:px-6">
              <div className="pointer-events-none absolute inset-x-0 -top-10 h-10 bg-gradient-to-t from-background to-transparent" aria-hidden="true" />
              <div className="mx-auto max-w-3xl">
                <ActionDock />
                <Composer
                  ref={composer}
                  value={input}
                  onChange={setInput}
                  onSend={submit}
                  onSlash={(t) => void runSlash(t)}
                  role={role}
                  onStop={() => void agent.cancel()}
                  busy={busy || resuming}
                  ready={llmReady && !resuming}
                  blocked={llmBlocked}
                  onAttach={uploadMode ? (f) => void attach(f) : undefined}
                  uploading={uploading}
                />
              </div>
            </div>
          </section>
        </MessageScrollerProvider>
      </ChatActionsContext.Provider>
    </DraftsProvider>
  );
}
