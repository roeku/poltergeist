// V12: how long HyperFrames takes to render 30 s and 60 s clips (1080x1920, footage, audio, captions) on THIS machine.
// Run it on the M1 itself:   node scripts/m1/render-bench.mjs            (30 s and 60 s, draft and standard)
//                            node scripts/m1/render-bench.mjs --quick    (one 10 s clip, to check the setup)
// It builds a synthetic 70 s source with ffmpeg, so it needs no upload. Results go to the terminal only.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, platform, arch, tmpdir, totalmem } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { newClipSpec } from '@poltergeist/clip-spec';
import { defaultConfig, renderSpec } from '../../servers/render-worker/src/render.ts';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const quick = process.argv.includes('--quick');
const ffmpeg = process.env.FFMPEG_BIN || (existsSync('/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg') ? '/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg' : 'ffmpeg');
const work = mkdtempSync(join(tmpdir(), 'pg-bench-'));
const clips = join(work, 'clips');
mkdirSync(join(clips, 'proxies'), { recursive: true });
const SOURCE_S = quick ? 20 : 70;
const sourceFile = join(work, 'source.mp4');
console.log(`Machine: ${platform()} ${arch()}, ${cpus().length} cores (${cpus()[0]?.model}), ${(totalmem() / 1024 ** 3).toFixed(0)} GB RAM`);
console.log(`Making a ${SOURCE_S} s 1920x1080 test source with ffmpeg ...`);
const made = spawnSync(ffmpeg, ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=s=1920x1080:r=30:d=${SOURCE_S}`, '-f', 'lavfi', '-i', `sine=f=330:r=48000:d=${SOURCE_S}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-g', '60', '-c:a', 'aac', sourceFile]);
if (made.status !== 0) {
  console.error('ffmpeg could not make the test source. Set FFMPEG_BIN to your ffmpeg.');
  process.exit(1);
}
const cases = quick ? [[10, 'draft']] : [[30, 'draft'], [30, 'standard'], [60, 'draft'], [60, 'standard']];
const cfg = defaultConfig(process.env, clips, join(work, 'work'));
const rows = [];
let n = 0;
for (const [len, quality] of cases) {
  const proxyId = `proxy_${(++n).toString(16).padStart(16, '0')}`;
  const proxy = join(clips, 'proxies', `${proxyId}.mp4`);
  const t0 = Date.now();
  const px = spawnSync(ffmpeg, ['-nostdin', '-v', 'error', '-y', '-ss', '4', '-t', String(len + 2), '-i', sourceFile, '-vf', 'scale=-2:1080', '-g', '12', '-keyint_min', '12', '-sc_threshold', '0', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', proxy]);
  if (px.status !== 0) throw new Error('proxy failed');
  const proxyS = (Date.now() - t0) / 1000;
  writeFileSync(join(clips, 'proxies', `${proxyId}.json`), JSON.stringify({ media_start_s: 1 }));
  const words = Array.from({ length: len * 2 }, (_, i) => ({ text: `word${i}`, start: 5 + i * 0.5, end: 5 + i * 0.5 + 0.4 }));
  const r = newClipSpec({ clipId: 'cs_' + n.toString(16).padStart(16, '0'), source: { videoId: 'a'.repeat(16), durationS: SOURCE_S, width: 1920, height: 1080 }, range: { startS: 5, endS: 5 + len }, words });
  if (!r.ok) throw new Error(JSON.stringify(r.problems));
  const t1 = Date.now();
  let last = 0;
  try {
    const out = await renderSpec(cfg, { jobId: `bench${n}`, spec: r.spec, proxyId, quality }, { progress: (f) => (last = f) }, new AbortController().signal);
    rows.push({ clip: `${len} s`, quality, proxy_s: proxyS.toFixed(1), render_s: ((Date.now() - t1) / 1000).toFixed(1), x_realtime: (((Date.now() - t1) / 1000) / len).toFixed(2), size_mb: (Number(out.size_bytes) / 1e6).toFixed(1) });
  } catch (e) {
    rows.push({ clip: `${len} s`, quality, proxy_s: proxyS.toFixed(1), render_s: `FAILED at ${(last * 100).toFixed(0)}%`, x_realtime: '-', size_mb: '-' });
    console.error(e instanceof Error ? `${e.message} ${JSON.stringify(e.details ?? {}).slice(0, 400)}` : e);
  }
}
console.table(rows);
console.log('render_s is the whole HyperFrames step (compile, capture, encode). x_realtime is render_s divided by the clip length: under 1 means faster than real time.');
console.log('Send this table back; it settles V12 for the M1.');
rmSync(work, { recursive: true, force: true });
