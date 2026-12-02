// Instagram helpers and game awareness. The AI is always a stub here: no test calls a real service.
import test from 'node:test';
import assert from 'node:assert/strict';
import { captionFold, foldFit, humanize, needsHumanizing, FOLD } from '../ui/instatext.mjs';
import { detectGame, gameNote, mergeTags, hookSuggestions, GAMES, GENERIC_HOOKS } from '../ui/games.mjs';
import { heuristicScore, scoreReel, optimizeCaption, engagementKit, label } from '../src/insta.mjs';

const boom = async () => { throw new Error('no AI in tests'); };
const says = (obj) => async () => JSON.stringify(obj);

// ---- the fold ----
test('captionFold splits a caption at 125 characters', () => {
  assert.equal(FOLD, 125);
  const short = 'a'.repeat(125);
  assert.deepEqual(captionFold(short), { shown: short, hidden: '', cut: false });
  const long = 'a'.repeat(125) + 'tail';
  const f = captionFold(long);
  assert.equal(f.shown.length, 125);
  assert.equal(f.hidden, 'tail');
  assert.equal(f.cut, true);
  assert.deepEqual(captionFold(null), { shown: '', hidden: '', cut: false });
});

test('foldFit puts a hook of at most 120 characters on the first line and keeps every word', () => {
  const text = 'He pulled off the craziest clutch you will ever see on this map and nobody in chat could believe what just happened live on stream today. Would you have tried it?';
  const out = foldFit(text);
  const [first, ...rest] = out.split('\n');
  assert.ok(first.length <= 120, 'first line ' + first.length);
  assert.equal(out.replace(/\s+/g, ' '), text.replace(/\s+/g, ' '));
  assert.ok(rest.join('').length > 0);
  assert.equal(foldFit('Short hook\nThen context'), 'Short hook\nThen context');
  assert.equal(foldFit(''), '');
  const noSpaces = foldFit('x'.repeat(200));
  assert.ok(noSpaces.split('\n')[0].length <= 120);
});

// ---- the humanizer ----
test('humanize removes AI phrases and em dashes', () => {
  assert.equal(humanize('Buckle up, this is a game-changer.'), 'This is a big deal.');
  assert.equal(humanize('In today\'s fast-paced world, clips win.'), 'Clips win.');
  assert.equal(humanize('A testament to skill.'), 'Proof of skill.');
  assert.equal(humanize('Let us delve into it and unlock the secret.'), 'Let us dig into it and get the secret.');
  assert.equal(humanize('He was fast — really fast.'), 'He was fast, really fast.');
  assert.equal(humanize('Great clip. Follow for more!'), 'Great clip.');
  assert.equal(humanize('Fast, clean, and loud.'), 'Fast, clean and loud.');
});

test('humanize leaves normal text alone, keeps hashtags and line breaks, and is safe to run twice', () => {
  const plain = 'What would you do here?\nTell me below #clutch';
  assert.equal(humanize(plain), plain);
  assert.equal(needsHumanizing(plain), false);
  assert.equal(needsHumanizing('This is a game-changer'), true);
  const once = humanize('Delve into the — unlocked secrets, tricks, and tips.');
  assert.equal(humanize(once), once);
  assert.equal(humanize(null), '');
});

// ---- games ----
test('detectGame finds the game from a stream title or topic', () => {
  assert.equal(detectGame('Counter-Strike 2 ranked clutch').id, 'cs2');
  assert.equal(detectGame('CS2 Major final').id, 'cs2');
  assert.equal(detectGame('GTA V roleplay: police chase').id, 'gta');
  assert.equal(detectGame('Grand Theft Auto VI trailer reaction').id, 'gta');
  assert.equal(detectGame('Fortnite Victory Royale').id, 'fortnite');
  assert.equal(detectGame('Valorant ranked').id, 'valorant');
  assert.equal(detectGame('Joe Rogan podcast clip').id, 'podcast');
  assert.equal(detectGame('Elden Ring boss run').id, 'eldenring');
  assert.equal(detectGame('Minecraft hardcore').id, 'minecraft');
  assert.equal(detectGame('cooking stream'), null);
  assert.equal(detectGame(), null);
  assert.equal(detectGame('', null, undefined), null);
});

