/**
 * show_schedule: puts what goes out when in front of the person as a card, with the last 7 days of results.
 * Read-only. The person changes a time or cancels a post on the card (publisher role); this tool and the agent cannot.
 */
import '../lib/env.ts';
import { defineTool } from 'eve/tools';
import * as z from 'zod/v4';
import { showFromStudio } from '../lib/show.ts';
export default defineTool({
  description:
    'Show what is scheduled to go out and what went out in the last 7 days, as a card with a channel filter. Use it when the user asks what is scheduled, when something posts, or what happened to a scheduled post. ' +
    'You cannot schedule, move or cancel a post: the person does that on the card (publisher role). Say how many are scheduled, and mention any that failed, rather than repeating the list.',
  inputSchema: z.object({}).strict(),
  label: { start: () => 'Opening the schedule' },
  async execute(_input, ctx) {
    return showFromStudio(ctx, 'schedule');
  },
});
