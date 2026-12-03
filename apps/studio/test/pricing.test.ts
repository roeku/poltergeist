/** Rough cost estimates for a story's model spend and its ElevenLabs narration (design 14.17). These are reference
 * numbers, never the real bill: the math itself (tokens from characters, $ from tokens, credits from characters) is
 * what is locked down here. */
import { describe, expect, it } from 'vitest';
import { ELEVENLABS_CREDITS_PER_CHAR, estimateModelCost, estimateNarrationCost, estimateTokens, priceFor } from '../src/lib/agent/pricing.ts';

describe('estimateTokens', () => {
  it('is about one token per four characters', () => {
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens('a')).toBe(1); // rounds up: even a sliver of text costs at least one token
    expect(estimateTokens('a'.repeat(400))).toBe(100);
    expect(estimateTokens('a'.repeat(401))).toBe(101);
  });
});

describe('priceFor', () => {
  it('finds a known model exactly', () => {
    const r = priceFor('anthropic', 'claude-sonnet-4.6');
    expect(r).toEqual({ price: { inputPerMTok: 3, outputPerMTok: 15 }, exact: true });
  });
  it('falls back to the provider rate for an unknown model id, and flags it as not exact', () => {
    const r = priceFor('anthropic', 'claude-made-up-model-9000');
    expect(r.exact).toBe(false);
    expect(r.price.inputPerMTok).toBeGreaterThan(0);
  });
  it('falls back to free for openai-compatible, never guessing a cloud rate', () => {
    const r = priceFor('openai-compatible', 'whatever-local-model');
    expect(r).toEqual({ price: { inputPerMTok: 0, outputPerMTok: 0 }, exact: false });
  });
});

describe('estimateModelCost', () => {
  it('prices input and output tokens separately at the model\'s own rate', () => {
    // claude-sonnet-4.6: $3 in / $15 out per MTok. 4000 chars -> 1000 input tokens; 500 output tokens.
    const est = estimateModelCost('anthropic', 'claude-sonnet-4.6', 'x'.repeat(4000), 500);
    expect(est.inputTokens).toBe(1000);
    expect(est.outputTokens).toBe(500);
    const expectedUsd = (1000 * 3 + 500 * 15) / 1_000_000;
    expect(est.usd).toBeCloseTo(expectedUsd, 6);
    expect(est.priceKnown).toBe(true);
  });
  it('reports priceKnown false when it had to use the provider fallback', () => {
    const est = estimateModelCost('google', 'gemini-not-a-real-model', 'hello', 100);
    expect(est.priceKnown).toBe(false);
  });
  it('is never negative and scales with input length', () => {
    const short = estimateModelCost('openai', 'gpt-5', 'hi', 10);
    const long = estimateModelCost('openai', 'gpt-5', 'hi'.repeat(1000), 10);
    expect(short.usd).toBeGreaterThanOrEqual(0);
    expect(long.usd).toBeGreaterThan(short.usd);
  });
});

describe('estimateNarrationCost', () => {
  it('is one credit per character at the default rate', () => {
    const est = estimateNarrationCost('x'.repeat(1000));
    expect(est.characters).toBe(1000);
    expect(est.credits).toBe(1000 * ELEVENLABS_CREDITS_PER_CHAR);
  });
  it('gives a low-high USD band, not one invented number, and low is never above high', () => {
    const est = estimateNarrationCost('The lamp had burned for sixty years.');
    expect(est.usdLow).toBeGreaterThan(0);
    expect(est.usdHigh).toBeGreaterThan(0);
    expect(est.usdLow).toBeLessThanOrEqual(est.usdHigh);
  });
  it('is zero for empty text', () => {
    const est = estimateNarrationCost('');
    expect(est.characters).toBe(0);
    expect(est.credits).toBe(0);
    expect(est.usdLow).toBe(0);
    expect(est.usdHigh).toBe(0);
  });
  it('scales linearly with narration length', () => {
    const short = estimateNarrationCost('x'.repeat(100));
    const long = estimateNarrationCost('x'.repeat(1000));
    expect(long.credits).toBe(short.credits * 10);
    expect(long.usdHigh).toBeCloseTo(short.usdHigh * 10, 6);
  });
});
