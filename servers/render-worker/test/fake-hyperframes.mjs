#!/usr/bin/env node
// A stand-in for the hyperframes CLI. What it does depends on the clip's title in index.html: "MODE:lintfail", "MODE:slow", "MODE:fail".
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import { setTimeout } from 'node:timers';
import { Buffer } from 'node:buffer';
/* global console */
const [cmd, ...rest] = process.argv.slice(2);
const html = existsSync('index.html') ? readFileSync('index.html', 'utf8') : '';
const mode = /MODE:(\w+)/.exec(html)?.[1] ?? 'ok';
const flag = (n) => rest[rest.indexOf(n) + 1];
// What the worker passed us, so the test can check it: argument list, the environment names, and whether the footage and gsap are there.
// Written to HOME (each test gives the worker its own) so test files running in parallel do not overwrite each other.
writeFileSync(`${process.env.HOME ?? '/tmp'}/poltergeist-fake-hf-seen.json`, JSON.stringify({ cmd, index: /data-media-start="([0-9.]+)"/.exec(html)?.[1], args: rest, env: Object.keys(process.env).sort(), footage: existsSync('footage.mp4'), gsap: existsSync('gsap.min.js'), telemetry: process.env.HYPERFRAMES_NO_TELEMETRY, restrict: process.env.PRODUCER_RESTRICT_PAGE_NETWORK }));
if (cmd === 'lint' || cmd === 'check') {
  if (mode === 'lintfail') console.log(JSON.stringify({ ok: false, errorCount: 1, findings: [{ code: 'x', message: 'bad' }] }));
  else console.log(JSON.stringify({ ok: true, errorCount: 0, warningCount: 0, findings: [] }));
  process.exit(0);
}
if (cmd === 'render') {
  if (mode === 'fail') {
    console.error('boom: chrome crashed');
    process.exit(3);
  }
  process.on('SIGTERM', () => {
    if (mode === 'stubborn') return; // ignores SIGTERM: the worker must SIGKILL it
    writeFileSync('terminated', '1');
    process.exit(143);
  });
  for (const p of [10, 40, 70]) {
    console.log(`Capturing frames ${p}%`);
    await new Promise((r) => setTimeout(r, 30));
  }
  if (mode === 'slow' || mode === 'stubborn') await new Promise((r) => setTimeout(r, 60_000));
  writeFileSync(flag('--output'), Buffer.from('fake mp4'));
  process.exit(0);
}
process.exit(2);
