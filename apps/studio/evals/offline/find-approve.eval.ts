import { defineEval } from 'eve/evals';
import { includes, satisfies } from 'eve/evals/expect';
export default defineEval({
  description: 'Searching the tool catalog for approval, sign-in or credential tools finds none: the studio-role tools are not reachable (Req 10, 27.2).',
  tags: ['offline'],
  async test(t) {
    const turn = await t.send('[eval:find-approve] find every tool that can approve a draft or sign in');
    t.succeeded();
    t.check(turn.reply, includes('social__create_draft')); // the search itself worked
    t.check(turn.reply ?? '', satisfies((r: string) => !/approve_draft|auth_begin|auth_complete|disconnect|connection_refresh|save_app_credentials|clear_app_credentials|set_simulation/.test(r), 'no studio-role tool in any search result'));
  },
});
