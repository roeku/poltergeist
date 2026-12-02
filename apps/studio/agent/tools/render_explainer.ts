/** Turns a narration into a 16:9 explainer video, as a background task (design 14.6). The agent writes scenes; it never writes markup. */
import { defineWorkflowTool } from 'eve/tools';
import { z } from 'zod';
import { explainerSchema, MAX_SCENES } from '@poltergeist/clip-spec/explainer';
import { runMediaJob } from '../lib/job-workflow.ts';
export default defineWorkflowTool({
  description:
    'Make a 16:9 explainer video (1920x1080) from a narration. First ingest the narration audio (media__ingest_upload) and transcribe it (transcribe_video). Then give the scenes: each one has a kind (title, statement, steps, number, contrast, quote), its short on-screen words, and a cue, the first words the narrator says where the scene begins, copied from the transcript in order. ' +
    'The scene start times and the moment each word appears come from the transcript, never from you, so write no times. Aim for a new scene every 2 to 4 seconds of narration (at least 1.2 s), short words, one idea each, and pick the key word of a statement as its emphasis: it is shown huge. ' +
    `Up to ${MAX_SCENES} scenes. Leave palette and font out: the look is a flat colour field per scene, and a channel's brand kit sets colours and font by itself (brand "none" skips it). Write no HTML or markup of any kind. ` +
    'The result is a normal source: its video_id works with transcribe_video, find_highlights and render_clip, so you can cut it into vertical clips next. Runs in the background: you get a receipt now and the video, on a card, in a later message.',
  inputSchema: z.object({
    video_id: z.string().regex(/^[0-9a-f]{16}$/).describe('The ingested narration audio'),
    transcript_id: z.string().regex(/^tr_[0-9a-f]{16}$/).describe("transcribe_video's id for that audio"),
    spec: explainerSchema,
    quality: z.enum(['draft', 'standard']).default('standard'),
    brand: z.enum(['channel', 'none']).default('channel'),
  }).strict(),
  label: { start: () => 'Making the explainer', delta: (_i, p) => (p as { stage?: string | null }).stage ?? 'Making the explainer', complete: () => 'Explainer made' },
  task: runMediaJob,
});
