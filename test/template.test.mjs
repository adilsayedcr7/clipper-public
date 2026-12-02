// Templates: the look fields, the layout, the header shapes, the subtitle events, readable captions, and real renders.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { cfg } from '../src/config.mjs';
import { cleanLook, defaultLook, TEMPLATES } from '../src/look.mjs';
import { layoutOf, templateFrame, TEMPLATE_BG } from '../ui/geometry.mjs';
import { templatePrims, textWidth, wrapPx, handleOf, templateCaption, TEMPLATE_LIST, SAMPLE_HEADLINE, EM } from '../ui/templatestyle.mjs';
import { templateEvents, captionOverride, rectPath, circlePath } from '../src/templates.mjs';
import { buildAss } from '../src/captions.mjs';
import { renderLook } from '../src/reel.mjs';

const ids = TEMPLATES.filter((t) => t !== 'none');
const base = (extra = {}) => cleanLook({ layout: 'fit', ...extra }, defaultLook(cfg), 60);
const tpl = (t, extra = {}) => base({ template: t, templateText: SAMPLE_HEADLINE[t], displayName: 'Alex Rivera', handle: '@alexrivera', verified: true, ...extra });

// ---- the look ----
test('cleanLook checks the template fields and keeps the old banner field working', () => {
  const l = cleanLook({ template: 'x_dark', templateText: 'Hello {a} \u{1F600} \\b world', displayName: 'Alex', handle: '@alex', verified: false, hook: { template: 'pill', text: 'OLD' } }, defaultLook(cfg), 30);
  assert.deepEqual([l.template, l.templateText, l.displayName, l.handle, l.verified], ['x_dark', 'Hello a b world', 'Alex', '@alex', false]);
  assert.equal(l.hook.template, 'pill'); // the older banner is untouched
  assert.equal(cleanLook({ template: 'evil' }, defaultLook(cfg), 30).template, 'none');
  assert.equal(cleanLook({ templateText: 'x'.repeat(300), displayName: 'y'.repeat(99) }, defaultLook(cfg), 30).templateText.length, 100);
  assert.equal(cleanLook({ displayName: 'y'.repeat(99) }, defaultLook(cfg), 30).displayName.length, 30);
  assert.equal(cleanLook({ verified: 'yes' }, defaultLook(cfg), 30).verified, true); // not a boolean: the saved value stays
  assert.deepEqual(TEMPLATES, ['none', 'x_light', 'x_dark', 'tiktok_hook', 'breaking_news', 'podcast_show', 'quote', 'linkedin']);
});

test('a look saved before templates existed opens with no template, and keeps what it had', () => {
  const old = { layout: 'stack', cam: null, guestCam: null, zoom: 1, cropX: 0.5, stackFill: 0.75, canvas: { mode: null, color: '#000000', padding: 0, radius: 0 }, captionStyle: 'hormozi', captionPos: 'auto', captionSize: 'M', start: 2, end: null, hook: { template: 'news', text: 'BIG', handle: '' }, audio: { volume: 1, riser: false, riserDur: 5, riserPeak: 0.85 } };
  const l = cleanLook({}, old, 30);
  assert.deepEqual([l.template, l.templateText, l.displayName, l.handle, l.verified], ['none', '', '', '', true]);
  assert.deepEqual([l.layout, l.captionStyle, l.start, l.hook.template, l.hook.text], ['stack', 'hormozi', 2, 'news', 'BIG']);
});

// ---- the layout ----
test('a template puts the picture in a centred 16:9 card with rounded corners on its own colour, captions underneath', () => {
  for (const t of ids) {
    const lay = layoutOf(tpl(t), 1920, 1080, 1080, 1920);
    assert.equal(lay.layout, 'template');
    assert.equal(lay.layers.length, 1);
    const L = lay.layers[0];
    assert.deepEqual([L.dst.w, L.dst.h, L.dst.x], [960, 540, 60]);
    assert.equal(L.radius, 24);
    assert.equal(L.border, 0);
    assert.deepEqual(lay.bg, { mode: 'color', color: TEMPLATE_BG[t] });
    assert.ok(lay.captionTop >= L.dst.y + L.dst.h + 50, 'captions under the card');
    assert.ok(L.dst.y > 400 && L.dst.y + L.dst.h < 1920 * 0.8);
  }
  assert.equal(TEMPLATE_BG.x_light, '#ffffff');
});

