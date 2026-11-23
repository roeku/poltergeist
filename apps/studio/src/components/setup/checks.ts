import type { StatusResponse } from '@/lib/client/status-types';

export interface StudioCheck {
  id: string;
  /** null: unknown yet. Optional checks never count as problems. */
  ok: boolean | null;
  title: string;
  detail?: string;
  /** A command that fixes it, shown with a copy button. */
  fix?: string;
  optional?: boolean;
}

/** Everything the studio needs, in plain words, with the exact fix for each problem. */
export function studioChecks(s: StatusResponse | null): StudioCheck[] {
  if (!s) return [{ id: 'studio', ok: null, title: 'Reaching the studio' }];
  const h = s.mediaHealth;
  const media = s.servers.find((x) => x.id === 'media');
  const others = s.servers.filter((x) => x.id !== 'media');
  const out: StudioCheck[] = [
    { id: 'secret', ok: !s.secretKeyMissing, title: 'Secret key for saved settings', detail: s.secretKeyMissing ? 'Missing. Restart the Studio after running this.' : 'Set. Keys and sign-ins are stored encrypted.', fix: s.secretKeyMissing ? 'npm run setup:env' : undefined },
    { id: 'approval', ok: s.approvalKeyConfigured, title: 'Approval key', detail: s.approvalKeyConfigured ? 'Set. Only your click on Approve can sign an approval.' : 'Missing, so no draft can be approved. Restart the Studio after running this.', fix: s.approvalKeyConfigured ? undefined : 'npm run setup:env' },
    {
      id: 'servers',
      ok: others.every((x) => x.state === 'up') ? true : others.some((x) => x.state === 'failed' || x.state === 'down') ? false : null,
      title: 'Social and analytics servers',
      detail: others.map((x) => `${x.label}: ${x.state}`).join(' · '),
      fix: others.some((x) => x.state === 'failed') ? 'npm run build:servers' : undefined,
    },
    {
      id: 'media',
      ok: media ? (media.state === 'up' ? true : media.state === 'failed' || media.state === 'down' ? false : null) : false,
      title: 'Media server (transcribing and rendering)',
      detail: media?.state === 'up' ? 'Running' : media?.lastError ?? `State: ${media?.state ?? 'not configured'}`,
      fix: media?.state === 'failed' ? 'uv sync --project servers/mcp-media' : undefined,
    },
  ];
  if (media?.state === 'up') {
    out.push(
      { id: 'ffmpeg', ok: h ? Boolean(h.ffmpeg.path) : null, title: 'ffmpeg', detail: h?.ffmpeg.path ? `${h.ffmpeg.version ?? ''} at ${h.ffmpeg.path}` : 'Not found. Install it, or set FFMPEG_BIN.', fix: h && !h.ffmpeg.path ? 'brew install ffmpeg-full' : undefined },
      { id: 'libass', ok: h ? h.ffmpeg.libass : null, title: 'Burned-in captions (libass)', detail: h && !h.ffmpeg.libass ? 'This ffmpeg cannot draw captions. Install the full build; the studio finds it by itself.' : 'Captions can be burned into clips.', fix: h && !h.ffmpeg.libass ? 'brew install ffmpeg-full' : undefined },
      { id: 'whisper', ok: h ? h.whisper_installed : null, title: 'Speech recognition (Whisper)', detail: h?.whisper_installed ? 'Installed. Models download on first use.' : 'Not installed.', fix: h && !h.whisper_installed ? 'uv sync --project servers/mcp-media' : undefined },
      { id: 'faces', ok: h ? true : null, title: 'Face detection', detail: h?.face_model_present ? 'Model present.' : 'The 232 KB model downloads the first time a video is analysed.' },
      { id: 'tribe', ok: h?.tribe_configured ? true : null, optional: true, title: 'TRIBE v2 brain-response proxy (optional)', detail: 'Off unless installed and asked for. A prediction, not measured retention.' },
    );
  }
  return out;
}

export const checksReady = (c: StudioCheck[]) => c.every((x) => x.optional || x.ok === true);
