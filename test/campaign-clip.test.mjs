// B3 (clip length), B4 (required on-screen line) and B5 (end card) of a campaign's rules.
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {
  cleanRules, emptyRules, groundRules, saveRules, loadRules, deleteRules, hasKeyword, enforceCampaignRules, rulesPromptBlock, ingestPrompt,
  checkEndCardUpload, saveEndCard, removeEndCard, saveEndCardSettings, endCardPath,
} from '../src/campaignrules.mjs';
import { clipWindow, generateCampaignHookAndCopy, campaignLook, campaignPrompt, detectCreator, CLIP_MARGIN } from '../src/campaign.mjs';
import { campaignClipPlan } from '../src/pipeline.mjs';
import { shiftWords } from '../src/reel.mjs';
import { renderArgs, endCardParts, endCardWindow } from '../src/layouts.mjs';
import { cleanLook, defaultLook } from '../src/look.mjs';
import { cfg } from '../src/config.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'clip-spec-'));
const LUCIA = { handle: 'camp_lucia', campaign: 'Lucia',
  clipSpec: { minSec: 8, maxSec: 20 },
  requiredOverlay: { about: 'making AI characters or making money with them', keywords: ['ai', 'make', 'money'], examples: ['you can make your own AI Lucia in seconds', 'GTA 6 Lucia vs AI Lucia'] } };

// ---------- schema ----------
test('schema: the new fields have the same defaults in cleanRules and emptyRules', () => {
  const e = cleanRules({}, 'x');
  assert.deepEqual(e.clipSpec, { minSec: null, maxSec: null });
  assert.deepEqual(e.requiredOverlay, { about: '', keywords: [], examples: [] });
  assert.deepEqual(e.endCard, { file: '', seconds: 3, blend: 'screen' });
  assert.deepEqual(e, emptyRules('x'));
});

test('schema: clipSpec, requiredOverlay and endCard are cleaned; a bad value becomes a default', () => {
  const r = cleanRules({ clipSpec: { minSec: '8', maxSec: 20 }, requiredOverlay: { about: ' AI  characters ', keywords: ['AI', 'Make', 'two words', '<b>', 'ai'], examples: ['a', 'a', ''] },
    endCard: { file: '../../etc/passwd', seconds: 99, blend: 'multiply' } }, 'x');
  assert.deepEqual(r.clipSpec, { minSec: 8, maxSec: 20 });
  assert.equal(r.requiredOverlay.about, 'AI characters');
  assert.deepEqual(r.requiredOverlay.keywords, ['ai', 'make']); // lower case, one word each, no duplicates
  assert.deepEqual(r.requiredOverlay.examples, ['a']);
  assert.equal(r.endCard.file, ''); // never from input
  assert.equal(r.endCard.seconds, 3); // 99 is out of 1-10
  assert.equal(r.endCard.blend, 'screen');
  assert.equal(cleanRules({ endCard: { seconds: 10, blend: 'lighten' } }, 'x').endCard.seconds, 10);
  assert.equal(cleanRules({ clipSpec: { minSec: 30, maxSec: 10 } }, 'x').clipSpec.minSec, null); // min above max is dropped
});

test('schema: an older set with minClipSeconds and maxClipSeconds still gives the clip spec, and the two stay in step', () => {
  const r = cleanRules({ minClipSeconds: 8, maxClipSeconds: 20 }, 'x');
  assert.deepEqual(r.clipSpec, { minSec: 8, maxSec: 20 });
  const edited = cleanRules({ clipSpec: { minSec: 5, maxSec: 15 }, minClipSeconds: 8, maxClipSeconds: 20 }, 'x');
  assert.deepEqual([edited.minClipSeconds, edited.maxClipSeconds], [5, 15]); // clipSpec wins
});

test('grounding: the spec numbers, keywords and examples must be in the text; no keyword left means no required line', () => {
  const text = 'Video only, 8 to 20 seconds. On-screen text about making AI characters, for example "you can make your own AI Lucia in seconds".';
  const g = groundRules(cleanRules(LUCIA, 'camp_lucia'), text);
  assert.deepEqual(g.rules.clipSpec, { minSec: 8, maxSec: 20 });
  assert.deepEqual(g.rules.requiredOverlay.keywords, ['ai', 'make']); // "money" is not in this text
  assert.deepEqual(g.rules.requiredOverlay.examples, ['you can make your own AI Lucia in seconds']); // the second example is not
  assert.ok(g.dropped.some((d) => /money/.test(d)));
  const none = groundRules(cleanRules(LUCIA, 'camp_lucia'), 'Post clips of Lucia. Length 12 to 40 seconds.');
  assert.deepEqual(none.rules.requiredOverlay, { about: '', keywords: [], examples: [] });
  assert.deepEqual(none.rules.clipSpec, { minSec: null, maxSec: null });
});

