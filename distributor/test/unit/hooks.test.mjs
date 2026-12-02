import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyHook, getAllHookFormulas } from '../../src/hooks_library.mjs';
import { scoreHook } from '../../src/hookscore.mjs';
import { humanizeText, detectSlop, getCaptionFold } from '../../src/humanizer.mjs';

test('hooks_library classifies formulas accurately', () => {
  const formulas = getAllHookFormulas();
  assert.equal(formulas.length, 26);

  // Test Nobody Tells You (#3)
  const f3 = classifyHook('Nobody tells you that your first 30 reels are supposed to flop.');
  assert.equal(f3.id, 3);
  assert.equal(f3.name, 'Nobody Tells You');
  assert.equal(f3.matched, true);

  // Test Cost Confession (#1)
  const f1 = classifyHook('$18,000 is what one missing clause cost me.');
  assert.equal(f1.id, 1);
  assert.equal(f1.name, 'Cost Confession');
  assert.equal(f1.matched, true);

  // Test Negative Command (#2)
  const f2 = classifyHook('Stop posting three times a day. Do this instead.');
  assert.equal(f2.id, 2);
  assert.equal(f2.name, 'Negative Command');
  assert.equal(f2.matched, true);

  // Test The Superlative (#26)
  const f26 = classifyHook('The fastest way to get confident is building evidence.');
  assert.equal(f26.id, 26);
  assert.equal(f26.name, 'The Superlative');
  assert.equal(f26.matched, true);

  // Test Direct Open (fallback)
  const fallback = classifyHook('Kai Cenat streaming live on GTA 6 map');
  assert.equal(fallback.id, 0);
  assert.equal(fallback.name, 'Direct Open');
  assert.equal(fallback.matched, false);
});

test('hookscore scores hooks across 5 heuristics and detects dealbreakers', () => {
  // Strong hook: 5-12 words, price, tension, frontloaded, direct address
  const strong = scoreHook('Stop doing this $10,000 mistake with your contracts.');
  assert.ok(strong.score >= 70, `Expected strong score, got ${strong.score}`);
  assert.equal(strong.verdict, 'STRONG');
  assert.equal(strong.flags.length, 0);

  // Weak hook with dealbreakers: greeting and hashtag
  const weak = scoreHook('Hey guys welcome to my reel about gaming #shorts');
  assert.ok(weak.score < 50, `Expected weak score, got ${weak.score}`);
  assert.equal(weak.verdict, 'WEAK');
  assert.ok(weak.flags.length >= 1);
});

test('humanizer strips invisible tracking characters and normalizes slop', () => {
  const dirty = 'In today\u2019s fast-paced world, we leverage AI to delve into stream moments \u2014 unlocking game-changing clips! \u200B#viral #fyp #reels #explore #foryou #gta6';
  const clean = humanizeText(dirty);

  // Invisible BOM / zero-width characters removed
  assert.ok(!clean.includes('\u200B'));
  assert.ok(!clean.includes('—')); // em-dash replaced
  assert.ok(!clean.includes('leverage')); // replaced with 'use'
  assert.ok(!clean.includes('delve into')); // replaced with 'look at'
  assert.ok(!clean.includes('game-changing')); // replaced with 'huge'

  const slopResult = detectSlop(clean);
  assert.ok(slopResult.humanScore > 0);

  const fold = getCaptionFold('Short caption under limit');
  assert.equal(fold.isTruncated, false);

  const longCaption = 'A'.repeat(150);
  const longFold = getCaptionFold(longCaption);
  assert.equal(longFold.isTruncated, true);
  assert.equal(longFold.visible.length, 125);
  assert.equal(longFold.hidden.length, 25);
});
