import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { cfg } from '../src/config.mjs';
import { segmenterArgs, cutClip } from '../src/recorder.mjs';
import { probe } from '../src/reel.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'rec-'));

// `seconds` of test video fed to the segmenter as fast as ffmpeg can make it, like a recorder catching up after a stall
function feedAtOnce(dir, seconds) {
  const src = spawn(cfg.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', `testsrc=duration=${seconds}:size=320x240:rate=30`, '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '30', '-f', 'mpegts', 'pipe:1'], { stdio: ['ignore', 'pipe', 'inherit'] });
  const seg = spawn(cfg.ffmpeg, segmenterArgs(dir), { stdio: ['pipe', 'ignore', 'inherit'] });
  src.stdout.pipe(seg.stdin);
  return new Promise((resolve) => seg.on('exit', resolve));
}

test('footage that arrives in a burst keeps every segment (whole-second names lost five of six)', async () => {
  const dir = tmp();
  await feedAtOnce(dir, 40);
  const files = fs.readdirSync(dir).filter((f) => /^seg_\d{6}\.ts$/.test(f));
  assert.ok(files.length >= Math.floor(40 / cfg.segSec), `expected about ${Math.ceil(40 / cfg.segSec)} segments, got ${files.length}`);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a clip cut over burst segments holds all the footage', async () => {
  const dir = tmp();
  await feedAtOnce(dir, 40);
  const out = path.join(dir, 'clip.mp4');
  const { start } = await cutClip(dir, Date.now() / 1000, out, 30, 15);
  assert.ok(Number.isFinite(start) && start > 1.7e9, 'the start is a clock time in epoch seconds');
  assert.ok((await probe(out)).duration > 30, 'about 40 s of footage, not one segment');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('segmenterArgs counts segments with a counter, continues after existing ones, and no longer names them by the second', () => {
  const dir = tmp();
  const args = segmenterArgs(dir, 4);
  assert.ok(!args.includes('-strftime'));
  assert.equal(args.at(-1), path.join(dir, 'seg_%06d.ts'));
  assert.equal(args[args.indexOf('-segment_start_number') + 1], '0');
  assert.equal(args[args.indexOf('-segment_time') + 1], '4');
  fs.writeFileSync(path.join(dir, 'seg_000004.ts'), '');
  fs.writeFileSync(path.join(dir, 'notes.txt'), '');
  assert.equal(segmenterArgs(dir, 4)[segmenterArgs(dir, 4).indexOf('-segment_start_number') + 1], '5');
  fs.rmSync(dir, { recursive: true, force: true });
});