test('the AI prompt asks for clipSpec and requiredOverlay; the rules block carries the line to the writer as data', () => {
  const p = ingestPrompt('some rules text', 'x');
  assert.match(p, /"clipSpec"/);
  assert.match(p, /"requiredOverlay"/);
  const block = rulesPromptBlock(cleanRules(LUCIA, 'camp_lucia'));
  assert.match(block, /requiredOnScreenLine/);
  assert.match(block, /AI Lucia in seconds/);
});

test('storage: endCard.file comes from the folder, a sync write keeps the owner\'s seconds and blend, delete removes the card', () => {
  const dir = tmp();
  saveRules({ ...LUCIA }, dir);
  assert.equal(loadRules('camp_lucia', dir).endCard.file, '');
  const up = path.join(dir, 'in.png');
  fs.writeFileSync(up, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)]));
  const r = saveEndCard({ file: up, name: 'card.png', handle: 'camp_lucia' }, dir);
  assert.equal(r.endCard.file, 'camp_lucia.endcard.png');
  assert.ok(fs.existsSync(endCardPath(r, dir)));
  saveEndCardSettings('camp_lucia', { seconds: 4, blend: 'add' }, dir);
  saveRules({ ...LUCIA, autoRead: true }, dir); // what the Distro sync writes: no end card settings of its own
  const kept = loadRules('camp_lucia', dir);
  assert.deepEqual([kept.endCard.seconds, kept.endCard.blend, kept.endCard.file], [4, 'add', 'camp_lucia.endcard.png']);
  assert.ok(!fs.readFileSync(path.join(dir, 'camp_lucia.json'), 'utf8').includes('endcard.png')); // the file name is not stored in the JSON
  assert.equal(removeEndCard('camp_lucia', dir).endCard.file, '');
  saveEndCard({ file: up, name: 'card.png', handle: 'camp_lucia' }, dir);
  deleteRules('camp_lucia', dir);
  assert.deepEqual(fs.readdirSync(dir).filter((n) => !n.endsWith('.png') || n === 'in.png'), ['in.png']);
});

// ---------- upload validation ----------
test('upload: only mp4, mov and png of at most 50 MB with the right first bytes, and only for a saved set', () => {
  const dir = tmp();
  saveRules({ ...LUCIA }, dir);
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20)]);
  const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(20)]);
  const put = (name, buf) => { const f = path.join(dir, name); fs.writeFileSync(f, buf); return f; };
  const ok = (name, buf, as = name) => checkEndCardUpload({ file: put('u-' + name, buf), name: as, handle: 'camp_lucia' }, dir);
  assert.equal(ok('a.png', png).ext, 'png');
  assert.equal(ok('a.mp4', mp4).ext, 'mp4');
  assert.equal(ok('a.mov', mp4).ext, 'mov');
  assert.throws(() => ok('a.gif', png), /mp4, mov or png/);
  assert.throws(() => ok('a.exe', mp4), /mp4, mov or png/);
  assert.throws(() => ok('b.png', mp4), /not a real png/); // named png, bytes of an mp4
  assert.throws(() => ok('b.mp4', png), /not a real mp4/);
  assert.throws(() => ok('b2.mp4', Buffer.alloc(40, 0x41)), /not a real mp4/);
  assert.throws(() => ok('tiny.png', Buffer.alloc(3)), /not a video or an image/);
  assert.throws(() => checkEndCardUpload({ file: put('x.mp4', mp4), name: 'x.mp4', handle: 'nobody' }, dir), /Save the rules first/);
  assert.throws(() => checkEndCardUpload({ file: put('x.mp4', mp4), name: 'x.mp4', handle: '../x' }, dir), /Streamer handle/);
  // 50 MB: a sparse file is enough
  const big = path.join(dir, 'big.mp4');
  const fd = fs.openSync(big, 'w'); fs.writeSync(fd, mp4, 0, mp4.length, 0); fs.ftruncateSync(fd, 50e6 + 1); fs.closeSync(fd);
  assert.throws(() => checkEndCardUpload({ file: big, name: 'big.mp4', handle: 'camp_lucia' }, dir), /too large/);
  fs.ftruncateSync(fs.openSync(big, 'r+'), 50e6);
  assert.equal(checkEndCardUpload({ file: big, name: 'big.mp4', handle: 'camp_lucia' }, dir).ext, 'mp4');
  // a refused file writes nothing into the rules folder
  assert.equal(loadRules('camp_lucia', dir).endCard.file, '');
});

