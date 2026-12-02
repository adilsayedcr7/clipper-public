import test from 'node:test';
import assert from 'node:assert/strict';
import { settleOk } from '../src/spike.mjs';
import { replay } from '../tools/tune.mjs';
import { cleanSettings } from '../src/settings.mjs';

const OPTS = { settleSec: 45, ratio: 1.5, windowSec: 5 };
// n messages spread evenly over [from, to)
const spread = (n, from, to) => Array.from({ length: n }, (_, i) => from + ((to - from) * i) / n);

test('a spike that dies at once is dropped, a spike chat keeps feeding is kept', () => {
  const t = 1000;
  const before = spread(20, t - 50, t - 5); // quiet chat before the burst
  const dies = [...before, ...spread(3, t + 1, t + 6)]; // 3 messages after
  const lives = [...before, ...spread(40, t + 1, t + 45)]; // 40 after
  assert.deepEqual(settleOk(dies, t, OPTS), { ok: false, before: 20, after: 3 });
  assert.deepEqual(settleOk(lives, t, OPTS), { ok: true, before: 20, after: 40 });
});

test('the boundary is the ratio: 30 after is enough for 20 before at 1.5, 29 is not', () => {
  const t = 1000;
  const before = spread(20, t - 50, t - 5);
  assert.equal(settleOk([...before, ...spread(30, t + 1, t + 45)], t, OPTS).ok, true);
  assert.equal(settleOk([...before, ...spread(29, t + 1, t + 45)], t, OPTS).ok, false);
});

test('messages outside both windows do not count, and the burst window is left out of the before count', () => {
  const t = 1000;
  const times = [t - 200, t - 49, t - 4, t - 1, t + 46, t + 100]; // the first is too old, the next two sit in the burst window, the last two are too late
  const r = settleOk(times, t, OPTS);
  assert.equal(r.before, 1); // only t - 49
  assert.equal(r.after, 0);
});

test('empty chat before needs at least ratio messages after; settleSec 0 turns the check off', () => {
  const t = 1000;
  assert.equal(settleOk(spread(1, t + 1, t + 40), t, OPTS).ok, false); // 1 < 1.5 x 1
  assert.equal(settleOk(spread(2, t + 1, t + 40), t, OPTS).ok, true);
  assert.deepEqual(settleOk([], t, { ...OPTS, settleSec: 0 }), { ok: true, before: 0, after: 0 });
});

test('the replay tool marks each spike kept or dropped', () => {
  // quiet chat, one burst of 30 messages from 12 people, then nothing: the detector fires, the settle check drops it
  const messages = [];
  for (let i = 0; i < 120; i++) messages.push({ t: i * 2, user: 'u' + (i % 3), text: 'hi' }); // 0.5 msgs/s baseline
  for (let i = 0; i < 30; i++) messages.push({ t: 250 + i * 0.1, user: 'v' + i, text: 'LETS GO' });
  messages.sort((a, b) => a.t - b.t);
  const opts = { windowSec: 5, baselineSec: 60, ratio: 3, minBurst: 8, cooldownSec: 90, minUniqueUsers: 8, perUserCap: 3, hourlyCap: 20, settleSec: 45, settleRatio: 1.5 };
  const spikes = replay(messages, opts);
  assert.equal(spikes.length, 1);
  assert.ok(spikes[0].settle && typeof spikes[0].settle.ok === 'boolean');
  assert.equal(replay(messages, { ...opts, settleSec: 0 })[0].settle, undefined, 'settle 0: no settle result');
});

test('the settle settings are clamped and keep their value when missing', () => {
  const s = cleanSettings({ settleSec: 9999, settleRatio: 0.1, chatLagSec: -4 });
  assert.equal(s.settleSec, 300);
  assert.equal(s.settleRatio, 1);
  assert.equal(s.chatLagSec, 0);
  assert.equal(cleanSettings({}).settleSec, 45);
});
