import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAss, groupWords, wordsFromWhisper, wordsFromPhrases } from '../src/captions.mjs';

const w = (start, end, text) => ({ start, end, text });

test('groups up to 3 words and breaks on a pause', () => {
  const lines = groupWords([w(0, 0.2, 'no'), w(0.2, 0.4, 'way'), w(0.4, 0.6, 'he'), w(0.6, 0.8, 'did'), w(3, 3.2, 'that')]);
  assert.deepEqual(lines.map((l) => l.text), ['no way he', 'did', 'that']);
  assert.equal(lines[0].end, 0.6);
});

test('breaks groups on sentence ending punctuation [.!?]', () => {
  const lines = groupWords([w(0, 0.2, 'Stop!'), w(0.25, 0.5, 'Go.'), w(0.55, 0.8, 'Why?'), w(0.85, 1.0, 'Yes')]);
  assert.deepEqual(lines.map((l) => l.text), ['Stop!', 'Go.', 'Why?', 'Yes']);
});

const HL = '{\\1c&H24B2FF&}';
const OFF = '{\\1c&HFFFFFF&}';
const lines = (ass) => ass.split('\n').filter((l) => l.startsWith('Dialogue:'));

test('plain style: one timed uppercase line per spoken word, override braces stripped', () => {
  const ass = buildAss([w(61.5, 62, 'he{llo}'), w(62, 62.5, 'chat')], 1380, 1080, 1920, false);
  assert.deepEqual(lines(ass), ['Dialogue: 0,0:01:01.50,0:01:02.00,Cap,HELLO', 'Dialogue: 0,0:01:02.00,0:01:02.50,Cap,HELLO CHAT']);
});

test('highlight style: one line per word, each showing the words spoken so far, the spoken word in amber, times join with no gap', () => {
  const ass = buildAss([w(61.5, 62, 'he{llo}'), w(62, 62.5, 'chat')]);
  assert.deepEqual(lines(ass), [
    `Dialogue: 0,0:01:01.50,0:01:02.00,Cap,${HL}HELLO${OFF}`,
    `Dialogue: 0,0:01:02.00,0:01:02.50,Cap,HELLO ${HL}CHAT${OFF}`,
  ]);
});

test('highlight style: a pause inside a group keeps the last word lit until the next word starts', () => {
  const l = lines(buildAss([w(0, 0.2, 'no'), w(0.7, 0.9, 'way')]));
  // a pause over 0.4 s ends the group: 'no' stays for its 0.25 s minimum, not until 'way' starts at 0.7 s
  assert.match(l[0], /0:00:00\.00,0:00:00\.25,Cap,/);
});

test('highlight style: a very short last word still shows for 0.25 s, but never over the next group', () => {
  const l = lines(buildAss([w(0, 0.05, 'ok'), w(1.0, 1.4, 'then')]));
  assert.match(l[0], /0:00:00\.00,0:00:00\.20,Cap,/); // 'ok' is its own group (pause over 0.4 s); it ends 0.15 s after its last word
  const tight = lines(buildAss([w(0, 0.05, 'ok'), w(0.1, 0.5, 'fine')]));
  assert.equal(tight.length, 2);
  assert.match(tight[1], /0:00:00\.10,0:00:00\.50,Cap,/);
});

test('highlight style: a lone word is highlighted whole, and no words gives no lines', () => {
  assert.deepEqual(lines(buildAss([w(2, 2.4, 'wow')])), [`Dialogue: 0,0:00:02.00,0:00:02.40,Cap,${HL}WOW${OFF}`]);
  assert.deepEqual(lines(buildAss([])), []);
});

test('whisper json: sound tags dropped, offsets become seconds', () => {
  const words = wordsFromWhisper({ transcription: [
    { offsets: { from: 0, to: 500 }, text: ' [BLANK_AUDIO]' },
    { offsets: { from: 500, to: 900 }, text: ' Let\'s' },
    { offsets: { from: 900, to: 1200 }, text: ' go!' },
  ] });
  assert.deepEqual(words, [w(0.5, 0.9, "Let's"), w(0.9, 1.2, 'go!')]);
});

test('no speech gives a valid file with no lines', () => {
  assert.ok(buildAss([]).endsWith('Format: Layer, Start, End, Style, Text\n\n'));
});

test('words that start together share one group, and no caption event is shorter than a flash', () => {
  const words = [{ start: 1, end: 1.2, text: 'a' }, { start: 1.2, end: 1.4, text: 'b' }, { start: 1.4, end: 1.6, text: 'c' }, { start: 1.6, end: 1.8, text: 'd' }, { start: 1.6, end: 1.9, text: 'e' }];
  const g = groupWords(words, 3, 0.4, true);
  assert.equal(g.reduce((n, x) => n + x.items.length, 0), 5, 'every word kept');
  assert.ok(g.some((x) => x.items.some((i) => i.text === 'd') && x.items.some((i) => i.text === 'e')), 'd and e together');
});

