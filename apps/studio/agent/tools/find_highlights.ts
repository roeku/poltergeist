/** Highlights for footage with no speech (gameplay, screen recordings), as a background task (design 14.6). */
import { defineWorkflowTool } from 'eve/tools';
import { z } from 'zod';
import { runMediaJob } from '../lib/job-workflow.ts';
export default defineWorkflowTool({
  description:
    'Find the most promising moments in footage with little or no speech (gameplay, screen recordings, sport). Windows are ranked by loudness peaks against their surroundings, how much the picture moves, and scene changes, measured with ffmpeg. ' +
    'You get the top N windows with start, end, score and the reasons. This finds where the video is loud and busy, not what happens in it: say so, and let the person look at the picks before you render. For talking videos use transcribe_video and analyze_signals. ' +
    'Runs in the background: you get a receipt now and the list in a later message.',
  inputSchema: z.object({
    video_id: z.string().regex(/^[0-9a-f]{16}$/),
    top_n: z.number().int().min(1).max(30).default(8),
    window_s: z.number().min(8).max(60).default(20).describe('Length of each highlight in seconds'),
    min_gap_s: z.number().min(0).max(600).default(0).describe('Least distance between two picks; never less than window_s'),
  }),
  label: { start: () => 'Looking for highlights', delta: (_i, p) => (p as { stage?: string | null }).stage ?? 'Looking for highlights', complete: () => 'Highlights found' },
  task: runMediaJob,
});
