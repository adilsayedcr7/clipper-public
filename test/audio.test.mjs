import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { cfg } from '../src/config.mjs';
import { parseLevels, suggestAudio, measureVolume } from '../src/audio.mjs';
import { parseSuggestQuery, Bad } from '../src/studio.mjs';

test('parseLevels reads ffmpeg volumedetect output, with null for silence or missing values', () => {
  assert.deepEqual(parseLevels('[Parsed_volumedetect_0 @ 0x1] mean_volume: -21.3 dB\n[Parsed_volumedetect_0 @ 0x1] max_volume: -3.0 dB'), { mean: -21.3, max: -3 });
  assert.deepEqual(parseLevels('mean_volume: -inf dB\nmax_volume: -inf dB'), { mean: null, max: null });
  assert.deepEqual(parseLevels('nothing here'), { mean: null, max: null });
});

test('suggestAudio labels the speech and sets the riser loudness (YIZERGE table)', () => {
  assert.deepEqual([suggestAudio({ mean: -30 }).label, suggestAudio({ mean: -30 }).riserPeak], ['Quiet', 0.7]);
  assert.deepEqual([suggestAudio({ mean: -22 }).label, suggestAudio({ mean: -22 }).riserPeak], ['Moderate', 0.85]);
  assert.deepEqual([suggestAudio({ mean: -14 }).label, suggestAudio({ mean: -14 }).riserPeak], ['Loud / Punchy', 0.9]);
  assert.equal(suggestAudio({ mean: -26 }).label, 'Moderate', '-26 is not under -26');
  assert.equal(suggestAudio({ mean: -18 }).label, 'Loud / Punchy', '-18 is not under -18');
});

test('suggestAudio moves the volume toward -16 dB, in steps of 5 percent, between 50 and 200 percent', () => {
  const v = (mean, max) => suggestAudio({ mean, max }).volume;
  assert.equal(v(-40, -30), 2, 'very quiet: capped at 200 percent');
  assert.equal(v(-22, -20), 2);
  assert.equal(v(-17, -10), 1.1);
  assert.equal(v(-16, -5), 1);
  assert.equal(v(-15.2, -5), 1, 'within 10 percent: left alone');
  assert.equal(v(-14, -3), 0.8);
  assert.equal(v(-3, -0.5), 0.5, 'very loud: floored at 50 percent');
  assert.equal(v(-22), 2, 'no peak value: no limit');
});

test('a boost is held back by the loudest peak and never turned into a cut', () => {
  assert.equal(suggestAudio({ mean: -22, max: -6 }).volume, 1.8, 'room for 5 dB: 178 percent');
  const nearFull = suggestAudio({ mean: -24.7, max: -0.5 }); // a real clip: quiet speech, one peak at full scale
  assert.equal(nearFull.volume, 1);
  assert.match(nearFull.message, /loudest peak is near the limit/);
  assert.equal(suggestAudio({ mean: -24, max: 0 }).volume, 1, 'a peak at full scale: no boost, and not below 100 percent either');
});

test('suggestAudio falls back to standard levels when the loudness is unknown', () => {
  for (const bad of [null, undefined, {}, { mean: null }, { mean: NaN }]) {
    const s = suggestAudio(bad);
    assert.deepEqual([s.success, s.volume, s.riserPeak, s.label], [false, 1, 0.85, 'Standard']);
  }
});

test('the message names the label, the level and both suggested values', () => {
  assert.equal(suggestAudio({ mean: -22.04, max: -20 }).message, 'Speech is Moderate (-22.0 dB). Suggested clip volume 200%, rising tone loudness 85%.');
});

test('parseSuggestQuery takes a clip name and optional seconds, and refuses the rest', () => {
  const q = (s) => parseSuggestQuery(new URLSearchParams(s));
  assert.deepEqual(q('clip=a-1&start=2&end=9.5'), { clip: 'a-1', start: 2, end: 9.5 });
  assert.deepEqual(q('clip=a-1'), { clip: 'a-1', start: 0, end: null });
  assert.deepEqual(q('clip=a-1&start=&end='), { clip: 'a-1', start: 0, end: null });
  for (const bad of ['clip=../etc', 'clip=', 'clip=a&start=-1', 'clip=a&start=x', 'clip=a&start=5&end=5', 'clip=a&end=100000']) {
    assert.throws(() => q(bad), Bad, bad);
  }
});

test('measureVolume measures a real tone, and returns null for a missing file', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'audio-'));
  const wav = path.join(dir, 'tone.wav');
  execFileSync(cfg.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=1000:duration=3', '-c:a', 'pcm_s16le', wav]);
  const whole = await measureVolume(wav);
  const part = await measureVolume(wav, { start: 1, end: 2 });
  assert.ok(whole.mean > -23 && whole.mean < -19, 'a default sine is about -21 dB, got ' + whole.mean);
  assert.ok(whole.max > -19 && whole.max < -17, 'its peak is about -18 dB, got ' + whole.max);
  assert.ok(Math.abs(part.mean - whole.mean) < 1, 'a stretch of the same tone reads the same');
  assert.equal(await measureVolume(path.join(dir, 'missing.wav')), null);
  fs.rmSync(dir, { recursive: true, force: true });
});
