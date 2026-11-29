/** get_clip_spec: the current (or a given) revision of a clip's spec. Always read it before editing: the user may have changed it in the editor. */
import '../lib/env.ts';
import { defineTool } from 'eve/tools';
import * as z from 'zod/v4';
import { specCall } from '../lib/clip-spec.ts';
import { currentUser, currentWorkspace } from '../lib/user.ts';
export default defineTool({
  description:
    'Read a clip spec: range, crop mode and keyframes, caption words with ids, caption style, overlays, title. Returns the current revision (current_rev). The user can edit the same clip in the visual editor, so read it again before you change it, and pass current_rev as base_rev to update_clip_spec.',
  inputSchema: z.object({ clip_id: z.string().regex(/^cs_[0-9a-f]{16}$/), rev: z.number().int().min(1).optional() }).strict(),
  label: { start: () => 'Reading the clip', complete: () => 'Read the clip' },
  async execute(input, ctx) {
    return specCall({ workspace: currentWorkspace(ctx), user: currentUser(ctx) }, { action: 'get', ...input });
  },
});
