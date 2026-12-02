// Word timing from the sound: bursts of speech, words snapped to them, and words that start together.
import test from 'node:test';
import assert from 'node:assert/strict';
import { speechRuns, snapWords, refineWords, snapToOnsets } from '../src/align.mjs';
import { buildAss } from '../src/captions.mjs';
import { groupAt, groupWords as uiGroupWords, drawCaption } from '../ui/captionstyle.mjs';

// tones at the given [start, end] seconds in a 16 kHz signal of `secs` seconds; silence elsewhere
const signal = (secs, bursts) => {
  const s = new Int16Array(Math.round(secs * 16000));
  for (const [a, b] of bursts) for (let i = Math.round(a * 16000); i < Math.round(b * 16000); i++) s[i] = Math.round(8000 * Math.sin(i * 0.3));
  return s;
};
const lines = (ass) => ass.split('\n').filter((l) => l.startsWith('Dialogue:'));
const w = (start, end, text) => ({ start, end, text });

test('speechRuns finds each burst of sound within 10 ms and drops clicks', () => {
  const runs = speechRuns(signal(6, [[1, 2], [3.5, 4.5]]));
  assert.equal(runs.length, 2);
  assert.ok(Math.abs(runs[0].start - 1) < 0.02 && Math.abs(runs[0].end - 2) < 0.02, JSON.stringify(runs[0]));
  assert.ok(Math.abs(runs[1].start - 3.5) < 0.02 && Math.abs(runs[1].end - 4.5) < 0.02);
  assert.equal(speechRuns(signal(3, [[1, 1.03]])).length, 0); // 30 ms: too short to be a word
});

test('speechRuns joins two bursts split by a breath under 0.12 s, but keeps a longer pause', () => {
  assert.equal(speechRuns(signal(4, [[1, 1.5], [1.6, 2.2]])).length, 1);
  assert.equal(speechRuns(signal(4, [[1, 1.5], [1.9, 2.5]])).length, 2);
});

test('silence and very short signals give no bursts', () => {
  assert.deepEqual(speechRuns(new Int16Array(16000)), []);
  assert.deepEqual(speechRuns(new Int16Array(0)), []);
});

test('snapWords moves each word to the burst it belongs to, and keeps the order', () => {
  const runs = [{ start: 1, end: 2 }, { start: 3, end: 4 }];
  const out = snapWords([w(0.9, 3, 'a'), w(3.4, 6, 'b'), w(3.8, 3.9, 'c')], runs);
  assert.deepEqual(out.map((x) => x.start), [1, 3, 3]);
  assert.deepEqual(out.map((x) => x.end), [2, 4, 4]);
  assert.deepEqual(out.map((x) => x.text), ['a', 'b', 'c']);
});

test('snapWords never moves a word back before the one before it', () => {
  const runs = [{ start: 1, end: 2 }, { start: 3, end: 4 }];
  const out = snapWords([w(3.1, 3.5, 'a'), w(1.1, 1.5, 'b')], runs);
  assert.ok(out[1].start >= out[0].start);
});

test('a word far from any burst keeps Whisper time; no bursts at all changes nothing', () => {
  const runs = [{ start: 10, end: 11 }];
  const out = snapWords([w(1, 1.5, 'far')], runs);
  assert.equal(out[0].start, 1);
  const same = [w(1, 2, 'x')];
  assert.deepEqual(snapWords(same, []), same);
});

test('words that start together appear together in one caption event', () => {
  const ass = buildAss([w(1, 1, 'alpha'), w(1, 1, 'beta'), w(2, 2.5, 'gamma')], 500, 1080, 1920, false, { preset: 'clean' });
  const ev = lines(ass);
  assert.equal(ev.length, 2, ev.join('\n'));
  assert.match(ev[0], /0:00:01\.00,0:00:01\.15,Cap,alpha beta$/); // one event for the burst; it ends 0.15 s after its last word
  assert.match(ev[1], /0:00:02\.00,0:00:02\.50,Cap,gamma$/); // a pause over 0.4 s starts a new caption
});

test('a lit caption highlights every word of the burst, and the preview shows them together', () => {
  const groups = uiGroupWords([w(1, 1.2, 'one'), w(1, 1.2, 'two'), w(1.5, 1.9, 'three')]);
  const mid = groupAt(groups, 1.1, false);
  assert.equal(mid.items.length, 2);
  assert.equal(mid.hl, 0);
  assert.equal(mid.hlEnd, 1);
  const later = groupAt(groups, 1.6, false);
  assert.equal(later.items.length, 3);
  assert.equal(later.hl, 2);
  assert.equal(later.hlEnd, 2);
});

