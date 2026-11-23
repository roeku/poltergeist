import { serverToken, type HostedServer } from '../../src/lib/server-endpoints.ts';

/** The service token for a server, or a clear error instead of an unauthenticated request. */
export function requireToken(server: HostedServer): string {
  const token = serverToken(server);
  if (token.length < 32) throw new Error(`The ${server} server token is not configured (POLTERGEIST_AGENT_TOKEN).`);
  return token;
}
