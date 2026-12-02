import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { startRecorder, backoffSec, STALL_SEC, MAX_START_FAILS, BACKOFF_CAP_SEC } from '../src/recorder.mjs';

// A fake streamlink / ffmpeg pair: nothing real is started.
function fakes() {
  const procs = [];
  const spawnFn = (cmd) => {
    const p = new EventEmitter();
    p.cmd = cmd; p.killed = false;
    p.stdout = Object.assign(new EventEmitter(), { pipe() {} });
    p.stderr = new EventEmitter();
    p.stdin = new EventEmitter();
    p.kill = () => { p.killed = true; };
    procs.push(p);
    return p;
  };
  const starts = () => procs.filter((p) => p.cmd === 'streamlink');
  return { spawnFn, procs, starts, last: () => ({ sl: starts().at(-1), ff: procs.filter((p) => p !== starts().at(-1) && p.cmd !== 'streamlink').at(-1) }) };
}
const tmpdir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'recov-'));
const setup = () => { mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'], now: Date.now() }); };
const teardown = () => mock.timers.reset();

test('backoff doubles from 10 s and is capped at 10 minutes', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 9].map(backoffSec), [10, 20, 40, 80, 160, 320, 600, 600, 600]);
  assert.equal(BACKOFF_CAP_SEC, 600);
  assert.equal(STALL_SEC, 90);
});

test('a stalled capture (no new segment for 90 s) is restarted, nothing is deleted, and the restart is logged', () => {
  setup();
  const dir = tmpdir(), f = fakes(), keep = path.join(dir, 'seg_000000.ts');
  fs.writeFileSync(keep, 'x');
  const logs = []; const orig = console.log; console.log = (m) => logs.push(m);
  try {
    let lastWrite = Date.now();
    const stop = startRecorder('https://twitch.tv/x', dir, () => assert.fail('must not end'), { spawnFn: f.spawnFn, lastWriteOf: () => lastWrite });
    assert.equal(f.starts().length, 1);
    f.last().sl.stdout.emit('data', 'video');
    mock.timers.tick(60000); // healthy: only 60 s
    assert.equal(f.starts().length, 1);
    mock.timers.tick(35000); // 95 s since the last write
    assert.equal(f.starts().length, 2, 'restarted once');
    assert.ok(f.starts()[0].killed, 'old capture killed');
    assert.ok(logs.some((l) => l.includes('No new video for 90 s, restarting the recording')));
    assert.ok(fs.existsSync(keep), 'recorded segments are kept');
    stop();
  } finally { console.log = orig; teardown(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a healthy capture that keeps writing is never restarted', () => {
  setup();
  const dir = tmpdir(), f = fakes();
  try {
    const stop = startRecorder('u', dir, () => {}, { spawnFn: f.spawnFn, lastWriteOf: () => Date.now() - 4000 });
    f.last().sl.stdout.emit('data', 'v');
    mock.timers.tick(600000);
    assert.equal(f.starts().length, 1);
    stop();
  } finally { teardown(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a Twitch ad break pauses the stall check, and the check resumes after the break', () => {
  setup();
  const dir = tmpdir(), f = fakes();
  const orig = console.log; console.log = () => {};
  try {
    const t0 = Date.now();
    const stop = startRecorder('u', dir, () => {}, { spawnFn: f.spawnFn, lastWriteOf: () => t0 });
    f.last().sl.stdout.emit('data', 'v');
    f.last().sl.stderr.emit('data', '[plugins.twitch][info] Detected advertisement break of 120 seconds\n');
    mock.timers.tick(130000);
    assert.equal(f.starts().length, 1, 'ad break is not a stall');
    f.last().sl.stderr.emit('data', '[stream.hls][info] Resuming stream output\n');
    mock.timers.tick(85000);
    assert.equal(f.starts().length, 1, 'grace after the break');
    mock.timers.tick(10000);
    assert.equal(f.starts().length, 2, 'stall after the break restarts');
    stop();
  } finally { console.log = orig; teardown(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('start failures retry at 10 s, 20 s, 40 s ... and give up after the limit with a message', () => {
  setup();
  const dir = tmpdir(), f = fakes(), ended = [];
  const orig = console.log; console.log = () => {};
  try {
    startRecorder('https://twitch.tv/x', dir, (why) => ended.push(why), { spawnFn: f.spawnFn, lastWriteOf: () => 0 });
    const failNow = () => { f.last().sl.stderr.emit('data', 'error: stream error\n'); f.procs.at(-1).emit('exit', 1); };
    failNow(); // failure 1
    assert.equal(f.starts().length, 1);
    mock.timers.tick(9999); assert.equal(f.starts().length, 1, 'not before 10 s');
    mock.timers.tick(1); assert.equal(f.starts().length, 2);
    failNow(); // failure 2: wait 20 s
    mock.timers.tick(19999); assert.equal(f.starts().length, 2);
    mock.timers.tick(1); assert.equal(f.starts().length, 3);
    for (let n = 3; n <= MAX_START_FAILS; n++) {
      assert.equal(ended.length, 0);
      failNow();
      if (n < MAX_START_FAILS) mock.timers.tick(backoffSec(n) * 1000);
    }
    assert.equal(ended.length, 1, 'ends after the limit');
    assert.match(ended[0], /would not start after 8 tries/);
    mock.timers.tick(3600000);
    assert.equal(f.starts().length, MAX_START_FAILS, 'no more attempts after giving up');
  } finally { console.log = orig; teardown(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('an offline channel ends the watch at once with a clear message, no retry', () => {
  setup();
  const dir = tmpdir(), f = fakes(), ended = [];
  try {
    startRecorder('https://twitch.tv/x', dir, (why) => ended.push(why), { spawnFn: f.spawnFn });
    f.last().sl.stderr.emit('data', 'error: No playable streams found on this URL: https://twitch.tv/x\n');
    f.procs.at(-1).emit('exit', 1);
    assert.equal(ended.length, 1);
    assert.match(ended[0], /offline/);
    mock.timers.tick(100000);
    assert.equal(f.starts().length, 1);
  } finally { teardown(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a stream that ends after recording ends the watch as before; stop() kills the capture', () => {
  setup();
  const dir = tmpdir(), f = fakes(), ended = [];
  try {
    startRecorder('u', dir, (why) => ended.push(why), { spawnFn: f.spawnFn });
    f.last().sl.stdout.emit('data', 'v');
    f.procs.at(-1).emit('exit', 0);
    assert.deepEqual(ended, ['']);
    const g = fakes();
    const stop = startRecorder('u', dir, () => assert.fail('stopped by the owner'), { spawnFn: g.spawnFn });
    stop();
    assert.ok(g.procs.every((p) => p.killed));
  } finally { teardown(); fs.rmSync(dir, { recursive: true, force: true }); }
});
