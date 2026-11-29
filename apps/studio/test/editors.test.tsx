/** Task 34.6: the editors' logic and what each renders. Interaction in a real browser is in e2e/clip-editor.spec.ts. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { applyOps, newClipSpec, type ClipSpec } from '@poltergeist/clip-spec';
import { CaptionEditor } from '../src/components/editor/CaptionEditor.tsx';
import { previewHtml } from '../src/components/editor/PreviewPlayer.tsx';
import { RangeEditor, SignalLanes } from '../src/components/editor/RangeEditor.tsx';
import { CropBox, ReframeEditor } from '../src/components/editor/ReframeEditor.tsx';
import { appliedMessage, clampBottom, cropBox, diffSpecs, laneLabel, lineDiff, moveBox, nudgeWord, summarizeOps } from '../src/lib/editor/model.ts';
const words = Array.from({ length: 12 }, (_, i) => ({ text: `word${i}`, start: 10 + i, end: 10.8 + i }));
function base(): ClipSpec {
  const r = newClipSpec({ clipId: 'cs_' + '5'.repeat(16), source: { videoId: 'a'.repeat(16), durationS: 120, width: 1920, height: 1080 }, range: { startS: 10, endS: 30 }, words, mode: 'face', keyframes: [{ t: 10, x: 0.1, y: 0, w: 0.3164, h: 1 }, { t: 20, x: 0.5, y: 0, w: 0.3164, h: 1 }] });
  if (!r.ok) throw new Error('spec');
  return r.spec;
}
const html = (node: React.ReactNode) => renderToStaticMarkup(node);
const text = (h: string) => h.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&apos;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');
describe('editor model', () => {
  it('labels the neural signal as a prediction, never as retention', () => {
    expect(laneLabel('neural_engagement')).toBe('predicted response');
    expect(laneLabel('neural_novelty')).toBe('predicted novelty');
    for (const n of ['neural_engagement', 'neural_novelty', 'loudness', 'speech_rate', 'face_presence']) expect(laneLabel(n)).not.toMatch(/retention|measured|audience/i);
  });
  it('turns the difference between two specs into ops that applyOps accepts, and nothing for no change', () => {
    const a = base();
    expect(diffSpecs(a, a)).toEqual([]);
    const b: ClipSpec = { ...a, range: { startS: 12, endS: 28 }, captions: { ...a.captions, groupSize: 2, style: { ...a.captions.style, fontSizePx: 90 }, words: a.captions.words.map((w, i) => (i === 0 ? { ...w, text: 'edited' } : w)), overrides: { w1: { color: '#ff0000' } } }, title: 'T' };
    const ops = diffSpecs(a, b);
    expect(ops.map((o) => o.op)).toEqual(['set_range', 'set_caption_words', 'set_group_size', 'set_caption_style', 'set_word_override', 'set_title']);
    const r = applyOps(a, ops);
    expect(r.ok, JSON.stringify(!r.ok && r.problems)).toBe(true);
    if (r.ok) expect(r.spec).toMatchObject({ rev: 2, range: { startS: 12, endS: 28 }, title: 'T', captions: { groupSize: 2, style: { fontSizePx: 90 } } });
  });
  it('sums a change up in words for the chat, without any caption text', () => {
    const a = base();
    const s = summarizeOps([{ op: 'set_range', startS: 12, endS: 28 }, { op: 'set_caption_words', words: [{ id: 'w0', text: 'secret words here', start: 12, end: 13 }] }], a);
    expect(s).toBe('range 12.0 to 28.0 s (was 10.0 to 30.0 s); caption words and timing');
    expect(s).not.toContain('secret');
    expect(appliedMessage('cs_' + '5'.repeat(16), s, 2)).toMatch(/^I changed clip cs_5{16}: range 12.0 to 28.0 s .* \(rev 2\)\./);
  });
  it('keeps crop boxes 9:16 and inside the frame, and caption times in order and inside the clip', () => {
    expect(cropBox(0.5, 1920, 1080)).toEqual({ x: 0.342, y: 0, w: 0.316, h: 1 });
    expect(cropBox(0, 1920, 1080).x).toBe(0);
    expect(cropBox(1, 1920, 1080).x + cropBox(1, 1920, 1080).w).toBeCloseTo(1, 3);
    expect(moveBox({ x: 0.5, y: 0, w: 0.3, h: 1 }, 0.9).x).toBe(0.7);
    expect(moveBox({ x: 0.5, y: 0, w: 0.3, h: 1 }, -0.9).x).toBe(0);
    const ws = base().captions.words;
    const range = { startS: 10, endS: 30 };
    expect(nudgeWord(ws, 'w1', 'start', 0.05, range)[1]!.start).toBeCloseTo(11.05, 3);
    expect(nudgeWord(ws, 'w1', 'start', -5, range)[1]!.start).toBe(10); // stops at the start of the clip
    expect(nudgeWord(ws, 'w5', 'start', 0.5, range)[5]!.start).toBeCloseTo(15.5, 3);
    expect(nudgeWord(ws, 'w5', 'end', -5, range)).toBe(ws); // would end before it starts
    expect(nudgeWord(ws, 'nope', 'start', 1, range)).toBe(ws);
    expect(nudgeWord(ws, 'w1', 'end', -5, range)).toBe(ws); // would end before it starts
    expect(nudgeWord(ws, 'w0', 'start', -5, range)).toEqual(ws.map((w, i) => (i === 0 ? { ...w, start: 10 } : w)));
    expect(clampBottom(100)).toBe(672);
    expect(clampBottom(5000)).toBe(1700);
  });
  it('diffs two JSON texts line by line', () => {
    const d = lineDiff('a\nb\nc', 'a\nx\nc\nd');
    expect(d.filter((x) => x.sign !== ' ')).toEqual([{ sign: '-', text: 'b' }, { sign: '+', text: 'x' }, { sign: '+', text: 'd' }]);
    expect(lineDiff('same', 'same').every((x) => x.sign === ' ')).toBe(true);
  });
});
describe('preview', () => {
  const proxy = { proxyId: 'proxy_' + 'a'.repeat(16), relativePath: 'proxies/proxy_aaaaaaaaaaaaaaaa.mp4', sourceStartS: 9, sourceEndS: 31 };
  it('builds the composition from the spec over the proxy, with the footage offset inside the proxy', () => {
    const h = previewHtml(base(), proxy)!;
    expect(h).toContain('src="/api/clips/proxies/proxy_aaaaaaaaaaaaaaaa.mp4"');
    expect(h).toContain('data-media-start="1"');
    expect(h).toContain('/vendor/gsap.min.js');
    const outside = h.replace(/<script type="application\/json"[^>]*>[\s\S]*?<\/script>/, ''); // caption text lives in the JSON block only
    expect(outside).not.toContain('word0');
  });
  it('says no when the range goes outside what the proxy holds', () => {
    const wider = applyOps(base(), [{ op: 'set_range', startS: 5, endS: 30 }]);
    if (!wider.ok) throw new Error('ops');
    expect(previewHtml(wider.spec, proxy)).toBeNull();
  });
  it('keeps caption text from becoming markup', () => {
    const r = applyOps(base(), [{ op: 'set_caption_words', words: [{ id: 'w0', text: '</script><img src=x onerror=alert(1)>', start: 11, end: 12 }] }]);
    if (!r.ok) throw new Error('ops');
    const h = previewHtml(r.spec, proxy)!;
    expect(h).not.toContain('<img src=x');
    expect(h.match(/<script/g)).toHaveLength(3);
  });
  it('serves the vendored GSAP that the preview loads, byte for byte the pinned one', () => {
    const vendored = readFileSync(resolve(import.meta.dirname, '../public/vendor/gsap.min.js'));
    const pinned = readFileSync(resolve(import.meta.dirname, '../../../node_modules/gsap/dist/gsap.min.js'));
    expect(vendored.equals(pinned)).toBe(true);
  });
});
describe('editors render', () => {
  it('range: the region host, the length with its limits, nudge buttons, and the transcript picker only with a transcript', () => {
    const h = html(<RangeEditor spec={base()} onChange={() => undefined} />);
    expect(h).toContain('data-testid="waveform"');
    expect(text(h)).toContain('20.0 s');
    expect(text(h)).toContain('1 to 180 s');
    expect(h).toContain('aria-label="Start 0.5 s earlier"');
    expect(h).not.toContain('Transcript picker');
    expect(html(<RangeEditor spec={base()} onChange={() => undefined} transcriptId={'tr_' + 'a'.repeat(16)} />)).toContain('Transcript picker');
  });
  it('signal lanes: the neural lane says predicted response and no lane says retention; without data it says how to get some', () => {
    const lanes = [
      { name: 'loudness', values: [1, 2, 3], stepS: 1, startS: 0 },
      { name: 'neural_engagement', values: [0.2, 0.5, 0.4], stepS: 1, startS: 0 },
    ];
    const h = html(<SignalLanes lanes={lanes} />);
    expect(text(h)).toContain('predicted response');
    expect(text(h)).toContain('loudness');
    expect(text(h)).not.toMatch(/retention|neural_engagement/i);
    expect(text(html(<SignalLanes lanes={[]} />))).toContain('No signals yet');
  });
  it('reframe: the framing choice, the face-track button, the keyframe list and a crop box with a slider role', () => {
    const h = html(<ReframeEditor spec={base()} onChange={() => undefined} />);
    expect(text(h)).toContain('Start from the face track');
    expect(h).toContain('aria-label="Keyframes"');
    expect(text(h)).toContain('box at');
    const box = html(<CropBox box={{ x: 0.2, y: 0, w: 0.3, h: 1 }} onChange={() => undefined}><span /></CropBox>);
    expect(box).toContain('role="slider"');
    expect(box).toContain('aria-valuenow="35"');
  });
  it('captions: words with timing, group size, on/off, and the other tabs', () => {
    const spec = base();
    const h = html(<CaptionEditor spec={spec} saved={spec} onChange={() => undefined} />);
    expect(h).toContain('aria-label="Caption words"');
    expect(h).toContain('aria-label="Text of word w0"');
    expect(text(h)).toContain('Words per caption');
    expect(text(h)).toContain('Captions on');
    for (const t of ['Words', 'Style', 'Advanced']) expect(text(h)).toContain(t);
    const none = { ...spec, captions: { ...spec.captions, words: [] } };
    expect(text(html(<CaptionEditor spec={none} saved={none} onChange={() => undefined} />))).toContain('There are no words in this range');
  });
});
