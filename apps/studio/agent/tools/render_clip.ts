/**
 * Clip rendering as a background task (design 14.6). Until the Clip_Spec renderer lands (task 33.4) this renders with the
 * media server's ffmpeg path; the options are the same as its render_clip.
 */
import { defineWorkflowTool } from 'eve/tools';
import { z } from 'zod';
import { runMediaJob } from '../lib/job-workflow.ts';

export default defineWorkflowTool({
  description:
    'Render a vertical 9:16 clip (1080x1920, H.264/AAC) from a time range, with word-highlighted captions burned in and an .srt next to it. reframe "auto" follows a face when one is on screen for most of the range, otherwise centre-crops; "blur" keeps the whole picture over a blurred copy. ' +
    'Clips are 1 to 180 seconds. Runs in the background: you get a receipt now and the clip in a later message.',
  inputSchema: z.object({
    video_id: z.string().regex(/^[0-9a-f]{16}$/),
    start_s: z.number().min(0),
    end_s: z.number().positive(),
    transcript_id: z.string().regex(/^tr_[0-9a-f]{16}$/).optional().describe('Needed for captions'),
    reframe: z.enum(['auto', 'face', 'center', 'blur']).default('auto'),
    captions: z.boolean().default(true),
    profile: z.enum(['default', 'x']).default('default'),
    title: z.string().max(120).optional(),
  }),
  label: { start: () => 'Rendering', delta: (_i, p) => (p as { stage?: string | null }).stage ?? 'Rendering', complete: () => 'Rendered' },
  task: runMediaJob,
});
