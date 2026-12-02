import test from 'node:test';
import assert from 'node:assert/strict';
import { detectMood, moodTitle, TITLES } from '../src/mood.mjs';
import { fallbackCopy, writeCopy, parseCopy, sanitizeCopy } from '../src/copy.mjs';

const pad = (n) => Array.from({ length: n }, (_, i) => 'regular chat message ' + i);

test('each mood is found from the words and emotes chat spams', () => {
  assert.equal(detectMood(['LUL', 'KEKW', 'lmao that was funny', 'OMEGALUL', 'nice', 'ok', 'hm', 'hello'])?.mood, 'funny');
  assert.equal(detectMood(['POGGERS', 'LETS GOOO', 'insane', 'clutch', 'gg', 'nice'])?.mood, 'hype');
  assert.equal(detectMood(['F', 'rip', 'oof', 'unlucky', 'NOOOOOO'])?.mood, 'fail');
  assert.equal(detectMood(['omg', 'wtf', 'monkaS', 'WHAAAT', 'nope'])?.mood, 'scary');
  assert.equal(detectMood(['awww', 'so cute', '❤️', '<3 love', 'hmm'])?.mood, 'wholesome');
});

test('other languages and emoji work too', () => {
  assert.equal(detectMood(['jajajaja', 'jajaja', 'jaja', 'ok'])?.mood, 'funny', 'Spanish laughter');
  assert.equal(detectMood(['草', '草草', '草', 'ok'])?.mood, 'funny', 'Japanese laughter');
  assert.equal(detectMood(['😂', '🤣 so good', '💀', 'hm'])?.mood, 'funny', 'emoji');
  assert.equal(detectMood(['kkkkk', 'kkk', 'kkkkkkk', 'oi'])?.mood, 'funny', 'Portuguese laughter');
  assert.equal(detectMood(['mdr', 'ptdr', 'mdr', 'ok'])?.mood, 'funny', 'French laughter');
});

test('a mood needs at least 3 messages and 15 percent of the chat', () => {
  assert.equal(detectMood(['lol', 'lol', ...pad(8)]), null, 'only 2 messages');
  assert.equal(detectMood(['lol', 'lol', 'lol', ...pad(37)]), null, '3 of 40 is under 15 percent');
  assert.equal(detectMood(['lol', 'lol', 'lol', ...pad(17)])?.mood, 'funny', '3 of 20 is 15 percent');
});

test('the mood most messages carry wins, and bad input is ignored', () => {
  assert.equal(detectMood(['lol', 'lol', 'lol', 'lol', 'pog', 'pog', 'pog']).mood, 'funny');
  assert.equal(detectMood([]), null);
  assert.equal(detectMood(undefined), null);
  assert.equal(detectMood([null, 42, '', '   ', { a: 1 }]), null);
});

test('moodTitle is the same for the same input, names the streamer, and falls back to a plain title', () => {
  assert.equal(moodTitle('funny', 'Kyedae', 'LUL'), moodTitle('funny', 'Kyedae', 'LUL'));
  assert.ok(TITLES.funny.map((t) => t.replaceAll('{name}', 'Kyedae')).includes(moodTitle('funny', 'Kyedae', 'LUL')));
  assert.ok(TITLES.other.map((t) => t.replaceAll('{name}', 'Kyedae')).includes(moodTitle('not a mood', 'Kyedae')));
  assert.ok(Object.values(TITLES).flat().every((t) => t.length < 60), 'short enough to fit the 70-character title with #shorts');
});

const chat = 'LUL | KEKW | lmao | OMEGALUL | nice play';

test('fallbackCopy gives every field the screen needs, marked as a fallback', () => {
  const c = fallbackCopy({ topic: '', channel: 'kyedae', chat, vertical: true });
  assert.equal(c.fallback, true);
  assert.equal(c.mood, 'funny');
  assert.doesNotThrow(() => parseCopy(JSON.stringify(c)), 'has the four required fields');
  assert.ok(c.youtube_title.endsWith(' #shorts') && c.youtube_title.length <= 70);
  assert.match(c.youtube_description, /Clip from Kyedae\./);
  assert.ok(c.tiktok_caption.length <= 120 && c.tiktok_caption.endsWith('#kyedae'));
  assert.match(c.hashtags, /#funny/);
  assert.match(c.hashtags, /#kyedae/);
  assert.deepEqual(sanitizeCopy(c), c, 'already free of links, handles and phone numbers');
});

test('fallbackCopy: horizontal clips get no #shorts, the game is named, and the output is stable', () => {
  const h = fallbackCopy({ channel: 'kyedae', chat, vertical: false, gameName: 'Valorant' });
  assert.ok(!h.youtube_title.includes('#shorts'));
  assert.match(h.youtube_description, /Kyedae playing Valorant/);
  assert.deepEqual(fallbackCopy({ channel: 'kyedae', chat, vertical: false, gameName: 'Valorant' }), h);
});

test('fallbackCopy with no mood still gives a plain title, and with nothing to name it gives null', () => {
  const plain = fallbackCopy({ channel: 'kyedae', chat: pad(10).join(' | ') });
  assert.equal(plain.mood, 'other');
  assert.ok(plain.youtube_title.length > 8);
  assert.equal(fallbackCopy({ channel: 'kyedae' }).mood, 'other');
  assert.equal(fallbackCopy({ topic: 'Valorant clutch' }).fallback, true, 'a topic can stand in for the streamer');
  assert.equal(fallbackCopy({}), null);
  assert.equal(fallbackCopy({ channel: '  ' }), null);
});

const good = JSON.stringify({ youtube_title: 'AI title #shorts', youtube_description: 'AI description. Clip from Kyedae.', instagram_caption: 'AI caption', hashtags: '#ai #tags' });
const boom = async () => { throw new Error('limit reached'); };

test('writeCopy: the AI answer is used as before, with no fallback flag', async () => {
  const c = await writeCopy({ topic: 'Valorant', channel: 'kyedae', chat, fallback: true, ask: async () => good });
  assert.equal(c.youtube_title, 'AI title #shorts');
  assert.ok(!('fallback' in c));
  assert.equal(c.game, 'valorant', 'the game tags are still merged in');
});

test('writeCopy: when the AI fails it is null by default, and chat-mood copy when the live pipeline asks for it', async () => {
  assert.equal(await writeCopy({ topic: '', channel: 'kyedae', chat, ask: boom }), null);
  const c = await writeCopy({ topic: '', channel: 'kyedae', chat, fallback: true, ask: boom });
  assert.equal(c.fallback, true);
  assert.equal(c.mood, 'funny');
  const bad = await writeCopy({ topic: '', channel: 'kyedae', chat, fallback: true, ask: async () => 'not json at all' });
  assert.equal(bad.fallback, true, 'an unusable reply counts as a failure');
  const game = await writeCopy({ topic: 'Valorant', channel: 'kyedae', chat, fallback: true, ask: boom });
  assert.equal(game.game, 'valorant');
  assert.match(game.hashtags, /#valorant/);
});

test('writeCopy: nothing to name means null even with the fallback on', async () => {
  assert.equal(await writeCopy({ topic: '', channel: '', chat: '', fallback: true, ask: boom }), null);
});
