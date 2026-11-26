// Sets one key in the repo's .env.local without printing it (task 35.1).
//   node scripts/m1/env-set.mjs KEY value        set a plain setting
//   node scripts/m1/env-set.mjs KEY -            read the value from stdin (secrets: never on the command line)
//   node scripts/m1/env-set.mjs --has KEY        exit 0 if KEY has a non-empty value, 1 otherwise
//   node scripts/m1/env-set.mjs --get KEY        print a non-secret setting
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

const file = join(resolve(dirname(fileURLToPath(import.meta.url)), '../..'), '.env.local');
const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
const KEY_RE = /^[A-Z][A-Z0-9_]{1,63}$/;
const SECRETISH = /(SECRET|TOKEN|KEY|PASSWORD)/;
const [a, b] = process.argv.slice(2);

if (a === '--has' || a === '--get') {
  if (!KEY_RE.test(b ?? '')) process.exit(2);
  const v = (parseEnv(text)[b] ?? '').trim();
  if (a === '--has') process.exit(v ? 0 : 1);
  if (SECRETISH.test(b)) {
    process.stderr.write(`${b} looks secret; not printing it.\n`);
    process.exit(2);
  }
  process.stdout.write(v);
  process.exit(0);
}
if (!KEY_RE.test(a ?? '') || b === undefined) {
  process.stderr.write('usage: env-set.mjs KEY value|-\n');
  process.exit(64);
}
const value = b === '-' ? readFileSync(0, 'utf8').trim() : b;
if (!value || /[\r\n]/.test(value)) {
  process.stderr.write(`${a}: empty or multi-line value refused.\n`);
  process.exit(65);
}
// Known shapes, so a wrong paste or a value a tool could not read is refused instead of saved.
const SHAPES = { BLOB_READ_WRITE_TOKEN: /^vercel_blob_rw_[A-Za-z0-9]+_[A-Za-z0-9]+$/ };
if (SHAPES[a] && !SHAPES[a].test(value)) {
  process.stderr.write(`${a}: that does not look like the right value; nothing was saved.\n`);
  process.exit(65);
}
// Quote only when needed, so values read back the same with Node's parser and with shells.
const out = /^[A-Za-z0-9_./:+=,@-]+$/.test(value) ? value : `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
const re = new RegExp(`^${a}=.*$`, 'm');
const next = re.test(text) ? text.replace(re, () => `${a}=${out}`) : `${text}${text === '' || text.endsWith('\n') ? '' : '\n'}${a}=${out}\n`;
writeFileSync(file, next, { mode: 0o600 });
chmodSync(file, 0o600);
process.stdout.write(`set ${a}\n`);