// ---------- B3: the clip window ----------
const spec = { minSec: 8, maxSec: 20 };
const L = 20 - CLIP_MARGIN;
test('window: a clip inside the spec is kept whole, a longer one is cut to a window a little under the maximum', () => {
  assert.deepEqual(clipWindow({ duration: 15, spec, moment: 7 }), { start: 0, end: 15, trimmed: false, short: false });
  const w = clipWindow({ duration: 45, spec, moment: 30 });
  assert.equal(w.trimmed, true);
  assert.ok(w.end - w.start <= 20 && w.end - w.start >= L - 0.02, String(w.end - w.start));
  assert.ok(w.start <= 30 && w.end >= 30); // the spike is inside
  assert.deepEqual(clipWindow({ duration: 45, spec: null }), { start: 0, end: 45, trimmed: false, short: false });
});

test('window: the spike sits 40% in; with no moment the middle is kept; the window stays inside the footage', () => {
  const live = clipWindow({ duration: 45, spec, moment: 30 });
  assert.ok(Math.abs(live.start - (30 - L * 0.4)) < 0.02);
  const mid = clipWindow({ duration: 60, spec, moment: null });
  assert.ok(Math.abs((mid.start + mid.end) / 2 - 30) < 0.02);
  const early = clipWindow({ duration: 45, spec, moment: 1 });
  assert.equal(early.start, 0);
  const late = clipWindow({ duration: 45, spec, moment: 44.5 });
  assert.ok(late.end <= 45 && late.end - late.start <= 20);
  assert.ok(late.start <= 44.5 && late.end >= 44.5);
});

test('window: shorter than the minimum is kept whole and flagged; only a maximum or only a minimum works', () => {
  assert.deepEqual(clipWindow({ duration: 5, spec, moment: 2 }), { start: 0, end: 5, trimmed: false, short: true });
  assert.equal(clipWindow({ duration: 30, spec: { minSec: 8, maxSec: null }, moment: 5 }).trimmed, false);
  assert.equal(clipWindow({ duration: 30, spec: { minSec: null, maxSec: 10 }, moment: 5 }).trimmed, true);
  assert.equal(clipWindow({ duration: 30, spec: { minSec: null, maxSec: 10 }, moment: 5 }).short, false);
});

test('window: the cut moves off the inside of a word and the window never grows past the limit or loses the moment', () => {
  // a word runs across the raw start (9.6 .. 11.2) and another across the raw end
  const words = [{ text: 'a', start: 9.6, end: 11.2 }, { text: 'b', start: 29.0, end: 30.1 }, { text: 'c', start: 20, end: 20.4 }];
  const w = clipWindow({ duration: 45, spec, moment: 18, words });
  for (const x of words) assert.ok(!(x.start < w.start && x.end > w.start) && !(x.start < w.end && x.end > w.end), `cut inside ${x.text}: ${w.start}-${w.end}`);
  assert.ok(w.end - w.start <= 20);
  assert.ok(w.start <= 18 && w.end >= 18);
  // a word across the start moves the start out to its front
  const cross = clipWindow({ duration: 45, spec, moment: 18, words: [{ text: 'x', start: 9.0, end: 11.0 }] });
  const rawStart = clipWindow({ duration: 45, spec, moment: 18 }).start;
  assert.ok(rawStart > 9.0 && rawStart < 11.0, String(rawStart)); // the case is real
  assert.ok(cross.start <= 9.0 && cross.start >= 8.9);
  // a word across the end is left out whole: the end moves in to before it
  const endWord = [{ text: 'y', start: rawStart + L - 0.5, end: rawStart + L + 0.6 }];
  const cut = clipWindow({ duration: 45, spec, moment: 18, words: endWord });
  assert.ok(cut.end <= endWord[0].start, String(cut.end));
  // a word that would drag the end in past the moment is ignored (the moment wins)
  const tight = clipWindow({ duration: 45, spec, moment: 18, words: [{ text: 'z', start: 17.8, end: 40 }] });
  assert.ok(tight.end >= 18);
});

