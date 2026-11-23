/** Signal analysis as a background task (design 14.6). Same options as the media server's analyze_signals. */
import { defineWorkflowTool } from 'eve/tools';
import { z } from 'zod';
import { runMediaJob } from '../lib/job-workflow.ts';

export default defineWorkflowTool({
  description:
    'Compute time-aligned signals for a video: loudness, scene cuts, face presence and position, and with transcript_id speech rate and pause density. Neural engagement (TRIBE v2) is opt-in and is a predicted brain-response proxy, not measured retention. ' +
    'Runs in the background: you get a receipt now and the overview (analysis_id, tracks, unavailable signals) in a later message.',
  inputSchema: z.object({
    video_id: z.string().regex(/^[0-9a-f]{16}$/),
    transcript_id: z.string().regex(/^tr_[0-9a-f]{16}$/).optional(),
    interval_s: z.number().min(0.5).max(10).default(1),
    face: z.boolean().default(true),
    tribe_enabled: z.boolean().default(false),
    tribe_lag_seconds: z.number().min(0).max(15).default(5),
    tribe_tier: z.enum(['full', 'fast']).default('full'),
    tribe_allow_cpu: z.boolean().default(false),
  }),
  label: { start: () => 'Reading the signals', delta: (_i, p) => (p as { stage?: string | null }).stage ?? 'Reading the signals', complete: () => 'Signals read' },
  task: runMediaJob,
});
