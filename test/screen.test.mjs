import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { cfg } from '../src/config.mjs';
import { frameSaturation, desatRuns, analyseScreen } from '../src/screen.mjs';

const frame = (rgb, pixels = 100) => Buffer.from(Array.from({ length: pixels }, () => rgb).flat());

test('frame saturation: a colourful frame is high, a grey one is zero, a black one is null', () => {
  assert.ok(frameSaturation(frame([200, 40, 40])) > 0.7);
  assert.equal(frameSaturation(frame([120, 120, 120])), 0);
  assert.equal(frameSaturation(frame([5, 5, 5])), null);
});

test('a grey stretch of 1.5 s or more is an event, a shorter dip is not', () => {
  const lively = (n) => Array(n).fill(0.4);
  const sats = [...lively(20), 0.05, 0.05, 0.05, ...lively(20), 0.05, 0.05, ...lively(10)]; // 3 samples at 2 fps = 1.5 s, then only 1 s
  const runs = desatRuns(sats);
  assert.equal(runs.length, 1);
  assert.deepEqual([runs[0].start, runs[0].end], [10, 11.5]);
  assert.ok(runs[0].depth > 0.8);
});

test('a mostly black frame with a small bright box is not colour (a fade, found on a live clip)', () => {
  const pixels = 160 * 90;
  const fade = Buffer.alloc(pixels * 3); // black
  for (let i = 0; i < pixels * 0.3; i++) { fade[i * 3] = 200; fade[i * 3 + 1] = 200; fade[i * 3 + 2] = 200; } // 30% of pixels bright grey
  assert.equal(frameSaturation(fade), null);
  const grey = Buffer.alloc(pixels * 3, 140); // a real grey death screen: everything bright and grey
  assert.equal(frameSaturation(grey), 0);
});

test('dark frames break nothing, grey-all-the-way footage and short clips give no events', () => {
  const sats = [...Array(20).fill(0.4), null, null, null, null, ...Array(20).fill(0.4)];
  assert.deepEqual(desatRuns(sats), [], 'a black fade is not a grey screen');
  assert.deepEqual(desatRuns(Array(60).fill(0.02)), [], 'always grey: nothing to compare with');
  assert.deepEqual(desatRuns(Array(5).fill(0.4)), [], 'too short to judge');
});

test('a slow fade down and back up is not an event, a sharp drop is', () => {
  // from a real clip: colour 0.55 down to 0.07 over 2 s and back up over 4 s while the camera turned onto pale ground
  const real = [0.55, 0.55, 0.51, 0.40, 0.37, 0.23, 0.23, 0.07, 0.09, 0.12, 0.18, 0.26, 0.29, 0.32, 0.36, 0.34, 0.36, 0.39, ...Array(30).fill(0.4)];
  assert.deepEqual(desatRuns(real), []);
  const sharp = [...Array(20).fill(0.4), 0.06, 0.05, 0.05, 0.06, ...Array(20).fill(0.4)];
  assert.equal(desatRuns(sharp).length, 1);
  assert.deepEqual(desatRuns([0.05, 0.05, 0.05, 0.05, ...Array(30).fill(0.4)]), [], 'a run that starts with the clip has no entry to judge');
});

test('a sharp cut onto a pale scene is not a grey screen; a real grey one is', () => {
  // the yacht scene from a live clip: colour 0.55, then a cut to 0.18 for 6 s
  const cut = [...Array(20).fill(0.55), ...Array(12).fill(0.18), ...Array(20).fill(0.55)];
  assert.deepEqual(desatRuns(cut), [], 'pale but colourful is not grey');
  const grey = [...Array(20).fill(0.55), ...Array(12).fill(0.04), ...Array(20).fill(0.55)];
  assert.equal(desatRuns(grey).length, 1);
});

test('a mild drop in colour is not enough', () => {
  const sats = [...Array(20).fill(0.4), ...Array(6).fill(0.3), ...Array(20).fill(0.4)];
  assert.deepEqual(desatRuns(sats), []);
});

test('end to end: a grey stretch inside a coloured video is found, a missing file gives []', { skip: !fs.existsSync(cfg.ffmpeg) }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'screen-'));
  const video = path.join(dir, 'v.mp4');
  // 10 s of colourful test pattern, grey from 4 s to 7 s
  execFileSync(cfg.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=10:duration=10', '-vf', "hue=s=0:enable='between(t,4,7)'", '-pix_fmt', 'yuv420p', video]);
  const runs = await analyseScreen(video);
  assert.equal(runs.length, 1);
  assert.ok(Math.abs(runs[0].start - 4) <= 0.6 && Math.abs(runs[0].end - 7) <= 0.6, `found ${runs[0].start} to ${runs[0].end}`);
  assert.deepEqual(await analyseScreen(path.join(dir, 'missing.mp4')), []);
});
