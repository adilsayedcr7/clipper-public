import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cfg } from '../src/config.mjs';
import { parseRms, audioLevels } from '../src/loudness.mjs';
import { scoreSeconds, bestMoment } from '../src/moment.mjs';

// 60 seconds, 2 chat messages a second, with `extra` more a second from `from` to `to`
const chatWith = (from, to, extra) => { const t = []; for (let s = 0; s < 60; s += 0.5) t.push(s); for (let s = from; s < to; s += 1 / extra) t.push(s); return t; };
const quiet = (loud = {}) => Array.from({ length: 60 }, (_, t) => ({ t, db: loud[t] ?? -30 + (t % 3) * 0.5 }));

test('parseRms reads the printout: one level per second, silence as -100', () => {
  const text = 'frame:0 pts:0 pts_time:0\nlavfi.astats.Overall.RMS_level=-23.4\nframe:1 pts:8000 pts_time:1\nlavfi.astats.Overall.RMS_level=-inf\nframe:2 pts:16000 pts_time:2\nlavfi.astats.Overall.RMS_level=-9.07\n';
  assert.deepEqual(parseRms(text), [{ t: 0, db: -23.4 }, { t: 1, db: -100 }, { t: 2, db: -9.07 }]);
  assert.deepEqual(parseRms(''), []);
  assert.deepEqual(parseRms(undefined), []);
});

test('chat is read a few seconds late: a burst at second 30 puts the moment at second 26', () => {
  const s = scoreSeconds({ chat: chatWith(30, 34, 10), length: 60, reactSec: 4 });
  const peak = s.chat.indexOf(Math.max(...s.chat));
  assert.ok(peak >= 26 && peak <= 29, 'peak ' + peak);
  assert.ok(!s.haveAudio);
  assert.deepEqual(s.total, s.chat, 'with no audio the score is the chat alone');
});

test('a loud second stands out against the usual level, and only the excess counts', () => {
  const s = scoreSeconds({ chat: [], levels: quiet({ 40: -5 }), length: 60 });
  assert.equal(s.audio.indexOf(Math.max(...s.audio)), 40);
  assert.ok(s.audio[40] > 5);
  assert.ok(s.audio.filter((v, i) => i !== 40).every((v) => v < 1), 'the rest is within the usual swing');
  assert.ok(s.audio.every((v) => v >= 0), 'a quiet second never scores below zero');
});

test('bestMoment: chat and loudness together point at the same second, with both named', () => {
  const m = bestMoment({ chat: chatWith(30, 34, 10), levels: quiet({ 27: -6, 28: -6 }), length: 60, reactSec: 4 });
  assert.ok(m && m.peak >= 25 && m.peak <= 29, 'peak ' + m?.peak);
  assert.deepEqual(m.signals.sort(), ['audio', 'chat']);
  assert.equal(m.t0, Math.max(0, m.peak - 20));
  assert.equal(m.t1, Math.min(60, m.peak + 15));
});

test('bestMoment: nothing stands out, or nothing to score, gives null; the window never leaves the stretch', () => {
  assert.equal(bestMoment({ chat: chatWith(0, 0, 1), levels: quiet(), length: 60 }), null);
  assert.equal(bestMoment({ chat: [], levels: null, length: 0 }), null);
  const edge = bestMoment({ chat: chatWith(2, 5, 12), length: 60, reactSec: 4 }, { minStrength: 0 });
  assert.ok(edge.t0 >= 0 && edge.t1 <= 60);
  assert.ok(bestMoment({ chat: chatWith(55, 59, 12), length: 60, reactSec: 4 }, { minStrength: 0 }).t1 <= 60);
});

test('audioLevels measures a real recording: a loud second shows up at the right second', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moment-'));
  const wav = path.join(dir, 'a.wav');
  execFileSync(cfg.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', "aevalsrc='if(between(t,3,4),0.9,0.03)*sin(2*PI*440*t)':d=8:s=8000", '-c:a', 'pcm_s16le', wav]);
  const levels = await audioLevels(wav);
  assert.equal(levels.length, 8);
  assert.equal(levels.reduce((b, l) => (l.db > levels[b].db ? levels.indexOf(l) : b), 0), 3);
  const part = await audioLevels(wav, { start: 2, end: 6 });
  assert.equal(part.length, 4);
  assert.equal(part.reduce((b, l, i) => (l.db > part[b].db ? i : b), 0), 1, 'counted from the start point');
  assert.equal(await audioLevels(path.join(dir, 'missing.wav')), null);
  fs.rmSync(dir, { recursive: true, force: true });
});
