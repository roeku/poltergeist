/**
 * Brand kit (item 1): what a channel looks like in every render. One schema, shared by the Studio (validation on save),
 * the agent's `get_channel` (what the model may read) and the generators (ffmpeg parameters, HyperFrames composition).
 */
import * as z from 'zod/v4';
/** Families that ship with macOS and Windows. Anything else has to be an uploaded font file kept in the workspace. */
export const SAFE_FONTS = ['Arial', 'Helvetica', 'Georgia', 'Impact', 'Verdana', 'Trebuchet MS', 'Tahoma', 'Times New Roman', 'Courier New'] as const;
export type SafeFont = (typeof SAFE_FONTS)[number];
export const LOGO_POSITIONS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const;
export type LogoPosition = (typeof LOGO_POSITIONS)[number];
export const BRAND_FILE_ID_RE = /^bf_[0-9a-f]{16}$/;
export const BRAND_ASSET_ID_RE = /^ast_[0-9a-f]{20}$/;
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'a colour like #ffcc00');
export const fontRefSchema = z.union([
  z.object({ kind: z.literal('builtin'), family: z.enum(SAFE_FONTS) }).strict(),
  z.object({ kind: z.literal('upload'), fileId: z.string().regex(BRAND_FILE_ID_RE) }).strict(),
]);
export type FontRef = z.infer<typeof fontRefSchema>;
export const brandKitSchema = z
  .object({
    colors: z
      .object({ primary: hex.default('#ffffff'), secondary: hex.default('#000000'), accent: hex.default('#ffd84d') })
      .strict()
      .default({ primary: '#ffffff', secondary: '#000000', accent: '#ffd84d' }),
    fonts: z.object({ caption: fontRefSchema.nullable().default(null), title: fontRefSchema.nullable().default(null) }).strict().default({ caption: null, title: null }),
    caption: z
      .object({
        fontSizePx: z.number().int().min(36).max(140).default(72),
        textColor: hex.default('#ffffff'),
        highlightColor: hex.default('#ffd84d'),
        outline: z.enum(['outline', 'box', 'none']).default('outline'),
        outlineColor: hex.default('#000000'),
        position: z.enum(['bottom', 'middle', 'top']).default('bottom'),
        /** The spoken word takes the highlight colour. Off: the whole caption keeps one colour. */
        highlightSpokenWord: z.boolean().default(true),
      })
      .strict()
      .default({ fontSizePx: 72, textColor: '#ffffff', highlightColor: '#ffd84d', outline: 'outline', outlineColor: '#000000', position: 'bottom', highlightSpokenWord: true }),
    logo: z
      .object({
        fileId: z.string().regex(BRAND_FILE_ID_RE),
        position: z.enum(LOGO_POSITIONS).default('top-right'),
        opacity: z.number().min(0.1).max(1).default(0.9),
        widthPct: z.number().min(5).max(40).default(16),
      })
      .strict()
      .nullable()
      .default(null),
    /** Library assets (videos of this workspace). Each is cut to 15 s at most when joined. */
    intro: z.object({ assetId: z.string().regex(BRAND_ASSET_ID_RE) }).strict().nullable().default(null),
    outro: z.object({ assetId: z.string().regex(BRAND_ASSET_ID_RE) }).strict().nullable().default(null),
    /** ElevenLabs voice for this channel's narrated videos (design 14.17). Null: the person has not picked one yet, so
     * a format that needs narration reports a gap instead of guessing a voice. Not an uploaded file: just an id. */
    narration: z.object({ voiceId: z.string().regex(/^[A-Za-z0-9]{1,40}$/) }).strict().nullable().default(null),
  })
  .strict();