test('the card crops any source to 16:9 inside the source, and 4:5 still fits the card and captions', () => {
  for (const [w, h] of [[1920, 1080], [1280, 960], [3440, 1440], [1080, 1920], [640, 480], [2, 2]]) {
    const L = layoutOf(tpl('x_dark'), w, h, 1080, 1920).layers[0];
    assert.ok(L.src.x >= 0 && L.src.y >= 0 && L.src.x + L.src.w <= w && L.src.y + L.src.h <= h, `${w}x${h} ${JSON.stringify(L.src)}`);
    if (w > 100) assert.ok(Math.abs(L.src.w / L.src.h - 16 / 9) < 0.03, `${w}x${h}`);
  }
  const f = templateFrame(1080, 1350);
  assert.ok(f.card.y + f.card.h + 50 <= f.captionTop && f.captionTop < 1350 - 100);
});

test('16:9 output ignores templates, and no template changes nothing', () => {
  assert.notEqual(layoutOf(tpl('x_light'), 1920, 1080, 1920, 1080).layout, 'template');
  assert.equal(layoutOf(base(), 1920, 1080, 1080, 1920).layout, 'fit');
  assert.equal(layoutOf(base({ template: 'none' }), 1920, 1080, 1080, 1920).layout, 'fit');
});

// ---- the header shapes ----
test('every template draws inside the canvas, with a headline in the zone above the card', () => {
  for (const t of ids) for (const [W, H] of [[1080, 1920], [1080, 1350]]) {
    const tp = templatePrims(tpl(t), W, H);
    assert.ok(tp.prims.length >= 4, t);
    for (const p of tp.prims) {
      if (p.t === 'rect') assert.ok(p.x >= 0 && p.y >= 0 && p.x + p.w <= W && p.y + p.h <= tp.frame.card.y, `${t} rect`);
      if (p.t === 'circle') assert.ok(p.cx - p.r >= 0 && p.cx + p.r <= W && p.cy + p.r <= tp.frame.card.y, `${t} circle`);
      if (p.t === 'text') { assert.ok(p.x >= 0 && p.x + textWidth(p.text, p.size, p.bold) <= W + 1, `${t} text "${p.text}" ${p.x}+${textWidth(p.text, p.size, p.bold)}`); assert.ok(p.cy > tp.frame.headerTop - 4 && p.cy < tp.frame.card.y, `${t} text y`); }
    }
  }
});

test('the X header has the avatar, the name, a blue verified badge only when asked, the handle and the wrapped post', () => {
  const on = templatePrims(tpl('x_light'), 1080, 1920).prims, off = templatePrims(tpl('x_light', { verified: false }), 1080, 1920).prims;
  assert.equal(on.filter((p) => p.t === 'circle').length, 2); // avatar and badge
  assert.equal(off.filter((p) => p.t === 'circle').length, 1);
  assert.ok(on.some((p) => p.t === 'circle' && p.fill === '#1d9bf0') && on.some((p) => p.t === 'poly'));
  const texts = on.filter((p) => p.t === 'text').map((p) => p.text);
  assert.ok(texts.includes('Alex Rivera') && texts.includes('@alexrivera') && texts.includes('A'));
  assert.equal(texts.filter((x) => x !== 'Alex Rivera' && x !== '@alexrivera' && x !== 'A').join(' '), SAMPLE_HEADLINE.x_light);
  assert.ok(on.some((p) => p.t === 'circle' && p.fill === '#cbd5e1')); // the light avatar
  assert.ok(templatePrims(tpl('x_dark'), 1080, 1920).prims.some((p) => p.t === 'circle' && p.fill === '#334155'));
});

test('TikTok shows the red WAIT FOR IT pill, the headline and the handle; the news header has its bar, LIVE tag and sub-headline', () => {
  const tk = templatePrims(tpl('tiktok_hook'), 1080, 1920).prims;
  assert.ok(tk.some((p) => p.t === 'rect' && p.fill === '#ef4444'));
  assert.ok(tk.some((p) => p.t === 'text' && p.text === 'WAIT FOR IT'));
  assert.ok(tk.some((p) => p.t === 'text' && p.text === '@alexrivera' && p.fill === '#a1a1aa'));
  const nw = templatePrims(tpl('breaking_news'), 1080, 1920).prims;
  assert.ok(nw.some((p) => p.t === 'rect' && p.fill === '#dc2626' && p.w === 1080 - 2 * 64)); // inset to the margins, like the reference
  assert.ok(nw.some((p) => p.t === 'rect' && p.fill === '#111a2b' && p.w === 1080 - 2 * 64)); // the dark headline panel
  for (const s of ['BREAKING NEWS', 'LIVE', 'SPECIAL COVERAGE • DEVELOPING STORY']) assert.ok(nw.some((p) => p.t === 'text' && p.text === s), s);
  assert.ok(nw.some((p) => p.t === 'rect' && p.w < 20 && p.fill === '#dc2626')); // the accent bar by the headline
  const headline = nw.filter((p) => p.t === 'text' && p.fill === '#ffffff' && p.size > 50).map((p) => p.text).join(' ');
  assert.equal(headline, SAMPLE_HEADLINE.breaking_news.toUpperCase());
});

