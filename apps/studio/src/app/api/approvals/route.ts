import { approvalInput, approveDraft } from '@/lib/drafts-api';
import { approvalLimiter, reply } from '@/lib/draft-routes';
import { jsonError, route } from '@/lib/security/http';
import { callerFor } from '@/lib/hosted/mcp';
import { outputDir } from '@/lib/paths';

/** The user's click on Approve. Nothing else in the app can produce an approval. */
export function POST(req: Request) {
  return route(req, async ({ body, viewer }) => {
    const wait = approvalLimiter.check('approve');
    if (wait) return jsonError(429, 'RATE_LIMITED', `Too many approvals. Try again in ${wait} s.`);
    const p = approvalInput.safeParse(body);
    if (!p.success) return jsonError(400, 'INVALID_INPUT', 'The approval request is not valid.');
    const c = callerFor(viewer);
    return reply(await approveDraft(c, process.env.POLTERGEIST_APPROVAL_KEY, p.data, outputDir(), viewer.id), 'draft');
  });
}
