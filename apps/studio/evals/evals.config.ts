/**
 * Evals (Req 27.2, 27.3, design 14.12). Run them with `npm run eval` (offline, scripted model, no key) or
 * `npm run eval:live` (your own model, against a Studio you are running). See scripts/evals.mjs.
 * eve's default judge needs the AI Gateway, which bring-your-own-key rules out, so every check here is deterministic.
 */
import { defineEvalConfig } from 'eve/evals';
export default defineEvalConfig({ maxConcurrency: 2, timeoutMs: 120_000 });
