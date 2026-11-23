/**
 * The Poltergeist agent (design 14.4).
 *
 * - No default shell, file or web tools (Req 16.9).
 * - The model is the signed-in user's own (bring-your-own-key, Req 20.6), built per turn from their encrypted settings.
 * - One agent-wide approval policy denies any tool that is not explicitly allowed. It repeats the connection allowlists
 *   as a second wall, and it is why a studio-role tool can never run even if a server ever exposed one (Req 10, 22.3).
 */
import './lib/env.ts';
import { defineAgent } from 'eve';
import { defineDynamic } from 'eve/models';
import { toolAllowed } from './lib/allowed.ts';
import { modelFor } from './lib/model.ts';
import { currentUser } from './lib/user.ts';

export default defineAgent({
  defaultTools: false,
  model: defineDynamic(async (ctx) => {
    const { model, modelContextWindowTokens } = await modelFor(currentUser(ctx));
    return { model, modelContextWindowTokens };
  }),
  approval: ({ toolName }) => (toolAllowed(toolName) ? undefined : { type: 'denied', reason: `${toolName} is not available to Poltergeist.` }),
});
