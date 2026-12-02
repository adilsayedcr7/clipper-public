import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { cfg } from '../src/config.mjs';
import { buildVideo, renderArgs } from '../src/layouts.mjs';
import { buildAss } from '../src/captions.mjs';
import { cleanLook, defaultLook } from '../src/look.mjs';

const CAM = { x: 0, y: 0.4, w: 0.2, h: 0.2 };
const lookOf = (layout) => cleanLook({ layout, cam: CAM }, defaultLook({}), 60);
const graph = (layout, punch) => buildVideo({ look: lookOf(layout), srcW: 1920, srcH: 1080, W: 1080, H: 1920, fps: 30, duration: 3, punch }).filter;

test('only the webcam panel gets the push, and only when there are moments', () => {
  assert.equal((graph('stack', [1]).match(/zoompan=/g) || []).length, 1, 'stack: the webcam panel');
  assert.equal((graph('fit', [1]).match(/zoompan=/g) || []).length, 0, 'fit has no webcam panel');
  assert.equal((graph('stack', null).match(/zoompan=/g) || []).length, 0);
  assert.equal((graph('stack', []).match(/zoompan=/g) || []).length, 0);
  assert.match(graph('stack', [1]), /zoompan=z='1\+0\.1\*[^']*':x='iw\/2-\(iw\/zoom\/2\)':y='ih\/2-\(ih\/zoom\/2\)':d=1:s=\d+x\d+:fps=30/);
});

test('end to end: the webcam picture grows 10% at the moment and returns', { skip: !fs.existsSync(cfg.ffmpeg) }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'punch-'));
  const ff = (args) => execFileSync(cfg.ffmpeg, ['-v', 'error', '-y', ...args], { cwd: dir, maxBuffer: 1 << 28 });
  // 1920x1080 black, a white square in the middle of the webcam box
  ff(['-f', 'lavfi', '-i', 'color=c=black:s=1920x1080:r=30:d=4,drawbox=x=172:y=520:w=40:h=40:color=white:t=fill', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', 'src.mp4']);
  fs.writeFileSync(path.join(dir, 'caps.ass'), buildAss([], 1380, 1080, 1920, true, {}));
  const run = (name, punch) => {
    const { args } = renderArgs({ source: path.join(dir, 'src.mp4'), out: name, look: lookOf('stack'), srcW: 1920, srcH: 1080, W: 1080, H: 1920, fps: 30, hasAudio: false, duration: 4, hardware: false, punch });
    execFileSync(cfg.ffmpeg, args, { cwd: dir });
  };
  run('plain.mp4', null);
  run('punched.mp4', [1.0]);
  // the widest white run in the top half of a frame at time t
  const width = (file, t) => {
    const raw = execFileSync(cfg.ffmpeg, ['-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', 'crop=1080:960:0:0', '-pix_fmt', 'gray', '-f', 'rawvideo', 'pipe:1'], { cwd: dir, maxBuffer: 1 << 26 });
    let best = 0;
    for (let y = 0; y < 960; y++) { let run = 0; for (let x = 0; x < 1080; x++) { if (raw[y * 1080 + x] > 200) { run++; best = Math.max(best, run); } else run = 0; } }
    return best;
  };
  const base = width('plain.mp4', 0.3);
  assert.ok(base > 60, 'the square is found: ' + base);
  assert.ok(Math.abs(width('punched.mp4', 0.3) - base) <= 1, 'before the moment: unchanged');
  const held = width('punched.mp4', 1.3);
  assert.ok(Math.abs(held / base - 1.1) < 0.03, `held at 10%: ${held} against ${base}`);
  assert.ok(Math.abs(width('punched.mp4', 3.0) - base) <= 2, 'long after the moment: back to normal');
  assert.equal(width('plain.mp4', 1.3), base, 'without the push the picture never changes');
});
