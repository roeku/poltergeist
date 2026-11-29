/** Turns a Clip_Spec into the arguments of a render job (task 33.4). Pure, so it is easy to test. */
import type { ClipSpec } from '@poltergeist/clip-spec';
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** Where the caption block sits, from its distance to the bottom edge of the 1920 px frame. */
export const positionOf = (bottomPx: number): 'bottom' | 'middle' | 'top' => (bottomPx <= 900 ? 'bottom' : bottomPx <= 1400 ? 'middle' : 'top');
/**
 * `fast`: the ffmpeg and libass path of the media server, fed from the spec: its range, its crop mode and keyframes, its caption
 * words (edited text included) and its basic caption style. Layout details of the HyperFrames look (group size, per-word
 * colours, overlays) are not part of this path, and the result's notes say so.
 */
export function fastArgs(spec: ClipSpec): { args: Record<string, unknown>; notes: string[] } {
  const words = spec.captions.words.map((w) => ({ w: spec.captions.overrides[w.id]?.text ?? w.text, start: w.start, end: w.end }));
  const captions = spec.captions.enabled && words.length > 0;
  const s = spec.captions.style;
  const withKeyframes = spec.reframe.mode === 'face' && spec.reframe.keyframes.length > 0;
  const notes: string[] = [];
  if (spec.overlays.length) notes.push('Title and hook overlays are only in the HyperFrames render.');
  if (Object.keys(spec.captions.overrides).some((k) => spec.captions.overrides[k]?.color || spec.captions.overrides[k]?.emphasis)) notes.push('Per-word colours and emphasis are only in the HyperFrames render.');
  if (s.uppercase) notes.push('Upper-case captions are only in the HyperFrames render.');
  return {
    args: {
      video_id: spec.source.videoId,
      start_s: spec.range.startS,
      end_s: spec.range.endS,
      reframe: withKeyframes ? 'face' : spec.reframe.mode === 'face' ? 'auto' : spec.reframe.mode,
      captions,
      ...(captions ? { caption_words: words } : {}),
      ...(withKeyframes ? { reframe_keyframes: spec.reframe.keyframes.map((k) => ({ t: k.t, x: k.x, y: k.y, w: k.w, h: k.h })) } : {}),
      caption_style: { font_size: clamp(s.fontSizePx, 36, 140), position: positionOf(s.bottomPx), text_color: s.color.toUpperCase(), highlight_color: s.highlightColor.toUpperCase(), outline_color: s.strokeColor.toUpperCase() },
      profile: spec.output.profile,
      ...(spec.title ? { title: spec.title } : {}),
    },
    notes,
  };
}
/** `hyperframes`: the spec itself, the proxy of its range, and the quality. The worker validates the spec again. */
export function hyperframesArgs(spec: ClipSpec, proxyId: string, quality: 'draft' | 'standard', captionFont?: string): Record<string, unknown> {
  return { spec, proxy_id: proxyId, quality, ...(captionFont ? { caption_font: captionFont } : {}) };
}
