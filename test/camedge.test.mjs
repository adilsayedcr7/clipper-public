import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { cfg } from '../src/config.mjs';
import { findBoxByEdges, persistentEdges, edgeFrames } from '../src/camedge.mjs';

const W = 160, H = 90;
const rng = (seed) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const iou = (a, b) => { const w = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)), h = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)); return (w * h) / (a.w * a.h + b.w * b.h - w * h); };

// `n` frames of moving noise (the game). If `box` is given (pixels), a steady rectangle with a bright 2 px border and a calm inside is drawn in each frame;
// `drift` moves it by that many pixels a frame (a border that does not stay put is not a webcam).
function frames(n, box = null, { drift = 0, seed = 1 } = {}) {
  const rand = rng(seed), out = [];
  for (let f = 0; f < n; f++) {
    const g = new Uint8Array(W * H);
    for (let i = 0; i < g.length; i++) g[i] = Math.floor(rand() * 256);
    if (box) {
      const dx = f * drift, [x0, y0, x1, y1] = [box[0] + dx, box[1], box[2] + dx, box[3]];
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) g[y * W + x] = (x < x0 + 2 || x >= x1 - 2 || y < y0 + 2 || y >= y1 - 2) ? 255 : 100 + Math.floor(rand() * 8);
    }
    out.push(g);
  }
  return out;
}

test('a steady rectangle with a bright border is found among moving noise', () => {
  const box = [24, 12, 76, 48]; // 52 x 36 px
  const found = findBoxByEdges(frames(16, box), W, H);
  assert.ok(found, 'a box');
  // the steady edge is the inner side of the border (the outer side borders moving noise), so the box can be a pixel or two inside
  assert.ok(iou(found, { x: 24 / W, y: 12 / H, w: 52 / W, h: 36 / H }) > 0.7, `got ${JSON.stringify(found)}`);
});

test('pure moving noise has no webcam', () => {
  assert.equal(findBoxByEdges(frames(16), W, H), null);
});

test('a rectangle whose border moves from frame to frame is not a webcam', () => {
  assert.equal(findBoxByEdges(frames(16, [10, 12, 60, 48], { drift: 4 }), W, H), null);
});

test('boxes outside the allowed size are refused: a sliver, and almost the whole frame', () => {
  assert.equal(findBoxByEdges(frames(16, [30, 20, 40, 40]), W, H), null, 'too small');
  assert.equal(findBoxByEdges(frames(16, [4, 4, 156, 86]), W, H), null, 'too large');
});

test('too few frames give nothing, and persistent edges ignore what only flickers', () => {
  assert.equal(findBoxByEdges(frames(3, [24, 12, 76, 48]), W, H), null);
  const { V, Hz } = persistentEdges(frames(12), W, H);
  const strong = [...V, ...Hz].filter((v) => v >= 14).length / (V.length * 2);
  assert.ok(strong < 0.05, `noise alone has almost no steady edges, got ${(strong * 100).toFixed(1)} percent of pixels`);
  const { V: V2 } = persistentEdges(frames(12, [24, 12, 76, 48]), W, H);
  assert.ok(V2[30 * W + 26] > 100, 'the inner side of a steady border is a strong edge');
});

test('edgeFrames reads grey frames of the right size from a video, and nothing from a missing file', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'camedge-'));
  const mp4 = path.join(dir, 'v.mp4');
  execFileSync(cfg.ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=10:duration=6', '-pix_fmt', 'yuv420p', mp4]);
  const fr = await edgeFrames(mp4, { duration: 6, count: 8 });
  assert.equal(fr.length, 8);
  assert.ok(fr.every((f) => f.length === 320 * 180));
  assert.deepEqual(await edgeFrames(path.join(dir, 'missing.mp4'), { duration: 6 }), []);
  fs.rmSync(dir, { recursive: true, force: true });
});
