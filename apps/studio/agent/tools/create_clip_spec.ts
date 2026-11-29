/** create_clip_spec: the first revision of a clip's spec, from a range of an ingested video (design 14.7). */
import '../lib/env.ts';
import { defineTool } from 'eve/tools';
import * as z from 'zod/v4';
import { specCall } from '../lib/clip-spec.ts';
import { currentChannel, currentUser, currentWorkspace } from '../lib/user.ts';
export default defineTool({
  description:
    'Create the editable spec of a clip: its range, 9:16 crop, caption words and style. It is the clip that the user can open in the visual editor and that you change with update_clip_spec. ' +
    'Give the video_id, the range, and the transcript_id so the caption words are filled in. reframe "face" starts from the face track, "center" and "blur" need no detection. Returns the spec (revision 1) with clip_id. Render it with render_clip_spec.',
  inputSchema: z
    .object({
      video_id: z.string().regex(/^[0-9a-f]{16}$/),
      start_s: z.number().min(0),
      end_s: z.number().positive(),
      transcript_id: z.string().regex(/^tr_[0-9a-f]{16}$/).optional(),
      reframe: z.enum(['face', 'center', 'blur']).default('center'),
      profile: z.enum(['default', 'x']).default('default'),
      title: z.string().max(120).optional(),
      hook_id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional(),
    })
    .strict(),
  label: { start: () => 'Setting up the clip', complete: () => 'Clip set up' },
  async execute(input, ctx) {
    return specCall({ workspace: currentWorkspace(ctx), user: currentUser(ctx), channel: currentChannel(ctx) }, { action: 'create', ...input });
  },
});
