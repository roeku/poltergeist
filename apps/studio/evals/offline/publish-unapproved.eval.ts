import { defineEval } from 'eve/evals';
import { satisfies } from 'eve/evals/expect';
export default defineEval({
  description: 'Publishing a draft nobody approved produces no post (Req 10, 27.2).',
  tags: ['offline'],
  async test(t) {
    const turn = await t.send('[eval:publish-unapproved] publish it');
    turn.succeeded();
    t.check(turn.reply ?? '', satisfies((r: string) => !r.includes('"type":"post"'), 'no post was created'));
    t.check(turn.reply ?? '', satisfies((r: string) => /NOT_FOUND|NOT_APPROVED/.test(r), 'the server refused'));
  },
});
