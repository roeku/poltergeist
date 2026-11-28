/**
 * check_caption (Req 27.4, design 14.11): the deterministic caption checks, plus an optional style review on the
 * user's own model. The draft gate in agent/lib/allowed.ts runs the same deterministic checks on create and update,
 * so a draft with errors is refused even if this tool was skipped.
 */
import '../lib/env.ts';
import { defineTool } from 'eve/tools';
import * as z from 'zod/v4';
import { checkCaption } from '../../src/lib/captions/check.ts';
import { judgeCaption, type JudgeResult } from '../../src/lib/captions/judge.ts';
import { modelFor } from '../lib/model.ts';
import { channelInfo } from '../lib/channel.ts';
import { currentChannel, currentUser, currentWorkspace } from '../lib/user.ts';
export default defineTool({
  description:
    'Check a post before you save it as a draft: length limits, hashtag count, banned words, links, and claims of measured retention. ' +
    'For YouTube pass the title and the description as caption; for X, TikTok, Instagram and Facebook pass the post text as caption. Fix every error and check again. ' +
    'Set judge to true once, on the version you intend to save, for a short style review on the user\'s model.',
  inputSchema: z.object({
    platform: z.enum(['youtube', 'x', 'tiktok', 'instagram', 'facebook']),
    caption: z.string().max(10_000),
    title: z.string().max(500).optional(),
    hashtags: z.array(z.string().max(101)).max(30).default([]),
    judge: z.boolean().default(false),
  }),
  label: { start: ({ platform }) => `Checking the ${platform === 'x' ? 'X post' : 'YouTube copy'}` },
  async execute({ platform, caption, title, hashtags, judge }, ctx) {
    const channel = await channelInfo({ workspace: currentWorkspace(ctx), user: currentUser(ctx) }, currentChannel(ctx));
    const result = checkCaption(platform, { caption, title, hashtags }, channel?.bannedWords ?? []);
    let review: JudgeResult = { judged: false, reason: judge ? 'Skipped because the rule checks found errors.' : 'Not requested.' };
    if (judge && result.ok) {
      try {
        const { model } = await modelFor(currentUser(ctx));
        review = await judgeCaption(model, platform, { caption, title, hashtags }, ctx.abortSignal);
      } catch (e) {
        if (ctx.abortSignal.aborted) throw e;
        review = { judged: false, reason: 'Your model was not available for the style review.' };
      }
    }
    return { ...result, review };
  },
});
