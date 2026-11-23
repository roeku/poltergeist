// Creates .env.local at the repo root with fresh random secrets. Safe to run again: it only fills in what is missing or empty,
// never overwrites a value you set, and never prints a secret.
//   node scripts/setup-env.mjs [--dir <folder>]
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const argDir = process.argv.indexOf('--dir');
const root = argDir > -1 ? resolve(process.argv[argDir + 1]) : resolve(here, '..');
const target = join(root, '.env.local');
const example = join(root, '.env.example');

// The service tokens and the callback key are only needed when the servers run over HTTP (npm run dev:servers, design 14).
const GENERATED = ['POLTERGEIST_SECRET_KEY', 'POLTERGEIST_APPROVAL_KEY', 'POLTERGEIST_AGENT_TOKEN', 'POLTERGEIST_STUDIO_TOKEN', 'POLTERGEIST_INTERNAL_TOKEN', 'POLTERGEIST_CALLBACK_KEY'];
const fresh = () => randomBytes(32).toString('base64');

let text = existsSync(target) ? readFileSync(target, 'utf8') : existsSync(example) ? readFileSync(example, 'utf8') : '';
const created = !existsSync(target);
const done = [];
for (const key of GENERATED) {
  const re = new RegExp(`^${key}=(.*)$`, 'm');
  const m = re.exec(text);
  if (m && m[1].trim() !== '') continue;
  if (m) text = text.replace(re, `${key}=${fresh()}`);
  else text += `${text.endsWith('\n') || text === '' ? '' : '\n'}${key}=${fresh()}\n`;
  done.push(key);
}
if (created || done.length) {
  writeFileSync(target, text, { mode: 0o600 });
  chmodSync(target, 0o600);
}
console.log(created ? `Created ${target}` : `Updated ${target}`);
console.log(done.length ? `Generated: ${done.join(', ')}` : 'Nothing to generate: every secret is already set.');
console.log('Keep this file private. It is git-ignored. Losing POLTERGEIST_SECRET_KEY means saved API keys and connections must be entered again.');
