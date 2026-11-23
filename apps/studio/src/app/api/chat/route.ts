import { handleChat } from '@/lib/chat/handle';
import { chatDeps } from '@/lib/services';

// Streams for as long as a turn takes. Route handlers are dynamic by default for POST.
export async function POST(req: Request) {
  return handleChat(req, chatDeps());
}
