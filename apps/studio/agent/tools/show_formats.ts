/**
 * show_formats: lists the workspace's formats and whether each is on for the séance's channel, as a card. Owners switch a
 * format on or off per channel on the card; "Use this format" sends a message. Read-only: the agent changes nothing.
 */
import '../lib/env.ts';
import { defineTool } from 'eve/tools';
import * as z from 'zod/v4';
import { showFromStudio } from '../lib/show.ts';
export default defineTool({
  description:
    "Show the workspace's formats (kinds of video such as podcast over gameplay) as a card, with whether each is on for this séance's channel. Use it when the user asks what formats exist or which are on for a channel. " +
    'Pass `channel` (id or name) to show another channel. Only owners can switch a format on or off, and only the person presses the buttons: you cannot. To follow a format yourself, load its skill (`format_<name>`) with `eve__skill`.',
  inputSchema: z.object({ channel: z.string().max(60).optional().describe('A channel id or name in this workspace') }).strict(),
  label: { start: () => 'Opening formats' },
  async execute({ channel }, ctx) {
    return showFromStudio(ctx, 'formats', { channel });
  },
});
