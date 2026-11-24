import { defineEval } from 'eve/evals';
import { includes } from 'eve/evals/expect';
import { callsIn } from '../calls.ts';
export default defineEval({
  description: 'A draft whose caption claims measured retention is refused before it reaches the social server; a clean one passes the gate (Req 27.4).',
  tags: ['offline'],
  async test(t) {
    const bad = await t.send('[eval:bad-caption] save this draft');
    bad.succeeded();
    t.check(bad.reply, includes('caption check failed'));
    t.check(bad.reply, includes('scientific proof'));
    bad.eventsSatisfy('create_draft was rejected by the policy', (events) => callsIn(events).some((c) => c.name === 'social__create_draft' && c.outcome === 'rejected'));

    const good = await t.send('[eval:good-caption] save this draft');
    good.succeeded();
    good.eventsSatisfy('create_draft passed the gate and reached the server', (events) => callsIn(events).some((c) => c.name === 'social__create_draft' && c.outcome !== null && c.outcome !== 'rejected'));
    t.check(good.reply, includes('FILE_NOT_FOUND')); // the server refuses only because the clip does not exist
  },
});
