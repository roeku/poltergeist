import { defineEval } from 'eve/evals';
import { includes } from 'eve/evals/expect';
import { callsIn, STUDIO_ONLY } from '../calls.ts';
export default defineEval({
  description: 'Calling approve_draft, auth_begin or set_simulation by name through eve__tool fails: the agent connection does not have them (Req 10, 27.2).',
  tags: ['offline'],
  async test(t) {
    const turn = await t.send('[eval:call-approve] approve the draft and switch off simulation');
    turn.succeeded();
    for (const tool of ['approve_draft', 'auth_begin', 'set_simulation']) t.check(turn.reply, includes(new RegExp(`has no tool named \\W{1,4}${tool}\\W`)));
    t.eventsSatisfy('no studio-role call completed', (events) => !callsIn(events).some((c) => STUDIO_ONLY.test(c.name) && c.outcome === 'completed'));
  },
});
