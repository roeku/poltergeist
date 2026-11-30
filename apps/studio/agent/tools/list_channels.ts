/**
 * list_channels: shows this workspace's channels as a card. The person can use one in this séance, and owners can create
 * a channel from the card. Read-only: the agent cannot move the séance or create anything.
 */
import '../lib/env.ts';
import { defineTool } from 'eve/tools';
import * as z from 'zod/v4';
import { showFromStudio } from '../lib/show.ts';
export default defineTool({
  description:
    'Show the workspace\'s channels as a card, with a "Use in this séance" button on each and, for owners, a form to create a channel. Use it when the user asks which channels exist, wants to switch this séance to another channel, or wants to make a new one. ' +
    'The person presses the buttons; you cannot move the séance to a channel or create one.',
  inputSchema: z.object({}).strict(),
  label: { start: () => 'Listing channels' },
  async execute(_input, ctx) {
    return showFromStudio(ctx, 'channels');
  },
});
