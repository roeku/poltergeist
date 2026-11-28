/**
 * offer_choices: shows the user a question with buttons. It returns at once; the click arrives as the user's next message.
 * The Studio draws the card from this call's input (src/lib/client/eve-adapter.ts), so nothing here reaches a server.
 */
import '../lib/env.ts';
import { defineTool } from 'eve/tools';
import { offerChoicesInput } from '../../src/lib/agent/choices.ts';
export default defineTool({
  description:
    'Ask the user a question that has a few discrete answers (2 to 6), such as which length, which hook or which account. ' +
    'They see buttons plus a free-text box, and the answer they choose arrives as their next message. Write each option as a short, complete reply. ' +
    'After calling it, stop and wait: do not repeat the question or the options in your text.',
  inputSchema: offerChoicesInput,
  label: { start: () => 'Asking you to choose' },
  async execute({ question, options }) {
    return { type: 'choices', question, options, note: 'The user sees buttons. Their answer arrives as their next message. Wait for it.' };
  },
});
