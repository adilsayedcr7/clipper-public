// Draws a small example picture of every Generate style into ui/styles/<id>.jpg (run again after adding a style).
import { renderGenerated, STYLES, beatTimes } from '../src/generate.mjs';
import { cfg } from '../src/config.mjs';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const out = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'ui', 'styles');
fs.mkdirSync(out, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clipper-previews-'));
const beats = [{ text: 'Did you know your brain tricks you every single day without you noticing it', visualText: 'YOUR BRAIN LIES' }];
const words = 'Did you know your brain tricks you every day'.split(' ').map((t, i) => ({ start: i * 0.2, end: i * 0.2 + 0.18, text: t }));
for (const style of Object.keys(STYLES)) {
  const dir = path.join(tmp, style);
  fs.mkdirSync(dir);
  execFileSync(cfg.ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=f=300:d=4', '-ar', '44100', '-ac', '1', path.join(dir, 'speech.wav')]);
  await renderGenerated({ dir, style, words, beats: beatTimes(beats, words, 4), duration: 4, speech: path.join(dir, 'speech.wav') });
  execFileSync(cfg.ffmpeg, ['-y', '-v', 'error', '-ss', '1.0', '-i', path.join(dir, 'reel-9x16.mp4'), '-frames:v', '1', '-vf', 'scale=216:-2', '-q:v', '4', path.join(out, style + '.jpg')]);
  console.log(style);
}
fs.rmSync(tmp, { recursive: true, force: true });