test('every game has hooks of 2 to 3 words or fewer, tags that start with #, and moments', () => {
  for (const g of GAMES) {
    assert.ok(g.hooks.length >= 3, g.id);
    assert.ok(g.hooks.every((h) => h.split(/\s+/).length <= 3), g.id + ' hook length');
    assert.ok(g.tags.every((t) => /^#[a-z0-9]+$/.test(t)), g.id + ' tags');
    assert.ok(g.moments.length >= 3, g.id);
  }
});

test('the game note names the game, its moments and hooks; no game gives no note', () => {
  const cs = detectGame('CS2');
  const note = gameNote(cs);
  assert.match(note, /Counter-Strike/);
  assert.match(note, /clutch/);
  assert.match(note, /1 VS 3/);
  assert.equal(gameNote(null), '');
});

test('mergeTags adds the game tags without repeats and never goes over the limit', () => {
  const g = detectGame('valorant');
  const out = mergeTags('#tenz #valorant #funny', g).split(' ');
  assert.equal(new Set(out.map((t) => t.toLowerCase())).size, out.length);
  assert.ok(out.includes('#valorantclips'));
  assert.ok(out.length <= 12);
  const many = Array.from({ length: 12 }, (_, i) => '#t' + i).join(' ');
  assert.equal(mergeTags(many, g).split(' ').length, 12);
  assert.equal(mergeTags('#a #b', null), '#a #b');
  assert.equal(mergeTags('', g).split(' ').length, 4);
});

test('hook suggestions lead with the game hooks, then generic ones, without repeats', () => {
  const s = hookSuggestions(detectGame('CS2'));
  assert.deepEqual(s.slice(0, 3), ['1 VS 3', 'THE FLICK', 'INSANE DEFUSE']);
  assert.equal(new Set(s).size, s.length);
  assert.deepEqual(hookSuggestions(null, 10), GENERIC_HOOKS);
  assert.ok(hookSuggestions(detectGame('GTA')).includes('PHYSICS MOMENT'));
});

// ---- the score ----
test('heuristicScore stays inside its limits and adds up', () => {
  for (const args of [{}, { transcript: 'x', duration: 1 }, { transcript: 'Why does nobody know this? 5 secrets!'.repeat(30), duration: 30, hook: 'WAIT FOR IT', layout: 'stack', words: [{ start: 0, end: 1, text: 'Why' }] }]) {
    const s = heuristicScore(args);
    assert.ok(s.hook >= 0 && s.hook <= 35 && s.retention >= 0 && s.retention <= 35 && s.share >= 0 && s.share <= 30);
    assert.equal(s.overall, s.hook + s.retention + s.share);
    assert.ok(s.overall >= 0 && s.overall <= 100);
    assert.equal(s.tips.length, 2);
  }
});

test('a clip with a hook, early speech, good pace and a face scores higher than a silent plain one', () => {
  const good = heuristicScore({ transcript: 'Why would nobody try this? Five insane secrets, watch this clutch!', words: [{ start: 0.2, end: 0.5, text: 'Why' }, { start: 0.5, end: 0.8, text: 'would' }, { start: 0.8, end: 1.2, text: 'nobody' }, { start: 1.2, end: 1.6, text: 'try' }, { start: 1.6, end: 2, text: 'this?' }], duration: 4, hook: 'WAIT FOR IT', layout: 'stack', captionStyle: 'hormozi' });
  const poor = heuristicScore({ transcript: '', duration: 90, layout: 'fit', captionStyle: 'plain' });
  assert.ok(good.overall > poor.overall + 20, `${good.overall} vs ${poor.overall}`);
  assert.equal(poor.tips.length, 2);
});

test('the score label and colour tone follow the number', () => {
  assert.equal(label(92).tone, 'high');
  assert.equal(label(80).tone, 'high');
  assert.equal(label(79).tone, 'good');
  assert.equal(label(60).tone, 'good');
  assert.equal(label(45).tone, 'mid');
  assert.equal(label(10).tone, 'low');
  assert.match(label(88).text, /viral potential/i);
});

test('scoreReel uses the plain score when the AI fails, and blends and humanizes when it answers', async () => {
  const args = { topic: 'cs2', transcript: 'Why? Clutch!', duration: 20, hook: 'CLUTCH', layout: 'stack' };
  const base = heuristicScore(args);
  const off = await scoreReel(args, { ask: boom });
  assert.equal(off.ai, false);
  assert.equal(off.overall, base.overall);
  const on = await scoreReel(args, { ask: says({ hook: 35, retention: 35, share: 30, tips: ['Buckle up and cut the intro.', 'Add a question — end with it.'] }) });
  assert.equal(on.ai, true);
  assert.ok(on.overall >= base.overall && on.overall <= 100);
  assert.ok(on.hook <= 35 && on.retention <= 35 && on.share <= 30);
  assert.equal(on.tips.length, 2);
  assert.ok(!on.tips.join(' ').includes('—') && !/buckle up/i.test(on.tips.join(' ')));
  const wild = await scoreReel(args, { ask: says({ hook: 999, retention: -5, share: 'x', tips: 'no' }) });
  assert.ok(wild.hook <= 35 && wild.retention >= 0 && wild.share === base.share);
  assert.deepEqual(wild.tips, base.tips);
});

// ---- the caption ----
test('optimizeCaption puts the hook above the fold, humanizes it, and falls back to the current caption', async () => {
  const ai = says({ caption: 'Nobody expected this clutch — not even chat. Buckle up for the replay.\nHe was 1v3 and still won. Would you have tried it?' });
  const out = await optimizeCaption({ caption: 'old' }, { ask: ai });
  assert.equal(out.ai, true);
  const [first] = out.caption.split('\n');
  assert.ok(first.length <= 120);
  assert.ok(!out.caption.includes('—') && !/buckle up/i.test(out.caption));
  const off = await optimizeCaption({ caption: 'A game-changer clip\nWhat do you think?' }, { ask: boom });
  assert.equal(off.ai, false);
  assert.equal(off.caption, 'A big deal clip\nWhat do you think?');
  assert.equal((await optimizeCaption({}, { ask: says({ caption: '' }) })).ai, false);
});

// ---- the engagement kit ----
test('engagementKit gives a pinned comment, a clean keyword and a DM reply', async () => {
  const out = await engagementKit({ topic: 'GTA heist', hook: 'HEIST' }, { ask: says({ pinned_comment: 'Which mission took you the longest? Drop your time below.', dm_keyword: 'heist!!', lead_magnet: 'the full strategy guide', dm_reply: 'Hey! Here is the guide. Which part did you like best?' }) });
  assert.equal(out.ai, true);
  assert.equal(out.dm_keyword, 'HEIST');
  assert.equal(out.dm_trigger_line, 'Comment "HEIST" and I will send you the full strategy guide.');
  assert.match(out.pinned_comment, /longest/);
});

test('engagementKit builds a plain template when the AI fails or answers badly, using the game when known', async () => {
  const off = await engagementKit({ topic: 'Valorant ace', hook: 'ACE', game: detectGame('valorant') }, { ask: boom });
  assert.equal(off.ai, false);
  assert.match(off.dm_keyword, /^[A-Z0-9]{3,12}$/);
  assert.ok(off.pinned_comment.length > 10 && off.dm_reply.length > 10);
  assert.match(off.dm_trigger_line, /Comment "[A-Z0-9]+"/);
  assert.match(off.pinned_comment, /1vX clutch/);
  const bad = await engagementKit({}, { ask: says({ pinned_comment: 'x', dm_keyword: '!', dm_reply: '' }) });
  assert.equal(bad.ai, false);
  assert.equal(bad.dm_keyword, 'CLIP');
});
