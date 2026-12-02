import test from 'node:test';
import assert from 'node:assert/strict';
import { trimKeyAction } from '../ui/studiokeys.mjs';

const press = (key, extra = {}) => trimKeyAction({ key, code: 'Key' + key.toUpperCase(), ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...extra });

test('Q goes to the in point and W to the out point, in either case', () => {
  assert.equal(press('q'), 'toIn');
  assert.equal(press('Q'), 'toIn', 'caps lock');
  assert.equal(press('w'), 'toOut');
  assert.equal(press('W'), 'toOut');
});

test('Alt+X clears the trim, matched by key code because a Mac types a different character', () => {
  assert.equal(trimKeyAction({ key: '≈', code: 'KeyX', altKey: true }), 'clearTrim');
  assert.equal(trimKeyAction({ key: 'x', code: 'KeyX', altKey: true }), 'clearTrim');
  assert.equal(press('x'), null, 'plain X does nothing');
});

test('browser and system shortcuts are left alone', () => {
  assert.equal(press('w', { metaKey: true }), null, 'Cmd+W closes the tab');
  assert.equal(press('w', { ctrlKey: true }), null);
  assert.equal(press('q', { metaKey: true }), null, 'Cmd+Q quits');
  assert.equal(press('q', { altKey: true }), null);
  assert.equal(press('q', { shiftKey: true }), null);
  assert.equal(trimKeyAction({ key: 'X', code: 'KeyX', altKey: true, shiftKey: true }), null);
});

test('other keys do nothing', () => {
  for (const k of ['i', 'o', 'j', 'l', ' ', 'Enter', 'ArrowLeft']) assert.equal(press(k), null, k);
});
