import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { judgeSpike, loudnessJump, judgeSettings, createLoudness, JUDGE_DEFAULTS } from '../src/judge.mjs';
import { pickSegments } from '../src/recorder.mjs';

const levels = (from, to, db) => Array.from({ length: to - from }, (_, i) => ({ t: from + i, db }));
const AT = 1000;
const steady = levels(AT - 200, AT + 10, -30);
const burst = [...levels(AT - 200, AT - 5, -30), ...levels(AT - 5, AT + 5, -20)]; // +10 dB = 216% louder
const spike = { burst: 12, baseline: 3 }; // threshold = max(minBurst 8, 2.5*3) ~ 8: 12 is not 2x
const base = { spike, at: AT, lastClipAt: 0, now: 100, minBurst: 8, ratio: 2.5 };

test('confirmed by the loudness jump', () => {
  const v = judgeSpike({ ...base, loud: burst });
  assert.equal(v.ok, true);
  assert.match(v.why, /loudness \+2\d\d%/);
});
test('rejected: steady audio is not a reaction', () => {
  const v = judgeSpike({ ...base, loud: steady });
  assert.equal(v.ok, false);
});
test('confirmed by a very strong chat burst alone', () => {
  assert.equal(judgeSpike({ ...base, spike: { burst: 20, baseline: 3 }, loud: steady }).ok, true);
  assert.equal(judgeSpike({ ...base, spike: { burst: 15, baseline: 3 }, loud: steady }).ok, false); // under 2x
});
test('the jump setting is the boundary', () => {
  const lv = [...levels(AT - 200, AT - 5, -30), ...levels(AT - 5, AT + 5, -30 + 20 * Math.log10(1.4))]; // +40%
  assert.equal(judgeSpike({ ...base, loud: lv }).ok, false);
  assert.equal(judgeSpike({ ...base, loud: lv, settings: { ...judgeSettings({}), jumpPct: 30 } }).ok, true);
});
test('forced pick after the quiet spell, not before', () => {
  assert.equal(judgeSpike({ ...base, loud: steady, lastClipAt: 0, now: 20 * 60 }).forced, true);
  assert.equal(judgeSpike({ ...base, loud: steady, lastClipAt: 0, now: 20 * 60 - 1 }).ok, false);
});
test('falls back to accepting when loudness fails or is silent', () => {
  assert.equal(judgeSpike({ ...base, loud: null }).ok, true);
  assert.equal(judgeSpike({ ...base, loud: levels(AT - 200, AT + 10, -100) }).unavailable, true);
  assert.equal(judgeSpike({ ...base, loud: levels(AT - 5, AT + 5, -20) }).unavailable, true); // under 30 s of baseline
});
test('off switch and defaults', () => {
  assert.equal(judgeSpike({ ...base, loud: steady, settings: { ...judgeSettings({}), secondOpinion: false } }).ok, true);
  assert.deepEqual(judgeSettings({}), { secondOpinion: true, jumpPct: 50, forcedPickMin: 20 });
  assert.deepEqual(judgeSettings({ secondOpinion: false, jumpPct: 80, forcedPickMin: 0 }), { secondOpinion: false, jumpPct: 80, forcedPickMin: 0 });
});
test('the clip window is unchanged: still the preSec before and postSec after', () => {
  const segs = Array.from({ length: 40 }, (_, i) => ({ n: i, t: 1000 + i * 4, file: 'f' + i }));
  const picked = pickSegments(segs, 1080, 30, 15);
  assert.ok(picked[0].t <= 1050 && picked[0].t > 1046);
  assert.ok(picked.at(-1).t + 4 >= 1095);
  assert.equal(JUDGE_DEFAULTS.jumpPct, 50);
});
test('rolling loudness reads each finished segment once, skips the newest, and reports a failed read', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'judge-'));
  for (let i = 0; i < 3; i++) fs.writeFileSync(path.join(dir, `seg_00000${i}.ts`), 'x');
  let reads = 0;
  const L = createLoudness(dir, { read: async () => { reads++; return [{ t: 0, db: -20 }, { t: 1, db: -20 }]; } });
  await L.update(); await L.update();
  assert.equal(reads, 2);
  assert.equal(L.levels().length, 4);
  const F = createLoudness(dir, { read: async () => null });
  await F.update();
  assert.equal(F.levels(), null);
  fs.rmSync(dir, { recursive: true });
});
