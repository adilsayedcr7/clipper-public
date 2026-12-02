import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanReelDefaults, defaultLook, REEL_DEFAULT_KEYS } from '../src/look.mjs';
import { cleanSettings } from '../src/settings.mjs';

test('reel defaults are a complete set of only the allowed Studio options', () => {
  const d = cleanReelDefaults(undefined);
  assert.deepEqual(Object.keys(d).sort(), [...REEL_DEFAULT_KEYS].sort());
  for (const k of ['start', 'end', 'cam', 'template', 'templateText', 'hook', 'dropWords']) assert.ok(!(k in d), k + ' is per clip, not a default');
});

test('reel defaults are checked: out of range values are clamped, unknown ones fall back', () => {
  const d = cleanReelDefaults({ zoom: 9, stackFill: 0.1, captionStyle: 'nope', captionSize: 'XL', canvas: { mode: 'rainbow', radius: 500, padding: -1, color: 'red' }, audio: { volume: 7 }, start: 5, cam: { x: 0, y: 0, w: 1, h: 1 } });
  assert.equal(d.zoom, 1.5);
  assert.equal(d.stackFill, 0.5);
  assert.equal(d.captionStyle, 'highlight');
  assert.equal(d.captionSize, 'M');
  assert.equal(d.canvas.radius, 80);
  assert.equal(d.canvas.padding, 0);
  assert.equal(d.canvas.mode, null);
  assert.equal(d.audio.volume, 2);
  assert.ok(!('start' in d) && !('cam' in d));
});

test('a new clip starts from the defaults and keeps its own trim and webcam', () => {
  const look = defaultLook({ reelDefaults: { captionStyle: 'hormozi', stackFill: 0.6, captionSize: 'L', audio: { volume: 1.3 } } });
  assert.equal(look.captionStyle, 'hormozi');
  assert.equal(look.stackFill, 0.6);
  assert.equal(look.captionSize, 'L');
  assert.equal(look.audio.volume, 1.3);
  assert.equal(look.start, 0);
  assert.equal(look.end, null);
  assert.equal(look.cam, null);
  assert.deepEqual(defaultLook({}).canvas, { mode: null, color: '#000000', padding: 0, radius: 0 });
});

test('settings keep the reel defaults, checked', () => {
  const s = cleanSettings({ reelDefaults: { captionSize: 'L', captionFont: 'Impact', zoom: 'x' } });
  assert.equal(s.reelDefaults.captionSize, 'L');
  assert.equal(s.reelDefaults.captionFont, 'Impact');
  assert.equal(s.reelDefaults.zoom, 1);
  assert.equal(cleanSettings({ reelDefaults: {} }).reelDefaults.captionSize, 'M');
});

import { layoutFor } from '../src/look.mjs';
test('the Stacked / Whole frame switch picks the family and the default picks the variant inside it', () => {
  assert.equal(layoutFor('stack', 'pip'), 'pip');
  assert.equal(layoutFor('stack', 'crop'), 'stack', 'a whole-frame default does not apply to a webcam job');
  assert.equal(layoutFor('fit', 'crop'), 'crop');
  assert.equal(layoutFor('fit', 'pip'), 'fit');
  assert.equal(layoutFor('fit', 'split'), 'fit', 'split and trio are never defaults');
  assert.equal(layoutFor('stack', undefined), 'stack');
});
test('layout and window position are reel defaults, per-clip things still are not', () => {
  const d = cleanReelDefaults({ layout: 'crop', cropX: 0.2, cam: { x: 0, y: 0, w: 1, h: 1 } });
  assert.equal(d.layout, 'crop');
  assert.equal(d.cropX, 0.2);
  assert.ok(!('cam' in d));
});
