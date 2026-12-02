// Transcription: model choice, Whisper arguments, cleaned words and the saved settings.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { buildWhisperArgs, resolveWhisperModel, SPEECH_FILTER, WHISPER_MODELS, VAD_MODEL } from '../src/reel.mjs';
import { wordsFromWhisper } from '../src/captions.mjs';
import { cleanSettings } from '../src/settings.mjs';
import { CAPTION_LANGS } from '../src/config.mjs';
import { parseTweak } from '../src/studio.mjs';

const flag = (args, f) => args[args.indexOf(f) + 1];
const base = { model: '/m/ggml-base.bin', wav: '/w/a.wav', out: '/w/a', perWord: true };

test('whisper arguments: auto language, translation, suppressed non-speech, word timings', () => {
  const a = buildWhisperArgs({ ...base, lang: 'auto', translate: true });
  assert.equal(flag(a, '-l'), 'auto');
  assert.ok(a.includes('-tr'));
  assert.equal(flag(a, '-nth'), '0.90'); // loose, so real words under game sound are kept
  assert.equal(flag(a, '-lpt'), '-3');
  assert.equal(flag(a, '-wt'), '0.01');
  assert.ok(!a.includes('-ml') && !a.includes('-sow')); // phrases, not Whisper's guessed word times
});

test('translation is off for English, and when the setting says so', () => {
  assert.ok(!buildWhisperArgs({ ...base, lang: 'en', translate: true }).includes('-tr'));
  assert.ok(!buildWhisperArgs({ ...base, lang: 'es', translate: false }).includes('-tr'));
  assert.ok(buildWhisperArgs({ ...base, lang: 'es', translate: true }).includes('-tr'));
});

test('an English-only model always listens in English, whatever the language setting says', () => {
  const a = buildWhisperArgs({ ...base, model: '/m/ggml-base.en.bin', lang: 'auto', translate: true });
  assert.equal(flag(a, '-l'), 'en');
  assert.ok(!a.includes('-tr'));
});

test('VAD is added only with a model file, and then with its threshold and silence gap', () => {
  assert.ok(!buildWhisperArgs({ ...base, vadModel: null }).includes('--vad'));
  const a = buildWhisperArgs({ ...base, vadModel: '/m/vad.bin' });
  assert.ok(a.includes('--vad'));
  assert.equal(flag(a, '-vm'), '/m/vad.bin');
  assert.equal(flag(a, '-vt'), '0.30');
  assert.equal(flag(a, '-vsd'), '120');
});

test('plain phrases (no per-word) leave out the word options', () => {
  const a = buildWhisperArgs({ ...base, perWord: false });
  assert.ok(!a.includes('-ml') && !a.includes('-sow'));
});

test('the speech filter cleans rumble, hiss and loud spikes in this order', () => {
  assert.equal(SPEECH_FILTER, 'highpass=f=120,lowpass=f=3800,afftdn=nf=-25,dynaudnorm=f=150:g=15');
});

test('the model choice: fast is the multilingual base; accurate is small when installed, else falls back to base', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipper-models-'));
  const fast = path.join(dir, WHISPER_MODELS.fast);
  fs.writeFileSync(fast, 'x');
  assert.equal(resolveWhisperModel('fast', dir), fast);
  assert.equal(resolveWhisperModel('accurate', dir), fast); // small not here: fall back to base
  const small = path.join(dir, WHISPER_MODELS.accurate);
  fs.writeFileSync(small, 'x');
  assert.equal(resolveWhisperModel('accurate', dir), small);
  assert.equal(VAD_MODEL, 'ggml-silero-v5.1.2.bin');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('wordsFromWhisper drops ghost words, punctuation-only tokens and loops, and keeps real words', () => {
  const json = { transcription: [
    { offsets: { from: 0, to: 300 }, text: ' Hello ' },
    { offsets: { from: 300, to: 300 }, text: 'ghost' }, // no duration
    { offsets: { from: 400, to: 350 }, text: 'backwards' }, // negative duration
    { offsets: { from: 500, to: 600 }, text: '...' }, // punctuation alone
    { offsets: { from: 600, to: 700 }, text: '[BLANK_AUDIO]' },
    { offsets: { from: 700, to: 800 }, text: 'yes' },
    { offsets: { from: 800, to: 900 }, text: 'yes' },
    { offsets: { from: 900, to: 1000 }, text: 'yes' },
    { offsets: { from: 1000, to: 1100 }, text: 'yes' }, // the fourth in a row is a loop
    { offsets: { from: 1100, to: 1200 }, text: 'ok' },
  ] };
  assert.deepEqual(wordsFromWhisper(json).map((w) => w.text), ['Hello', 'yes', 'yes', 'ok']);
  assert.deepEqual(wordsFromWhisper({ transcription: [] }), []);
});

test('saved settings: language, translation and accuracy are checked, with safe defaults', () => {
  const s = cleanSettings({ captionLang: 'fr', translate: false, whisperAccuracy: 'accurate' });
  assert.equal(s.captionLang, 'fr');
  assert.equal(s.translate, false);
  assert.equal(s.whisperAccuracy, 'accurate');
  const bad = cleanSettings({ captionLang: 'klingon', translate: 'yes', whisperAccuracy: 'ultra' });
  assert.equal(bad.captionLang, 'auto');
  assert.equal(bad.translate, true);
  assert.equal(bad.whisperAccuracy, 'best'); // the default (changed 2026-11-19 to match the Best and Spread reels)
  assert.ok(CAPTION_LANGS.includes('auto') && CAPTION_LANGS.includes('ja'));
});

test('a Re-sync request carries a checked language and translate flag', () => {
  assert.deepEqual(parseTweak({ clip: 'abc', resync: true, transcribe: { captionLang: 'de', translate: false } }).transcribe, { captionLang: 'de', translate: false });
  assert.deepEqual(parseTweak({ clip: 'abc', transcribe: { captionLang: 'klingon' } }).transcribe, { captionLang: 'auto', translate: true });
});

// ---- voice isolation ----
import { isolateVoices, demucsReady, DEMUCS } from '../src/isolate.mjs';
test('voice isolation is skipped without a Demucs install, so transcription still works on the plain sound', async () => {
  if (demucsReady()) return; // installed here: the real separation is checked by hand
  assert.equal(await isolateVoices('/nope.wav', os.tmpdir()), null);
});
test('the Demucs install lives inside models/ and its own folder is what the code looks for', () => {
  assert.match(DEMUCS.py, /models\/demucs\/venv\/bin\/python$/);
  assert.match(DEMUCS.torch, /models\/demucs\/torch$/);
});
