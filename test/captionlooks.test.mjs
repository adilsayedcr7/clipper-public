import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAss, PRESETS } from '../src/captions.mjs';
import { CAP_LOOKS, groupAt, groupWords as uiGroupWords } from '../ui/captionstyle.mjs';
import { cleanLook, defaultLook, CAPTION_STYLES } from '../src/look.mjs';

const w = (start, end, text) => ({ start, end, text });
const AMBER = '{\\1c&H24B2FF&}', WHITE = '{\\1c&HFFFFFF&}';
const events = (ass) => ass.split('\n').filter((l) => l.startsWith('Dialogue:')).map((l) => { const m = /^Dialogue: \d+,([^,]+),([^,]+),Cap,(.*)$/.exec(l); return { start: m[1], end: m[2], text: m[3] }; });
const plain = (t) => t.replace(/\{[^}]*\}/g, '');
const three = [w(0, 0.3, 'one'), w(0.4, 0.7, 'two'), w(0.8, 1.1, 'three')];
const ass = (words, preset) => events(buildAss(words, 800, 1080, 1920, false, { preset }));

test('fullline: the whole caption is one event, on screen from its first word', () => {
  const ev = ass(three, 'fullline');
  assert.equal(ev.length, 1);
  assert.equal(plain(ev[0].text), 'ONE TWO THREE');
  assert.equal(ev[0].start, '0:00:00.00');
});

test('fullline_hl: every event shows all the words and only the spoken one is lit', () => {
  const ev = ass(three, 'fullline_hl');
  assert.equal(ev.length, 3);
  assert.deepEqual(ev.map((e) => plain(e.text)), ['ONE TWO THREE', 'ONE TWO THREE', 'ONE TWO THREE']);
  assert.equal(ev[0].text.split(AMBER).length - 1, 1);
  assert.ok(ev[0].text.startsWith(AMBER + 'ONE' + WHITE));
  assert.ok(ev[1].text.includes('ONE ' + AMBER + 'TWO' + WHITE + ' THREE'));
  assert.ok(ev[2].text.endsWith('TWO ' + AMBER + 'THREE' + WHITE));
});

test('buildup: up to six words are added and stay, where the other looks start a new caption after three', () => {
  const six = ['one', 'two', 'three', 'four', 'five', 'six', 'seven'].map((t, i) => w(i * 0.35, i * 0.35 + 0.3, t));
  assert.deepEqual(ass(six, 'buildup').map((e) => plain(e.text)), ['ONE', 'ONE TWO', 'ONE TWO THREE', 'ONE TWO THREE FOUR', 'ONE TWO THREE FOUR FIVE', 'ONE TWO THREE FOUR FIVE SIX', 'SEVEN']);
  assert.deepEqual(ass(six, 'plain').map((e) => plain(e.text)).slice(0, 5), ['ONE', 'ONE TWO', 'ONE TWO THREE', 'FOUR', 'FOUR FIVE']);
});

test('the looks that reveal word by word are unchanged', () => {
  assert.deepEqual(ass(three, 'plain').map((e) => plain(e.text)), ['ONE', 'ONE TWO', 'ONE TWO THREE']);
  const hl = ass(three, 'highlight');
  assert.deepEqual(hl.map((e) => plain(e.text)), ['ONE', 'ONE TWO', 'ONE TWO THREE']);
  assert.ok(hl[1].text.includes('ONE ' + AMBER + 'TWO' + WHITE), 'only the word just spoken is lit');
  assert.ok(!hl[1].text.startsWith(AMBER), 'the earlier word is not');
});

test('the new looks are listed, valid for a clip, and the same in the preview and the renderer', () => {
  for (const id of ['buildup', 'fullline', 'fullline_hl']) {
    assert.ok(CAPTION_STYLES.includes(id), id);
    assert.equal(cleanLook({ captionStyle: id }, defaultLook(), 30).captionStyle, id);
    assert.equal(CAP_LOOKS[id].reveal === false, PRESETS[id].reveal === false, `${id}.reveal`);
  }
  assert.equal(CAP_LOOKS.fullline_hl.hl, '#ffb224');
  assert.equal(CAP_LOOKS.buildup.group, 6);
  for (const [name, p] of Object.entries(PRESETS)) assert.equal(CAP_LOOKS[name].reveal === false, p.reveal === false, `${name}.reveal`);
});

test('the preview shows the whole caption for a static look and the words so far for the others', () => {
  const groups = uiGroupWords(three, 3);
  const live = groupAt(groups, 0.5, false, true);
  assert.deepEqual(live.items.map((x) => x.text), ['one', 'two']);
  const full = groupAt(groups, 0.5, false, false);
  assert.deepEqual(full.items.map((x) => x.text), ['one', 'two', 'three']);
  assert.equal(full.hl, 1, 'the spoken word is still the one lit');
  assert.deepEqual(groupAt(groups, 0.5, false).items.length, 2, 'the default is to reveal');
});
