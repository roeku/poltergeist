import '@poltergeist/shared/stdio-guard';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { log } from '@poltergeist/shared';
import { parseTransportArgs, serveHttp, userDataDir } from '@poltergeist/shared/http';
import { JobManager } from './jobs.ts';
import { createRenderServer } from './server.ts';
const { transport, port } = parseTransportArgs(process.argv.slice(2));
const base = process.env.POLTERGEIST_DATA_DIR ?? './data';
const jobs = new JobManager({
  hostCap: Math.max(1, Number(process.env.POLTERGEIST_MAX_JOBS) || 2),
  ...(process.env.POLTERGEIST_CALLBACK_KEY ? { callbackKey: process.env.POLTERGEIST_CALLBACK_KEY } : {}),
  callbackHosts: (process.env.POLTERGEIST_CALLBACK_HOSTS ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean),
});
if (transport === 'stdio') {
  log('info', 'render-worker starting (stdio)');
  serveStdio(() => createRenderServer({ scope: 'local', dataDir: base, jobs, env: process.env }));
} else {
  log('info', 'render-worker starting (transport=http)');
  serveHttp({
    name: 'render-worker',
    port: port!,
    token: process.env.POLTERGEIST_AGENT_TOKEN ?? '',
    allowedHosts: (process.env.POLTERGEIST_ALLOWED_HOSTS ?? '').split(',').filter(Boolean),
    build: (scope) => createRenderServer({ scope, dataDir: userDataDir(base, scope), jobs, env: process.env }),
  });
}
