'use client';
import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport } from 'ai';
import { RotateCcw, Settings2, TriangleAlert, X } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import type { PoltergeistDataParts, PoltergeistUIMessage } from '@/lib/ui-types';
import { ChatActionsContext } from '../cards/ChatActions';
import { announceChatsChanged } from '../shell/events';
import { ActionDock } from './ActionDock';
import { Composer } from './Composer';
import { EmptyState, type Starter } from './EmptyState';
import { MessageView } from './MessageView';

type Progress = PoltergeistDataParts['toolProgress'];

interface StreamError {
  category?: string;
  message: string;
}
/** The server sends provider failures as JSON ({code, category, message}). Anything else is shown as plain text. */
export function parseStreamError(e: Error | undefined): StreamError | null {
  if (!e) return null;
  try {
    const j = JSON.parse(e.message) as { code?: string; category?: string; message?: string };
    if (j.code === 'LLM_ERROR' && j.message) return { category: j.category, message: j.message };
  } catch {
    // not JSON
  }
  return { message: e.message || 'Something went wrong.' };
}
const NEEDS_SETTINGS = new Set(['auth', 'quota', 'model_not_found', 'tool_calling_unsupported', 'unreachable']);

function startersFor(samplePath: string | null): Starter[] {
  return [
    samplePath
      ? { icon: 'clip', title: 'Try the sample video', text: `Find the best hook in ${samplePath} and render it as a captioned vertical clip.`, send: true }
      : { icon: 'clip', title: 'Cut clips from a video', text: 'Find the 3 punchiest 30-second hooks in /path/to/video.mp4 and render them with captions.' },
    { icon: 'clip', title: 'Your own video', text: 'Find the 3 punchiest 30-second hooks in /path/to/your/video.mp4 and render them for Shorts.' },
    { icon: 'seance', title: 'Hold a séance', text: 'Run a séance on what I published in the last 7 days. What worked, and what should I try next?', send: true },
    { icon: 'check', title: 'Check the studio', text: 'Check that everything this studio needs is installed and working.', send: true },
  ];
}

