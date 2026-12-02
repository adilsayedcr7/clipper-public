import test from 'node:test';
import assert from 'node:assert/strict';
import { clampLongWords, dropSilentWords } from '../src/align.mjs';
import { dtwPreset, buildWhisperArgs } from '../src/reel.mjs';

const W = (text, start, end) => ({ text, start, end });

test('a stretched word is cut to a multiple of the typical word length, others are untouched', () => {
  const words = [W('a', 0, 0.3), W('b', 0.4, 0.7), W('c', 0.8, 1.1), W('long', 1.2, 4.0), W('d', 4.1, 4.4)];
  const out = clampLongWords(words);
  assert.equal(out[3].end, 2.1); // 1.2 + max(0.6, 3 x 0.3)
  assert.deepEqual(out.filter((_, i) => i !== 3), words.filter((_, i) => i !== 3));
  assert.deepEqual(clampLongWords([]), []);
});

test('words with no sound near them are dropped, and with no runs nothing is dropped', () => {
  const runs = [{ start: 1, end: 2 }, { start: 5, end: 6 }];
  const words = [W('in', 1.2, 1.5), W('edge', 2.1, 2.3), W('ghost', 3, 3.4), W('also', 5.1, 5.4), W('late', 7.5, 7.9)];
  assert.deepEqual(dropSilentWords(words, runs).map((w) => w.text), ['in', 'edge', 'also']);
  assert.equal(dropSilentWords(words, []).length, 5);
});

test('the DTW preset comes from the model file, and only an aligned run adds the word-timing flags', () => {
  assert.equal(dtwPreset('/x/ggml-large-v3-turbo.bin'), 'large.v3.turbo');
  assert.equal(dtwPreset('/x/ggml-small.bin'), 'small');
  assert.equal(dtwPreset('/x/ggml-base.en.bin'), 'base.en');
  assert.equal(dtwPreset('/x/ggml-weird.bin'), null);
  const base = { model: '/x/ggml-small.bin', wav: 'a.wav', out: 'o' };
  assert.ok(!buildWhisperArgs(base).includes('-dtw'));
  const a = buildWhisperArgs({ ...base, aligned: true });
  assert.deepEqual(a.slice(a.indexOf('-dtw'), a.indexOf('-dtw') + 5), ['-dtw', 'small', '-ml', '1', '-sow']);
  assert.ok(!buildWhisperArgs({ model: '/x/ggml-weird.bin', wav: 'a', out: 'o', aligned: true }).includes('-dtw'), 'unknown model: no flags');
});
