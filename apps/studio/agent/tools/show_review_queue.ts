/**
 * show_review_queue: puts the drafts that wait for approval in front of the person, oldest first, as draft cards.
 * Read-only. The person approves on each card; this tool and the agent cannot.
 */
import '../lib/env.ts';
import { defineTool } from 'eve/tools';
import * as z from 'zod/v4';
import { showFromStudio } from '../lib/show.ts';
export default defineTool({
  description:
    'Show the drafts waiting for approval in this workspace (oldest first) as cards. Use it when the user asks what is waiting, what needs approving, or for the review queue. ' +
    'The person approves each draft themselves on its card; you cannot. Do not repeat the list in text: say how many are waiting and who can approve.',
  inputSchema: z.object({}).strict(),
  label: { start: () => 'Opening the review queue' },
  async execute(_input, ctx) {
    return showFromStudio(ctx, 'review');
  },
});
