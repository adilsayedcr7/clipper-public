import test from 'node:test';
import assert from 'node:assert/strict';
import { flagSpike } from '../src/flags.mjs';

const lines = (n, text) => Array.from({ length: n }, () => text);
const normal = ['LUL', 'no way', 'that was insane', 'clip it', 'GG', 'omg', 'W', 'POG', 'lets go', 'KEKW', 'bro what', 'haha'];

test('normal chat is not flagged', () => {
  assert.equal(flagSpike(normal), null);
  assert.equal(flagSpike([]), null);
  assert.equal(flagSpike(undefined), null);
});

test('a raid is flagged', () => {
  assert.equal(flagSpike([...lines(6, 'Welcome raiders! xQc raid'), ...normal]), 'raid');
  assert.equal(flagSpike([...lines(5, 'RAID RAID RAID'), ...normal.slice(0, 5)]), 'raid');
});

test('a sub train or gifted subs are flagged', () => {
  assert.equal(flagSpike([...lines(5, 'SUB TRAIN choo choo'), ...normal]), 'subtrain');
  assert.equal(flagSpike([...lines(4, 'thanks for the gifted subs'), ...normal.slice(0, 6)]), 'subtrain');
  assert.equal(flagSpike([...lines(5, 'hype train!!'), ...normal]), 'subtrain');
});

test('a ban or timeout is flagged', () => {
  assert.equal(flagSpike([...lines(5, 'he got banned LOL'), ...normal]), 'ban');
  assert.equal(flagSpike([...lines(4, 'timeout him'), ...normal.slice(0, 6)]), 'ban');
});

test('a few matching lines in a big chat are not enough', () => {
  assert.equal(flagSpike([...lines(3, 'raid'), ...normal]), null, 'under 4 lines');
  assert.equal(flagSpike([...lines(4, 'raid'), ...lines(60, 'gameplay talk')]), null, 'under 15 percent of the chat');
});

test('the most common kind wins, and non-string entries are ignored', () => {
  assert.equal(flagSpike([...lines(5, 'raid'), ...lines(8, 'banned'), null, 42]), 'ban');
});
