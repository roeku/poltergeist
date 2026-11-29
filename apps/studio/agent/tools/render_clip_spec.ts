/** Renders a clip from its spec as a background task: `fast` (ffmpeg, seconds) or HyperFrames (draft or standard). */
import { defineWorkflowTool } from 'eve/tools';
import { z } from 'zod';
import { runMediaJob } from '../lib/job-workflow.ts';
export default defineWorkflowTool({
  description:
    'Render the current revision of a clip spec (create_clip_spec). quality "fast" uses the ffmpeg path: quick, with the range, crop, caption words and basic caption style. "draft" and "standard" use HyperFrames: the full look (word highlight animation, overlays, per-word colours), slower; "draft" is quicker than "standard". ' +
    'In a channel with a brand kit the fast render adds the logo, intro and outro; pass brand "none" to leave the kit out. The result is a clip like render_clip\'s, with a card. Runs in the background: you get a receipt now and the clip in a later message. Tell the user which revision was rendered.',
  inputSchema: z.object({
    clip_id: z.string().regex(/^cs_[0-9a-f]{16}$/),
    quality: z.enum(['fast', 'draft', 'standard']).default('fast'),
    brand: z.enum(['channel', 'none']).default('channel'),
  }),
  label: { start: () => 'Rendering the clip', delta: (_i, p) => (p as { stage?: string | null }).stage ?? 'Rendering the clip', complete: () => 'Rendered the clip' },
  task: runMediaJob,
});
