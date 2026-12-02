import test from 'node:test';
import assert from 'node:assert/strict';
import { cfg } from '../src/config.mjs';
import { cleanLook, defaultLook } from '../src/look.mjs';
import { layoutOf, pipCrop, coverRect } from '../ui/geometry.mjs';

const CAM = { x: 0.6, y: 0.1, w: 0.3, h: 0.3 }; // on a 1280x720 source: 384 x 216 px, wider than the 3:4 panel
const inside = (s, box, W = 1280, H = 720) => s.x >= box.x * W - 1 && s.y >= box.y * H - 1 && s.x + s.w <= (box.x + box.w) * W + 1 && s.y + s.h <= (box.y + box.h) * H + 1;
const pip = (extra = {}) => layoutOf(cleanLook({ layout: 'pip', cam: CAM, ...extra }, defaultLook(cfg), 60), 1280, 720, 1080, 1920);

test('the default is the whole marked box, as before (zoom 1, centred)', () => {
  const a = pip(), b = pip({ pipZoom: 1, pipY: 0.5 });
  assert.deepEqual(a.layers[1].src, b.layers[1].src);
  const c = coverRect({ x: 0.6 * 1280, y: 0.1 * 720, w: 0.3 * 1280, h: 0.3 * 720 }, 360, 480);
  assert.ok(Math.abs(a.layers[1].src.w - c.w) <= 1, 'same width as before');
});

test('zoom in makes the webcam crop smaller and keeps it inside the box', () => {
  const z1 = pip().layers[1].src, z14 = pip({ pipZoom: 1.4 }).layers[1].src;
  assert.ok(z14.w < z1.w && z14.h < z1.h, 'smaller crop = bigger face');
  assert.ok(Math.abs(z14.w / z14.h - z1.w / z1.h) < 0.02, 'the panel shape is kept');
  assert.ok(inside(z14, CAM));
});

test('moving up and down slides the crop inside the box, and the centre is unchanged', () => {
  const top = pip({ pipZoom: 1.4, pipY: 0 }).layers[1].src, mid = pip({ pipZoom: 1.4, pipY: 0.5 }).layers[1].src, bot = pip({ pipZoom: 1.4, pipY: 1 }).layers[1].src;
  assert.ok(top.y < mid.y && mid.y < bot.y);
  assert.equal(top.x, mid.x);
  assert.ok(inside(top, CAM) && inside(bot, CAM));
  assert.equal(pip({ pipY: 0 }).layers[1].src.y, pip({ pipY: 1 }).layers[1].src.y, 'at zoom 1 there is nothing to slide');
});

test('the look clamps the new fields, and an old look gets the defaults', () => {
  const l = (i) => cleanLook(i, defaultLook(cfg), 60);
  assert.equal(l({ pipZoom: 9 }).pipZoom, 1.5);
  assert.equal(l({ pipZoom: 0.2 }).pipZoom, 1);
  assert.equal(l({ pipY: -4 }).pipY, 0);
  assert.equal(l({ pipY: 'x' }).pipY, 0.5);
  const old = { ...defaultLook(cfg) }; delete old.pipZoom; delete old.pipY;
  assert.deepEqual([cleanLook({}, old, 60).pipZoom, cleanLook({}, old, 60).pipY], [1, 0.5]);
});

test('pipCrop: the crop is whole pixels, has the panel shape, and never leaves the box', () => {
  const box = { x: 256, y: 216, w: 640, h: 288 }; // source pixels, as layoutOf passes them
  for (const zoom of [1, 1.2, 1.5]) for (const y of [0, 0.3, 0.7, 1]) {
    const s = pipCrop(box, 360, 480, zoom, y);
    assert.ok(Number.isInteger(s.x) && Number.isInteger(s.y) && Number.isInteger(s.w) && Number.isInteger(s.h));
    assert.ok(Math.abs(s.w / s.h - 0.75) < 0.03, `zoom ${zoom} y ${y}`);
    assert.ok(s.x >= box.x && s.y >= box.y && s.x + s.w <= box.x + box.w + 1 && s.y + s.h <= box.y + box.h + 1, `zoom ${zoom} y ${y} stays in the box`);
  }
});
