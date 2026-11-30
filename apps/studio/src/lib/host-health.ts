/**
 * Watches the server host (the M1). A Vercel Cron job calls `runHostCheck` every 5 minutes. It pings the four servers'
 * /healthz and emails POLTERGEIST_OWNER_EMAILS when they stop answering.
 *
 * Rules that keep the mail useful:
 * - Two checks in a row must fail before anyone is emailed, so one slow answer or a restart does not page anyone.
 * - One email per outage, then a reminder at most every 6 hours while it lasts.
 * - One "back up" email when it recovers, only if an alert went out for that outage.
 * The state is one row in `host_alert`, so it survives between serverless runs.
 */
import { eq } from 'drizzle-orm';
import { getDb } from './db/client.ts';
import { hostAlert } from './db/schema.ts';
import { sendEmail, type Email } from './email.ts';
import { ownerEmails } from './invitations.ts';
import { serverStatuses, type ServerStatus } from './hosted/status.ts';

/** Three failed checks five minutes apart: a restart or an update on the server host doesn't send mail. */
export const FAILURES_BEFORE_ALERT = 3;
export const REALERT_MS = 6 * 3600_000;

export interface AlertState {
  down: boolean;
  failures: number;
  downSince: Date | null;
  lastAlertAt: Date | null;
}
export type Action = 'none' | 'alert' | 'recovered';

/** Pure: what to do now, and the state to store. */
export function decide(prev: AlertState | null, anyDown: boolean, now: Date): { next: AlertState; action: Action } {
  const p: AlertState = prev ?? { down: false, failures: 0, downSince: null, lastAlertAt: null };
  if (!anyDown) {
    const recovered = p.down && p.lastAlertAt !== null;
    return { next: { down: false, failures: 0, downSince: null, lastAlertAt: null }, action: recovered ? 'recovered' : 'none' };
  }
  const failures = p.failures + 1;
  const downSince = p.downSince ?? now;
  if (failures < FAILURES_BEFORE_ALERT) return { next: { down: true, failures, downSince, lastAlertAt: p.lastAlertAt }, action: 'none' };
  const due = p.lastAlertAt === null || now.getTime() - p.lastAlertAt.getTime() >= REALERT_MS;
  return { next: { down: true, failures, downSince, lastAlertAt: due ? now : p.lastAlertAt }, action: due ? 'alert' : 'none' };
}

const minutes = (a: Date, b: Date) => Math.max(1, Math.round((b.getTime() - a.getTime()) / 60_000));

export function alertEmail(to: string, failed: Pick<ServerStatus, 'label' | 'lastError'>[], since: Date, now: Date, studioUrl: string): Email {
  const lines = failed.map((s) => `- ${s.label}: ${s.lastError ?? 'not answering'}`);
  return {
    to,
    subject: 'Poltergeist: the server host is not answering',
    text: [
      `Poltergeist cannot reach its servers on the server host (the M1). First failed check about ${minutes(since, now)} minutes ago.`,
      '',
      ...lines,
      '',
      'Until it is back, uploads, transcription, renders and publishing do not work. Drafts and chats are safe.',
      '',
      'What to check, in order:',
      '1. Is the M1 on, awake and connected to the internet? (System sleep must be off: `sudo pmset -a sleep 0`.)',
      '2. Is Tailscale running on it? Open the Tailscale menu bar icon.',
      '3. In Terminal on the M1: `launchctl list | grep poltergeist` should list four jobs. Restart one with `launchctl kickstart -k gui/$(id -u)/digital.mainichi.poltergeist.media`.',
      '4. Logs: `tail -50 ~/Library/Logs/poltergeist/media.log` (and social, social-studio, analytics, render).',
      '5. Full guide: docs/platform-setup/m1-server.md ("If something is down").',
      '',
      `You get at most one reminder every 6 hours, and a message when it is back. Studio: ${studioUrl}`,
    ].join('\n'),
  };
}

export function recoveredEmail(to: string, since: Date | null, now: Date, studioUrl: string): Email {
  return {
    to,
    subject: 'Poltergeist: the server host is back',
    text: `The servers on the server host answer again${since ? ` after about ${minutes(since, now)} minutes` : ''}. Studio: ${studioUrl}`,
  };
}

export interface HostCheckResult {
  ok: boolean;
  down: { id: string; label: string; error: string }[];
  action: Action;
  emailed: number;
}

interface Deps {
  statuses?: () => Promise<ServerStatus[]>;
  now?: () => Date;
  send?: (e: Email) => Promise<void>;
  env?: NodeJS.ProcessEnv;
}

export async function runHostCheck(deps: Deps = {}): Promise<HostCheckResult> {
  const env = deps.env ?? process.env;
  const now = (deps.now ?? (() => new Date()))();
  const statuses = await (deps.statuses ?? (() => serverStatuses('cron')))();
  // A server whose token is not set is a setup problem, not an outage.
  const failed = statuses.filter((s) => s.state === 'failed');
  const db = await getDb();
  const [row] = await db.select().from(hostAlert).where(eq(hostAlert.id, 'host')).limit(1);
  const prev: AlertState | null = row ? { down: row.down, failures: row.failures, downSince: row.downSince, lastAlertAt: row.lastAlertAt } : null;
  const { next, action } = decide(prev, failed.length > 0, now);
  await db
    .insert(hostAlert)
    .values({ id: 'host', ...next, updatedAt: now })
    .onConflictDoUpdate({ target: hostAlert.id, set: { ...next, updatedAt: now } });
  let emailed = 0;
  if (action !== 'none') {
    const studio = env.POLTERGEIST_PUBLIC_ORIGIN?.trim() || 'https://poltergeist.mainichi.digital';
    const send = deps.send ?? sendEmail;
    for (const to of ownerEmails(env)) {
      await send(action === 'alert' ? alertEmail(to, failed, next.downSince ?? now, now, studio) : recoveredEmail(to, prev?.downSince ?? null, now, studio));
      emailed++;
    }
  }
  return { ok: failed.length === 0, down: failed.map((s) => ({ id: s.id, label: s.label, error: s.lastError ?? 'not answering' })), action, emailed };
}