test('no headline means no headline lines, and a long headline is cut with an ellipsis instead of running into the card', () => {
  const none = templatePrims(tpl('tiktok_hook', { templateText: '' }), 1080, 1920).prims.filter((p) => p.t === 'text');
  assert.deepEqual(none.map((p) => p.text), ['WAIT FOR IT', '@alexrivera']);
  const long = templatePrims(tpl('x_light', { templateText: 'word '.repeat(19).trim() }), 1080, 1350);
  const lines = long.prims.filter((p) => p.t === 'text' && p.size > 40 && p.text !== 'A');
  assert.ok(lines.length >= 1 && lines.at(-1).cy < long.frame.card.y);
  const tight = wrapPx('one two three four five six seven eight nine ten', 200, 50, false, 2);
  assert.equal(tight.length, 2);
  assert.ok(tight[1].endsWith('…'));
  assert.deepEqual(wrapPx('', 500, 40, false, 3), []);
  assert.equal(templatePrims(base(), 1080, 1920), null);
});

test('text widths grow with length and size, bold is wider, and the handle always starts with one @', () => {
  assert.ok(textWidth('abcd', 40) > textWidth('abc', 40) && textWidth('abc', 80) > textWidth('abc', 40) && textWidth('Hello', 40, true) > textWidth('Hello', 40));
  assert.ok(Math.abs(textWidth('BREAKING', 46, true) - 192) < 25); // measured in a real render: about 192 px
  assert.equal(handleOf('@@Alex  Rivera', 'x'), '@AlexRivera');
  assert.equal(handleOf('', 'Alex Rivera!'), '@alexrivera');
  assert.equal(handleOf('', ''), '@creator');
  assert.ok(EM > 0.85 && EM < 0.95);
});

test('the chooser lists the four templates, each with an example headline', () => {
  assert.deepEqual(TEMPLATE_LIST.map((t) => t[0]), ids);
  for (const [id] of TEMPLATE_LIST) assert.ok(SAMPLE_HEADLINE[id].length > 20 && SAMPLE_HEADLINE[id].length <= 100);
});

