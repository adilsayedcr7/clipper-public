import test from 'node:test';
import assert from 'node:assert/strict';
import { creditLine } from '../ui/credit.mjs';
import { copyToMarkdown } from '../src/copy.mjs';

test('creditLine names the streamer, the platform and, where there is one, the channel link', () => {
  assert.equal(creditLine({ channel: 'kyedae', platform: 'twitch' }), 'Clip from kyedae on Twitch: https://twitch.tv/kyedae');
  assert.equal(creditLine({ channel: 'asmongold', platform: 'kick' }), 'Clip from asmongold on Kick: https://kick.com/asmongold');
  assert.equal(creditLine({ channel: 'lofigirl', platform: 'youtube' }), 'Clip from lofigirl on YouTube');
  assert.equal(creditLine({ channel: 'someone' }), 'Clip from someone');
});

test('creditLine is empty when there is no streamer, or the name is not a plain channel name', () => {
  for (const bad of [undefined, {}, { channel: '' }, { channel: null }, { channel: 'a b' }, { channel: 'x'.repeat(41) }, { channel: '../x' }, { channel: '<b>' }]) {
    assert.equal(creditLine(bad), '', JSON.stringify(bad));
  }
});

const copy = { youtube_title: 'T', youtube_description: 'D', instagram_caption: 'C', hashtags: '#a' };

test('the copy file gets a Credit section only when there is a credit line', () => {
  assert.ok(!copyToMarkdown(copy).includes('# Credit'));
  assert.ok(!copyToMarkdown(copy, '').includes('# Credit'));
  const md = copyToMarkdown(copy, 'Clip from kyedae on Twitch: https://twitch.tv/kyedae');
  assert.match(md, /# Hashtags\n\n#a\n\n# Credit\n\nClip from kyedae on Twitch: https:\/\/twitch\.tv\/kyedae\n$/);
});

test('the copy file lists the TikTok caption between Instagram and the hashtags, only when there is one', () => {
  assert.ok(!copyToMarkdown(copy).includes('# TikTok'));
  assert.match(copyToMarkdown({ ...copy, tiktok_caption: 'Wild #fyp' }), /# Instagram Reel\n\nC\n\n# TikTok\n\nWild #fyp\n\n# Hashtags\n\n#a\n$/);
  assert.match(copyToMarkdown(copy), /# Instagram Reel\n\nC\n\n# Hashtags\n\n#a\n$/, 'the layout without TikTok is unchanged');
});
