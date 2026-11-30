/**
 * Email notifications (item 13). A Vercel Cron run every 10 minutes looks at each workspace and mails its members:
 * - draft_waiting: drafts still waiting for approval several hours after they were made (default 6, set with
 *   POLTERGEIST_NOTIFY_DRAFT_AFTER_HOURS), to members who can approve (publisher, owner). A draft someone is working on
 *   in a séance is approved or edited long before that, so the person at the keyboard gets no mail about it.
 * - schedule_failed: a scheduled post that failed, to whoever scheduled it and the owners.
 * - account_reconnect: a connected account that needs signing in again, to the owners.
 * Each draft, failure and broken account is mailed once (notification_sent). An account that is fixed and breaks again
 * is mailed again. Each user can turn any kind off in Settings (notification_optout).
 * Mails hold only names, counts and links to the Studio: never a token, and the caption only as a short preview.
 */
import { and, eq, inArray } from 'drizzle-orm';
import { getDb } from './db/client.ts';
import { NOTIFY_KINDS, notificationOptout, notificationSent, scheduledPost, workspace, workspaceMember, user, type NotifyKind, type Role } from './db/schema.ts';
import { sendEmail, type Email } from './email.ts';
import type { Caller } from './hosted/mcp.ts';

type Call = Pick<Caller, 'call'>;

export async function optOuts(userId: string): Promise<Set<NotifyKind>> {
  const db = await getDb();
  const rows = await db.select({ kind: notificationOptout.kind }).from(notificationOptout).where(eq(notificationOptout.userId, userId));
  return new Set(rows.map((r) => r.kind));
}

export async function setNotify(userId: string, kind: NotifyKind, enabled: boolean): Promise<void> {
  const db = await getDb();
  if (enabled) await db.delete(notificationOptout).where(and(eq(notificationOptout.userId, userId), eq(notificationOptout.kind, kind)));
  else await db.insert(notificationOptout).values({ userId, kind }).onConflictDoNothing();
}

export async function notifyPrefs(userId: string): Promise<Record<NotifyKind, boolean>> {
  const off = await optOuts(userId);
  return Object.fromEntries(NOTIFY_KINDS.map((k) => [k, !off.has(k)])) as Record<NotifyKind, boolean>;
}

interface Member {
  userId: string;
  email: string;
  name: string;
  role: Role;
}

async function membersOf(workspaceId: string): Promise<Member[]> {
  const db = await getDb();
  return db
    .select({ userId: user.id, email: user.email, name: user.name, role: workspaceMember.role })
    .from(workspaceMember)
    .innerJoin(user, eq(user.id, workspaceMember.userId))
    .where(and(eq(workspaceMember.workspaceId, workspaceId), eq(user.emailVerified, true)));
}

async function recipients(members: Member[], kind: NotifyKind, pick: (m: Member) => boolean): Promise<Member[]> {
  if (!members.length) return [];
  const db = await getDb();
  const off = await db.select({ userId: notificationOptout.userId }).from(notificationOptout).where(and(eq(notificationOptout.kind, kind), inArray(notificationOptout.userId, members.map((m) => m.userId))));
  const blocked = new Set(off.map((o) => o.userId));
  return members.filter((m) => pick(m) && !blocked.has(m.userId));
}