export type BrandKit = z.infer<typeof brandKitSchema>;
export const DEFAULT_BRAND_KIT: BrandKit = brandKitSchema.parse({});
/** What the media server takes for one render (`brand` of start_render). File references are filled in by the Studio. */
export interface MediaBrand {
  caption: {
    font?: SafeFont;
    font_ref?: string;
    font_size: number;
    position: 'bottom' | 'middle' | 'top';
    text_color: string;
    highlight_color: string;
    outline: 'outline' | 'box' | 'none';
    outline_color: string;
    highlight_word: boolean;
  };
  logo?: { ref: string; position: LogoPosition; opacity: number; width_pct: number };
  intro_video_id?: string;
  outro_video_id?: string;
}
export interface BrandRefs {
  /** file id -> storage reference the media server can read */
  files: Record<string, string>;
  /** asset id -> video id on the media server */
  videos: Record<string, string>;
}
/** Kit -> media server parameters. A reference that cannot be resolved (deleted file, missing video) is left out, never guessed. */
export function toMediaBrand(kit: BrandKit, refs: BrandRefs): MediaBrand {
  const c = kit.caption;
  const f = kit.fonts.caption;
  const fontRef = f?.kind === 'upload' ? refs.files[f.fileId] : undefined;
  const out: MediaBrand = {
    caption: {
      ...(f?.kind === 'builtin' ? { font: f.family } : {}),
      ...(fontRef ? { font_ref: fontRef } : {}),
      font_size: c.fontSizePx,
      position: c.position,
      text_color: c.textColor,
      highlight_color: c.highlightColor,
      outline: c.outline,
      outline_color: c.outlineColor,
      highlight_word: c.highlightSpokenWord,
    },
  };
  const logoRef = kit.logo ? refs.files[kit.logo.fileId] : undefined;
  if (kit.logo && logoRef) out.logo = { ref: logoRef, position: kit.logo.position, opacity: kit.logo.opacity, width_pct: kit.logo.widthPct };
  const intro = kit.intro ? refs.videos[kit.intro.assetId] : undefined;
  const outro = kit.outro ? refs.videos[kit.outro.assetId] : undefined;
  if (intro) out.intro_video_id = intro;
  if (outro) out.outro_video_id = outro;
  return out;
}
/** Caption style of a Clip_Spec from the kit, as a `set_caption_style` payload (colours, size; the position stays the safe bottom). */
export function kitCaptionStyle(kit: BrandKit) {
  return { fontSizePx: kit.caption.fontSizePx, color: kit.caption.textColor, highlightColor: kit.caption.highlightSpokenWord ? kit.caption.highlightColor : kit.caption.textColor, strokeColor: kit.caption.outlineColor };
}
/** What the model may read about a kit: names and settings, never file locations. */
export function describeKit(kit: BrandKit, names: { files: Record<string, string>; assets: Record<string, string> }) {
  const font = (f: FontRef | null) => (f === null ? 'default' : f.kind === 'builtin' ? f.family : `uploaded font ${names.files[f.fileId] ?? ''}`.trim());
  return {
    colors: kit.colors,
    fonts: { caption: font(kit.fonts.caption), title: font(kit.fonts.title) },
    caption: kit.caption,
    logo: kit.logo ? { file: names.files[kit.logo.fileId] ?? null, position: kit.logo.position, opacity: kit.logo.opacity, widthPct: kit.logo.widthPct } : null,
    intro: kit.intro ? { name: names.assets[kit.intro.assetId] ?? null } : null,
    outro: kit.outro ? { name: names.assets[kit.outro.assetId] ?? null } : null,
    narration: kit.narration ? { voiceSet: true } : null, // the voice id itself is never shown to the model
  };
}
/** The brand kit as an explainer's look: its three colours become the flat fields that take turns, and its title (or caption) font replaces the display fonts. */
export function explainerLook(kit: BrandKit): { palette: { fields: string[]; accent: string }; font?: SafeFont } {
  const c = kit.colors;
  const fields = [...new Set([c.primary, c.accent, c.secondary].map((x) => x.toLowerCase()))];
  const f = kit.fonts.title ?? kit.fonts.caption;
  return { palette: { fields, accent: c.secondary }, ...(f?.kind === 'builtin' ? { font: f.family } : {}) };
}
/** This channel's ElevenLabs voice id, or null when none is set. */
export function narrationVoiceFor(kit: BrandKit): string | null {
  return kit.narration?.voiceId ?? null;
}
