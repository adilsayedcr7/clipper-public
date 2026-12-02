import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { readLog, replay } from '../tools/tune.mjs';

const opts = { windowSec: 5, baselineSec: 60, ratio: 3, minBurst: 8, cooldownSec: 90 };

// `perSec` messages a second from `from` to `to`, sent by `users` different people in turn
function chat(from, to, perSec, users) {
  const out = [];
  let i = 0;
  for (let t = from; t < to; t += 1 / perSec) out.push({ t, user: 'u' + (i++ % users), text: 'msg' + i });
  return out;
}

test('readLog skips bad lines, counts them, and sorts by time', () => {
  const { messages, bad } = readLog('{"t":5,"user":"a","text":"x"}\nnot json\n\n{"t":2,"user":"b","text":"y"}\n{"user":"c"}\n');
  assert.deepEqual(messages.map((m) => m.t), [2, 5]);
  assert.equal(bad, 2);
});

test('replay finds a planted burst once, with its people', () => {
  const spikes = replay([...chat(0, 120, 1, 5), ...chat(120, 150, 10, 12)], opts);
  assert.equal(spikes.length, 1);
  assert.ok(spikes[0].t >= 120 && spikes[0].t < 125);
  assert.ok(spikes[0].score >= 3);
  assert.ok(spikes[0].users >= 2 && spikes[0].users <= 12);
  assert.match(spikes[0].sample, /^msg/);
});

test('replay on steady chat finds nothing', () => {
  assert.equal(replay(chat(0, 600, 2, 8), opts).length, 0);
});

test('command line prints the spike list, and refuses missing input', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tune-')), 'chat.jsonl');
  fs.writeFileSync(file, [...chat(0, 120, 1, 5), ...chat(120, 150, 10, 12)].map((m) => JSON.stringify(m)).join('\n'));
  const out = execFileSync('node', ['tools/tune.mjs', file, '--cooldown', '30'], { encoding: 'utf8' });
  assert.match(out, /1 clips would be made/);
  assert.match(out, /cooldown 30s/);
  assert.equal(spawnSync('node', ['tools/tune.mjs']).status, 2);
  assert.equal(spawnSync('node', ['tools/tune.mjs', file, '--ratio', 'x']).status, 2);
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});
