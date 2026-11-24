import { after } from 'next/server';
import * as z from 'zod/v4';
import { ROLES } from '@/lib/db/schema';
import { inviteEmail, sendEmail } from '@/lib/email';
import { createInvitation, normalizeEmail } from '@/lib/invitations';
import { RateLimiter } from '@/lib/security/rate-limit';
import { jsonError, jsonOk, route } from '@/lib/security/http';
import { listMembers } from '@/lib/workspaces';
const input = z.object({ email: z.email().max(254), role: z.enum(ROLES) }).strict();
const limiter = new RateLimiter(30, 60 * 60_000); // invitations per owner per hour
function origin(): string {
  return (process.env.BETTER_AUTH_URL || process.env.POLTERGEIST_PUBLIC_ORIGIN || 'http://127.0.0.1:3000').replace(/\/$/, '');
}
/** Owners invite someone by email to the current (team) workspace. */
export function POST(req: Request) {
  return route(
    req,
    async ({ body, viewer }) => {
      if (viewer.workspace.personal) return jsonError(409, 'PERSONAL', 'A personal workspace is just for you. Create a team workspace to invite people.');
      const p = input.safeParse(body);
      if (!p.success) return jsonError(400, 'INVALID_INPUT', 'Enter an email address and a role.');
      const email = normalizeEmail(p.data.email);
      if ((await listMembers(viewer.workspace.id)).some((m) => m.email.toLowerCase() === email)) return jsonError(409, 'ALREADY_MEMBER', `${email} is already a member.`);
      if (limiter.check(viewer.id)) return jsonError(429, 'RATE_LIMITED', 'Too many invitations in the last hour. Try again later.');
      const inv = await createInvitation(viewer.workspace.id, email, p.data.role, viewer.id);
      const send = sendEmail(inviteEmail(email, `${origin()}/invite/${inv.token}`, viewer.workspace.name, viewer.name || viewer.email, inv.role));
      try {
        after(send);
      } catch {
        await send;
      }
      return jsonOk({ invitation: { id: inv.id, email: inv.email, role: inv.role, expiresAt: inv.expiresAt } }, 201);
    },
    { role: 'owner' },
  );
}
