import test from 'node:test';
import assert from 'node:assert/strict';
import { keepRanges, keepLength, toOutputTime, remapWords, PAUSE } from '../src/align.mjs';

const W = (text, start, end) => ({ text, start, end });
const words = [W('a', 1, 1.4), W('b', 1.5, 1.9), W('c', 3.0, 3.4), W('d', 3.5, 3.9), W('e', 10, 10.4)]; // pauses: 1.1 s, then 6.1 s

test('a pause between 0.5 s and 3 s is shortened to the pad on each side; a longer silence stays', () => {
  const keep = keepRanges(words, 12);
  assert.deepEqual(keep, [[0, 2.05], [2.85, 12]]);
  assert.equal(keepLength(keep), 11.2, '12 s minus the 0.8 s removed');
});

test('nothing to cut gives null: a short gap, a long silence, no words', () => {
  assert.equal(keepRanges([W('a', 1, 1.4), W('b', 1.6, 2)], 5), null, 'a 0.2 s gap is normal speech');
  assert.equal(keepRanges([W('a', 1, 1.4), W('b', 6, 6.4)], 8), null, 'a 4.6 s silence is left alone');
  assert.equal(keepRanges([], 8), null);
});

test('the leading and trailing silence is never cut', () => {
  const keep = keepRanges([W('a', 4, 4.4), W('b', 5.5, 5.9)], 10);
  assert.deepEqual(keep, [[0, 4.55], [5.35, 10]]);
});

test('overlapping words leave no false gap', () => {
  const keep = keepRanges([W('a', 1, 3), W('b', 1.2, 1.5), W('c', 3.2, 3.5)], 6); // b sits inside a; c follows a by 0.2 s
  assert.equal(keep, null);
});

test('a cut that would leave a piece shorter than 0.3 s is skipped', () => {
  // two pauses 0.45 s apart: the piece between them would be a single short word
  const ws = [W('a', 0, 0.2), W('b', 1.0, 1.1), W('c', 2.0, 2.2)];
  const keep = keepRanges(ws, 4);
  assert.ok(keep.every(([a, b]) => b - a >= PAUSE.minPiece || b === 4), JSON.stringify(keep));
});

test('time mapping is monotonic, exact inside a kept piece, and snaps a removed time forward', () => {
  const keep = [[0, 2.05], [2.85, 12]];
  assert.equal(toOutputTime(1, keep), 1);
  assert.equal(toOutputTime(2.05, keep), 2.05);
  assert.equal(toOutputTime(2.5, keep), 2.05, 'inside the removed range: the start of the next piece');
  assert.equal(toOutputTime(2.85, keep), 2.05);
  assert.equal(toOutputTime(3.0, keep), 2.2);
  assert.equal(toOutputTime(12, keep), 11.2);
  let last = -1;
  for (let t = 0; t <= 12; t += 0.05) { const o = toOutputTime(t, keep); assert.ok(o >= last); last = o; }
});

test('words are moved onto the shortened timeline and the spoken length is kept', () => {
  const keep = keepRanges(words, 12);
  const moved = remapWords(words, keep);
  assert.equal(moved.length, 5);
  assert.deepEqual([moved[2].start, moved[2].end], [2.2, 2.6]); // c: 3.0 to 3.4 moves back by 0.8
  for (let i = 0; i < words.length; i++) assert.ok(Math.abs((moved[i].end - moved[i].start) - (words[i].end - words[i].start)) < 0.002, 'word ' + i);
  assert.equal(remapWords([W('x', 2.3, 2.7)], keep).length, 0, 'a word lying inside the removed range is dropped');
});

import { buildCut, renderArgs } from '../src/layouts.mjs';
import { cleanLook, defaultLook } from '../src/look.mjs';

test('the cut graph trims each range, joins them, and fades only the audio at the joins', () => {
  const g = buildCut([[0, 2.05], [2.85, 12]], true);
  assert.match(g.filter, /\[0:v\]split=2\[sv0\]\[sv1\]/);
  assert.match(g.filter, /\[0:a\]asplit=2\[sa0\]\[sa1\]/);
  assert.match(g.filter, /\[sv1\]trim=start=2.85:end=12,setpts=PTS-STARTPTS\[cv1\]/);
  assert.match(g.filter, /\[sa0\]atrim=start=0:end=2.05,asetpts=PTS-STARTPTS,afade=t=out:st=2.02:d=0.03\[ca0\]/);
  assert.match(g.filter, /\[sa1\]atrim=start=2.85:end=12,asetpts=PTS-STARTPTS,afade=t=in:st=0:d=0.03\[ca1\]/);
  assert.match(g.filter, /\[cv0\]\[ca0\]\[cv1\]\[ca1\]concat=n=2:v=1:a=1\[cv\]\[ca\]$/);
  assert.deepEqual([g.v, g.a], ['cv', 'ca']);
  assert.equal(buildCut([[0, 1], [2, 3]], false).a, null);
  assert.ok(!/atrim|asplit/.test(buildCut([[0, 1], [2, 3]], false).filter), 'no audio, no audio filters');
});

test('with ranges to keep, the render reads the joined picture and sound and is as long as they are together', () => {
  const look = cleanLook({ layout: 'fit', removePauses: true }, defaultLook({}), 60);
  const args = renderArgs({ source: '/x/s.mp4', out: 'o.mp4', look, srcW: 1920, srcH: 1080, W: 1080, H: 1920, fps: 30, hasAudio: true, duration: 12, start: 0, keep: [[0, 2.05], [2.85, 12]] }).args;
  const filter = args[args.indexOf('-filter_complex') + 1];
  assert.match(filter, /\[cv\]split=/);
  assert.ok(!/\[0:v\]split=/.test(filter.replace(/^\[0:v\]split=2.*?;/, '')), 'the picture is not read from the whole input again');
  assert.deepEqual(args.slice(args.indexOf('-map')).filter((a, i, arr) => arr[i - 1] === '-map'), ['[v]', '[ca]']);
  const tFlags = args.reduce((acc, a, i) => (a === '-t' ? [...acc, args[i + 1]] : acc), []);
  assert.deepEqual(tFlags, ['12', '11.2'], 'the input keeps its length; the output is the kept length');
});

test('volume and a rising tone read the joined sound, not the whole input', () => {
  const mk = (audio) => renderArgs({ source: '/x/s.mp4', out: 'o.mp4', look: cleanLook({ layout: 'fit', audio }, defaultLook({}), 60), srcW: 1920, srcH: 1080, W: 1080, H: 1920, fps: 30, hasAudio: true, duration: 12, start: 0, keep: [[0, 2], [3, 12]] }).args;
  const vol = mk({ volume: 1.4 }), riser = mk({ riser: true });
  assert.match(vol[vol.indexOf('-filter_complex') + 1], /\[ca\]volume=1\.4\[aout\]/);
  assert.match(riser[riser.indexOf('-filter_complex') + 1], /\[ca\]volume=1\[a0\];\[a0\]\[ris\]amix/);
});