test('wordsFromPhrases spreads a phrase\'s words over the phrase by their letters, and keeps every word', () => {
  const json = { transcription: [{ offsets: { from: 7200, to: 8100 }, text: ' Can you come back?' }, { offsets: { from: 9900, to: 15000 }, text: ' He is having a hearty.' }] };
  const w = wordsFromPhrases(json);
  assert.deepEqual(w.map((x) => x.text), ['Can', 'you', 'come', 'back?', 'He', 'is', 'having', 'a', 'hearty.']);
  assert.equal(w[0].start, 7.2);
  assert.ok(w.slice(0, 4).every((x, i, a) => i === 0 || x.start >= a[i - 1].start) && w[3].end <= 8.1 + 0.001);
  // the words fill the whole phrase: a phrase is never cut short, or its words would bunch up at its start
  assert.ok(Math.abs(w.at(-1).end - 15.0) < 0.01, String(w.at(-1).end));
  assert.equal(w[4].start, 9.9);
});

test('wordsFromPhrases skips sound tags and punctuation-only tokens and breaks hallucinated loops', () => {
  const json = { transcription: [{ offsets: { from: 0, to: 500 }, text: ' [BLANK_AUDIO]' }, { offsets: { from: 600, to: 1500 }, text: ' ... ' }, { offsets: { from: 2000, to: 3000 }, text: ' yes yes yes yes ok' }] };
  assert.deepEqual(wordsFromPhrases(json).map((x) => x.text), ['yes', 'yes', 'ok']);
  assert.deepEqual(wordsFromPhrases({ transcription: [] }), []);
});

// ---- removed captions ----
import { wordKey, applyDrops } from '../ui/captionstyle.mjs';
import { cleanLook, defaultLook } from '../src/look.mjs';
test('a removed caption leaves its words out and nothing else moves', () => {
  const words = [{ start: 7.17, end: 7.4, text: 'Can' }, { start: 7.38, end: 7.6, text: 'you' }, { start: 9.02, end: 9.3, text: 'back' }];
  const kept = applyDrops(words, [wordKey(words[0]), wordKey(words[1])]);
  assert.deepEqual(kept, [words[2]]);
  assert.equal(kept[0].start, 9.02, 'the kept caption keeps its own time');
  assert.deepEqual(applyDrops(words, []), words);
  assert.deepEqual(applyDrops(words, undefined), words);
});
test('the look keeps only well-formed word keys, with no repeats', () => {
  const l = cleanLook({ dropWords: ['7.17|Can', '7.17|Can', 'evil; rm', 5, '7.1|x', '9.02|back'] }, defaultLook({}), 30);
  assert.deepEqual(l.dropWords, ['7.17|Can', '9.02|back']);
  assert.deepEqual(cleanLook({}, defaultLook({}), 30).dropWords, []);
  assert.equal(cleanLook({ dropWords: 'nope' }, { ...defaultLook({}), dropWords: ['1.00|a'] }, 30).dropWords[0], '1.00|a');
});

// ---- manual sync ----
import { applyShifts } from '../ui/captionstyle.mjs';
test('applyShifts moves every caption by the reel shift and each caption by its own shift; nothing goes below 0', () => {
  const words = [{ start: 1, end: 1.2, text: 'a' }, { start: 2, end: 2.4, text: 'b' }];
  const k = wordKey(words[1]);
  const out = applyShifts(words, 0.5, { [k]: -0.25 });
  assert.equal(out[0].start, 1.5);
  assert.equal(out[1].start, 2.25);
  assert.ok(out[1].end > out[1].start);
  assert.equal(applyShifts(words, -5, {})[0].start, 0);
  assert.deepEqual(applyShifts(words, 0, {}), words);
});
test('the saved sync values are checked: word keys only, limits enforced, zero removed', () => {
  const l = cleanLook({ captionShift: 9, wordShifts: { '7.17|Can': 5, '7.38|you': 0.3, 'bad key': 1, '9.02|back': -0.2 } }, defaultLook({}), 30);
  assert.equal(l.captionShift, 1);
  assert.deepEqual(l.wordShifts, { '7.17|Can': 2, '7.38|you': 0.3, '9.02|back': -0.2 });
  assert.equal(cleanLook({ wordShifts: 'x' }, defaultLook({}), 30).wordShifts && Object.keys(cleanLook({ wordShifts: 'x' }, defaultLook({}), 30).wordShifts).length, 0);
});

