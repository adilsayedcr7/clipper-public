// Lists the death or arrest screens found in a video or a clip folder (its source.mp4). Read-only: nothing is written to the clip.
// Usage: node tools/screen-check.mjs <video or clip folder> [--ratio 0.5] [--min 1.5] [--frames <folder>]
// --frames saves one picture from the middle of each event, so you can check by eye that it is a real death or arrest screen.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { analyseScreen } from '../src/screen.mjs';
import { cfg } from '../src/config.mjs';

const argv = process.argv.slice(2);
const opt = (name) => { const i = argv.indexOf(name); return i < 0 ? null : argv[i + 1]; };
const target = argv.find((a, i) => !a.startsWith('--') && !['--ratio', '--min', '--frames'].includes(argv[i - 1]));
if (!target || !fs.existsSync(target)) { console.error('Usage: node tools/screen-check.mjs <video or clip folder> [--ratio n] [--min s] [--frames folder]'); process.exit(2); }
const video = fs.statSync(target).isDirectory() ? path.join(target, 'source.mp4') : target;
if (!fs.existsSync(video)) { console.error(`No footage: ${video} does not exist (the clip was made without "keep the original").`); process.exit(1); }
const opts = {};
if (opt('--ratio')) opts.ratio = Number(opt('--ratio'));
if (opt('--min')) opts.minSec = Number(opt('--min'));
const events = await analyseScreen(video, opts);
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
if (!events.length) console.log(`${path.basename(path.dirname(video))}: no grey screens`);
for (const e of events) console.log(`${path.basename(path.dirname(video))}: grey screen ${mmss(e.start)} to ${mmss(e.end)} (${(e.end - e.start).toFixed(1)} s, ${Math.round(e.depth * 100)}% less colour)`);
const dest = opt('--frames');
if (dest && events.length) {
  fs.mkdirSync(dest, { recursive: true });
  events.forEach((e, i) => execFileSync(cfg.ffmpeg, ['-y', '-v', 'error', '-ss', String((e.start + e.end) / 2), '-i', video, '-frames:v', '1', '-vf', 'scale=480:-2', path.join(dest, `${path.basename(path.dirname(video))}-${i + 1}.jpg`)]));
  console.log(`pictures saved in ${dest}`);
}
