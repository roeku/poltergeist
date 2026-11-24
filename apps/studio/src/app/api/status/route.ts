import { llmFor } from '@/lib/services';
import { demoState } from '@/lib/demo';
import { callerFor } from '@/lib/hosted/mcp';
import { serverStatuses } from '@/lib/hosted/status';
import { jsonOk, route } from '@/lib/security/http';
import { isNamed } from '@/lib/errors';

export function GET(req: Request) {
  return route(req, async ({ viewer }) => {
    let llm = null;
    let secretKeyMissing = false;
    try {
      llm = await llmFor(viewer).view();
    } catch (e) {
      if (!isNamed(e, 'SecretKeyMissing')) throw e;
      secretKeyMissing = true;
    }
    // Dependency checks (Req 17.4): ask the media server what it can see, if it is up.
    const wantHealth = new URL(req.url).searchParams.get('health') === '1'; // only the Diagnostics page asks; the header polls without it
    const servers = await serverStatuses(viewer.workspace.id, { tools: wantHealth });
    const media = servers.find((x) => x.id === 'media');
    const health = wantHealth && media?.state === 'up' ? await callerFor(viewer).call('media', 'media_health', {}, { timeoutMs: 20_000 }) : null;
    return jsonOk({
      servers,
      llm,
      secretKeyMissing,
      demo: demoState(process.env).on,
      approvalKeyConfigured: Boolean(process.env.POLTERGEIST_APPROVAL_KEY),
      runtime: { node: process.version },
      mediaHealth: health?.ok ? health.data : null,
    });
  });
}
