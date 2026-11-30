/**
 * prepare_invitation: fills in the workspace invite form for the person, in a card. It sends nothing. Only the person's
 * click on "Send invite" sends an invitation, and only an owner of a team workspace can.
 */
import '../lib/env.ts';
import { defineTool } from 'eve/tools';
import * as z from 'zod/v4';
import { showFromStudio } from '../lib/show.ts';
export default defineTool({
  description:
    'Show the invite form with the email and role filled in, as a card. Use it when the user wants to invite someone to this workspace ("invite sam@example.com as an editor"). ' +
    'It sends nothing: the person presses Send invite themselves, and only a workspace owner can. Never say an invitation was sent. Roles: viewer reads, editor also chats and edits, publisher also approves and schedules, owner also manages the workspace.',
  inputSchema: z.object({ email: z.string().max(254).optional(), role: z.enum(['viewer', 'editor', 'publisher', 'owner']).optional() }).strict(),
  label: { start: () => 'Preparing an invitation' },
  async execute({ email, role }, ctx) {
    return showFromStudio(ctx, 'invite', { email, role });
  },
});
