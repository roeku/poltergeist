/**
 * search_library (Req 28.7): the workspace's uploads, imports and renders. The workspace comes from the turn's auth,
 * never from model input, and the Studio only answers for workspaces the signed-in user belongs to.
 */
import '../lib/env.ts';
import { defineTool } from 'eve/tools';
import * as z from 'zod/v4';
import { searchLibrary } from '../lib/library.ts';
import { currentUser, currentWorkspace } from '../lib/user.ts';

export default defineTool({
  description:
    "Search this workspace's library: every video the user uploaded or imported and every clip rendered, across all channels. Use it when the user mentions footage they used before (\"the podcast from last week\", \"my gameplay\"), or before asking them to upload something again. " +
    'Each result has a video_id (for sources) or clip_id (for renders) that the media tools take. An item with available=false is gone from the server: ask the user to upload or import it again.',
  inputSchema: z
    .object({
      query: z.string().max(100).optional().describe('Words from the name or a tag'),
      kind: z.enum(['video', 'audio', 'image', 'render', 'other']).optional(),
      tag: z.string().max(32).optional(),
      limit: z.number().int().min(1).max(50).default(20),
    })
    .strict(),
  label: { start: () => 'Searching the library' },
  async execute({ query, kind, tag, limit }, ctx) {
    return searchLibrary({ workspace: currentWorkspace(ctx), user: currentUser(ctx) }, { query, kind, tag, limit });
  },
});