// ---- the subtitle events ----
test('templateEvents draws the whole header for the whole reel, with safe text and the right colours', () => {
  for (const t of ids) {
    const ev = templateEvents(tpl(t), { W: 1080, H: 1920, duration: 12 }).split('\n');
    assert.ok(ev.length >= 4, t);
    assert.ok(ev.every((l) => /^Dialogue: [23],0:00:00\.00,0:00:12\.00,Cap,\{\\an[47]\\pos\(-?\d+,-?\d+\)/.test(l)), t);
    assert.ok(ev.some((l) => l.includes('\\p1') && /m \d+ \d+/.test(l)), t + ' has drawn shapes');
    assert.ok(ev.some((l) => l.startsWith('Dialogue: 3,')), t + ' has text');
  }
  const x = templateEvents(tpl('x_light'), { duration: 5 });
  assert.ok(x.includes('\\1c&HF09B1D&')); // #1d9bf0 in the subtitle format's blue-green-red order
  const evil = templateEvents(tpl('x_light', { displayName: 'a{\\fs999}b', templateText: 'x{\\p1}y' }), { duration: 5 });
  assert.ok(!/\\fs999|\{\\p1\}y/.test(evil));
  assert.equal(templateEvents(base(), { duration: 5 }), '');
});

test('shape paths start with a move, close up and have whole numbers', () => {
  for (const p of [rectPath(100, 50, 10), rectPath(100, 50, 0), rectPath(10, 10, 99), circlePath(20)]) { assert.match(p, /^m -?\d+ -?\d+ /); assert.ok(!/\./.test(p) && !/NaN/.test(p), p); }
  assert.equal(rectPath(100, 50, 0), 'm 0 0 l 100 0 l 100 50 l 0 50');
});

// ---- readable captions ----
test('a light template draws dark captions with a light outline and a blue highlight; dark templates keep white and yellow', () => {
  const light = captionOverride(tpl('x_light'));
  assert.deepEqual([light.ink, light.stroke, light.hl, light.plainBoxes], ['#0f1419', '#ffffff', '#1d9bf0', true]);
  const dark = captionOverride(tpl('x_dark'));
  assert.deepEqual([dark.ink, dark.hl, dark.plainBoxes], ['#ffffff', '#ffe600', false]);
  assert.deepEqual(captionOverride(base()), {});
  assert.equal(templateCaption('none'), null);
  const w = [{ start: 0, end: 0.5, text: 'hi' }, { start: 0.6, end: 1, text: 'there' }];
  const ass = buildAss(w, 1300, 1080, 1920, true, { preset: 'hormozi', ink: light.ink, stroke: light.stroke, hl: light.hl });
  assert.match(ass, /Style: Cap,Arial Black,\d+,&H0019140F,&H00FFFFFF,/); // near-black ink (#0f1419), white outline
  assert.ok(ass.includes('{\\1c&HF09B1D&}HI') || ass.includes('{\\1c&HF09B1D&}HI{'));
  assert.ok(ass.includes('{\\1c&H19140F&}')); // after a lit word the ink comes back, not white
  assert.match(buildAss(w, 1300, 1080, 1920, true, { preset: 'hormozi' }), /Style: Cap,Arial Black,\d+,&H00FFFFFF,&H00000000,/); // unchanged without a template
});

// ---- real renders ----
const FFPROBE = cfg.ffmpeg.replace(/ffmpeg$/, 'ffprobe');
const pixel = (file, x, y, t = 0.5) => execFileSync(cfg.ffmpeg, ['-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', `crop=1:1:${x}:${y},format=rgb24`, '-f', 'rawvideo', '-'], { maxBuffer: 1 << 26 }).subarray(0, 3);
for (const t of ids) {
  test(`${t} renders a 1080x1920 reel with its canvas colour, a header and the video in the card`, async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipper-tpl-'));
    const src = path.join(dir, 'src.mp4');
    execFileSync(cfg.ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x2080ff:s=1280x720:r=15:d=2', '-f', 'lavfi', '-i', 'sine=d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', src]);
    const look = tpl(t, { start: 0, end: null });
    await renderLook({ source: src, outDir: dir, look: { ...look, end: null }, words: [{ start: 0.1, end: 0.6, text: 'hello' }], src: { w: 1280, h: 720, fps: 15, duration: 2, hasAudio: true } });
    const out = path.join(dir, 'reel-9x16.mp4');
    const v = JSON.parse(execFileSync(FFPROBE, ['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=width,height', '-of', 'json', out]).toString()).streams[0];
    assert.deepEqual([v.width, v.height], [1080, 1920]);
    const bg = TEMPLATE_BG[t], want = [1, 3, 5].map((i) => parseInt(bg.slice(i, i + 2), 16));
    const corner = pixel(out, 2, 1900); // far from the header, the card and the captions
    assert.ok(corner.every((c, i) => Math.abs(c - want[i]) < 14), `canvas ${[...corner]} vs ${want}`);
    const f = templateFrame(1080, 1920), mid = pixel(out, 540, f.card.y + 270); // the middle of the card shows the video
    assert.ok(mid[2] > 150 && mid[0] < 90, `card middle ${[...mid]}`);
    const edge = pixel(out, f.card.x + 2, f.card.y + 2); // a rounded corner is cut off: the canvas colour shows
    assert.ok(edge.every((c, i) => Math.abs(c - want[i]) < 40), `card corner ${[...edge]}`);
    // the header drew something: some pixel in the header zone is not the canvas colour
    const rows = execFileSync(cfg.ffmpeg, ['-v', 'error', '-ss', '0.5', '-i', out, '-frames:v', '1', '-vf', `crop=1080:${f.card.y - 40}:0:0,format=rgb24`, '-f', 'rawvideo', '-'], { maxBuffer: 1 << 26 });
    let differing = 0;
    for (let i = 0; i < rows.length; i += 3) if (Math.abs(rows[i] - want[0]) + Math.abs(rows[i + 1] - want[1]) + Math.abs(rows[i + 2] - want[2]) > 60) differing++;
    assert.ok(differing > 2000, `header pixels ${differing}`);
    fs.rmSync(dir, { recursive: true, force: true });
  });
}
