/**
 * The workspace's formats as skills (Req 28.8). Each format is a skill named `format_<slug>`; the model loads one with
 * `eve__skill` when the user names the format or the channel uses it. Read from the Studio for the turn's workspace.
 */
import { defineDynamic, defineSkill } from 'eve/skills';
import { skillContent, skillName, workspaceFormats } from '../lib/formats.ts';
import { currentChannel, currentUser, currentWorkspace } from '../lib/user.ts';

export default defineDynamic(async (ctx) => {
  const scope = { workspace: currentWorkspace(ctx), user: currentUser(ctx) };
  const channel = currentChannel(ctx);
  const formats = await ctx.memo(`formats:${scope.workspace}:${channel ?? ''}`, () => workspaceFormats(scope, channel)).catch(() => []);
  if (!formats.length) return null;
  return Object.fromEntries(
    formats.map((f) => [
      skillName(f.slug),
      defineSkill({
        description: `Use when the user asks for the "${f.name}" format${f.usedByChannel ? ', or when making videos for this channel (it uses this format)' : ''}.`,
        content: skillContent(f),
      }),
    ]),
  );
});
