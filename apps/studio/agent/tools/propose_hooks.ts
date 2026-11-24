/**
 * propose_hooks, ported from the Studio's AI SDK tool. The checks are the same shared code: ranges are moved onto words and
 * sentence boundaries, overlaps and extras dropped, lengths checked, and signal charts gathered for the hook card.
 */
import '../lib/env.ts';
import { defineTool } from 'eve/tools';
import { hooksForModel, proposeHooks, proposeHooksInput } from '../../src/lib/agent/hooks-tool.ts';
import { callerFor } from '../lib/mcp.ts';
import { currentWorkspace } from '../lib/user.ts';

export default defineTool({
  description:
    'Register your hook candidates for the user. Call this instead of only describing hooks in text. The Studio checks them against the real transcript: it moves each range onto whole words and sentence boundaries, drops overlapping ones and extras, ' +
    'checks each length against the requested duration, and shows the user a card with the signal charts. The result tells you what changed and what is still wrong. If it reports issues, fix the ranges and call it again with the corrected list. ' +
    'Use the video_id and transcript_id from inspect_video and transcribe_video, and analysis_id from analyze_signals.',
  inputSchema: proposeHooksInput,
  label: { start: ({ hooks }) => `Checking ${hooks.length} hook${hooks.length === 1 ? '' : 's'}` },
  async execute(input, ctx) {
    return proposeHooks(callerFor(currentWorkspace(ctx)), input, ctx.abortSignal);
  },
  // The card needs the chart data; the model needs only the verdict and the numbers.
  toModelOutput: (output) => ({ type: 'json', value: JSON.parse(JSON.stringify(hooksForModel(output))) }),
});
