import { requireViewer } from '@/lib/security/http';
import { handleChat } from '@/lib/chat/handle';
import { chatDeps } from '@/lib/services';

// Streams for as long as a turn takes. Route handlers are dynamic by default for POST.
export async function POST(req: Request) {
  const viewer = await requireViewer(req);
  if (viewer instanceof Response) return viewer;
  return handleChat(req, chatDeps(viewer));
}
