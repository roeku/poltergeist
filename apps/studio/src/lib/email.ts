/**
 * Transactional email (Req 20.7): account verification and password reset through Resend's HTTP API.
 * Without RESEND_API_KEY in local development, messages go to the Studio log instead. In production without it, nothing
 * is sent, and because verification is still required there, nobody new can sign in until email is configured.
 */
export interface Email {
  to: string;
  subject: string;
  text: string;
}

export type EmailTransport = (email: Email) => Promise<void>;

export function emailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY?.trim());
}

/** Production always requires verified emails; development only when email can actually be sent. */
export function verificationRequired(): boolean {
  return emailConfigured() || process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
}

function fromAddress(): string {
  return process.env.RESEND_FROM?.trim() || 'Poltergeist <noreply@mainichi.digital>';
}

const resend: EmailTransport = async (email) => {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ from: fromAddress(), to: [email.to], subject: email.subject, text: email.text }),
  });
  if (!res.ok) throw new Error(`email provider answered ${res.status}`);
};

const devLog: EmailTransport = async (email) => {
  // Local development only (see sendEmail). Production never logs message bodies.
  process.stderr.write(JSON.stringify({ t: new Date().toISOString(), level: 'info', src: 'email', msg: 'development mailbox', to: email.to, subject: email.subject, text: email.text }) + '\n');
};

let override: EmailTransport | undefined;

/** Tests only: capture messages instead of sending them. */
export function setEmailTransportForTests(t: EmailTransport | undefined): void {
  override = t;
}

/**
 * Sends without making the caller wait (Better Auth advises this, so response timing reveals nothing).
 * Failures are logged without the message body.
 */
export function sendEmail(email: Email): Promise<void> {
  const transport = override ?? (emailConfigured() ? resend : verificationRequired() ? null : devLog);
  if (!transport) {
    process.stderr.write(JSON.stringify({ t: new Date().toISOString(), level: 'error', src: 'email', msg: 'email is not configured; message not sent', subject: email.subject }) + '\n');
    return Promise.resolve();
  }
  const p = transport(email).catch((e: unknown) => {
    process.stderr.write(JSON.stringify({ t: new Date().toISOString(), level: 'error', src: 'email', msg: 'sending failed', subject: email.subject, error: e instanceof Error ? e.message : 'unknown' }) + '\n');
  });
  return p;
}

export function verificationEmail(to: string, url: string): Email {
  return {
    to,
    subject: 'Confirm your Poltergeist account',
    text: `Open this link to confirm your email address and finish signing up:\n\n${url}\n\nIf you did not sign up for Poltergeist, ignore this email.`,
  };
}

export function resetEmail(to: string, url: string): Email {
  return {
    to,
    subject: 'Reset your Poltergeist password',
    text: `Open this link to choose a new password. It works once and expires in an hour:\n\n${url}\n\nIf you did not ask for this, ignore this email; your password stays the same.`,
  };
}

export function inviteEmail(to: string, url: string, workspaceName: string, inviterName: string, role: string): Email {
  return {
    to,
    subject: `${inviterName} invited you to ${workspaceName} on Poltergeist`,
    text: `${inviterName} invited you to join the workspace "${workspaceName}" on Poltergeist as ${role === 'editor' || role === 'owner' ? 'an' : 'a'} ${role}.\n\nOpen this link to accept. It works once and expires in 7 days:\n\n${url}\n\nIf you don't have a Poltergeist account yet, the link lets you create one with this email address. If you weren't expecting this, ignore this email.`,
  };
}
