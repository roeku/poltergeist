'use client';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { PoltergeistDataParts, PoltergeistUIMessage } from '@/lib/ui-types';
import { DRAFTS_CHANGED } from '@/components/shell/events';
import { api } from './api';

export type Draft = PoltergeistDataParts['draftCard'];
export type Post = PoltergeistDataParts['postCard'];
interface Live {
  draft: Draft;
  post?: Post;
}
interface DraftsValue {
  /** The newest known version of each draft in this chat, in the order they first appeared. */
  drafts: Draft[];
  get: (id: string) => Draft | undefined;
  post: (id: string) => Post | undefined;
  /** Record what a route returned, so every view of this draft updates at once. */
  update: (d: Draft) => void;
  setPost: (p: Post) => void;
  refresh: (id: string) => Promise<void>;
}
const Ctx = createContext<DraftsValue | null>(null);
const POLL_MS = 4000;

/** Drafts as the chat's cards last showed them, newest card per draft winning. */
function fromMessages(messages: PoltergeistUIMessage[]): { byId: Map<string, Draft>; posts: Map<string, Post> } {
  const byId = new Map<string, Draft>();
  const posts = new Map<string, Post>();
  for (const m of messages) {
    for (const p of m.parts) {
      if (p.type === 'data-draftCard') byId.set(p.data.draftId, p.data);
      if (p.type === 'data-postCard') posts.set(p.data.draftId, p.data);
    }
  }
  return { byId, posts };
}

/**
 * Live draft state for one chat. A draft can change outside the card that shows it (the agent edits it, another tab approves it),
 * so drafts that are not yet published are polled. A newer revision from the chat (the agent edited the text) wins over what we
 * polled earlier; otherwise the polled state wins, because the chat's card is a snapshot.
 */
export function DraftsProvider({ messages, children }: { messages: PoltergeistUIMessage[]; children: React.ReactNode }) {
  const seen = useMemo(() => fromMessages(messages), [messages]);
  const [live, setLive] = useState<Map<string, Live>>(() => new Map());
  const pick = useCallback(
    (id: string): Draft | undefined => {
      const a = seen.byId.get(id);
      const b = live.get(id)?.draft;
      if (!a) return b;
      if (!b) return a;
      return a.rev > b.rev ? a : b;
    },
    [seen, live],
  );
  const drafts = useMemo(() => [...seen.byId.keys()].map((id) => pick(id)!).filter(Boolean), [seen, pick]);
  // The "waiting" chip counts drafts outside this store, so tell it when a draft changes state (not on every poll).
  const lastState = useRef(new Map<string, string>());
  const update = useCallback((d: Draft) => {
    const before = lastState.current.get(d.draftId);
    lastState.current.set(d.draftId, d.state);
    if (before !== undefined && before !== d.state && typeof window !== 'undefined') window.dispatchEvent(new Event(DRAFTS_CHANGED));
    setLive((m) => new Map(m).set(d.draftId, { ...m.get(d.draftId), draft: d }));
  }, []);
  const setPost = useCallback(
    (p: Post) => setLive((m) => {
      const cur = m.get(p.draftId);
      return cur ? new Map(m).set(p.draftId, { ...cur, post: p }) : m;
    }),
    [],
  );
  const refresh = useCallback(async (id: string) => {
    try {
      const r = await api<{ draft: Draft }>(`/api/drafts/${id}`);
      update(r.draft);
    } catch {
      // keep what we have; the next poll tries again
    }
  }, [update]);

  const open = drafts.filter((d) => d.state !== 'PUBLISHED').map((d) => d.draftId).join(',');
  const refreshRef = useRef(refresh);
  useEffect(() => {
    refreshRef.current = refresh;
  }, [refresh]);
  useEffect(() => {
    if (!open) return;
    const ids = open.split(',');
    const tick = () => {
      if (!document.hidden) for (const id of ids) void refreshRef.current(id);
    };
    const t = setInterval(tick, POLL_MS);
    return () => clearInterval(t);
  }, [open]);

  const value = useMemo<DraftsValue>(
    () => ({ drafts, get: pick, post: (id) => live.get(id)?.post ?? seen.posts.get(id), update, setPost, refresh }),
    [drafts, pick, live, seen, update, setPost, refresh],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useDrafts(): DraftsValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useDrafts needs a DraftsProvider');
  return v;
}
