// Generate: validation, script parsing, timing, the words on screen, the ffmpeg graphs (rendered for real) and the whole job
// with the AI, the speech engine and Whisper replaced by stubs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { cfg } from '../src/config.mjs';
import { STYLE_IDS } from '../src/genstyles.mjs';
import { Bad } from '../src/studio.mjs';
import { STYLES, cleanGenerate, scriptPrompt, parseScript, beatTimes, titleEvents, buildGenerateVideo, buildGenerateAudio, generateArgs, renderGenerated, generateReel } from '../src/generate.mjs';

const FFPROBE = cfg.ffmpeg.replace(/ffmpeg$/, 'ffprobe');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'clipper-gen-'));
const probe = (f) => JSON.parse(execFileSync(FFPROBE, ['-v', 'error', '-show_entries', 'stream=codec_type,width,height:format=duration', '-of', 'json', f]).toString());
const tone = (file, secs) => execFileSync(cfg.ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', `sine=f=300:d=${secs}`, '-ar', '44100', '-ac', '1', file]);

const BEATS = [
  { text: 'Did you know your brain tricks you every single day without you ever noticing it happen at all', visualText: 'YOUR BRAIN LIES' },
  { text: 'First, you remember things that never happened, and you feel completely sure that every detail is true', visualText: 'FALSE MEMORIES' },
  { text: 'Second, you trust the first number you hear, even when it is random, and every later guess drifts toward it', visualText: 'ANCHORING' },
  { text: 'Now you know. Watch for it today, and notice how often your mind quietly takes the easy road', visualText: 'WATCH FOR IT' },
];
const words = (secs, n = 36) => Array.from({ length: n }, (_, i) => ({ start: +(i * secs / n).toFixed(3), end: +((i + 0.8) * secs / n).toFixed(3), text: 'word' + i }));

// ---- the request ----
test('cleanGenerate keeps a good request, fills the defaults and rejects the rest', () => {
  assert.deepEqual(cleanGenerate({ prompt: '  5 dark   psychology facts ' }), { prompt: '5 dark psychology facts', style: 'auto', voice: 'default' });
  assert.deepEqual(cleanGenerate({ prompt: 'The origin of Bitcoin', style: 'retro_terminal', voice: 'Ava (Premium)' }), { prompt: 'The origin of Bitcoin', style: 'retro_terminal', voice: 'Ava (Premium)' });
  for (const bad of [null, [], 'x', 5, {}, { prompt: 'hi' }, { prompt: 'x'.repeat(201) }, { prompt: 'fine topic', style: 'rm -rf' }, { prompt: 'fine topic', voice: 'Zarvox; ls' }, { prompt: 'fine topic', voice: '-o /etc/x' }, { prompt: 'fine topic', voice: 'x'.repeat(61) }, { prompt: 'fine topic', voice: 5 }]) assert.throws(() => cleanGenerate(bad), Bad, JSON.stringify(bad));
  assert.equal(cleanGenerate({ prompt: 'line one\nline two\u0000' }).prompt, 'line one line two');
  assert.deepEqual(Object.keys(STYLES).sort(), [...STYLE_IDS].sort());
  assert.ok(STYLE_IDS.length >= 18 && STYLE_IDS.includes('oscilloscope') && STYLE_IDS.includes('pop_art'));
});

// ---- the script ----
test('scriptPrompt carries the topic and the rules', () => {
  const p = scriptPrompt('Why GTA 6 physics will break the internet');
  assert.match(p, /GTA 6 physics/);
  assert.match(p, /4 or 5 beats/);
  assert.match(p, /JSON/);
});

test('parseScript accepts a good script, cleans it, and rejects unusable ones', () => {
  const ok = parseScript(JSON.stringify({ beats: BEATS.map((b) => ({ ...b })) }));
  assert.equal(ok.beats.length, 4);
  assert.equal(ok.beats[0].visualText, 'YOUR BRAIN LIES');
  const dirty = parseScript('Sure! ' + JSON.stringify({ beats: [{ text: 'Buckle up, this is a {game-changer} \u{1F680} \u2014 really', visualText: 'a{b}\\c \u{1F680} wow' }, ...BEATS.slice(1)] }));
  assert.ok(!/[{}\\\u2014]/.test(dirty.beats[0].text + dirty.beats[0].visualText));
  assert.ok(!/\p{Extended_Pictographic}/u.test(dirty.beats[0].text + dirty.beats[0].visualText));
  assert.ok(!/buckle up/i.test(dirty.beats[0].text));
  assert.equal(dirty.beats[0].visualText, dirty.beats[0].visualText.toUpperCase());
  assert.throws(() => parseScript('not json at all'));
  assert.throws(() => parseScript(JSON.stringify({ beats: BEATS.slice(0, 2) })), /3 to 7/);
  assert.throws(() => parseScript(JSON.stringify({ beats: [...BEATS.slice(0, 3), { text: 'hi', visualText: 'X' }] })), /no words/);
  assert.throws(() => parseScript(JSON.stringify({ beats: BEATS.map((b) => ({ ...b, text: b.text.split(' ').slice(0, 5).join(' ') })) })), /too short/);
  assert.throws(() => parseScript(JSON.stringify({ beats: BEATS.map((b) => ({ ...b, text: (b.text + ' ').repeat(3).trim().slice(0, 400) })) })), /too long/);
  assert.throws(() => parseScript(JSON.stringify({ beats: 'x' })));
});

// ---- timing ----
test('beatTimes follows the spoken words when they match the script, and covers the whole video', () => {
  const total = BEATS.reduce((a, b) => a + b.text.split(' ').length, 0);
  const t = beatTimes(BEATS, words(20, total), 21);
  assert.equal(t.length, 4);
  assert.equal(t[0].start, 0);
  assert.equal(t.at(-1).end, 21);
  for (let i = 1; i < t.length; i++) { assert.ok(t[i].start > t[i - 1].start); assert.equal(t[i].start, t[i - 1].end); }
});

test('beatTimes shares the time by text length when Whisper heard a very different number of words', () => {
  const t = beatTimes(BEATS, words(20, 5), 20);
  assert.equal(t[0].start, 0);
  assert.equal(t.at(-1).end, 20);
  for (let i = 1; i < t.length; i++) assert.ok(t[i].start > t[i - 1].start);
  assert.equal(beatTimes(BEATS, [], 20).length, 4);
  const short = beatTimes(BEATS, [], 1.5); // a very short video still gives increasing starts inside it
  for (let i = 1; i < short.length; i++) assert.ok(short[i].start > short[i - 1].start && short[i].start < 1.5);
});

// ---- the headline events ----
test('titleEvents draws one headline per beat on layer 2, safe text only', () => {
  const t = beatTimes(BEATS, [], 20);
  const lines = titleEvents(t, 'neon_cyber').split('\n');
  assert.equal(lines.length, 4);
  assert.ok(lines.every((l) => /^Dialogue: 2,\d:\d\d:\d\d\.\d\d,\d:\d\d:\d\d\.\d\d,Cap,\{\\an5\\pos\(540,576\)/.test(l)));
  assert.match(lines[0], /YOUR BRAIN LIES|YOUR BRAIN\\NLIES/);
  const evil = titleEvents([{ visualText: 'a{\\fs999}b', start: 0, end: 2 }], 'documentary');
  assert.ok(!evil.includes('{\\fs999}') && !/\\fs999/.test(evil));
  assert.equal(titleEvents([{ visualText: '', start: 0, end: 1 }], 'neon_cyber'), '');
});

test('retro terminal types its headline letter by letter and does not fade', () => {
  const l = titleEvents([{ visualText: 'HELLO', start: 0, end: 3 }], 'retro_terminal');
  assert.equal((l.match(/\\k\d+\}/g) || []).length, 5);
  assert.match(l, /\\2a&HFF&/);
  assert.ok(!/\\fad/.test(l));
  assert.match(titleEvents([{ visualText: 'HELLO', start: 0, end: 3 }], 'neon_cyber'), /\\fad\(150,200\)/);
});

// ---- the ffmpeg graphs ----
test('every style builds a graph that ends in [v] with subtitles, and the audio graph ends in [aout]', () => {
  for (const style of Object.keys(STYLES)) {
    const v = buildGenerateVideo({ style, duration: 12.5 });
    assert.match(v.filter, /^\[0:v\]/);
    assert.match(v.filter, /subtitles=caps\.ass\[v\]$/);
    assert.match(v.source, /12\.5/);
  }
  assert.throws(() => buildGenerateVideo({ style: 'nope', duration: 5 }), Bad);
  const a = buildGenerateAudio({ duration: 12.5 });
  assert.match(a.filter, /\[aout\]$/);
  assert.match(a.bed, /aevalsrc/);
});

test('generateArgs picks the encoder, maps both streams and sets the length', () => {
  const hw = generateArgs({ style: 'neon_cyber', speech: '/x/speech.wav', duration: 10, out: 'o.mp4', hardware: true });
  assert.ok(hw.includes('h264_videotoolbox') && hw.includes('-a53cc'));
  const sw = generateArgs({ style: 'neon_cyber', speech: '/x/speech.wav', duration: 10, out: 'o.mp4', hardware: false });
  assert.ok(sw.includes('libx264') && !sw.includes('h264_videotoolbox'));
  for (const a of [hw, sw]) {
    assert.equal(a[a.indexOf('-map') + 1], '[v]');
    assert.ok(a.includes('[aout]') && a.includes('-filter_complex'));
    assert.equal(a[a.indexOf('-t') + 1], '10');
    assert.equal(a.at(-1), 'o.mp4');
  }
});

for (const style of Object.keys(STYLES)) {
  test(`${style} renders a real 1080x1920 video with sound and captions`, async () => {
    const dir = tmp();
    tone(path.join(dir, 'speech.wav'), 2);
    const beats = beatTimes(BEATS, [], 3);
    await renderGenerated({ dir, style, words: words(2, 8), beats, duration: 3, speech: path.join(dir, 'speech.wav') });
    const p = probe(path.join(dir, 'reel-9x16.mp4'));
    const v = p.streams.find((s) => s.codec_type === 'video'), a = p.streams.find((s) => s.codec_type === 'audio');
    assert.deepEqual([v.width, v.height], [1080, 1920]);
    assert.ok(a, 'has sound');
    assert.ok(Math.abs(Number(p.format.duration) - 3) < 0.3, 'length ' + p.format.duration);
    assert.ok(!fs.readdirSync(dir).some((f) => f.startsWith('part-') || f === 'caps.ass'), 'no leftovers');
    fs.rmSync(dir, { recursive: true, force: true });
  });
}

// ---- the whole job ----
const stubs = (root, extra = {}) => ({
  root,
  ask: async () => JSON.stringify({ beats: BEATS }),
  speak: async (text, voice, dir) => { tone(path.join(dir, 'speech.wav'), 2); return { wav: path.join(dir, 'speech.wav'), duration: 2 }; },
  listen: async () => words(2, 40),
  copy: async () => ({ youtube_title: 'Brain facts #shorts', youtube_description: 'd', instagram_caption: 'c', hashtags: '#a #b' }),
  ...extra,
});

test('generateReel makes a clip folder the clip list can read, with copy, score and no leftovers', async () => {
  const root = tmp();
  const name = await generateReel({ prompt: '5 dark psychology facts', style: 'auto', voice: 'default' }, stubs(root));
  assert.match(name, /^generated-/);
  const dir = path.join(root, name);
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
  assert.equal(meta.source, 'generated');
  assert.deepEqual(meta.files, ['reel-9x16.mp4']);
  assert.equal(meta.copy.youtube_title, 'Brain facts #shorts');
  assert.ok(meta.insta.score.overall >= 0 && meta.insta.duration > 2);
  assert.ok(fs.existsSync(path.join(dir, 'reel-9x16.mp4')) && fs.existsSync(path.join(dir, 'copy.md')) && fs.existsSync(path.join(dir, 'script.json')));
  assert.ok(!fs.existsSync(path.join(dir, 'speech.wav')));
  fs.rmSync(root, { recursive: true, force: true });
});

test('a failed job leaves no folder behind, whichever step fails', async () => {
  for (const extra of [{ ask: async () => 'not json', wait: async () => {} }, { speak: async () => { throw new Bad('no voice'); } }, { listen: async () => { throw new Error('whisper broke'); } }]) {
    const root = tmp();
    await assert.rejects(() => generateReel({ prompt: 'some topic here' }, stubs(root, extra)));
    assert.deepEqual(fs.readdirSync(root), []);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('generateReel refuses a bad request before doing anything', async () => {
  const root = tmp();
  let asked = false;
  await assert.rejects(() => generateReel({ prompt: 'x' }, stubs(root, { ask: async () => { asked = true; return '{}'; } })), Bad);
  assert.equal(asked, false);
  assert.deepEqual(fs.readdirSync(root), []);
  fs.rmSync(root, { recursive: true, force: true });
});

// ---- the screen's lists match the server's ----
import { GEN_STYLES, GEN_HINTS, GEN_SAMPLE_TEXT } from '../ui/genchoices.mjs';
import { SAMPLE_TEXT } from '../src/generate.mjs';
test('the Generate tab offers exactly the server styles, with their labels, and the same sample sentence', () => {
  assert.deepEqual(GEN_STYLES.filter(([id]) => id !== 'auto').map(([id, label]) => [id, label]).sort(), Object.entries(STYLES).map(([id, s]) => [id, s.label]).sort());
  assert.deepEqual(GEN_STYLES[0], ['auto', 'Let AI decide']); // the first choice, and the default
  assert.equal(GEN_SAMPLE_TEXT, SAMPLE_TEXT);
  assert.deepEqual(Object.keys(GEN_HINTS).filter((k) => k !== 'auto').sort(), Object.keys(STYLES).sort());
  for (const [id] of GEN_STYLES) if (id !== 'auto') assert.ok(fs.existsSync(path.join(import.meta.dirname, '..', 'ui', 'styles', id + '.jpg')), id + ' has an example picture');
});

// ---- voices ----
import { parseVoices, validVoiceName, availableVoices, KOKORO_VOICES } from '../src/generate.mjs';
const SAY = ['Alice               it_IT    # Ciao! Mi chiamo Alice.', 'Ava (Premium)       en_US    # Hello! My name is Ava.', 'Samantha (English (US)) en_US    # Hello', 'Daniel (Enhanced)   en_GB    # Hello', 'Zarvox              en_US    # Hello', 'garbage line', ''].join('\n');
test('only Ava (Premium) is kept from the Mac voices', () => {
  const v = parseVoices(SAY);
  assert.deepEqual(v.map((x) => x.name), ['Ava (Premium)']);
  assert.equal(v[0].label, 'Ava (Premium) \u00b7 US');
  assert.deepEqual(parseVoices(''), []);
});

test('a voice name is a Kokoro id, a plain Mac name or default, and nothing that could add a flag or a path', () => {
  for (const ok of ['default', 'Ava (Premium)', 'kokoro:af_heart', 'kokoro:bm_george']) assert.ok(validVoiceName(ok), ok);
  for (const bad of ['', '-o /etc/x', 'a;b', 'a\nb', '$(x)', 'x'.repeat(61), 5, null, undefined, '/tmp/x', '--help', 'kokoro:../x', 'kokoro:AF_HEART', 'kokoro:af_heart;ls']) assert.ok(!validVoiceName(bad), String(bad));
});

test('the Kokoro voices offered are English ones, with a label that says who and where', () => {
  assert.ok(KOKORO_VOICES.length >= 8 && KOKORO_VOICES[0][0] === 'af_heart');
  assert.ok(KOKORO_VOICES.every(([id]) => /^[ab][fm]_[a-z]+$/.test(id)));
});

test('the voice list is Kokoro first (when installed) and then Ava, with no other Mac voice', async () => {
  const v = await availableVoices();
  assert.ok(v.every((x) => x.name.startsWith('kokoro:') || x.name === 'Ava (Premium)'), JSON.stringify(v.map((x) => x.name)));
  const i = v.findIndex((x) => x.name === 'Ava (Premium)');
  assert.ok(i === -1 || v.slice(0, i).every((x) => x.name.startsWith('kokoro:')));
});


// ---- Let AI decide ----
import { pickStyle } from '../src/generate.mjs';
test('Let AI decide picks a real style, and falls back to the default on any trouble', async () => {
  assert.equal(await pickStyle('chalk talk about maths', async () => '{"style": "chalkboard"}'), 'chalkboard');
  for (const bad of ['{"style": "made_up"}', 'not json', '{"style": 5}', '{}']) assert.equal(await pickStyle('x', async () => bad), 'neon_cyber', bad);
  assert.equal(await pickStyle('x', async () => { throw new Error('down'); }), 'neon_cyber');
});

test('a job with the style on auto asks the AI for a look and uses it', async () => {
  const root = tmp();
  const ask = async (p) => (p.includes('Pick the visual style') ? '{"style": "blueprint"}' : JSON.stringify({ beats: BEATS }));
  const name = await generateReel({ prompt: 'how bridges carry weight' }, stubs(root, { ask }));
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, name, 'script.json'), 'utf8')).style, 'blueprint');
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, name, 'meta.json'), 'utf8')).generated.style, 'blueprint');
  fs.rmSync(root, { recursive: true, force: true });
});
