/**
 * Formats as Markdown files (formats-inbox/*.md). A small front matter, then the instructions the agent reads:
 *
 *   ---
 *   name: Podcast over gameplay
 *   aspect: 9:16
 *   min_length: 20
 *   max_length: 60
 *   captions: true
 *   template: split_screen      (optional)
 *   ---
 *   # Instructions in Markdown...
 *
 * Pure code with no database, so the import script, the Studio and the tests share one parser. The file is untrusted
 * text: it is checked here, and its instructions are only ever shown to the agent as the workspace owners' text.
 */
import * as z from 'zod/v4';
import { FORMAT_ASPECTS, FORMAT_TEMPLATES } from './db/schema.ts';

export const MAX_INSTRUCTIONS = 20_000;
export const MAX_FILE_BYTES = 30_000;

/** `Podcast over gameplay!` becomes `podcast-over-gameplay`. */
export function slugify(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

export const formatInput = z
  .object({
    name: z.string().trim().min(1).max(60),
    instructions: z.string().max(MAX_INSTRUCTIONS).default(''),
    aspect: z.enum(FORMAT_ASPECTS).default('9:16'),
    minLengthS: z.number().int().min(1).max(3600).default(15),
    maxLengthS: z.number().int().min(1).max(3600).default(60),
    captions: z.boolean().default(true),
    template: z.enum(FORMAT_TEMPLATES).nullable().default(null),
  })
  .strict()
  .refine((f) => f.minLengthS <= f.maxLengthS, { message: 'The shortest length is more than the longest.', path: ['minLengthS'] })
  .refine((f) => slugify(f.name).length > 0, { message: 'The name needs letters or numbers.', path: ['name'] });
export type FormatInput = z.infer<typeof formatInput>;

const KEYS = new Set(['name', 'aspect', 'min_length', 'max_length', 'captions', 'template']);

export type ParseResult = { ok: true; format: FormatInput } | { ok: false; error: string };

export function parseFormatMarkdown(text: string, fallbackName = ''): ParseResult {
  if (Buffer.byteLength(text) > MAX_FILE_BYTES) return { ok: false, error: `The file is larger than ${MAX_FILE_BYTES / 1000} KB.` };
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text.replace(/^\uFEFF/, ''));
  const head: Record<string, string> = {};
  let body = text;
  if (m) {
    body = m[2]!;
    for (const [i, line] of m[1]!.split(/\r?\n/).entries()) {
      if (!line.trim() || line.trim().startsWith('#')) continue;
      const kv = /^([a-z_]+)\s*:\s*(.*)$/.exec(line);
      if (!kv || !KEYS.has(kv[1]!)) return { ok: false, error: `Front matter line ${i + 1} is not one of: ${[...KEYS].join(', ')}.` };
      head[kv[1]!] = kv[2]!.trim().replace(/^["']|["']$/g, '');
    }
  }
  const num = (k: string) => (head[k] === undefined ? undefined : Number(head[k]));
  const bool = (k: string) => (head[k] === undefined ? undefined : head[k]!.toLowerCase() === 'true' ? true : head[k]!.toLowerCase() === 'false' ? false : null);
  const captions = bool('captions');
  if (captions === null) return { ok: false, error: 'captions must be true or false.' };
  const r = formatInput.safeParse({
    name: head.name ?? fallbackName,
    instructions: body.trim(),
    ...(head.aspect !== undefined ? { aspect: head.aspect } : {}),
    ...(num('min_length') !== undefined ? { minLengthS: num('min_length') } : {}),
    ...(num('max_length') !== undefined ? { maxLengthS: num('max_length') } : {}),
    ...(captions !== undefined ? { captions } : {}),
    ...(head.template ? { template: head.template } : {}),
  });
  return r.success ? { ok: true, format: r.data } : { ok: false, error: r.error.issues.map((i) => `${i.path.join('.') || 'file'}: ${i.message}`).join('; ') };
}
