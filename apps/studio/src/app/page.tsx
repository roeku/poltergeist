import { pageViewer } from '@/lib/page-viewer';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { redirect } from 'next/navigation';
import { ChatApp } from '@/components/chat/ChatApp';
import { chatExists, createChat, isValidChatId, latestChatId, listChats, loadMessages } from '@/lib/store/chats';
import { studioDb } from '@/lib/store/db';
import { repoRoot } from '@/lib/paths';
import { llmViewOrNull, services } from '@/lib/services';

// Reads the database and environment on every request. Never prerendered.
export const dynamic = 'force-dynamic';

type Search = { c?: string; try?: string; code?: string; state?: string; error?: string };

export default async function Home({ searchParams }: { searchParams: Promise<Search> }) {
  const viewer = await pageViewer();
  const q = await searchParams;
  const { c, try: tryIt } = q;
  // Google's Desktop-app sign-in returns to the bare origin (http://127.0.0.1:<port>). Hand it to the callback route,
  // which checks it. Only these three fields are passed on; nothing is read or stored here.
  if (typeof q.state === 'string' && (typeof q.code === 'string' || typeof q.error === 'string')) {
    const fwd = new URLSearchParams({ state: q.state, ...(q.code ? { code: q.code } : {}), ...(q.error ? { error: q.error } : {}) });
    redirect(`/auth/callback/youtube?${fwd}`);
  }
  services(); // starts the MCP servers if instrumentation has not
  const db = studioDb();
  const view = await llmViewOrNull(viewer);
  // First visit with nothing set up: the welcome walks through it. Once a model works this never triggers again.
  if (!view?.ready && !c && listChats(db, 2).every((x) => loadMessages(db, x.id).length === 0)) redirect('/welcome');
  const chatId = (c && isValidChatId(c) && chatExists(db, c) ? c : undefined) ?? latestChatId(db) ?? createChat(db);
  const sample = join(repoRoot(), 'fixtures', 'sample.mp4');
  return (
    <ChatApp
      key={chatId}
      chatId={chatId}
      initialMessages={loadMessages(db, chatId)}
      llmReady={view?.ready ?? false}
      llmBlocked={view?.blockedReason ?? 'LLM_NOT_CONFIGURED'}
      samplePath={existsSync(sample) ? sample : null}
      autoStart={tryIt === 'sample'}
    />
  );
}
