import '../lib/env.ts';
import { defineMcpClientConnection } from 'eve/connections';
import { connectionTools } from '../../src/lib/router/allowlist.ts';
import { serverUrl } from '../../src/lib/server-endpoints.ts';
import { requireToken } from '../lib/token.ts';
import { scopeHeaders } from '../lib/user.ts';

export default defineMcpClientConnection({
  url: serverUrl('social'),
  description: 'Poltergeist social: platform connection status, create, edit, read and publish post drafts. Publishing works only for drafts the person approved on the card.',
  // Only the allowlisted tools; a tool the server adds later stays hidden until someone adds it (Req 16.9, 27.1).
  tools: { allow: connectionTools('social') },
  auth: { principalType: 'app', getToken: async () => ({ token: requireToken('social') }) },
  headers: scopeHeaders,
});
