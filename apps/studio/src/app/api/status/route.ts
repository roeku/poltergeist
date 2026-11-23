import { llmFor, services } from '@/lib/services';
import { jsonOk, route } from '@/lib/security/http';
import { isNamed } from '@/lib/errors';

export function GET(req: Request) {
  return route(req, async ({ viewer }) => {
    const s = services();
    let llm = null;
    let secretKeyMissing = false;
    try {
      llm = await llmFor(viewer).view();
    } catch (e) {
      if (!isNamed(e, 'SecretKeyMissing')) throw e;
      secretKeyMissing = true;
    }
    // Dependency checks (Req 17.4): ask the media server what it can see, if it is up.
    const media = s.router.status().find((x) => x.id === 'media');
    const wantHealth = new URL(req.url).searchParams.get('health') === '1'; // only the Diagnostics page asks; the header polls without it
    const health = wantHealth && media?.state === 'up' ? await s.router.call('media', 'media_health', {}, { timeoutMs: 20_000 }) : null;
    return jsonOk({
      servers: s.router.status(),
      llm,
      secretKeyMissing,
      demo: s.demo,
      approvalKeyConfigured: Boolean(process.env.POLTERGEIST_APPROVAL_KEY),
      runtime: { node: process.version },
      mediaHealth: health?.ok ? health.data : null,
    });
  });
}
