/**
 * show_library: puts the workspace library (uploads, imports and renders) in front of the person as a card with names, tags and
 * "Use this" buttons. Read-only. The agent's own lookups stay with `search_library`, which returns ids for the media tools.
 */
import '../lib/env.ts';
import { defineTool } from 'eve/tools';
import * as z from 'zod/v4';
import { showFromStudio } from '../lib/show.ts';
export default defineTool({
  description:
    'Show the workspace library as a card the user can browse: names, tags and a "Use this" button on each item. Use it when the user wants to look through or pick from their footage ("show my library", "what footage do I have"). ' +
    'Pass `query` and `tags` to narrow it. When "Use this" is pressed you get a message naming the item: find its id with `search_library`. Use `search_library` yourself when you only need an id.',
  inputSchema: z.object({ query: z.string().max(100).optional(), tags: z.array(z.string().max(32)).max(5).optional() }).strict(),
  label: { start: () => 'Opening the library' },
  async execute({ query, tags }, ctx) {
    return showFromStudio(ctx, 'library', { query, tags: tags?.join(',') });
  },
});