/** Records refs as announced and returns only the ones that were new. Safe when two runs overlap. */
async function claim(workspaceId: string, kind: NotifyKind, refs: string[], now: Date): Promise<string[]> {
  if (!refs.length) return [];
  const db = await getDb();
  const rows = await db.insert(notificationSent).values(refs.map((ref) => ({ workspaceId, kind, ref, sentAt: now }))).onConflictDoNothing().returning({ ref: notificationSent.ref });
  return rows.map((r) => r.ref);
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const preview = (s: string) => (s.length > 80 ? `${s.slice(0, 77)}…` : s).replace(/\s+/g, ' ');
const canApprove = (m: Member) => m.role === 'publisher' || m.role === 'owner';
/** How long a draft waits before it is worth a mail. */
export function draftWaitMs(env: NodeJS.ProcessEnv = process.env): number {
  const h = Number(env.POLTERGEIST_NOTIFY_DRAFT_AFTER_HOURS);
  return (Number.isFinite(h) && h >= 0 ? h : 6) * 3600_000;
}

export interface NotifySummary {
  workspaces: number;
  emails: number;
}

interface Deps {
  callerFor: (workspaceId: string) => Call;
  send?: (e: Email) => Promise<void>;
  now?: Date;
  studio?: string;
}

export async function runNotifications(deps: Deps): Promise<NotifySummary> {
  const db = await getDb();
  const now = deps.now ?? new Date();
  const send = deps.send ?? sendEmail;
  const studio = (deps.studio ?? process.env.POLTERGEIST_PUBLIC_ORIGIN?.trim()) || 'https://poltergeist.mainichi.digital';
  const spaces = await db.select({ id: workspace.id, name: workspace.name }).from(workspace);
  let emails = 0;
  const mail = async (to: Member[], subject: string, text: string) => {
    for (const m of to) {
      await send({ to: m.email, subject, text: `${text}\n\nYou can turn these mails off in Settings: ${studio}/settings` });
      emails++;
    }
  };
  for (const ws of spaces) {
    const members = await membersOf(ws.id);
    if (!members.length) continue;
    const call = deps.callerFor(ws.id);

    // Drafts waiting for approval.
    const listed = await call.call('social', 'list_drafts', { state: 'PENDING_APPROVAL', limit: 100 });
    if (listed.ok) {
      const waitMs = draftWaitMs();
      // Only drafts that have waited long enough; younger ones are left unclaimed so a later run can mail them.
      const drafts = (Array.isArray(listed.data.drafts) ? listed.data.drafts : [])
        .filter(isObj)
        .filter((d) => typeof d.id === 'string')
        .filter((d) => {
          const made = Date.parse(String(d.created_at ?? ''));
          return Number.isFinite(made) && now.getTime() - made >= waitMs;
        });
      const fresh = new Set(await claim(ws.id, 'draft_waiting', drafts.map((d) => String(d.id)), now));
      const news = drafts.filter((d) => fresh.has(String(d.id)));
      if (news.length) {
        const lines = news.map((d) => `- ${String(d.platform)}: ${preview(String(d.title ?? d.caption ?? ''))}`);
        await mail(await recipients(members, 'draft_waiting', canApprove), `Poltergeist: ${news.length} draft${news.length === 1 ? '' : 's'} waiting for approval in ${ws.name}`, [`${news.length === 1 ? 'A draft has been waiting' : `${news.length} drafts have been waiting`} for approval in ${ws.name} for a while. Nothing is posted until someone approves it.`, '', ...lines, '', `Review them: ${studio}/?show=review`].join('\n'));
      }
    }

    // Scheduled posts that failed.
    const failed = await db.select().from(scheduledPost).where(and(eq(scheduledPost.workspaceId, ws.id), eq(scheduledPost.state, 'failed')));
    const freshFailed = new Set(await claim(ws.id, 'schedule_failed', failed.map((f) => f.id), now));
    for (const f of failed.filter((x) => freshFailed.has(x.id))) {
      const to = await recipients(members, 'schedule_failed', (m) => m.role === 'owner' || m.userId === f.createdBy);
      await mail(to, `Poltergeist: a scheduled ${f.platform} post failed in ${ws.name}`, [`The post scheduled for ${f.publishAt.toUTCString()} was not published.`, `Reason: ${f.lastError ?? 'unknown'}`, '', `See the schedule: ${studio}/?show=schedule`].join('\n'));
    }

    // Accounts that need signing in again.
    const setup = await call.call('social-studio', 'setup_status', {});
    if (setup.ok) {
      const accounts = (Array.isArray(setup.data.platforms) ? setup.data.platforms : []).filter(isObj).flatMap((p) =>
        (Array.isArray(p.accounts) ? p.accounts : []).filter(isObj).map((a) => ({ platform: String(p.platform), id: String(a.id), handle: typeof a.handle === 'string' ? a.handle : null, state: String(a.state) })),
      );
      const broken = accounts.filter((a) => a.state === 'NEEDS_REAUTH');
      const healthy = accounts.filter((a) => a.state === 'connected').map((a) => a.id);
      // A fixed account can be announced again the next time it breaks.
      if (healthy.length) await db.delete(notificationSent).where(and(eq(notificationSent.workspaceId, ws.id), eq(notificationSent.kind, 'account_reconnect'), inArray(notificationSent.ref, healthy)));
      const freshBroken = new Set(await claim(ws.id, 'account_reconnect', broken.map((a) => a.id), now));
      const news = broken.filter((a) => freshBroken.has(a.id));
      if (news.length) {
        await mail(await recipients(members, 'account_reconnect', (m) => m.role === 'owner'), `Poltergeist: ${news.length === 1 ? 'an account needs' : `${news.length} accounts need`} reconnecting in ${ws.name}`, [`These accounts stopped accepting posts. Posts to them wait until you connect them again.`, '', ...news.map((a) => `- ${a.platform}: ${a.handle ?? a.id}`), '', `Reconnect: ${studio}/?show=connections`].join('\n'));
      }
    }
  }
  return { workspaces: spaces.length, emails };
}
