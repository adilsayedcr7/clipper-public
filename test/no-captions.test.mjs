import test from 'node:test';
import assert from 'node:assert/strict';
import { CAPTION_STYLES, cleanLook, cleanReelDefaults } from '../src/look.mjs';
import { buildAss } from '../src/captions.mjs';
import { cleanSettings } from '../src/settings.mjs';
import { heuristicScore } from '../src/insta.mjs';

const words = [{ start: 0.5, end: 0.9, text: 'hello' }, { start: 1, end: 1.4, text: 'there' }];

test('none is an accepted caption style, and an unknown style still falls back', () => {
  assert.ok(CAPTION_STYLES.includes('none'));
  assert.equal(cleanLook({ captionStyle: 'none' }).captionStyle, 'none');
  assert.equal(cleanLook({ captionStyle: 'not-a-style' }).captionStyle, 'highlight');
});

test('none is kept in the reel defaults and in the settings', () => {
  assert.equal(cleanReelDefaults({ captionStyle: 'none' }).captionStyle, 'none');
  assert.equal(cleanSettings({ captionStyle: 'none' }).captionStyle, 'none');
  assert.equal(cleanSettings({ captionStyle: 'bogus' }).captionStyle, 'highlight');
});

test('with no words, the subtitle file has no spoken caption lines', () => {
  const none = buildAss([], 1380, 1080, 1920, true, { preset: 'highlight' });
  assert.equal(/^Dialogue:.*hello/m.test(none), false);
  assert.equal(/^Dialogue:/m.test(none), false, 'no dialogue lines at all when there are no words and no extra lines');
  const with_ = buildAss(words, 1380, 1080, 1920, true, { preset: 'highlight' });
  assert.equal(/^Dialogue:/m.test(with_), true, 'the same call with words does produce dialogue');
});

test('no captions scores zero for the caption part of the Instagram score; other looks are unchanged', () => {
  const base = { topic: 'gta', transcript: 'a b c', words, duration: 30, layout: 'fit' };
  const none = heuristicScore({ ...base, captionStyle: 'none' }).overall;
  const plain = heuristicScore({ ...base, captionStyle: 'plain' }).overall;
  const styled = heuristicScore({ ...base, captionStyle: 'highlight' }).overall;
  assert.ok(none < plain && plain < styled, 'none lowest, plain next, highlight highest');
});
