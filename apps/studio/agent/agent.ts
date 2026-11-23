/**
 * The Poltergeist agent (design 14.4). No default shell, file or web tools. The model is the signed-in user's own
 * (bring-your-own-key); task 32.2 resolves it from the user's encrypted settings through the Studio's internal API.
 */
import { defineAgent } from 'eve';
import { defineDynamic } from 'eve/models';

export default defineAgent({
  defaultTools: false,
  model: defineDynamic(() => {
    throw new Error('MODEL_NOT_CONFIGURED: add your model and key in Settings.');
  }),
});
