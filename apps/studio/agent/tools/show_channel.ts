/**
 * show_channel: puts a channel (style guide, banned words, purpose, shapes, linked accounts, brand kit) in front of the
 * person as an editable card. By default it is the séance's channel; a channel of this workspace can be named.
 * Read-only: owners edit on the card with the Studio's own routes; the agent cannot change a channel.
 */
import '../lib/env.ts';
import { defineTool } from 'eve/tools';
import * as z from 'zod/v4';
import { showFromStudio } from '../lib/show.ts';
export default defineTool({
  description:
    "Show a channel as a card: its style guide, banned words, purpose, output shapes, linked accounts and brand kit. By default it is this séance's channel; pass `channel` (its id or name) to show another channel of this workspace. " +
    'Use it when the user wants to see or edit a channel, its style guide, banned words or brand kit. Only workspace owners can edit on the card, and only the person can press its buttons: you cannot change a channel or say you did. ' +
    'To change what you write, you still read the style guide with `get_channel`.',
  inputSchema: z.object({ channel: z.string().max(60).optional().describe('A channel id or name in this workspace') }).strict(),
  label: { start: () => 'Opening the channel' },
  async execute({ channel }, ctx) {
    return showFromStudio(ctx, 'channel', { channel });
  },
});