test('window: the captions and word times are rebased into the window', () => {
  const words = [{ text: 'before', start: 3, end: 3.5 }, { text: 'in', start: 12.0, end: 12.4 }, { text: 'edge', start: 29.9, end: 30.6 }, { text: 'after', start: 40, end: 40.5 }];
  const w = clipWindow({ duration: 45, spec, moment: 20, words });
  const shown = shiftWords(words, w.start, +(w.end - w.start).toFixed(3));
  assert.deepEqual(shown.map((x) => x.text), ['in', 'edge']);
  assert.ok(Math.abs(shown[0].start - (12.0 - w.start)) < 1e-9);
  assert.ok(shown.every((x) => x.start >= 0 && x.end <= w.end - w.start + 1e-9));
});

test('campaignLook carries the window as the look start and end', () => {
  const w = clipWindow({ duration: 45, spec, moment: 30 });
  const look = campaignLook('Lucia: make your own AI', null, 45, defaultLook(cfg), '', w);
  assert.equal(look.start, w.start);
  assert.equal(look.end, w.end);
  const whole = campaignLook('Lucia: make your own AI', null, 45, defaultLook(cfg), '');
  assert.equal(whole.start, 0);
  assert.equal(whole.end, null);
});

test('plan: the rules give the window and the end card file; no rules or no spec cut nothing', () => {
  const dir = tmp();
  const none = campaignClipPlan(null, { duration: 40, moment: 10, words: [] });
  assert.equal(none.win.trimmed, false);
  assert.equal(none.endCard, null);
  const rules = cleanRules(LUCIA, 'camp_lucia');
  const plan = campaignClipPlan(rules, { duration: 40, moment: 10, words: [] });
  assert.equal(plan.win.trimmed, true);
  assert.equal(plan.endCard, null); // no card uploaded
  assert.ok(dir);
});

// ---------- B4: the required line ----------
test('keyword: whole words, any case ("ai" is not in "said")', () => {
  assert.equal(hasKeyword('You can make your own AI Lucia', ['ai']), true);
  assert.equal(hasKeyword('She said no', ['ai']), false);
  assert.equal(hasKeyword('Lucia, make it!', ['make']), true);
  assert.equal(hasKeyword('makeup', ['make']), false);
  assert.equal(hasKeyword('anything', []), false);
});

const rulesLucia = () => cleanRules({ ...LUCIA, creatorName: 'Lucia' }, 'camp_lucia');
const reply = (hook) => JSON.stringify({ overlay_hook: hook, archetype: 'B', youtube_title: 'Lucia clip #shorts', youtube_description: 'A clip.', instagram_caption: 'Lucia\n\nQ?', tiktok_caption: 'Lucia #fyp', hashtags: '#gta6' });
const counting = (...hooks) => { const f = async () => reply(hooks[Math.min(f.n++, hooks.length - 1)]); f.n = 0; return f; };

test('required line: a hook with a keyword passes first time with one AI call', async () => {
  const ask = counting('Lucia: you can make your own AI Lucia in seconds');
  const c = await generateCampaignHookAndCopy({ channel: 'lucia', topic: 'GTA 6', transcript: 'hi', ask, rules: rulesLucia() });
  assert.equal(ask.n, 1);
  assert.equal(c.requiredLinePassedFirst, true);
  assert.equal(c.requiredLine, 'ok');
  assert.match(c.overlay_hook, /AI/);
});

test('required line: no keyword the first time asks once more; the second reply is used when it passes', async () => {
  const ask = counting('Lucia reacts to the brand new trailer footage', 'Lucia: you can make your own AI Lucia in seconds');
  const c = await generateCampaignHookAndCopy({ channel: 'lucia', topic: 'GTA 6', transcript: 'hi', ask, rules: rulesLucia() });
  assert.equal(ask.n, 2);
  assert.equal(c.requiredLinePassedFirst, false);
  assert.equal(c.requiredLine, 'ok');
  assert.ok(hasKeyword(c.overlay_hook, ['ai', 'make', 'money']));
});

test('required line: still no keyword after the retry uses the first example, trimmed to the hook limit', async () => {
  const ask = counting('Lucia reacts to the brand new trailer footage');
  const c = await generateCampaignHookAndCopy({ channel: 'lucia', topic: 'GTA 6', transcript: 'hi', ask, rules: rulesLucia() });
  assert.equal(ask.n, 2); // asked once more, no more
  assert.equal(c.requiredLinePassedFirst, false);
  assert.equal(c.requiredLine, 'example');
  assert.equal(c.overlay_hook, 'you can make your own AI Lucia in seconds');
  const long = cleanRules({ ...LUCIA, requiredOverlay: { ...LUCIA.requiredOverlay, examples: ['you can make your own AI version of Lucia in just a few seconds with this free tool'] } }, 'camp_lucia');
  const c2 = await generateCampaignHookAndCopy({ channel: 'lucia', topic: 'x', transcript: 'hi', ask: counting('nothing here'), rules: long });
  assert.ok(c2.overlay_hook.length <= 65 && hasKeyword(c2.overlay_hook, ['ai', 'make', 'money']), c2.overlay_hook);
});

