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
    'Clips are 1 to 180 seconds. Runs in the background: you get a receipt now and the clip in a later message. ' +
    'Split screen: pass second_video_id (a second uploaded video, such as gameplay) to stack it under the main video (1080x1920, main on top). The main video keeps its captions, placed at the seam, and its sound at full volume; the second sound is turned down (second_volume, default 0.2). ' +
    'split is the main video\'s share of the height (default 0.5). The second video is cut to the same length, starting at second_start_s or, if you leave it out, at its most active stretch. volume scales the main sound in any layout. ' +
    'In a channel with a brand kit the render uses it unless you pass brand "none". The moment is chosen from the main video\'s speech, so transcribe and analyse that one, not the gameplay.',
  inputSchema: z.object({
    video_id: z.string().regex(/^[0-9a-f]{16}$/),
    start_s: z.number().min(0),
    end_s: z.number().positive(),
    transcript_id: z.string().regex(/^tr_[0-9a-f]{16}$/).optional().describe('Needed for captions'),
    reframe: z.enum(['auto', 'face', 'center', 'blur']).default('auto'),
    captions: z.boolean().default(true),
    profile: z.enum(['default', 'x']).default('default'),
    title: z.string().max(120).optional(),
    volume: z.number().min(0).max(2).optional().describe('Loudness of the main video: 1 leaves it as it is, 0 mutes it'),
    brand: z.enum(['channel', 'none']).default('channel').describe("'channel' (default) applies the séance's channel brand kit: caption font and colours, logo, intro and outro. 'none' renders without it, only when the person asks for that"),
    caption_style: z
      .object({
        font_size: z.number().int().min(36).max(140),
        position: z.enum(['bottom', 'middle', 'top']),
        text_color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
        highlight_color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
        outline: z.enum(['outline', 'box', 'none']),
        outline_color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
        highlight_word: z.boolean(),
      })
      .partial()
      .strict()
      .optional()
      .describe('Caption options for this render only. They win over the channel brand kit; leave them out to use the kit'),
    second_video_id: z.string().regex(/^[0-9a-f]{16}$/).optional().describe('Split screen: the video shown below the main one'),
    second_start_s: z.number().min(0).optional().describe('Where to start in the second video; leave out for its most active stretch'),
    second_volume: z.number().min(0).max(2).optional().describe('Loudness of the second video (default 0.2)'),
    split: z.number().min(0.25).max(0.75).optional().describe('Share of the height the main video takes (default 0.5)'),
  }),
  label: { start: () => 'Rendering', delta: (_i, p) => (p as { stage?: string | null }).stage ?? 'Rendering', complete: () => 'Rendered' },
  task: runMediaJob,
});