export function ChatApp({ chatId, initialMessages, llmReady, llmBlocked, samplePath, autoStart }: { chatId: string; initialMessages: PoltergeistUIMessage[]; llmReady: boolean; llmBlocked: string | null; samplePath: string | null; autoStart?: boolean }) {
  const [progress, setProgress] = useState<Record<string, Progress>>({});
  const [input, setInput] = useState('');
  const composer = useRef<HTMLTextAreaElement>(null);
  const transport = useMemo(
    () =>
      new DefaultChatTransport<PoltergeistUIMessage>({
        api: '/api/chat',
        headers: { 'x-poltergeist': '1' },
        // Only the newest message goes up. The server keeps the history, so the browser cannot rewrite earlier turns.
        prepareSendMessagesRequest: ({ id, messages, trigger }) => ({ body: { id, message: messages.at(-1), trigger } }),
      }),
    [],
  );
  const { messages, sendMessage, status, stop, error, regenerate, clearError } = useChat<PoltergeistUIMessage>({
    id: chatId,
    messages: initialMessages,
    transport,
    onData: (part) => {
      if (part.type === 'data-toolProgress' && part.id) setProgress((p) => ({ ...p, [part.id!]: part.data }));
    },
    onFinish: () => announceChatsChanged(), // the title may have been set
  });
  const busy = status === 'submitted' || status === 'streaming';
  const streamError = parseStreamError(error);
  // A reload (or a dropped connection) can leave the last question without an answer. Say so and offer to ask again.
  const unanswered = !busy && !streamError && messages.at(-1)?.role === 'user' && llmReady;

  const send = useCallback(
    (text: string) => {
      const t = text.trim();
      if (!t || busy || !llmReady) return;
      void sendMessage({ text: t });
      if (messages.length === 0) window.setTimeout(announceChatsChanged, 400);
    },
    [busy, llmReady, sendMessage, messages.length],
  );
  const submit = useCallback(() => {
    if (!input.trim() || busy || !llmReady) return;
    send(input);
    setInput('');
  }, [input, busy, llmReady, send]);
  const prefill = useCallback((text: string) => {
    setInput(text);
    requestAnimationFrame(() => {
      const el = composer.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(text.length, text.length);
    });
  }, []);
  // Coming from the welcome: start on the sample at once, exactly once, then drop the flag from the address.
  // Deferred a tick so React's development double mount cancels the first attempt instead of interrupting a sent request.
  const started = useRef(false);
  useEffect(() => {
    if (!autoStart || started.current || !samplePath || !llmReady || initialMessages.length > 0) return;
    const t = window.setTimeout(() => {
      if (started.current) return;
      started.current = true;
      window.history.replaceState(null, '', `/?c=${chatId}`);
      send(startersFor(samplePath)[0]!.text);
    }, 60);
    return () => window.clearTimeout(t);
  }, [autoStart, samplePath, llmReady, initialMessages.length, send, chatId]);
  const actions = useMemo(() => ({ busy: busy || !llmReady, send, prefill }), [busy, llmReady, send, prefill]);
  const last = messages.at(-1);

  return (
    <DraftsProvider messages={messages}>
      <ChatActionsContext.Provider value={actions}>
        <MessageScrollerProvider autoScroll defaultScrollPosition="end">
          <section className="flex min-h-0 flex-1 flex-col" aria-label="Conversation">
            {messages.length === 0 ? (
              <div className="scrollbar-thin flex min-h-0 flex-1 flex-col overflow-y-auto">
                <EmptyState starters={startersFor(samplePath)} onPick={(s) => (s.send && llmReady ? send(s.text) : prefill(s.text))} />
              </div>
            ) : (
              <MessageScroller className="relative min-h-0 flex-1">
                <MessageScrollerViewport className="scrollbar-thin h-full" aria-label="Messages">
                  <MessageScrollerContent aria-busy={busy} className="mx-auto w-full max-w-3xl gap-7 px-4 pt-8 pb-10 sm:px-6">
                    {messages.map((m) => (
                      <MessageScrollerItem key={m.id} messageId={m.id} scrollAnchor={m.role === 'user'}>
                        <MessageView message={m} progress={progress} live={busy && m === last} />
                      </MessageScrollerItem>
                    ))}
                    {status === 'submitted' && (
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
                    {unanswered && (
                      <MessageScrollerItem messageId="unanswered">
                        <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-card/60 px-4 py-3 text-sm text-muted-foreground sm:ml-11" role="status">
                          That message has no answer yet.
                          <Button size="sm" variant="secondary" onClick={() => void regenerate()} className="gap-1.5"><RotateCcw /> Ask again</Button>
                        </div>
                      </MessageScrollerItem>
                    )}
                    {streamError && (
                      <MessageScrollerItem messageId="error">
                        <div className="rounded-xl border border-destructive/40 bg-destructive/8 p-4 text-sm sm:ml-11" role="alert">
                          <p className="flex items-start gap-2 text-destructive"><TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />{streamError.message}</p>
                          <div className="mt-3 flex flex-wrap gap-2">
                            <Button size="sm" variant="destructive" onClick={() => { clearError(); void regenerate(); }} className="gap-1.5"><RotateCcw /> Retry</Button>
                            {streamError.category && NEEDS_SETTINGS.has(streamError.category) && (
                              <Button size="sm" variant="outline" render={<Link href="/settings" />} nativeButton={false} className="gap-1.5"><Settings2 /> Open settings</Button>
                            )}
                            <Button size="sm" variant="ghost" onClick={clearError} className="gap-1.5"><X /> Dismiss</Button>
                          </div>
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
                <Composer ref={composer} value={input} onChange={setInput} onSend={submit} onStop={() => void stop()} busy={busy} ready={llmReady} blocked={llmBlocked} />
              </div>
            </div>
          </section>
        </MessageScrollerProvider>
      </ChatActionsContext.Provider>
    </DraftsProvider>
  );
}