test('required line: an example that loses its keyword (banned word, trimming) is skipped, and the overlay is never empty', () => {
  const rules = cleanRules({ ...LUCIA, bannedWords: ['ai'], requiredOverlay: { ...LUCIA.requiredOverlay, keywords: ['ai'], examples: ['make AI Lucia', 'GTA 6 Lucia vs AI Lucia'] } }, 'camp_lucia');
  const out = enforceCampaignRules({ overlay_hook: 'Lucia is back', youtube_title: 't', instagram_caption: 'c', tiktok_caption: 'c', hashtags: '' }, rules);
  assert.equal(out.requiredLine, 'missing'); // every example loses "ai" to the banned word
  assert.equal(out.overlay_hook, 'Lucia is back');
  const empty = enforceCampaignRules({ overlay_hook: 'AI', youtube_title: 't', instagram_caption: 'c', tiktok_caption: 'c', hashtags: '' }, rules);
  assert.ok(empty.overlay_hook.trim().length > 0);
  const noEx = cleanRules({ ...LUCIA, requiredOverlay: { about: 'x', keywords: ['money'], examples: [] } }, 'camp_lucia');
  const kept = enforceCampaignRules({ overlay_hook: 'Lucia wins', youtube_title: 't', instagram_caption: 'c', tiktok_caption: 'c', hashtags: '' }, noEx);
  assert.equal(kept.overlay_hook, 'Lucia wins');
  assert.equal(kept.requiredLine, 'missing');
});

test('required line: when the AI is down the example still fills the overlay, and the record says it did not pass first time', async () => {
  const c = await generateCampaignHookAndCopy({ channel: 'lucia', topic: 'GTA 6', transcript: 'hi', ask: async () => { throw new Error('down'); }, rules: rulesLucia() });
  assert.equal(c.requiredLine, 'example');
  assert.equal(c.requiredLinePassedFirst, false);
  assert.ok(c.overlay_hook.trim());
});

test('required line: a set without one changes nothing and asks once', async () => {
  const ask = counting('Kai Cenat found the secret Diddy tape in GTA 6');
  const c = await generateCampaignHookAndCopy({ channel: 'kaicenat', topic: 'GTA 6', transcript: 'x', ask, rules: cleanRules({ handle: 'kaicenat' }, 'kaicenat') });
  assert.equal(ask.n, 1);
  assert.equal(c.requiredLine, undefined);
  assert.equal(c.requiredLinePassedFirst, undefined);
});

test('the campaign prompt adds the required-line rule only when the set has one', () => {
  const creator = detectCreator('lucia');
  assert.match(campaignPrompt({ creator, topic: 't', transcript: '', chat: '', rules: rulesLucia() }), /REQUIRED ON-SCREEN LINE/);
  assert.doesNotMatch(campaignPrompt({ creator, topic: 't', transcript: '', chat: '', rules: null }), /REQUIRED ON-SCREEN LINE/);
});

// ---------- B5: the end card in the filter graph ----------
const lookFit = cleanLook({ layout: 'fit' }, defaultLook(cfg), 30);
const base = { source: '/x/s.mp4', out: 'o.mp4', look: lookFit, srcW: 1080, srcH: 1920, W: 1080, H: 1920, fps: 30, hasAudio: true, duration: 20, hardware: false };
const filterOf = (o) => o.args[o.args.indexOf('-filter_complex') + 1];

