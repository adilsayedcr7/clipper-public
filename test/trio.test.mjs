import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { cfg } from '../src/config.mjs';
import { cleanLook, defaultLook, LAYOUTS, cleanBox } from '../src/look.mjs';
import { layoutOf } from '../ui/geometry.mjs';
import { buildVideo } from '../src/layouts.mjs';
import { renderLook } from '../src/reel.mjs';

// three boxes on a 1280x720 source (fractions): red, green and blue regions in the render test below
const A = { x: 0.05, y: 0.1, w: 0.25, h: 0.3 }, B = { x: 0.4, y: 0.1, w: 0.25, h: 0.3 }, C = { x: 0.7, y: 0.1, w: 0.25, h: 0.3 };
const look = (extra = {}) => cleanLook({ layout: 'trio', cam: A, guestCam: B, thirdCam: C, ...extra }, defaultLook(cfg), 60);

test('trio is a layout, and the third box is checked like the others', () => {
  assert.ok(LAYOUTS.includes('trio'));
  const l = look();
  assert.equal(l.layout, 'trio');
  assert.deepEqual(l.thirdCam, cleanBox(C));
  assert.equal(cleanLook({}, defaultLook(cfg), 60).thirdCam, null, 'a look with no third box has none');
  assert.equal(cleanLook({ thirdCam: { x: 'a' } }, defaultLook(cfg), 60).thirdCam, null, 'a bad box is dropped');
  assert.equal(cleanLook({ thirdCam: null }, look(), 60).thirdCam, null, 'it can be cleared');
  const old = { ...defaultLook(cfg) }; delete old.thirdCam; // a look saved before the trio existed
  assert.equal(cleanLook({ layout: 'split' }, old, 60).thirdCam, null);
});

test('trio stacks three speakers, a third of the reel each, with no gap', () => {
  for (const [W, H] of [[1080, 1920], [1080, 1350]]) {
    const lay = layoutOf(look(), 1280, 720, W, H);
    assert.equal(lay.layout, 'trio');
    assert.deepEqual(lay.layers.map((L) => L.kind), ['cam', 'guest', 'third']);
    let y = 0;
    for (const L of lay.layers) { assert.equal(L.dst.y, y); assert.equal(L.dst.w, W); y += L.dst.h; }
    assert.equal(y, H, `${W}x${H}: the panels fill the reel`);
    for (const L of lay.layers) assert.ok(Math.abs(L.src.w / L.src.h - L.dst.w / L.dst.h) < 0.05, 'each crop has the shape of its panel');
    assert.ok(lay.captionTop > lay.layers[1].dst.y && lay.captionTop < H, 'captions sit on the lower seam');
  }
  const t = layoutOf(look(), 1280, 720, 1080, 1920);
  assert.deepEqual(t.layers.map((L) => L.dst.h), [640, 640, 640]);
});

test('each panel crops its own box', () => {
  const lay = layoutOf(look(), 1280, 720, 1080, 1920);
  const inside = (src, box) => src.x >= box.x * 1280 - 1 && src.y >= box.y * 720 - 1 && src.x + src.w <= (box.x + box.w) * 1280 + 1 && src.y + src.h <= (box.y + box.h) * 720 + 1;
  assert.ok(inside(lay.layers[0].src, A) && inside(lay.layers[1].src, B) && inside(lay.layers[2].src, C));
});

test('a trio missing any box, or a wide output, falls back to blur fill; split is unchanged', () => {
  assert.equal(layoutOf(look({ thirdCam: null }), 1280, 720, 1080, 1920).layout, 'fit');
  assert.equal(layoutOf(look({ guestCam: null }), 1280, 720, 1080, 1920).layout, 'fit');
  assert.equal(layoutOf(look({ cam: null }), 1280, 720, 1080, 1920).layout, 'fit');
  assert.equal(layoutOf(look(), 1280, 720, 1920, 1080).layout, 'fit', '16:9 has no room to stack');
  const split = layoutOf(look({ layout: 'split' }), 1280, 720, 1080, 1920);
  assert.equal(split.layout, 'split');
  assert.deepEqual(split.layers.map((L) => [L.kind, L.dst.y, L.dst.h]), [['cam', 0, 960], ['guest', 960, 960]]);
});

test('the filter graph for a trio has three panels over a plain background', () => {
  const v = buildVideo({ look: look(), srcW: 1280, srcH: 720, W: 1080, H: 1920, fps: 15, duration: 2 });
  assert.equal(v.layout, 'trio');
  assert.match(v.filter, /^\[0:v\]split=3\[s0\]\[s1\]\[s2\];color=/);
  assert.equal((v.filter.match(/overlay=/g) || []).length, 3);
  assert.ok(!v.filter.includes('boxblur'), 'no blurred background');
});

test('a real render puts each marked region in its own panel', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipper-trio-'));
  const src = path.join(dir, 'src.mp4');
  const box = (b, c) => `drawbox=x=${b.x * 1280}:y=${b.y * 720}:w=${b.w * 1280}:h=${b.h * 720}:color=${c}:t=fill`;
  execFileSync(cfg.ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=1280x720:r=15:d=2', '-f', 'lavfi', '-i', 'sine=d=2', '-vf', [box(A, 'red'), box(B, 'green'), box(C, 'blue')].join(','), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', src]);
  await renderLook({ source: src, outDir: dir, look: { ...look(), start: 0, end: null }, words: [{ start: 0.1, end: 0.6, text: 'hello' }], src: { w: 1280, h: 720, fps: 15, duration: 2, hasAudio: true } });
  const out = path.join(dir, 'reel-9x16.mp4');
  const v = JSON.parse(execFileSync(cfg.ffmpeg.replace(/ffmpeg$/, 'ffprobe'), ['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=width,height', '-of', 'json', out]).toString()).streams[0];
  assert.deepEqual([v.width, v.height], [1080, 1920]);
  const px = (x, y) => [...execFileSync(cfg.ffmpeg, ['-v', 'error', '-ss', '0.5', '-i', out, '-frames:v', '1', '-vf', `crop=1:1:${x}:${y},format=rgb24`, '-f', 'rawvideo', '-'], { maxBuffer: 1 << 26 }).subarray(0, 3)];
  const top = px(540, 320), mid = px(540, 960), bottom = px(540, 1600);
  assert.ok(top[0] > 180 && top[1] < 80 && top[2] < 80, `top panel should be red, got ${top}`);
  assert.ok(mid[1] > 100 && mid[0] < 80 && mid[2] < 80, `middle panel should be green, got ${mid}`);
  assert.ok(bottom[2] > 180 && bottom[0] < 80 && bottom[1] < 80, `bottom panel should be blue, got ${bottom}`);
  fs.rmSync(dir, { recursive: true, force: true });
});
