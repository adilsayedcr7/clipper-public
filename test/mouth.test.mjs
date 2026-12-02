import test from 'node:test';
import assert from 'node:assert/strict';
import { mouthRange, dropKeysByMouth } from '../src/mouth.mjs';
import { wordKey } from '../ui/captionstyle.mjs';

// 10 frames a second: still until 2 s, talking 2 to 3 s, still again, no face from 5 s
const series = [...Array(20).fill(0.01), ...[0.01, 0.08, 0.02, 0.09, 0.01, 0.07, 0.02, 0.08, 0.01, 0.06], ...Array(20).fill(0.011), ...Array(10).fill(null)];
const W = (text, start, end) => ({ text, start, end });

test('range is how much the mouth changed, or null when the face is barely seen', () => {
  assert.ok(mouthRange(series, 0, 1) < 0.005);
  assert.ok(mouthRange(series, 2, 3) > 0.06);
  assert.equal(mouthRange(series, 5.1, 6), null);
});

test('words with a still mouth go, talking and unjudgeable words stay', () => {
  const words = [W('still', 0.2, 0.6), W('talk', 2.1, 2.9), W('quiet', 3.8, 4.2), W('nofaced', 5.2, 5.8)];
  assert.deepEqual(dropKeysByMouth(words, series, { pad: 0.1 }), [wordKey(words[0]), wordKey(words[2])]);
});

test('a window padded around a word catches mouth movement from slightly off timing', () => {
  const w = W('late', 1.8, 1.95); // Whisper put it just before the mouth moved
  assert.equal(dropKeysByMouth([w], series, { pad: 0.05 }).length, 1);
  assert.equal(dropKeysByMouth([w], series, { pad: 0.35 }).length, 0);
});
