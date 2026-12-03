/**
 * Every tool name the agent may call: connection tools as eve names them (`<connection>__<tool>`) plus authored tools.
 * Built from the same allowlist as the connections, so the two cannot drift. Tested in test/agent-tools.test.ts.
 */
import { AGENT_TOOLS, connectionTools, STUDIO_ONLY_TOOLS } from '../../src/lib/router/allowlist.ts';

/** Tools authored in agent/tools/. Keep in step with that folder (the test checks it). */
export const AUTHORED_TOOLS = ['propose_hooks', 'transcribe_video', 'analyze_signals', 'render_clip', 'find_highlights', 'render_lofi', 'render_explainer', 'estimate_story_cost', 'narrate_story_scene', 'render_story_scene', 'create_clip_spec', 'get_clip_spec', 'update_clip_spec', 'undo_clip_spec', 'render_clip_spec', 'open_clip_editor', 'check_caption', 'get_channel', 'offer_choices', 'search_library', 'show_review_queue', 'show_schedule', 'show_connections', 'show_channel', 'list_channels', 'show_library', 'show_formats', 'prepare_invitation'] as const;
/** The tools eve gives each memory slot in agent/memory/ (`<slot>__save_memory`, `<slot>__remove_memory`). */
export const MEMORY_SLOTS = ['preferences'] as const;

const names = new Set<string>(AUTHORED_TOOLS);
for (const server of Object.keys(AGENT_TOOLS) as (keyof typeof AGENT_TOOLS)[]) {
  for (const tool of connectionTools(server)) names.add(`${server}__${tool}`);
}
for (const n of [...names]) if (STUDIO_ONLY_TOOLS.has(n.split('__').pop()!)) names.delete(n);

export const AGENT_TOOL_NAMES: ReadonlySet<string> = names;

/**
 * eve's own catalog tools: they look tools up and dispatch them, and a call through `eve__tool` is checked again under the
 * resolved tool's name, so allowing them opens nothing the list above does not.
 */
export const FRAMEWORK_TOOLS: ReadonlySet<string> = new Set(['eve__search', 'eve__tool', 'eve__skill', 'eve__task_wait', 'eve__task_cancel']);

export const MEMORY_TOOLS: ReadonlySet<string> = new Set(MEMORY_SLOTS.flatMap((slot) => [`${slot}__save_memory`, `${slot}__remove_memory`]));
export function toolAllowed(name: string): boolean {
  return AGENT_TOOL_NAMES.has(name) || FRAMEWORK_TOOLS.has(name) || MEMORY_TOOLS.has(name);
}