import { applyBreaks } from '../ui/captionstyle.mjs';
test('a word marked as a break starts a new caption, in the file and in the preview grouping', async () => {
  const { groupWords: previewGroups } = await import('../ui/captionstyle.mjs');
  const words = [0, 0.3, 0.6, 0.9].map((s, i) => ({ start: s, end: s + 0.25, text: 'w' + i }));
  const marked = applyBreaks(words, [wordKey(words[1])]);
  assert.deepEqual(groupWords(marked, 3, 0.4, true).map((g) => g.items.map((x) => x.text)), [['w0'], ['w1', 'w2', 'w3']]);
  assert.deepEqual(previewGroups(marked, 3).map((g) => g.items.map((x) => x.text)), [['w0'], ['w1', 'w2', 'w3']]);
  assert.equal(applyBreaks(words, []), words);
});

test('font settings: size in pixels, bold, italic, underline and strikethrough are checked and reach the subtitle file', () => {
  const l = cleanLook({ captionSizePx: 9999, captionBold: false, captionItalic: true, captionUnderline: 'yes', captionStrike: true });
  assert.equal(l.captionSizePx, 220); // clamped
  assert.equal(l.captionBold, false);
  assert.equal(l.captionItalic, true);
  assert.equal(l.captionUnderline, false); // not a boolean: the default
  assert.equal(cleanLook({ captionSizePx: null }, { ...cleanLook({}), captionSizePx: 90 }).captionSizePx, null); // null clears it
  assert.equal(cleanLook({}).captionBold, true);
  const words = [{ start: 0, end: 0.4, text: 'hi' }];
  const ass = buildAss(words, 800, 1080, 1920, true, { preset: 'plain', sizePx: 120, bold: false, italic: true, strike: true });
  assert.match(ass, /Style: Cap,Arial Black,120,/);
  assert.match(ass, /Cap,\{\\b0\\i1\\s1\}HI/);
  assert.doesNotMatch(buildAss(words, 800, 1080, 1920, true, { preset: 'plain' }), /\\b0|\\i1|\\u1|\\s1/); // defaults add no tags
});

test('static full-clip caption: runs for the entire duration and cleans text', () => {
  const ass = buildAss([], 800, 1080, 1920, true, { preset: 'plain', staticText: 'This is a {static} caption', duration: 45.5 });
  const dia = lines(ass);
  assert.equal(dia.length, 1);
  assert.equal(dia[0], 'Dialogue: 0,0:00:00.00,0:00:45.50,Cap,THIS IS A STATIC CAPTION');
});

test('cleanLook validates staticCaption and strips braces/emoji', () => {
  const l = cleanLook({ staticCaption: 'Wait for the {drop} 🚀!' }, defaultLook({}), 30);
  assert.equal(l.staticCaption, 'Wait for the drop !');
  assert.equal(cleanLook({}, defaultLook({})).staticCaption, '');
});

test('caption color options: cleanLook checks hex values, keeps defaults, allows reset', () => {
  const l = cleanLook({ captionColor: '#FF2200', captionBoxColor: '#00AAFF' }, defaultLook({}), 30);
  assert.equal(l.captionColor, '#ff2200');
  assert.equal(l.captionBoxColor, '#00aaff');
  assert.equal(cleanLook({ captionColor: 'invalid' }, defaultLook({}), 30).captionColor, '');
  assert.equal(cleanLook({ captionColor: '' }, { ...defaultLook({}), captionColor: '#ff2200' }, 30).captionColor, '');
});

test('buildAss: custom font color and box color are mapped to ASS BGR format', () => {
  // #FF2200 -> BGR 0022FF, #00AAFF -> BGR FFAA00
  const boxedAss = buildAss([{ start: 0, end: 1, text: 'hello' }], 800, 1080, 1920, true, { preset: 'boxed', ink: '#ff2200', box: '#00aaff' });
  assert.match(boxedAss, /Style: Cap,Arial Black,78,&H000022FF,&H00FFAA00,/);

  const pillAss = buildAss([{ start: 0, end: 1, text: 'hello' }], 800, 1080, 1920, true, { preset: 'pill', box: '#00aaff' });
  assert.match(pillAss, /Style: Cap,Arial Black,78,&H00FFFFFF,&H1EFFAA00,/);

  const limeAss = buildAss([{ start: 0, end: 1, text: 'hello' }], 800, 1080, 1920, true, { preset: 'lime_box', box: '#ff0000' });
  assert.match(limeAss, /\{\\bord30\}\{\\3c&H0000FF&\}/);
});
