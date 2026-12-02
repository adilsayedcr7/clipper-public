import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { cfg, root } from '../src/config.mjs';
import { cleanSettings } from '../src/settings.mjs';
import { isWhisperBusy } from '../src/reel.mjs';
import { normalizePhraseText, findTriggerHit, scanWavForTrigger, startVoiceTrigger } from '../src/voice.mjs';

test('normalizePhraseText lowercases, strips punctuation, and collapses spaces', () => {
  assert.equal(normalizePhraseText('  Yo, CLIP-THAT!!  Right   Now? '), 'yo clip that right now');
  assert.equal(normalizePhraseText('Clipper...'), 'clipper');
  assert.equal(normalizePhraseText(''), '');
  assert.equal(normalizePhraseText(null), '');
});

test('findTriggerHit matches "clip that", "clip it", "clipper" and returns null when absent', () => {
  const phrases = ['clip that', 'clip it', 'clipper'];
  assert.deepEqual(
    findTriggerHit([{ start: 1.0, end: 2.0, text: 'Wait, clip that!' }], phrases),
    { phrase: 'clip that', at: 1.5 },
  );
  assert.deepEqual(
    findTriggerHit([{ start: 4.2, end: 5.0, text: 'Bro CLIP IT.' }], phrases),
    { phrase: 'clip it', at: 4.6 },
  );
  assert.deepEqual(
    findTriggerHit([{ start: 7.0, end: 7.8, text: 'hey clipper save this' }], phrases),
    { phrase: 'clipper', at: 7.4 },
  );
  assert.equal(
    findTriggerHit([{ start: 0, end: 3, text: 'nothing interesting happened here' }], phrases),
    null,
  );
  assert.equal(findTriggerHit([], phrases), null);
  assert.equal(findTriggerHit(null, phrases), null);
});

test('findTriggerHit matches a phrase split across adjacent transcript entries', () => {
  const transcript = [
    { start: 10, end: 10.4, text: 'yo clip' },
    { start: 10.4, end: 10.8, text: 'that right now' },
  ];
  const hit = findTriggerHit(transcript, ['clip that', 'clip it', 'clipper']);
  assert.ok(hit);
  assert.equal(hit.phrase, 'clip that');
  assert.ok(hit.at >= 10 && hit.at <= 10.8, `expected hit.at in [10, 10.8], got ${hit.at}`);
});

test('isWhisperBusy() returns false initially', () => {
  assert.equal(isWhisperBusy(), false);
});

test('cleanSettings validates and clamps voice trigger settings', () => {
  const defaults = cleanSettings({});
  assert.equal(defaults.voiceTrigger, false);
  assert.deepEqual(defaults.voicePhrases, ['clip that', 'clip it', 'clipper']);
  assert.equal(defaults.voiceCooldownSec, 60);
  assert.equal(defaults.voiceChunkSec, 12);

  const custom = cleanSettings({
    voiceTrigger: true,
    voicePhrases: 'clip that,  Clip That ,  save it! ',
    voiceCooldownSec: 5,
    voiceChunkSec: 99,
  });
  assert.equal(custom.voiceTrigger, true);
  assert.deepEqual(custom.voicePhrases, ['clip that', 'save it!']);
  assert.equal(custom.voiceCooldownSec, 15);
  assert.equal(custom.voiceChunkSec, 30);
});

test('startVoiceTrigger tolerates missing directory and stops cleanly', async () => {
  const missingDir = path.join(os.tmpdir(), `voice-missing-${process.pid}-${Date.now()}`);
  const stop = startVoiceTrigger({ dir: missingDir, pollMs: 50, onTrigger: () => {} });
  await new Promise((r) => setTimeout(r, 80));
  stop();
});

const hasBin = (bin) => {
  try { execFileSync('which', [bin], { stdio: 'ignore' }); return true; } catch { return false; }
};
const fastModel = path.join(root, 'models', 'ggml-base.bin');
const vadModel = path.join(root, 'models', 'ggml-silero-v5.1.2.bin');
const canRunRealWav = hasBin('whisper-cli') && fs.existsSync('/usr/bin/say') && fs.existsSync(cfg.ffmpeg) && fs.existsSync(fastModel);

test('real WAV test: scanWavForTrigger detects "clip that" near 12s', { skip: !canRunRealWav && 'whisper-cli, say, ffmpeg, or ggml-base.bin missing' }, async () => {
  const stamp = `${process.pid}-${Date.now()}`;
  const sayAiff = path.join(os.tmpdir(), `voice-say-${stamp}.aiff`);
  const wavPath = path.join(os.tmpdir(), `voice-test-${stamp}.wav`);
  try {
    execFileSync('/usr/bin/say', ['-o', sayAiff, 'Hey everyone, clip that right now!']);
    execFileSync(cfg.ffmpeg, [
      '-y', '-loglevel', 'error',
      '-f', 'lavfi', '-t', '11', '-i', 'anullsrc=r=16000:cl=mono',
      '-i', sayAiff,
      '-f', 'lavfi', '-t', '2', '-i', 'anullsrc=r=16000:cl=mono',
      '-filter_complex', '[1:a]aresample=16000,aformat=channel_layouts=mono[s];[0:a][s][2:a]concat=n=3:v=0:a=1[out]',
      '-map', '[out]', '-c:a', 'pcm_s16le', wavPath,
    ]);
    const hit = await scanWavForTrigger(wavPath, ['clip that', 'clip it', 'clipper'], fastModel, vadModel);
    assert.ok(hit, 'expected trigger hit from synthesized WAV');
    assert.equal(hit.phrase, 'clip that');
    assert.ok(Math.abs(hit.at - 12) <= 2, `expected hit.at within 12 ± 2s, got ${hit.at}`);
    console.log(`Real WAV trigger hit: phrase="${hit.phrase}", at=${hit.at}s`);
  } finally {
    fs.rmSync(sayAiff, { force: true });
    fs.rmSync(wavPath, { force: true });
  }
});