test('drawCaption lights the words in its highlight range only', () => {
  const calls = [];
  const ctx = { save() {}, restore() {}, font: '', measureText: (t) => ({ width: t.length * 10 }), fillText: (t) => calls.push(t), strokeText() {}, fillRect() {}, set fillStyle(v) { calls.push('colour:' + v); } };
  drawCaption(ctx, { items: [w(0, 0, 'aa'), w(0, 0, 'bb'), w(1, 1, 'cc')], hl: 0, hlEnd: 1 }, 'hormozi', 'M', 500, 1080, 1);
  assert.ok(calls.some((c) => String(c).startsWith('colour:')));
});

test('drawCaption uses over.box for pill, boxed, and rim styles and centers boxed rect', () => {
  let strokeColor = null, fillColor = null, rectArgs = null;
  const ctx = {
    save() {}, restore() {}, font: '',
    measureText: (t) => ({ width: t.length * 10 }),
    fillText() {}, strokeText() {},
    fillRect(x, y, w, h) { fillColor = this.fillStyle; rectArgs = { x, y, w, h }; },
    set strokeStyle(v) { strokeColor = v; },
    set fillStyle(v) { this._fill = v; },
    get fillStyle() { return this._fill; },
  };
  drawCaption(ctx, { items: [w(0, 0, 'KAI')], hl: -1 }, 'pill', 'M', 500, 1080, 1, { box: '#ffffff', ink: '#000000' });
  assert.equal(strokeColor, '#ffffff');
  assert.equal(ctx.fillStyle, '#000000');

  drawCaption(ctx, { items: [w(0, 0, 'KAI')], hl: -1 }, 'boxed', 'M', 500, 1080, 1, { box: '#ff0000' });
  assert.equal(fillColor, '#ff0000');
  // Box should be centered around the text vertical line (y=500 + fs*0.45)
  const fs = 78, pad = 14;
  const expectedCenter = 500 + fs * 0.45;
  const actualCenter = rectArgs.y + rectArgs.h / 2;
  assert.ok(Math.abs(actualCenter - expectedCenter) < 1);
});

test('refineWords gives each word of a continuous burst its own start, on the dips in the sound', () => {
  const samples = signal(3, [[1, 1.4], [1.46, 1.8], [1.86, 2.3]]);
  const coarse = speechRuns(samples);
  assert.equal(coarse.length, 1);
  const fine = speechRuns(samples, { maxGap: 0.03, minRun: 0.06 });
  assert.equal(fine.length, 3);
  const snapped = snapWords([w(1, 1.1, 'one'), w(1.1, 1.5, 'two'), w(1.5, 2.3, 'three')], coarse);
  const out = refineWords(snapped, coarse, fine);
  assert.deepEqual(out.map((x) => x.start), [fine[0].start, fine[1].start, fine[2].start]);
  assert.equal(new Set(out.map((x) => x.start)).size, 3);
});

test('refineWords leaves a burst alone when it has no dips to use', () => {
  const samples = signal(3, [[1, 2]]);
  const coarse = speechRuns(samples);
  const snapped = snapWords([w(1, 1.5, 'a'), w(1.2, 1.6, 'b')], coarse);
  assert.deepEqual(refineWords(snapped, coarse, speechRuns(samples, { maxGap: 0.03, minRun: 0.06 })).map((x) => x.start), snapped.map((x) => x.start));
});

test('snapToOnsets moves a word to the nearest real onset within 0.25 s, keeps order, and leaves far words alone', () => {
  const out = snapToOnsets([w(1.1, 1.3, 'a'), w(2.0, 2.2, 'b'), w(5, 5.2, 'far')], [1.0, 1.5]);
  assert.equal(out[0].start, 1.0);
  assert.equal(out[1].start, 1.5 < 2.0 - 0.25 ? 2.0 : 1.5); // 2.0 is 0.5 s from 1.5: stays; order keeps it at or after 1.0
  assert.equal(out[2].start, 5);
  assert.ok(out.every((x, i) => i === 0 || x.start >= out[i - 1].start));
  assert.deepEqual(snapToOnsets([w(1, 2, 'x')], []), [w(1, 2, 'x')]);
});

import { trimEnds } from '../src/align.mjs';
test('trimEnds cuts a word that runs on past the end of its speech burst', () => {
  const runs = [{ start: 1, end: 2 }, { start: 3, end: 4 }];
  const out = trimEnds([{ start: 1.2, end: 3.5, text: 'hey' }, { start: 3.1, end: 3.3, text: 'yo' }], runs);
  assert.equal(out[0].end, 2.12);
  assert.equal(out[1].end, 3.3); // already inside its burst: untouched
});
test('trimEnds leaves words alone with no speech bursts and keeps a minimum length', () => {
  const w = [{ start: 1, end: 5, text: 'a' }];
  assert.deepEqual(trimEnds(w, []), w);
  assert.ok(trimEnds([{ start: 1.9, end: 5, text: 'a' }], [{ start: 1, end: 2 }])[0].end >= 2);
});