test('end card: each blend gives its own filter, in the last seconds only, in the gbrp colour space', () => {
  for (const [blend, name] of [['screen', 'screen'], ['add', 'addition'], ['lighten', 'lighten']]) {
    const f = filterOf(renderArgs({ ...base, endCard: { file: '/c/card.mp4', seconds: 3, blend } }));
    assert.match(f, new RegExp(`\\[vb\\]\\[ec\\]blend=all_mode=${name}:enable='gte\\(t,17\\)',format=yuv420p\\[v\\]`), blend);
    assert.match(f, /\[vs\]format=gbrp\[vb\]/);
    assert.match(f, /tpad=start_duration=17:color=black,format=gbrp\[ec\]/);
    assert.match(f, /trim=duration=3,setpts=PTS-STARTPTS/);
    assert.match(f, /subtitles=caps\.ass\[vs\]/);
  }
  const n = filterOf(renderArgs({ ...base, endCard: { file: '/c/card.mp4', seconds: 3, blend: 'normal' } }));
  assert.match(n, /setpts=PTS\+17\/TB,format=yuva420p\[ec\];\[vs\]\[ec\]overlay=0:0:enable='gte\(t,17\)'/);
  assert.doesNotMatch(n, /blend=/);
  const bad = filterOf(renderArgs({ ...base, endCard: { file: '/c/card.mp4', seconds: 3, blend: 'multiply' } }));
  assert.match(bad, /all_mode=screen/); // an unknown blend is Screen
});

test('end card: the file is an input after the masks, looped and cut to its seconds; the path is never in the filter text', () => {
  const r = renderArgs({ ...base, endCard: { file: '/c/card.mp4', seconds: 3, blend: 'screen' } });
  const i = r.args.indexOf('/c/card.mp4');
  assert.deepEqual(r.args.slice(i - 5, i + 1), ['-stream_loop', '-1', '-t', '3', '-i', '/c/card.mp4']);
  assert.ok(!filterOf(r).includes('/c/card.mp4'));
  const img = renderArgs({ ...base, endCard: { file: '/c/card.png', seconds: 2, blend: 'screen' } });
  const j = img.args.indexOf('/c/card.png');
  assert.deepEqual(img.args.slice(j - 7, j), ['-loop', '1', '-framerate', '30', '-t', '2', '-i']);
  // with a webcam layout the masks come first: the card is the input right after them
  const stack = cleanLook({ layout: 'stack', cam: { x: 0, y: 0, w: 400, h: 300 } }, defaultLook(cfg), 30);
  const s = renderArgs({ ...base, look: stack, srcW: 1920, srcH: 1080, endCard: { file: '/c/card.mp4', seconds: 3, blend: 'screen' } });
  const idx = 1 + s.masks.length;
  assert.match(filterOf(s), new RegExp(`\\[${idx}:v\\]scale=1080:1920`));
  const ins = s.args.reduce((n, a, k) => (a === '-i' ? [...n, s.args[k + 1]] : n), []);
  assert.equal(ins[idx], '/c/card.mp4');
});

test('end card: with and without loudnorm, on the hardware and the software encode, and the card\'s sound is never mapped', () => {
  for (const normalize of [false, true]) for (const hardware of [true, false]) {
    const r = renderArgs({ ...base, normalize, hardware, endCard: { file: '/c/card.mp4', seconds: 3, blend: 'screen' } });
    const f = filterOf(r);
    assert.equal(/loudnorm/.test(f), normalize);
    assert.ok(r.args.includes(hardware ? 'h264_videotoolbox' : 'libx264'));
    assert.deepEqual(r.args.filter((a, k) => r.args[k - 1] === '-map'), ['[v]', normalize ? '[aout]' : '0:a?']);
    assert.ok(!/\[1:a\]|\[2:a\]/.test(f));
    assert.ok(r.args.includes('-a53cc') === hardware);
  }
});

test('end card: without a card the filter is exactly what it was; the card clamps to the reel length (shortened reels use their own length)', () => {
  const plain = filterOf(renderArgs(base));
  assert.match(plain, /subtitles=caps\.ass\[v\]$|subtitles=caps\.ass\[v\];/);
  assert.equal(filterOf(renderArgs({ ...base, endCard: null })), plain);
  assert.equal(filterOf(renderArgs({ ...base, endCard: { file: '', seconds: 3, blend: 'screen' } })), plain);
  assert.deepEqual(endCardWindow(20, 3), { seconds: 3, from: 17 });
  assert.deepEqual(endCardWindow(2, 5), { seconds: 2, from: 0 });
  const keep = [[0, 6], [8, 14]]; // 12 s after the pauses are cut
  const f = filterOf(renderArgs({ ...base, keep, endCard: { file: '/c/card.mp4', seconds: 3, blend: 'screen' } }));
  assert.match(f, /enable='gte\(t,9\)'/);
  assert.match(endCardParts({ input: 1, W: 1080, H: 1920, r: 30, duration: 20, seconds: 3, blend: 'screen' }).join(';'), /\[1:v\]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920/);
});
