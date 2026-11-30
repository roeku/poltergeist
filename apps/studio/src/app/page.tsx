import { existsSync } from 'node:fs';
import { headers } from 'next/headers';
import { join } from 'node:path';
import { redirect } from 'next/navigation';
import { ChannelBar } from '@/components/chat/ChannelBar';
import { ChatApp } from '@/components/chat/ChatApp';
import { repoRoot } from '@/lib/paths';
import { llmViewOrNull } from '@/lib/services';
import { getViewer } from '@/lib/viewer';
import { roleAtLeast } from '@/lib/workspaces';
import { showFromParams } from '@/lib/show-cards';
import { createChat, getChat, isChatId, listChats } from '@/lib/store/pg-chats';
import { uploadMode } from '@/lib/uploads';

// Reads the database and environment on every request. Never prerendered.
export const dynamic = 'force-dynamic';

type Search = Record<string, string | string[] | undefined> & { c?: string; try?: string; code?: string; state?: string; error?: string };

export default async function Home({ searchParams }: { searchParams: Promise<Search> }) {
  const q = await searchParams;
  // Google's Desktop-app sign-in returns to the bare origin (local development). Hand it to the callback route,
  // which checks it. Only these three fields are passed on; nothing is read or stored here.
  if (typeof q.state === 'string' && (typeof q.code === 'string' || typeof q.error === 'string')) {
    const fwd = new URLSearchParams({ state: q.state, ...(q.code ? { code: q.code } : {}), ...(q.error ? { error: q.error } : {}) });
    redirect(`/auth/callback/youtube?${fwd}`);
  }
  const viewer = await getViewer(await headers());
  // Signed-out visitors get the public home page, which says what Poltergeist is (Google, TikTok and Meta reviews).
  if (!viewer) redirect('/home');
  const view = await llmViewOrNull(viewer);
  const chats = await listChats(viewer.workspace.id, 2);
  // First visit with nothing set up: the welcome walks through it. Once a model works this never triggers again.
  if (!view?.ready && !q.c && chats.length === 0) redirect('/welcome');
  const wanted = q.c && isChatId(q.c) ? await getChat(viewer.workspace.id, q.c) : null;
  // Viewers read séances; they never start one or talk to the agent (Req 28.2).
  const readOnly = !roleAtLeast(viewer.workspace.role, 'editor');
  const chatId = wanted?.id ?? chats[0]?.id ?? (readOnly ? null : await createChat(viewer.workspace.id, viewer.id));
  if (!chatId) {
    return (
      <p className="m-auto max-w-md p-8 text-center text-sm text-muted-foreground" role="status">
        No séances in {viewer.workspace.name} yet. You have the viewer role here, so you can read them once someone starts one.
      </p>
    );
  }
  const chat = wanted ?? (await getChat(viewer.workspace.id, chatId));
  const session = chat?.session as { sessionId: string; streamIndex: number } | null;
  return (
    <>
    <ChannelBar key={`bar-${chatId}`} chatId={chatId} channelId={chat?.channelId ?? null} canEdit={!readOnly} />
    <ChatApp
      key={chatId}
      chatId={chatId}
      initialEvents={chat?.events ?? []}
      initialSession={!readOnly && session && typeof session.sessionId === 'string' ? session : null}
      llmReady={!readOnly && (view?.ready ?? false)}
      llmBlocked={readOnly ? 'READ_ONLY' : (view?.blockedReason ?? 'LLM_NOT_CONFIGURED')}
      hasSample={existsSync(join(repoRoot(), 'fixtures', 'sample.mp4'))}
      autoStart={q.try === 'sample'}
      uploadMode={uploadMode()}
      userId={viewer.workspace.id}
      channelId={chat?.channelId ?? null}
      role={viewer.workspace.role}
      show={showFromParams(q)}
    />
    </>
  );
}
