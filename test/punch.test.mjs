import test from 'node:test';
import assert from 'node:assert/strict';
import { emphasisPeaks, bump, zoomAt, zoomExpr, PUNCH } from '../src/punch.mjs';

const RATE = 16000;
// 20 s of a steady voice at amplitude 0.05 with two shouts (amplitude 0.4) at 6 s and 14 s, plus a loud sound at 10 s outside any voice run
const voice = () => {
  const s = new Float32Array(20 * RATE);
  for (let i = 0; i < s.length; i++) {
    const t = i / RATE;
    const amp = Math.abs(t - 6) < 0.3 || Math.abs(t - 14) < 0.3 ? 0.4 : Math.abs(t - 10) < 0.3 ? 0.5 : 0.05;
    s[i] = amp * Math.sin(2 * Math.PI * 200 * t);
  }
  return s;
};
const runs = [{ start: 0.5, end: 9 }, { start: 11, end: 19.5 }]; // the voice is silent around 10 s

test('loud moments inside the voice are found, a loud sound outside the voice is not', () => {
  const peaks = emphasisPeaks(voice(), runs);
  assert.equal(peaks.length, 2);
  assert.ok(Math.abs(peaks[0] - 6) < 0.4 && Math.abs(peaks[1] - 14) < 0.4, JSON.stringify(peaks));
});

test('a steady voice has no emphasis, and there is nothing without a voice', () => {
  const flat = new Float32Array(20 * RATE).map((_, i) => 0.05 * Math.sin((2 * Math.PI * 200 * i) / RATE));
  assert.deepEqual(emphasisPeaks(flat, runs), []);
  assert.deepEqual(emphasisPeaks(voice(), []), []);
  assert.deepEqual(emphasisPeaks(new Float32Array(100), runs), []);
});

test('moments closer than 4 s count once', () => {
  const s = new Float32Array(10 * RATE);
  for (let i = 0; i < s.length; i++) { const t = i / RATE; s[i] = (Math.abs(t - 5) < 0.1 || Math.abs(t - 8) < 0.1 ? 0.4 : 0.05) * Math.sin(2 * Math.PI * 200 * t); }
  assert.equal(emphasisPeaks(s, [{ start: 0, end: 10 }]).length, 1);
});

test('the push is fast in, holds, slows out, and never passes 10%', () => {
  assert.equal(bump(0.9, 1), 0);
  assert.equal(bump(1.15, 1), 1, 'full push 0.15 s after the moment');
  assert.equal(bump(1.4, 1), 1, 'held');
  assert.ok(bump(1.07, 1) > 0 && bump(1.07, 1) < 1, 'rising');
  assert.ok(bump(1.8, 1) > 0 && bump(1.8, 1) < 1, 'easing out');
  assert.equal(bump(2.2, 1), 0, 'back to normal after 1.05 s');
  for (let t = 0; t < 20; t += 0.01) { const z = zoomAt(t, [6, 6.3, 14]); assert.ok(z >= 1 && z <= 1 + PUNCH.max + 1e-9); }
  assert.equal(zoomAt(3, []), 1);
});

test('the ffmpeg expression has one branch per moment and none for no moments', () => {
  assert.equal(zoomExpr([]), null);
  const e = zoomExpr([2, 7.5]);
  assert.match(e, /^1\+0\.1\*max\(/);
  assert.ok(e.includes('(time-2)') && e.includes('(time-7.5)'));
  assert.ok(!/[`$]/.test(e), 'plain text for ffmpeg');
});
