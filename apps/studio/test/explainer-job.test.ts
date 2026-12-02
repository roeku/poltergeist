/** The explainer job's preparation (item 42.4): narration timing from the transcript, the brand look, and what is refused. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const calls: { tool: string; args: Record<string, unknown> }[] = [];
let words: { w: string; start: number; end: number }[] = [];
let segVideo = 'a'.repeat(16);
vi.mock('../agent/lib/mcp.ts', () => ({
  callTool: async (_server: string, _ws: string, tool: string, args: Record<string, unknown>) => {
    calls.push({ tool, args });
    if (tool === 'get_transcript_segment') return { ok: true, data: { video_id: segVideo, duration_s: 20, words, truncated: false } };
    if (tool === 'prepare_audio') return { ok: true, data: { audio_id: 'audio_' + 'c'.repeat(16) } };
    if (tool === 'adopt_render') return { ok: true, data: { video_id: 'd'.repeat(16), filename: 'x.mp4' } };
    return { ok: false, error: { code: 'NOT_FOUND', message: tool } };
  },
}));
const { prepareExplainerStep, adoptExplainerStep } = await import('../agent/lib/job-steps.ts');
const scope = { workspace: 'w'.repeat(20), user: 'u1' };
const input = (over: Record<string, unknown> = {}) => ({
  video_id: 'a'.repeat(16),
  transcript_id: 'tr_' + 'b'.repeat(16),
  quality: 'standard' as const,
  brand: 'channel' as const,
  spec: { v: 1, title: 'Ghosts', scenes: [{ kind: 'title', title: 'Ghosts' }, { kind: 'statement', text: 'Not the fun kind', emphasis: 'fun', cue: 'not the fun kind' }, { kind: 'number', value: 5, label: 'ghosts', cue: 'five ghosts keep' }] },
  ...over,
});
beforeEach(() => {
  calls.length = 0;
  segVideo = 'a'.repeat(16);
  words = 'Every creator has ghosts, not the fun kind and the same five ghosts keep showing up and that is all of it'.split(' ').map((w, i) => ({ w, start: i * 0.9, end: i * 0.9 + 0.5 }));
  process.env.POLTERGEIST_RENDER_WORKER_URL = 'https://render.example';
  process.env.POLTERGEIST_RENDER_WORKER = '1';
});
afterEach(() => {
  vi.unstubAllGlobals();
});
describe('prepareExplainerStep', () => {
  it('times the scenes from the transcript and sends the render worker the aligned spec and the prepared audio', async () => {
    const r = await prepareExplainerStep(scope, input(), null);
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    expect(r.server).toBe('render');
    const spec = r.args.spec as { scenes: { startS: number }[]; narrationS: number };
    expect(spec.scenes.map((s) => s.startS)).toEqual([0, words[4]!.start, words[11]!.start]);
    expect(spec.narrationS).toBe(20);
    expect(r.args).toMatchObject({ audio_id: 'audio_' + 'c'.repeat(16), quality: 'standard' });
    expect(calls.map((c) => c.tool)).toEqual(['get_transcript_segment', 'prepare_audio']);
  });
  it('lists every cue that cannot be found, so one retry fixes them', async () => {
    const bad = input({ spec: { v: 1, title: 't', scenes: [{ kind: 'title', title: 'a' }, { kind: 'statement', text: 'x', cue: 'nobody said this' }, { kind: 'statement', text: 'y' }] } });
    const r = await prepareExplainerStep(scope, bad, null);
    expect(r.ok).toBe(false);
    if (!r.ok) expect((r.error.details as { fields: { field: string }[] }).fields.map((f) => f.field)).toEqual(['scenes.1.cue', 'scenes.2.cue']);
    expect(calls.some((c) => c.tool === 'prepare_audio')).toBe(false);
  });
  it('refuses a transcript of another file, markup as a scene, and a near-black palette', async () => {
    segVideo = 'f'.repeat(16);
    expect((await prepareExplainerStep(scope, input(), null)).ok).toBe(false);
    segVideo = 'a'.repeat(16);
    const html = input({ spec: { v: 1, title: 't', scenes: [{ kind: 'html', html: '<b>x</b>' }] } });
    expect((await prepareExplainerStep(scope, html, null)).ok).toBe(false);
    const dark = input();
    (dark.spec as Record<string, unknown>).palette = { fields: ['#0b0b12', '#111111'], accent: '#ffffff' };
    const r = await prepareExplainerStep(scope, dark, null);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.message).toMatch(/near-black/);
  });
  it("applies the channel's brand colours and font", async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ brand: {}, look: { palette: { fields: ['#ff00aa', '#ffffff'], accent: '#222222' }, font: 'Georgia' } }), { status: 200 }));
    const r = await prepareExplainerStep(scope, input(), 'ch_' + '1'.repeat(16));
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    expect(r.args.spec).toMatchObject({ palette: { fields: ['#ff00aa', '#ffffff'] }, font: 'Georgia' });
    expect(r.notes.join(' ')).toMatch(/brand kit/);
    const plain = await prepareExplainerStep(scope, input({ brand: 'none' }), 'ch_' + '1'.repeat(16));
    if (!plain.ok) throw new Error('plain');
    expect((plain.args.spec as { palette: { fields: string[] } }).palette.fields[0]).toBe('#ffd23f');
  });
});
describe('adoptExplainerStep', () => {
  it('turns the finished file into a source with the title as its name', async () => {
    const r = await adoptExplainerStep(scope, 'explainer_' + 'a'.repeat(16), 'Five ghosts');
    expect(r).toMatchObject({ ok: true, video: { video_id: 'd'.repeat(16) } });
    expect(calls[0]).toEqual({ tool: 'adopt_render', args: { explainer_id: 'explainer_' + 'a'.repeat(16), title: 'Five ghosts' } });
  });
});
