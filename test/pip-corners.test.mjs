import test from 'node:test';
import assert from 'node:assert/strict';
import { buildVideo } from '../src/layouts.mjs';
import { defaultLook } from '../src/look.mjs';

// A picture-in-picture webcam with a white rim: the rim and the picture inside it each get a rounded mask,
// so the picture's own corners are not square under the rim.
test('pip webcam with a rim rounds the picture inside the rim too', () => {
  const look = { ...defaultLook(), layout: 'pip', cam: { x: 0, y: 0.425, w: 0.202, h: 0.225 } };
  const v = buildVideo({ look, srcW: 1920, srcH: 1080, W: 1080, H: 1920, fps: 30, duration: 2 });
  const radii = v.masks.map((m) => m.radius).sort((a, b) => a - b);
  assert.ok(radii.includes(24), 'outer rim mask');
  assert.ok(radii.some((r) => r > 0 && r < 24), 'inner picture mask, radius below the rim radius');
  assert.match(v.filter, /color=c=white:s=368x488/);
  assert.match(v.filter, /overlay=4:4:format=auto/);
});
