import test from 'node:test';
import assert from 'node:assert/strict';
import { createDetector } from '../src/spike.mjs';
import { isHype } from '../src/mood.mjs';

const base = { windowSec: 5, baselineSec: 60, ratio: 3, minBurst: 8, cooldownSec: 10 };

// quiet chat (1 a second), then a burst of `rate` a second from `burstFrom` to `burstTo`, all saying `text`. Returns every spike fired.
function run(opts, text, { burstFrom = 70, burstTo = 100, rate = 6, quietTo = 70 } = {}) {
  const det = createDetector(opts);
  const spikes = [];
  let i = 0;
  for (let t = 0; t < quietTo; t += 1) { const s = det(t, 'u' + (i++ % 50), 'hello'); if (s) spikes.push(s); }
  for (let t = burstFrom; t < burstTo; t += 1 / rate) { const s = det(t, 'u' + (i++ % 50), text); if (s) spikes.push(s); }
  return spikes;
}

test('maxSpikeSec ends a spike that chat never ends, so a later bigger burst can fire; off by default', () => {
  // endBuckets so large that chat never counts as quiet: the first spike would stay open forever
  const opts = { ...base, endBuckets: 1000 };
  const feed = (det) => {
    const spikes = [];
    let i = 0;
    const push = (t) => { const s = det(t, 'u' + (i++ % 50), 'hello'); if (s) spikes.push(s); };
    for (let t = 0; t < 70; t += 1) push(t); // quiet
    for (let t = 70; t < 140; t += 1 / 6) push(t); // a long busy stretch: spike one
    for (let t = 140; t < 150; t += 1 / 40) push(t); // a much bigger burst
    return spikes;
  };
  assert.equal(feed(createDetector(opts)).length, 1, 'without the cap the first spike stays open');
  const capped = feed(createDetector({ ...opts, maxSpikeSec: 40 }));
  assert.equal(capped.length, 2, 'with the cap the big burst fires too');
  assert.ok(capped[1].t >= 140, 'the second spike is the big burst');
});

test('maxSpikeSec 0 changes nothing', () => {
  const a = run({ ...base }, 'hello');
  const b = run({ ...base, maxSpikeSec: 0 }, 'hello');
  assert.deepEqual(a, b);
});

test('the hype bonus multiplies the score when most of the burst is hype words, and never changes whether a spike fires', () => {
  const plain = run({ ...base }, 'pog');
  const bonus = run({ ...base, hypeBonus: 1.25 }, 'pog');
  assert.equal(plain.length, 1);
  assert.equal(bonus.length, 1);
  assert.equal(bonus[0].t, plain[0].t, 'same moment');
  assert.ok(bonus[0].hype);
  assert.ok(Math.abs(bonus[0].score - plain[0].score * 1.25) < 1e-9);
});

test('no hype bonus for a burst of ordinary words, or when the bonus is off', () => {
  const ordinary = run({ ...base, hypeBonus: 1.25 }, 'hello');
  const plain = run({ ...base }, 'hello');
  assert.equal(ordinary[0].hype, false);
  assert.equal(ordinary[0].score, plain[0].score);
  const off = run({ ...base, hypeBonus: 1 }, 'pog');
  assert.equal(off[0].hype, false);
  assert.equal(off[0].score, plain[0].score);
});

test('a burst with the chat text left out still works (no text is not hype)', () => {
  const det = createDetector({ ...base, hypeBonus: 1.25 });
  let spike = null;
  let i = 0;
  for (let t = 0; t < 70; t += 1) det(t, 'u' + (i++ % 50));
  for (let t = 70; t < 100; t += 1 / 6) spike = det(t, 'u' + (i++ % 50)) || spike;
  assert.ok(spike);
  assert.equal(spike.hype, false);
});

test('isHype finds hype words and ignores the rest', () => {
  assert.equal(isHype('POG!'), true);
  assert.equal(isHype('lets go'), false, 'two words: only single hype words count, as in detectMood');
  assert.equal(isHype('letsgo'), true);
  assert.equal(isHype('hello there'), false);
  assert.equal(isHype(''), false);
  assert.equal(isHype(null), false);
});
