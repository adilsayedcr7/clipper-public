import test from 'node:test';
import assert from 'node:assert/strict';
import { createDetector } from '../src/spike.mjs';

const base = { windowSec: 5, baselineSec: 60, ratio: 3, minBurst: 8, cooldownSec: 90 };

// `perSec` messages a second from `from` to `to`, sent by `users` different people in turn. Returns every spike fired.
function feed(det, from, to, perSec, users = 50) {
  const spikes = [];
  let i = 0;
  for (let t = from; t < to; t += 1 / perSec) {
    const s = det(t, 'u' + (i++ % users));
    if (s) spikes.push(s);
  }
  return spikes;
}

test('a burst from too few people does not fire; the same burst from many does', () => {
  const opts = { ...base, minUniqueUsers: 8 };
  const few = createDetector(opts);
  feed(few, 0, 120, 1, 20);
  assert.equal(feed(few, 120, 150, 10, 2).length, 0);
  const many = createDetector(opts);
  feed(many, 0, 120, 1, 20);
  const spikes = feed(many, 120, 150, 10, 12);
  assert.equal(spikes.length, 1);
  assert.ok(spikes[0].users >= 8);
});

test('one person spamming is capped', () => {
  const run = (extra) => { const det = createDetector({ ...base, ...extra }); feed(det, 0, 120, 1, 20); return feed(det, 120, 150, 10, 3).length; };
  assert.equal(run({}), 1, 'without a cap three spammers fire a spike');
  assert.equal(run({ perUserCap: 3 }), 0, 'with a cap of 3 each, only 9 messages count and that is under 3 x baseline');
});

test('chat that stays busy does not fire again while the spike is still going', () => {
  const det = createDetector({ ...base, cooldownSec: 10 });
  feed(det, 0, 120, 1);
  assert.equal(feed(det, 120, 200, 10).length, 1);
});

test('after the spike ends, a later burst fires again', () => {
  const det = createDetector({ ...base, cooldownSec: 10 });
  feed(det, 0, 120, 1);
  assert.equal(feed(det, 120, 125, 10).length, 1);
  feed(det, 125, 320, 1);
  assert.equal(feed(det, 320, 325, 10).length, 1);
});

test('a spike ends when chat settles at its new level, so a later burst on top of it can fire', () => {
  const det = createDetector({ ...base, cooldownSec: 10 });
  feed(det, 0, 120, 1);
  assert.equal(feed(det, 120, 400, 10).length, 1);
  assert.equal(feed(det, 400, 405, 80).length, 1);
});

test('hourlyCap stops spikes past the limit', () => {
  const run = (hourlyCap) => {
    const det = createDetector({ ...base, cooldownSec: 10, hourlyCap });
    feed(det, 0, 120, 1);
    let n = 0;
    for (let at = 120; at < 800; at += 200) { n += feed(det, at, at + 5, 10).length; feed(det, at + 5, at + 200, 1); }
    return n;
  };
  assert.equal(run(Infinity), 4);
  assert.equal(run(2), 2);
});

test('messages with no user name each count as a person', () => {
  const det = createDetector({ ...base, minUniqueUsers: 8, perUserCap: 3 });
  for (let t = 0; t < 120; t += 1) det(t, '');
  let fired = 0;
  for (let t = 120; t < 130; t += 0.1) if (det(t, '')) fired++;
  assert.equal(fired, 1);
});
