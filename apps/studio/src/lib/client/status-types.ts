import type { ServerStatus } from '@/lib/hosted/status';
import type { LlmPublicView } from '@/lib/agent/llm';

export interface StatusResponse {
  servers: ServerStatus[];
  llm: LlmPublicView | null;
  secretKeyMissing: boolean;
  demo: boolean;
  approvalKeyConfigured: boolean;
  runtime: { node: string };
  mediaHealth: {
    ok: boolean;
    problems: string[];
    ffmpeg: { path: string | null; version: string | null; libass: boolean; ffprobe: string | null };
    whisper_installed: boolean;
    face_model_present: boolean;
    tribe_configured: boolean;
    allowed_roots: string[];
    output_dir: string;
    cache_dir: string;
  } | null;
}
