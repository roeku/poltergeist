// Keeps the style skills, the caption check and the platform limits in step (design 14.4, 14.11).
//
// Source of truth:
// - apps/studio/agent/skills/<name>-style/references/style.json: hashtag limit and banned words per platform.
// - servers/shared-ts/src/limits.ts: the character limits the social server enforces.
//
// Writes:
// - apps/studio/src/lib/captions/rules.generated.ts, which check_caption and the draft gate import (tool code cannot
//   read skill files at runtime). It also carries each skill's prose as `guide` for the optional caption judge.
// - The generated "Limits" block at the end of each style SKILL.md, so the model reads the same numbers in the skill.
//
// `node scripts/sync-skills.mjs` writes what changed. `--check` writes nothing and fails if anything is out of date
// (npm run verify runs it).
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_LIMITS } from '../servers/shared-ts/src/limits.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const skillsDir = join(root, 'apps/studio/agent/skills');
const rulesFile = join(root, 'apps/studio/src/lib/captions/rules.generated.ts');
const check = process.argv.includes('--check');
const BEGIN = '<!-- BEGIN GENERATED: scripts/sync-skills.mjs. Edit references/style.json instead. -->';
const END = '<!-- END GENERATED -->';
const PLATFORMS = new Set(['x', 'youtube', 'tiktok', 'instagram', 'facebook']);

function fail(msg) {
  console.error(`sync-skills: ${msg}`);
  process.exit(1);
}

function readStyle(skill) {
  const path = join(skillsDir, skill, 'references', 'style.json');
  let d;
  try {
    d = JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    fail(`${skill}: references/style.json is missing or not valid JSON (${e.message})`);
  }
  if (!PLATFORMS.has(d.platform)) fail(`${skill}: platform must be one of ${[...PLATFORMS].join(', ')}`);
  if (typeof d.label !== 'string' || !d.label.trim()) fail(`${skill}: label is required`);
  if (!Number.isInteger(d.hashtagsMax) || d.hashtagsMax < 0 || d.hashtagsMax > 30) fail(`${skill}: hashtagsMax must be an integer from 0 to 30`);
  if (!Array.isArray(d.bannedWords) || !d.bannedWords.every((w) => typeof w === 'string' && w.trim() && w.length <= 60)) {
    fail(`${skill}: bannedWords must be a list of non-empty strings up to 60 characters`);
  }
  const seen = new Set();
  const bannedWords = [];
  for (const w of d.bannedWords.map((x) => x.trim())) {
    if (!seen.has(w.toLowerCase())) {
      seen.add(w.toLowerCase());
      bannedWords.push(w);
    }
  }
  return { platform: d.platform, label: d.label.trim(), hashtagsMax: d.hashtagsMax, bannedWords };
}

function rulesFor(style) {
  if (style.platform === 'x') return { ...style, captionMax: DEFAULT_LIMITS.xCaptionMax, titleMax: null };
  if (style.platform === 'instagram') return { ...style, captionMax: DEFAULT_LIMITS.instagramCaptionMax, titleMax: null };
  if (style.platform === 'facebook') return { ...style, captionMax: DEFAULT_LIMITS.facebookCaptionMax, titleMax: null };
  if (style.platform === 'tiktok') return { ...style, captionMax: DEFAULT_LIMITS.tiktokCaptionMax, titleMax: null };
  return { ...style, captionMax: DEFAULT_LIMITS.ytDescriptionMax, titleMax: DEFAULT_LIMITS.ytTitleMax };
}

function limitsBlock(r) {
  const words = r.bannedWords.map((w) => `"${w}"`).join(', ');
  const lines =
    r.platform === 'x'
      ? [`- Post with hashtags: at most ${r.captionMax} weighted characters (a link counts 23, most emoji and CJK characters count 2).`]
      : r.platform === 'tiktok' || r.platform === 'instagram' || r.platform === 'facebook'
        ? [`- Caption with hashtags: at most ${r.captionMax} characters (emoji can count 2).`]
        : [`- Title: 1 to ${r.titleMax} characters.`, `- Description with hashtags and #Shorts: at most ${r.captionMax} characters.`];
  lines.push(`- Hashtags: at most ${r.hashtagsMax}.`);
  if (words) lines.push(`- Avoid these words and phrases: ${words}.`);
  return [BEGIN, ...lines, END].join('\n');
}

/** The skill's prose without frontmatter or the generated block: the style guide the caption judge reads. */
function guideOf(md) {
  const body = md.replace(/^---\n[\s\S]*?\n---\n/, '');
  const cut = body.indexOf('## Limits');
  return (cut === -1 ? body : body.slice(0, cut)).trim();
}

const skills = readdirSync(skillsDir, { withFileTypes: true })
  .filter((e) => e.isDirectory() && /^[a-z0-9-]+-style$/.test(e.name))
  .map((e) => e.name)
  .sort();
const rules = {};
const planned = [];
for (const skill of skills) {
  const mdPath = join(skillsDir, skill, 'SKILL.md');
  const md = readFileSync(mdPath, 'utf8');
  const r = { ...rulesFor(readStyle(skill)), guide: guideOf(md) };
  if (rules[r.platform]) fail(`two skills declare platform ${r.platform}`);
  rules[r.platform] = r;
  const a = md.indexOf(BEGIN);
  const b = md.indexOf(END);
  if (a === -1 || b < a) fail(`${skill}/SKILL.md needs the generated block markers under "## Limits"`);
  planned.push({ path: mdPath, current: md, next: md.slice(0, a) + limitsBlock(r) + md.slice(b + END.length) });
}
for (const p of PLATFORMS) if (!rules[p]) fail(`no style skill declares platform ${p}`);

const ts = `// GENERATED by scripts/sync-skills.mjs from agent/skills/*-style/references/style.json and @poltergeist/shared/limits.
// Do not edit. Run \`node scripts/sync-skills.mjs\` after changing a style skill.
export const PLATFORM_RULES = ${JSON.stringify(rules, null, 2)} as const;
export type CaptionPlatform = keyof typeof PLATFORM_RULES;
`;
let current = '';
try {
  current = readFileSync(rulesFile, 'utf8');
} catch {
  // first run
}
planned.push({ path: rulesFile, current, next: ts });

const stale = planned.filter((p) => p.current !== p.next);
if (check) {
  if (stale.length) fail(`out of date: ${stale.map((p) => relative(root, p.path)).join(', ')}. Run node scripts/sync-skills.mjs.`);
  console.log(`sync-skills: up to date (${skills.length} style skills)`);
} else {
  for (const p of stale) writeFileSync(p.path, p.next);
  console.log(`sync-skills: ${stale.length ? `wrote ${stale.map((p) => relative(root, p.path)).join(', ')}` : 'nothing to change'}`);
}
