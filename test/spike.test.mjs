import test from 'node:test';
import assert from 'node:assert/strict';
import { createDetector } from '../src/spike.mjs';

const opts = { windowSec: 5, baselineSec: 60, ratio: 3, minBurst: 8, cooldownSec: 90 };

// feed `perSec` messages per second from `from` to `to`, return every spike fired
function feed(det, from, to, perSec) {
  const spikes = [];
  for (let t = from; t < to; t += 1 / perSec) {
    const s = det(t);
    if (s) spikes.push(s);
  }
  return spikes;
}

test('steady chat never fires', () => {
  assert.equal(feed(createDetector(opts), 0, 600, 2).length, 0);
});

test('busy chat right after joining does not fire (no baseline yet)', () => {
  assert.equal(feed(createDetector(opts), 0, 30, 20).length, 0);
});

test('a burst fires once, then cooldown holds', () => {
  const det = createDetector(opts);
  feed(det, 0, 120, 1);
  const spikes = feed(det, 120, 150, 10);
  assert.equal(spikes.length, 1);
  assert.ok(spikes[0].t < 125, 'fires within 5 s of the burst starting');
  assert.ok(spikes[0].score >= 3);
});

test('fires again after cooldown', () => {
  const det = createDetector(opts);
  feed(det, 0, 120, 1);
  assert.equal(feed(det, 120, 125, 10).length, 1);
  feed(det, 125, 300, 1);
  assert.equal(feed(det, 300, 305, 10).length, 1);
});

test('quiet channel: a few messages are not a spike', () => {
  const det = createDetector(opts);
  feed(det, 0, 120, 0.05);
  assert.equal(feed(det, 120, 125, 1).length, 0); // 5 messages < minBurst
});
