import test from 'node:test';
import assert from 'node:assert/strict';
import { draftKey, readDraft, writeDraft, clearDraft } from '../ui/studiodraft.mjs';

const fake = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m }; };
const saved = { start: 0, end: null, captionStyle: 'highlight', audio: { volume: 1, riser: false } };
const edited = { ...saved, captionStyle: 'plain', audio: { volume: 1.5, riser: false } };

test('a changed look is kept as a draft and read back', () => {
  const s = fake();
  writeDraft(s, 'clipA', edited, saved, 1000);
  assert.deepEqual(readDraft(s, 'clipA', saved), { look: edited, at: 1000 });
  assert.equal(readDraft(s, 'clipB', saved), null, 'drafts are per clip');
});

test('a look equal to the saved one removes the draft', () => {
  const s = fake();
  writeDraft(s, 'clipA', edited, saved);
  writeDraft(s, 'clipA', { ...saved }, saved);
  assert.equal(s.m.size, 0);
});

test('a draft that matches the saved look is not offered', () => {
  const s = fake();
  s.setItem(draftKey('clipA'), JSON.stringify({ look: saved, at: 5 }));
  assert.equal(readDraft(s, 'clipA', saved), null);
});

test('fields a newer version added are filled in from the saved look, and do not count as an edit', () => {
  const s = fake();
  const newer = { ...saved, captionFont: '' };
  s.setItem(draftKey('clipA'), JSON.stringify({ look: saved, at: 5 }));
  assert.equal(readDraft(s, 'clipA', newer), null);
  s.setItem(draftKey('clipA'), JSON.stringify({ look: { captionStyle: 'plain' }, at: 5 }));
  assert.deepEqual(readDraft(s, 'clipA', newer).look, { ...newer, captionStyle: 'plain' });
});

test('bad or odd stored values give no draft', () => {
  const s = fake();
  for (const raw of ['not json', 'null', '42', '"x"', '[]', '{"look":null}', '{"look":[1]}', '{}']) {
    s.setItem(draftKey('clipA'), raw);
    assert.equal(readDraft(s, 'clipA', saved), null, raw);
  }
});

test('clearDraft removes it', () => {
  const s = fake();
  writeDraft(s, 'clipA', edited, saved);
  clearDraft(s, 'clipA');
  assert.equal(readDraft(s, 'clipA', saved), null);
});

test('blocked or full storage never throws', () => {
  const boom = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('full'); }, removeItem() { throw new Error('blocked'); } };
  assert.doesNotThrow(() => { writeDraft(boom, 'a', edited, saved); writeDraft(boom, 'a', saved, saved); clearDraft(boom, 'a'); });
  assert.equal(readDraft(boom, 'a', saved), null);
});
