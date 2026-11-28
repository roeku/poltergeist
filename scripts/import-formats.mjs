// Imports formats from Markdown files into a workspace (task 40.2).
//   node scripts/import-formats.mjs --workspace <workspace id> [--dir formats-inbox] [--dry-run]
// Each file is front matter (name, aspect, min_length, max_length, captions, template) then the instructions. See
// formats-inbox/README.md. A file whose name matches an existing format replaces it (built-in formats are never changed).
// It writes to the database named by DATABASE_URL (Neon), or the local development database when that is not set.
// Nothing is printed except file names and what happened to each.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { parseFormatMarkdown, slugify } from '../apps/studio/src/lib/formats-md.ts';

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};
const dry = args.includes('--dry-run');
const workspace = opt('--workspace');
const dir = resolve(opt('--dir') ?? 'formats-inbox');
if (!workspace || !/^[A-Za-z0-9_-]{1,64}$/.test(workspace)) {
  console.error('usage: node scripts/import-formats.mjs --workspace <workspace id> [--dir formats-inbox] [--dry-run]');
  process.exit(64);
}
let files;
try {
  files = readdirSync(dir).filter((f) => f.endsWith('.md') && f.toLowerCase() !== 'readme.md').sort();
} catch {
  console.error(`Cannot read the folder ${dir}`);
  process.exit(66);
}
if (!files.length) {
  console.log(`No .md files in ${dir}.`);
  process.exit(0);
}
const parsed = [];
let bad = 0;
for (const f of files) {
  const path = join(dir, f);
  if (!statSync(path).isFile()) continue;
  const r = parseFormatMarkdown(readFileSync(path, 'utf8'), basename(f, '.md').replace(/[-_]+/g, ' '));
  if (r.ok) parsed.push({ file: f, format: r.format });
  else {
    bad++;
    console.log(`skipped ${f}: ${r.error}`);
  }
}
const slugs = new Map();
for (const p of parsed) {
  const s = slugify(p.format.name);
  if (slugs.has(s)) {
    bad++;
    console.log(`skipped ${p.file}: same name as ${slugs.get(s)}`);
    p.skip = true;
  } else slugs.set(s, p.file);
}
if (dry) {
  for (const p of parsed.filter((x) => !x.skip)) console.log(`ok ${p.file}: "${p.format.name}" (${p.format.aspect}, ${p.format.minLengthS}-${p.format.maxLengthS} s)`);
  console.log(`dry run: nothing written. ${bad} problem(s).`);
  process.exit(bad ? 1 : 0);
}
const { upsertFormat } = await import('../apps/studio/src/lib/formats.ts');
for (const p of parsed.filter((x) => !x.skip)) {
  const r = await upsertFormat(workspace, p.format, null);
  console.log(r.action === 'skipped' ? `skipped ${p.file}: ${r.reason}` : `${r.action} ${p.file}: "${p.format.name}"`);
}
process.exit(bad ? 1 : 0);
