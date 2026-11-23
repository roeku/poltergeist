import '@poltergeist/shared/stdio-guard';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { log, openAndMigrate, openOrExit, type Db } from '@poltergeist/shared';
import { parseTransportArgs, serveHttp, UserCache, userDataDir } from '@poltergeist/shared/http';
import { join } from 'node:path';
import { buildContext, type Role } from './context.ts';
import { MIGRATIONS } from './db/migrations.ts';
import { createSocialServer } from './server.ts';

function parseRole(argv: string[]): Role {
  const arg = argv.find((a) => a.startsWith('--role='))?.slice('--role='.length);
  if (arg !== 'agent' && arg !== 'studio') {
    process.stderr.write('usage: mcp-social --role=agent|studio [--transport=stdio|http --port=N]\n');
    process.exit(2);
  }
  return arg;
}

const argv = process.argv.slice(2);
const role = parseRole(argv);
const { transport, port } = parseTransportArgs(argv);
const dataDir = process.env.POLTERGEIST_DATA_DIR ?? './data';

if (transport === 'stdio') {
  const db = openOrExit(join(dataDir, 'social.db'), MIGRATIONS);
  const ctx = buildContext(db, role, process.env);
  log('info', `mcp-social starting (role=${role}, demo=${ctx.demo})`);
  serveStdio(() => createSocialServer(ctx));
} else {
  // Hosted: one data folder and database per user, so one user's records cannot reach another's.
  const token = role === 'studio' ? process.env.POLTERGEIST_STUDIO_TOKEN : process.env.POLTERGEIST_AGENT_TOKEN;
  const dbs = new UserCache<Db>(
    64,
    (user) => openAndMigrate(join(userDataDir(dataDir, user), 'social.db'), MIGRATIONS),
    (db) => db.close(),
  );
  log('info', `mcp-social starting (role=${role}, transport=http, demo=${process.env.POLTERGEIST_DEMO === '1'})`);
  serveHttp({
    name: `mcp-social-${role}`,
    port: port!,
    token: token ?? '',
    allowedHosts: (process.env.POLTERGEIST_ALLOWED_HOSTS ?? '').split(',').filter(Boolean),
    build: (user) => {
      // Clips live in the user's own folder, so a shared output dir must not leak in.
      const env: NodeJS.ProcessEnv = { ...process.env, POLTERGEIST_DATA_DIR: userDataDir(dataDir, user), POLTERGEIST_USER_ID: user };
      delete env.POLTERGEIST_OUTPUT_DIR;
      return createSocialServer(buildContext(dbs.get(user), role, env));
    },
  });
}
