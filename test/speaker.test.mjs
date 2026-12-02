import test from 'node:test';
import assert from 'node:assert/strict';
import { speechSegments, voiceOfWord, dropKeysFor, describeVoices } from '../src/speaker.mjs';
import { wordKey } from '../ui/captionstyle.mjs';

const W = (text, start, end) => ({ text, start, end });
const words = [W('hey', 0, 0.3), W('chat', 0.4, 0.8), W('no', 3, 3.2), W('way', 3.3, 3.6), W('so', 5, 5.2)];

test('speech runs split on a pause and cap their length', () => {
  assert.deepEqual(speechSegments(words), [[0, 0.8], [3, 3.6], [5, 5.2]]);
  assert.equal(speechSegments([W('a', 0, 6), W('b', 6.1, 12)]).length, 2, 'over 10 s starts a new run');
});

test('a word takes the voice of the run it falls in; outside every run it has none', () => {
  const segs = [{ start: 0, end: 0.8, cluster: 0 }, { start: 3, end: 3.6, cluster: 1 }];
  assert.equal(voiceOfWord(words[0], segs), 0);
  assert.equal(voiceOfWord(words[2], segs), 1);
  assert.equal(voiceOfWord(words[4], segs), null);
});

test('only the other voices are removed, unknown words stay', () => {
  const segs = [{ start: 0, end: 0.8, cluster: 0 }, { start: 3, end: 3.6, cluster: 1 }];
  assert.deepEqual(dropKeysFor(words, segs, 0), [wordKey(words[2]), wordKey(words[3])]);
  assert.deepEqual(dropKeysFor(words, segs, 1), [wordKey(words[0]), wordKey(words[1])]);
});

test('voices are described with seconds and sample words', () => {
  const r = { segments: [{ start: 0, end: 0.8, cluster: 0 }, { start: 3, end: 3.6, cluster: 1 }], seconds: [0.8, 0.6] };
  assert.deepEqual(describeVoices(words, r), [{ id: 0, seconds: 0.8, sample: 'hey chat' }, { id: 1, seconds: 0.6, sample: 'no way' }]);
});

import { dropKeysFromAi, aiPrompt } from '../src/speaker.mjs';
test('the AI answer is checked: only real word numbers become removed captions', () => {
  assert.deepEqual(dropKeysFromAi(words, { not_streamer: [0, 4, 4, 99, -1, 'x', 1.5] }), [wordKey(words[0]), wordKey(words[4])]);
  assert.deepEqual(dropKeysFromAi(words, null), []);
  assert.deepEqual(dropKeysFromAi(words, { not_streamer: 'all' }), []);
  assert.match(aiPrompt(words), /^0\t0\.0\they$/m);
});

import { applyFixes } from '../src/speaker.mjs';
test('AI spelling fixes change one word for one word, and bad ones are ignored', () => {
  const r = applyFixes(words, { fixes: [{ i: 0, text: 'hello' }, { i: 1, text: 'two words' }, { i: 9, text: 'x' }, { i: 2, text: 'n{o}' }, { i: 3, text: '' }, { i: 4, text: 'so' }, { i: 1.5, text: 'a' }] });
  assert.deepEqual(r.words.map((w) => w.text), ['hello', 'chat', 'no', 'way', 'so']);
  assert.equal(r.fixed, 1); // only 'hello': "n{o}" becomes "no", which is the word already there
  assert.deepEqual(words.map((w) => w.text), ['hey', 'chat', 'no', 'way', 'so'], 'the input is not changed');
});
