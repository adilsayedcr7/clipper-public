import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveWhisperModel } from '../src/reel.mjs';

test('best uses the large model when present, else accurate, else fast', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-'));
  const touch = (n) => fs.writeFileSync(path.join(dir, n), '');
  touch('ggml-base.bin');
  assert.equal(path.basename(resolveWhisperModel('best', dir)), 'ggml-base.bin');
  touch('ggml-small.bin');
  assert.equal(path.basename(resolveWhisperModel('best', dir)), 'ggml-small.bin');
  touch('ggml-large-v3-turbo.bin');
  assert.equal(path.basename(resolveWhisperModel('best', dir)), 'ggml-large-v3-turbo.bin');
  assert.equal(path.basename(resolveWhisperModel('accurate', dir)), 'ggml-small.bin');
});
