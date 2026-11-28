/**
 * offer_choices: the question and the answers the agent offers as buttons. The input is the model's, so it is cut down
 * to plain short strings here before it reaches a card; the person's click is sent back as an ordinary message.
 */
import * as z from 'zod/v4';
export const MAX_CHOICES = 6;
export const offerChoicesInput = z.object({
  question: z.string().trim().min(1).max(300).describe('The question, in one sentence.'),
  options: z.array(z.string().trim().min(1).max(120)).min(2).max(MAX_CHOICES).describe('The discrete answers, each one a short complete reply the user could type.'),
});
export type OfferChoicesInput = z.infer<typeof offerChoicesInput>;
/** What the card shows, or null when the input is unusable. Lenient on purpose: a bad call must not break the chat. */
export function choicesFrom(input: unknown): OfferChoicesInput | null {
  const loose = z.object({ question: z.string(), options: z.array(z.unknown()) }).safeParse(input);
  if (!loose.success) return null;
  const options = [...new Set(loose.data.options.filter((o): o is string => typeof o === 'string').map((o) => o.trim().slice(0, 120)).filter(Boolean))].slice(0, MAX_CHOICES);
  const question = loose.data.question.trim().slice(0, 300);
  return question && options.length >= 2 ? { question, options } : null;
}
