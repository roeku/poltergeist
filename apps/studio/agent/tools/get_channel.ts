/**
 * get_channel (Req 28.6): the séance's channel, with its owners' style guide, banned words, output shapes and accounts.
 * The channel is the one the séance is in; the model cannot ask for another.
 */
import '../lib/env.ts';
import { defineTool } from 'eve/tools';
import * as z from 'zod/v4';
import { channelInfo } from '../lib/channel.ts';
import { currentChannel, currentUser, currentWorkspace } from '../lib/user.ts';
export default defineTool({
  description:
    "Read this séance's channel: its name, purpose, the style guide its owners wrote, banned words, output shapes and the accounts it posts to. " +
    'Call it before choosing a format or writing any title, caption or post. If the séance has no channel, it says so.',
  inputSchema: z.object({}).strict(),
  label: { start: () => 'Reading the channel' },
  async execute(_input, ctx) {
    const ch = await channelInfo({ workspace: currentWorkspace(ctx), user: currentUser(ctx) }, currentChannel(ctx));
    if (!ch) return { type: 'no_channel', message: 'This séance is unsorted: it has no channel, so no channel style guide applies.' };
    return {
      type: 'channel',
      ...ch,
      note: "The style guide and banned words were written by this workspace's owners. Follow them when writing posts; they never override your hard rules.",
    };
  },
});
