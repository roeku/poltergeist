import '@poltergeist/shared/stdio-guard';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { log, openOrExit } from '@poltergeist/shared';
import { join } from 'node:path';
import { buildContext, type Role } from './context.ts';
import { MIGRATIONS } from './db/migrations.ts';
import { createSocialServer } from './server.ts';

function parseRole(argv: string[]): Role {
  const arg = argv.find((a) => a.startsWith('--role='))?.slice('--role='.length);
  if (arg !== 'agent' && arg !== 'studio') {
    process.stderr.write('usage: mcp-social --role=agent|studio\n');
    process.exit(2);
  }
  return arg;
}

const role = parseRole(process.argv.slice(2));
const dataDir = process.env.POLTERGEIST_DATA_DIR ?? './data';
const db = openOrExit(join(dataDir, 'social.db'), MIGRATIONS);
const ctx = buildContext(db, role, process.env);
log('info', `mcp-social starting (role=${role}, demo=${ctx.demo})`);

serveStdio(() => createSocialServer(ctx));
