import '@poltergeist/shared/stdio-guard';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { log, openOrExit } from '@poltergeist/shared';
import { join } from 'node:path';
import { buildContext } from './context.ts';
import { MIGRATIONS } from './db/migrations.ts';
import { createAnalyticsServer } from './server.ts';

const dataDir = process.env.POLTERGEIST_DATA_DIR ?? './data';
const db = openOrExit(join(dataDir, 'analytics.db'), MIGRATIONS);
const ctx = buildContext(db, process.env);
log('info', `mcp-analytics starting (demo=${ctx.demo})`);

serveStdio(() => createAnalyticsServer(ctx));
