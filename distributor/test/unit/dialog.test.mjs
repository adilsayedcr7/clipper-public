import test from 'node:test';
import assert from 'node:assert/strict';
import { openNativeFolderPicker } from '../../src/dialog.mjs';

test('dialog module exports openNativeFolderPicker function', () => {
  assert.equal(typeof openNativeFolderPicker, 'function');
});
