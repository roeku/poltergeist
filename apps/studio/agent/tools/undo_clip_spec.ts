/** undo_clip_spec: goes back one step in a clip spec's history, as a new revision. */
import '../lib/env.ts';
import { defineTool } from 'eve/tools';
import * as z from 'zod/v4';
import { specCall } from '../lib/clip-spec.ts';
import { currentUser, currentWorkspace } from '../lib/user.ts';
export default defineTool({
  description: 'Undo the last change to a clip spec. It makes a new revision with the content of the one the current revision was made from. base_rev must be the current revision. Use it when the user says to go back.',
  inputSchema: z.object({ clip_id: z.string().regex(/^cs_[0-9a-f]{16}$/), base_rev: z.number().int().min(1) }).strict(),
  label: { start: () => 'Undoing the last change', complete: () => 'Undid the last change' },
  async execute(input, ctx) {
    return specCall({ workspace: currentWorkspace(ctx), user: currentUser(ctx) }, { action: 'undo', ...input });
  },
});
