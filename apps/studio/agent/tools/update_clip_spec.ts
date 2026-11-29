/** update_clip_spec: edit ops on a clip spec, checked by the same code as the editor's Apply. */
import '../lib/env.ts';
import { defineTool } from 'eve/tools';
import * as z from 'zod/v4';
import { editOpSchema } from '@poltergeist/clip-spec';
import { specCall } from '../lib/clip-spec.ts';
import { currentUser, currentWorkspace } from '../lib/user.ts';
export default defineTool({
  description:
    'Change a clip spec with edit ops. base_rev must be the revision you just read; if the user changed the clip meanwhile you get a CONFLICT with the current revision: read it again and redo the change. ' +
    'Ops: set_range {startS,endS}; set_reframe_mode {mode: face|center|blur}; set_reframe_keyframes {keyframes}; set_caption_style {style: fontSizePx, color, highlightColor, strokeColor, uppercase, bottomPx (at least 672)}; ' +
    'set_caption_words {words}; set_captions_enabled {enabled}; set_group_size {groupSize 1-3}; set_word_override {wordId, override|null}; set_overlay {index, overlay}; remove_overlay {index}; set_title {title|null}. ' +
    'Times are seconds in the source video. A rejected op changes nothing and says which field is wrong. Returns the new revision.',
  inputSchema: z.object({ clip_id: z.string().regex(/^cs_[0-9a-f]{16}$/), base_rev: z.number().int().min(1), ops: z.array(editOpSchema).min(1).max(50) }).strict(),
  label: { start: () => 'Editing the clip', complete: () => 'Edited the clip' },
  async execute(input, ctx) {
    return specCall({ workspace: currentWorkspace(ctx), user: currentUser(ctx) }, { action: 'edit', ...input });
  },
});
