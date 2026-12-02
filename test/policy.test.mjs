import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { cfg } from '../src/config.mjs';
import { spoilerHits, clipText } from '../ui/policytext.mjs';
import { lastCrop, barsOf, detectLetterbox } from '../src/policy.mjs';
import { cleanWordList, cleanSettings } from '../src/settings.mjs';

test('spoiler words match whole words and phrases in any case, never part of a longer word', () => {
  const words = ['Lucia', 'prison', 'big reveal'];
  assert.deepEqual(spoilerHits('lucia walks out of the PRISON.', words), ['Lucia', 'prison']);
  assert.deepEqual(spoilerHits('Lucian found a prisoner', words), [], 'Lucian is not Lucia, prisoner is not prison');
  assert.deepEqual(spoilerHits('the big   reveal, finally', words), ['big reveal'], 'a phrase with extra spaces still matches');
  assert.deepEqual(spoilerHits('#lucia', words), ['Lucia'], 'a hashtag counts');
  assert.deepEqual(spoilerHits('', words), []);
  assert.deepEqual(spoilerHits('anything', []), []);
  assert.deepEqual(spoilerHits('a.b (c) [d]', ['a.b', '(c)', '[d]']), ['a.b', '(c)', '[d]'], 'regex characters in a word are plain text');
  assert.deepEqual(spoilerHits('axb', ['a.b']), [], 'a dot is a dot, not a wildcard');
});

test('clipText gathers what a viewer reads or hears', () => {
  const t = clipText({ copy: { youtube_title: 'T', instagram_caption: 'I', hashtags: '#x #y' }, transcript: 'said words' });
  assert.equal(t, 'T\nI\n#x #y\nsaid words');
  assert.equal(clipText({}), '');
});

test('cropdetect output is read and bars are judged by size and balance', () => {
  const out = 'x1:0 x2:1919 y1:142 y2:937 w:1920 h:796 x:0 y:142 pts:1 t:0.04 crop=1920:796:0:142\nline2 crop=1920:800:0:140\n';
  assert.deepEqual(lastCrop(out), { w: 1920, h: 800, x: 0, y: 140 });
  assert.equal(lastCrop('nothing here'), null);
  assert.equal(barsOf({ w: 1920, h: 800, x: 0, y: 140 }, 1080), 2.4, 'bars of 140 px above and below: 2.4 to 1');
  assert.equal(barsOf({ w: 1920, h: 1080, x: 0, y: 0 }, 1080), null, 'no bars');
  assert.equal(barsOf({ w: 1920, h: 1040, x: 0, y: 40 }, 1080), null, 'bars under 4% are normal compression, not a cutscene');
  assert.equal(barsOf({ w: 1920, h: 960, x: 0, y: 60 }, 1080), 2, 'the thin bars of a real GTA cutscene (60 px each) count');
  assert.equal(barsOf({ w: 1920, h: 800, x: 0, y: 0 }, 1080), null, 'a bar on one side only is not letterboxing');
  assert.equal(barsOf(null, 1080), null);
});

test('end to end: a video with black bars is flagged, a full picture is not', { skip: !fs.existsSync(cfg.ffmpeg) }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'policy-'));
  const make = (name, filter) => { const f = path.join(dir, name); execFileSync(cfg.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=gray:s=1920x1080:r=10:d=4,${filter}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', f]); return f; };
  const bars = make('bars.mp4', 'drawbox=x=0:y=0:w=1920:h=250:color=black:t=fill,drawbox=x=0:y=830:w=1920:h=250:color=black:t=fill');
  const full = make('full.mp4', 'null');
  const top = make('top.mp4', 'drawbox=x=0:y=0:w=1920:h=250:color=black:t=fill');
  const dims = { h: 1080, duration: 4 };
  const r = await detectLetterbox(bars, dims);
  assert.ok(r && Math.abs(r.ratio - 3.31) < 0.1, JSON.stringify(r));
  assert.equal(await detectLetterbox(full, dims), null);
  assert.equal(await detectLetterbox(top, dims), null, 'one bar only');
  assert.equal(await detectLetterbox(path.join(dir, 'missing.mp4'), dims), null, 'a missing file gives null');
});

test('the word list is cleaned: from text or array, trimmed, no repeats, capped', () => {
  assert.deepEqual(cleanWordList('Lucia\n  prison  \nlucia, Jason\n\n'), ['Lucia', 'prison', 'Jason']);
  assert.deepEqual(cleanWordList(['a', ' A ', 'b\u0000c', '', 5]), ['a', 'b c', '5']);
  assert.equal(cleanWordList(['x'.repeat(100)])[0].length, 40);
  assert.equal(cleanWordList(Array.from({ length: 500 }, (_, i) => 'w' + i)).length, 200);
  assert.deepEqual(cleanWordList(undefined, ['keep']), ['keep'], 'missing keeps the saved list');
  assert.deepEqual(cleanSettings({ spoilerWords: 'Lucia\nJason' }).spoilerWords, ['Lucia', 'Jason']);
  assert.deepEqual(cleanSettings({}).spoilerWords, cfg.spoilerWords);
});
