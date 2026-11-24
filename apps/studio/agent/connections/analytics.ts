import '../lib/env.ts';
import { defineMcpClientConnection } from 'eve/connections';
import { connectionTools } from '../../src/lib/router/allowlist.ts';
import { serverUrl } from '../../src/lib/server-endpoints.ts';
import { requireToken } from '../lib/token.ts';
import { scopeHeaders } from '../lib/user.ts';

export default defineMcpClientConnection({
  url: serverUrl('analytics'),
  description: 'Poltergeist analytics: post metrics, comparisons, clip features and saved séances.',
  // Only the allowlisted tools; a tool the server adds later stays hidden until someone adds it (Req 16.9, 27.1).
  tools: { allow: connectionTools('analytics') },
  auth: { principalType: 'app', getToken: async () => ({ token: requireToken('analytics') }) },
  headers: scopeHeaders,
});
