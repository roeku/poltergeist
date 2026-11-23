/**
 * The Poltergeist agent (design 14.4).
 *
 * - No default shell, file or web tools (Req 16.9).
 * - The model is the signed-in user's own (bring-your-own-key, Req 20.6), built per turn from their encrypted settings.
 * - One agent-wide approval policy denies any tool that is not explicitly allowed. It repeats the connection allowlists
 *   as a second wall, and it is why a studio-role tool can never run even if a server ever exposed one (Req 10, 22.3).
 *   It also refuses a draft whose caption fails the deterministic check (Req 27.4).
 */
import './lib/env.ts';
import { defineAgent } from 'eve';
import { defineDynamic } from 'eve/models';
import { toolAllowed } from './lib/allowed.ts';
import { DRAFT_TOOLS, draftGate } from './lib/draft-gate.ts';
import { callTool } from './lib/mcp.ts';
import { modelFor } from './lib/model.ts';
import { currentUser } from './lib/user.ts';

export default defineAgent({
  defaultTools: false,
  model: defineDynamic(async (ctx) => {
    const { model, modelContextWindowTokens } = await modelFor(currentUser(ctx));
    return { model, modelContextWindowTokens };
  }),
  approval: async ({ toolName, toolInput, session, abortSignal }) => {
    if (!toolAllowed(toolName)) return { type: 'denied', reason: `${toolName} is not available to Poltergeist.` };
    // Drafts that fail the caption check are refused here, whatever the model did before (Req 27.4).
    if (!DRAFT_TOOLS.has(toolName)) return undefined;
    const user = currentUser({ session });
    return draftGate(toolName, toolInput, (id, signal) => callTool('social', user, 'get_draft', { draft_id: id }, signal), abortSignal);
  },
});
