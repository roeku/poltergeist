import '@poltergeist/shared/stdio-guard';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { log, openAndMigrate, openOrExit, type Db } from '@poltergeist/shared';
import { parseTransportArgs, serveHttp, UserCache, userDataDir } from '@poltergeist/shared/http';
import { join } from 'node:path';
import { buildContext } from './context.ts';
import { MIGRATIONS } from './db/migrations.ts';
import { createAnalyticsServer } from './server.ts';

const { transport, port } = parseTransportArgs(process.argv.slice(2));
const dataDir = process.env.POLTERGEIST_DATA_DIR ?? './data';

if (transport === 'stdio') {
  const db = openOrExit(join(dataDir, 'analytics.db'), MIGRATIONS);
  const ctx = buildContext(db, process.env);
  log('info', `mcp-analytics starting (demo=${ctx.demo})`);
  serveStdio(() => createAnalyticsServer(ctx));
} else {
  const dbs = new UserCache<Db>(
    64,
    (user) => openAndMigrate(join(userDataDir(dataDir, user), 'analytics.db'), MIGRATIONS),
    (db) => db.close(),
  );
  log('info', `mcp-analytics starting (transport=http, demo=${process.env.POLTERGEIST_DEMO === '1'})`);
  serveHttp({
    name: 'mcp-analytics',
    port: port!,
    token: process.env.POLTERGEIST_AGENT_TOKEN ?? '',
    allowedHosts: (process.env.POLTERGEIST_ALLOWED_HOSTS ?? '').split(',').filter(Boolean),
    build: (user) => createAnalyticsServer(buildContext(dbs.get(user), { ...process.env, POLTERGEIST_DATA_DIR: userDataDir(dataDir, user) })),
  });
}
