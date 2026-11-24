/**
 * Sign-in (design 14.1, Req 20.1, 20.7). Better Auth with email and password, stored in the Studio's Postgres.
 * Users need no Vercel account, so Sign in with Vercel is not used. New accounts confirm their email before they can sign
 * in (production always, development when Resend is configured), and forgotten passwords are reset by email.
 */
import { randomUUID } from 'node:crypto';
import { betterAuth } from 'better-auth';
import { APIError } from 'better-auth/api';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { nextCookies } from 'better-auth/next-js';
import { after } from 'next/server';
import { db } from './db/client.ts';
import { schema } from './db/schema.ts';
import { acceptPendingFor, mayRegister } from './invitations.ts';
import { ensurePersonalWorkspace } from './workspaces.ts';
import { resetEmail, sendEmail, verificationEmail, verificationRequired } from './email.ts';

function publicOrigin(): string {
  const raw = process.env.BETTER_AUTH_URL || process.env.POLTERGEIST_PUBLIC_ORIGIN || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '');
  return (raw || 'http://127.0.0.1:3000').replace(/\/$/, '');
}

export { authConfigured } from './auth-config.ts';
/** Keeps a serverless function alive until the email is handed over, without making the response wait. */
function inBackground(p: Promise<void>): void {
  try {
    after(p);
  } catch {
    void p; // outside a request (tests, scripts)
  }
}

export function createAuth(opts: { requireVerification: boolean }) {
  return betterAuth({
    baseURL: publicOrigin(),
    trustedOrigins: [publicOrigin(), 'http://127.0.0.1:3000', 'http://localhost:3000'],
    // An unconfigured instance never issues sessions: viewer.ts treats it as signed out (or local development).
    secret: process.env.BETTER_AUTH_SECRET || 'unconfigured-poltergeist-secret-do-not-use-in-production',
    database: drizzleAdapter(db, { provider: 'pg', schema }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      requireEmailVerification: opts.requireVerification,
      resetPasswordTokenExpiresIn: 60 * 60,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => inBackground(sendEmail(resetEmail(user.email, url))),
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: opts.requireVerification,
      autoSignInAfterVerification: true,
      expiresIn: 24 * 60 * 60,
      sendVerificationEmail: async ({ user, url }) => inBackground(sendEmail(verificationEmail(user.email, url))),
    },
    // Every account starts with a personal workspace it owns (Req 28.1).
    databaseHooks: {
      user: {
        create: {
          // Invite-only sign-up (Req 28.3): refuse an email nobody invited.
          before: async (u) => {
            if (!(await mayRegister(u.email))) throw new APIError('FORBIDDEN', { message: 'Poltergeist is invite-only. Ask a workspace owner to invite this email address.' });
          },
          after: async (u) => {
            await ensurePersonalWorkspace(u.id);
            await acceptPendingFor(u.id, u.email);
          },
        },
      },
    },
    rateLimit: { enabled: true, window: 60, max: 20 },
    advanced: {
      // UUIDs fit the user-id pattern the MCP servers accept (^[A-Za-z0-9_-]{1,64}$).
      database: { generateId: () => randomUUID() },
    },
    plugins: [nextCookies()],
  });
}

export const auth = createAuth({ requireVerification: verificationRequired() });
