/**
 * show_connections: puts the platform sections (YouTube, TikTok, Instagram and Facebook) in front of the person, with
 * their Connect, Disconnect and live-switch controls. Read-only: the agent cannot connect, disconnect or switch anything.
 */
import '../lib/env.ts';
import { defineTool } from 'eve/tools';
import * as z from 'zod/v4';
import { showFromStudio } from '../lib/show.ts';
export default defineTool({
  description:
    'Show the connections card: which platforms are set up and which accounts are connected, with the buttons to connect, disconnect and switch to live posting. ' +
    'Use it when the user asks to connect, reconnect or disconnect an account (for example "connect TikTok"), or asks which accounts are connected. ' +
    'Only workspace owners can use those buttons, and only the person can press them: you cannot connect an account or change a setting. Pass `platform` when they named one.',
  inputSchema: z.object({ platform: z.enum(['youtube', 'tiktok', 'instagram', 'facebook', 'x']).optional() }).strict(),
  label: { start: () => 'Opening connections' },
  async execute({ platform }, ctx) {
    return showFromStudio(ctx, 'connections', { platform });
  },
});
