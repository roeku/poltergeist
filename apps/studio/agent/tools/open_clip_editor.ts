/** open_clip_editor: shows the visual editor for a clip, inline in the chat (design 14.9). It returns at once; the Studio draws the editor. */
import '../lib/env.ts';
import { defineTool } from 'eve/tools';
import * as z from 'zod/v4';
export default defineTool({
  description:
    'Open the visual editor for a clip spec in the chat, so the user can drag the range, the crop box or edit the captions themselves. Use it when the user wants to adjust something by hand, or when a change is easier to show than to describe. ' +
    'editor picks the tab to start on. Pass analysis_id (from analyze_signals) so the range editor shows the signal lanes, and transcript_id so it can pick words. After the user presses Apply you get a message saying what changed: read the clip again with get_clip_spec before doing anything else to it. The editor itself changes nothing until the user applies.',
  inputSchema: z
    .object({
      clip_id: z.string().regex(/^cs_[0-9a-f]{16}$/),
      editor: z.enum(['range', 'reframe', 'captions']).default('range'),
      analysis_id: z.string().regex(/^sg_[0-9a-f]{16}$/).optional(),
      transcript_id: z.string().regex(/^tr_[0-9a-f]{16}$/).optional(),
    })
    .strict(),
  label: { start: () => 'Opening the editor', complete: () => 'Editor opened' },
  async execute(input) {
    return { type: 'clip_editor', clip_id: input.clip_id, editor: input.editor, analysis_id: input.analysis_id ?? null, transcript_id: input.transcript_id ?? null, note: 'The editor is shown to the user. Wait for their message before changing the clip.' };
  },
});
