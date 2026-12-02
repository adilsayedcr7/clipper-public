import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCam, stackGeometry, persistentFaces, confirmCam } from '../src/cam.mjs';

test('parseCam reads a box and clamps it inside the frame', () => {
  assert.deepEqual(parseCam('ok {"x":0.76,"y":0.64,"w":0.3,"h":0.36}'), { x: 0.76, y: 0.64, w: 0.24, h: 0.36 });
});

test('parseCam rejects none, junk, tiny and full-screen boxes', () => {
  for (const r of ['{"none":true}', 'no json here', '{"x":0.9,"y":0.9,"w":0.01,"h":0.01}', '{"x":0,"y":0,"w":1,"h":1}', '{"x":"a","y":0,"w":0.2,"h":0.2}'])
    assert.equal(parseCam(r), null, r);
});

test('stack: right-side cam leaves everything to its left as gameplay, about 75% of the reel used', () => {
  const g = stackGeometry(1920, 1080, { x: 0.76, y: 0.64, w: 0.24, h: 0.36 }, 1080, 1920, 0.75);
  assert.deepEqual(g.game, { x: 0, w: 1458 });
  assert.equal(g.gameH, 800);
  assert.equal(g.camH, 640);
  assert.equal(g.top, 240); // equal black border top and bottom
});

test('stack: left-side cam keeps everything to its right, inside the frame', () => {
  const g = stackGeometry(1920, 1080, { x: 0, y: 0.7, w: 0.2, h: 0.3 }, 1080, 1920, 0.75);
  assert.equal(g.game.x, 384);
  assert.ok(g.game.x + g.game.w <= 1920);
  assert.ok(g.top * 2 + g.camH + g.gameH <= 1920);
});

test('stack: 4:5 output still fits inside the frame', () => {
  const g = stackGeometry(1920, 1080, { x: 0.76, y: 0.64, w: 0.24, h: 0.36 }, 1080, 1350, 0.75);
  assert.ok(g.camH + g.gameH <= 1350);
  assert.equal(g.top, Math.floor((1350 - g.camH - g.gameH) / 2));
});

test('parseCam reads the 0-1000 corner format', () => {
  assert.deepEqual(parseCam('{"box_2d":[139,0,404,210]}'), { x: 0, y: 0.139, w: 0.21, h: 0.265 });
  assert.equal(parseCam('{"box_2d":[0,0,1000,1000]}'), null);
  assert.equal(parseCam('{"ymin":139,"x":0,"y":147,"w":209,"h":255}'), null); // mixed scales are refused, not guessed
});

const face = (x, y, w = 0.057, h = 0.101) => ({ x, y, w, h });

test('persistentFaces: a face seen in 2 of 3 frames stays, a face seen once is dropped', () => {
  const frames = [[face(0.078, 0.21), face(0.6, 0.4)], [face(0.08, 0.212)], [face(0.077, 0.208)]];
  const kept = persistentFaces(frames);
  assert.equal(kept.length, 1);
  assert.ok(Math.abs(kept[0].x - 0.078) < 0.01);
});

test('persistentFaces: one frame is enough when only one was taken; no faces gives none', () => {
  assert.equal(persistentFaces([[face(0.1, 0.2)]]).length, 1);
  assert.deepEqual(persistentFaces([[], [], []]), []);
  assert.deepEqual(persistentFaces([]), []);
});

test('persistentFaces: a face that jumps across the frame is not the same face', () => {
  assert.equal(persistentFaces([[face(0.1, 0.2)], [face(0.7, 0.5)], [face(0.4, 0.1)]]).length, 0);
});

test('confirmCam: yes when a face sits in the box, no when faces exist but none is inside, unknown with no faces', () => {
  const box = { x: 0, y: 0.146, w: 0.208, h: 0.257 }; // measured on a real stream, face at 0.078,0.21
  assert.equal(confirmCam(box, [face(0.078, 0.21)]), 'yes');
  assert.equal(confirmCam(box, [face(0.7, 0.5)]), 'no');
  assert.equal(confirmCam(box, []), 'unknown');
});

test('confirmCam: a face centre just outside the box edge still counts (boxes are only accurate to about 0.02)', () => {
  const box = { x: 0.5, y: 0.5, w: 0.2, h: 0.2 };
  assert.equal(confirmCam(box, [face(0.49 - 0.0285, 0.55, 0.057, 0.05)]), 'yes'); // centre 0.01 left of the box
  assert.equal(confirmCam(box, [face(0.47 - 0.0285, 0.55, 0.057, 0.05)]), 'no'); // centre 0.03 left: outside the 0.02 slack
  assert.equal(confirmCam(box, [face(0.2, 0.55)]), 'no');
});
