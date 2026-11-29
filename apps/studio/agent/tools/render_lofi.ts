/** Long-form 16:9 video from several tracks over a looping visual, as a background task (design 14.6). */
import { defineWorkflowTool } from 'eve/tools';
import { z } from 'zod';
import { runMediaJob } from '../lib/job-workflow.ts';
const id = z.string().regex(/^[0-9a-f]{16}$/);
export default defineWorkflowTool({
  description:
    'Make a long 16:9 video (1920x1080) from several audio tracks played in order over one looping visual: an image, or a short video clip. The result has the tracklist as YouTube chapter lines (00:00 Title) and the tracks with their start times. ' +
    'track_video_ids are the ids of audio files already ingested (media__ingest_upload or media__import_file), in play order, 1 to 60 tracks, up to 6 hours in all. visual_video_id is an ingested image or clip. crossfade_s (0 to 6) blends the tracks; the timestamps follow by themselves. titles (one per track) replace the file names. ' +
    'Put the tracklist lines into the YouTube draft description exactly as returned. In a channel with a brand kit the logo is added (brand "none" skips it). Runs in the background: you get a receipt now and the video in a later message.',
  inputSchema: z.object({
    track_video_ids: z.array(id).min(1).max(60),
    visual_video_id: id,
    titles: z.array(z.string().max(100)).max(60).optional().describe('One title per track, in order. Leave out to use the file names'),
    crossfade_s: z.number().min(0).max(6).default(0),
    brand: z.enum(['channel', 'none']).default('channel').describe("'channel' adds the channel's logo; 'none' leaves it out"),
  }),
  label: { start: () => 'Making the long video', delta: (_i, p) => (p as { stage?: string | null }).stage ?? 'Making the long video', complete: () => 'Long video made' },
  task: runMediaJob,
});
