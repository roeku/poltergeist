/** Draws an illustrated 9:16 story video frame by frame from a narration, as a background task (design 14.6, 14.17). The agent writes shots; it never writes coordinates, colours or markup. */
import { defineWorkflowTool } from 'eve/tools';
import { z } from 'zod';
import { storyInputSchema, MAX_STORY_SHOTS } from '@poltergeist/clip-spec/story';
import { runMediaJob } from '../lib/job-workflow.ts';
export default defineWorkflowTool({
  description:
    'Draw an illustrated vertical story video (1080x1920) from a narration, with no footage. First ingest the narration audio (media__ingest_upload) and transcribe it (transcribe_video). Then write the story: a title, place (sea or land), time (night or day), the cast you invent (by appearance only: head, build, hair, facial, era, costume; never a real person, show or place), and shots. ' +
    'Each shot has a framing (establishing_wide, subject_from_below, object_closeup, person_close, group_2_3, figure_on_path, interior, empty_mood), up to 6 things (a kind such as tower, building, boat, rock, cliff, path, pole, jetty, door, bed, clock, coat_hook, lamp, table or chair, or any plain noun, which is drawn as the nearest kind and reported as a gap), cast members by id, an optional label, a camera move and a transition, and a cue: the first words the narrator says where the shot begins, copied from the transcript in order (every shot after the first needs one). ' +
    `Shot start times and caption word times come from the transcript, never from you, so write no times, positions, colours, HTML or markup. A shot lasts at least 1.2 s; aim for one every 3 to 6 seconds. Up to ${MAX_STORY_SHOTS} shots. ` +
    'pack picks the look: flat-vector (clean flat shapes) or ink-cel (inked, shaded). The result lists notes: anything the renderer could not draw as written, in plain words. Tell the person about each note. Runs in the background: you get a receipt now and the video, on a card, in a later message.',
  inputSchema: z.object({
    video_id: z.string().regex(/^[0-9a-f]{16}$/).describe('The ingested narration audio'),
    transcript_id: z.string().regex(/^tr_[0-9a-f]{16}$/).describe("transcribe_video's id for that audio"),
    story: storyInputSchema,
    pack: z.enum(['flat-vector', 'ink-cel']).default('flat-vector'),
  }).strict(),
  label: { start: () => 'Drawing the story', delta: (_i, p) => (p as { stage?: string | null }).stage ?? 'Drawing the story', complete: () => 'Story drawn' },
  task: runMediaJob,
});
