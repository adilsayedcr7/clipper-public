import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutOf, coverRect, boxPx } from '../ui/geometry.mjs';
import { defaultLook, cleanLook, cleanBox, CAPTION_STYLES } from '../src/look.mjs';
import { buildAss, PRESETS } from '../src/captions.mjs';

const SRC = [1920, 1080];
const CAM = { x: 0.76, y: 0.64, w: 0.24, h: 0.36 };
const GUEST = { x: 0.05, y: 0.1, w: 0.25, h: 0.3 };
const look = (patch = {}) => cleanLook(patch, defaultLook());
const inside = (d, W, H) => d.x >= 0 && d.y >= 0 && d.x + d.w <= W && d.y + d.h <= H;

test('coverRect keeps the shape of the target and stays inside the box', () => {
  for (const [dw, dh] of [[1080, 960], [360, 480], [1080, 1920], [1920, 1080]]) {
    const c = coverRect({ x: 100, y: 50, w: 400, h: 300 }, dw, dh);
    assert.ok(Math.abs(c.w / c.h - dw / dh) < 1e-9, `${dw}x${dh}`);
    assert.ok(c.x >= 100 - 1e-9 && c.y >= 50 - 1e-9 && c.x + c.w <= 500 + 1e-9 && c.y + c.h <= 350 + 1e-9);
  }
});

test('boxPx never returns a box smaller than 2 px or outside the frame', () => {
  const b = boxPx({ x: 0.99, y: 0.99, w: 0.5, h: 0.5 }, 1920, 1080);
  assert.ok(b.x + b.w <= 1920 && b.y + b.h <= 1080 && b.w >= 2 && b.h >= 2);
  assert.deepEqual(boxPx({ x: 0, y: 0, w: 0, h: 0 }, 1920, 1080), { x: 0, y: 0, w: 2, h: 2 });
});

test('stack: cam panel above game panel, both full width, caption on the seam', () => {
  const l = layoutOf(look({ layout: 'stack', cam: CAM }), ...SRC, 1080, 1920);
  assert.equal(l.layout, 'stack');
  const [cam, game] = l.layers;
  assert.equal(game.dst.w, 1080);
  assert.equal(cam.dst.y + cam.dst.h <= game.dst.y + 2, true);
  assert.ok(inside(cam.dst, 1080, 1920) && inside(game.dst, 1080, 1920));
  assert.ok(game.src.x + game.src.w <= 1920 - 0 && game.src.x + game.src.w <= CAM.x * 1920 + 2, 'game panel stops before the cam');
  assert.ok(Math.abs(l.captionTop - (game.dst.y - 60)) <= 2);
});

test('split: two covers tile the whole canvas and each stays inside its own box', () => {
  const l = layoutOf(look({ layout: 'split', cam: CAM, guestCam: GUEST }), ...SRC, 1080, 1920);
  assert.equal(l.layout, 'split');
  const [a, b] = l.layers;
  assert.equal(a.dst.h + b.dst.h, 1920);
  assert.equal(b.dst.y, a.dst.h);
  for (const [layer, box] of [[a, CAM], [b, GUEST]]) {
    const px = boxPx(box, ...SRC);
    assert.ok(layer.src.x >= px.x - 1 && layer.src.y >= px.y - 1 && layer.src.x + layer.src.w <= px.x + px.w + 1 && layer.src.y + layer.src.h <= px.y + px.h + 1);
    assert.ok(Math.abs(layer.src.w / layer.src.h - layer.dst.w / layer.dst.h) < 0.02);
  }
});

test('pip: the cam sits inside the canvas, bottom left, with a border and rounded corners', () => {
  const l = layoutOf(look({ layout: 'pip', cam: CAM }), ...SRC, 1080, 1920);
  assert.equal(l.layout, 'pip');
  assert.equal(l.layers.length, 2);
  const pip = l.layers[1];
  assert.ok(inside(pip.dst, 1080, 1920));
  assert.ok(pip.border > 0 && pip.radius > 0 && pip.dst.x < 100 && pip.dst.y > 1920 / 2);
  assert.equal(l.bg.mode, 'blur');
});

test('crop: one layer that fills the canvas with the right shape; cropX moves the window', () => {
  const left = layoutOf(look({ layout: 'crop', cropX: 0 }), ...SRC, 1080, 1920).layers[0];
  const right = layoutOf(look({ layout: 'crop', cropX: 1 }), ...SRC, 1080, 1920).layers[0];
  assert.deepEqual(left.dst, { x: 0, y: 0, w: 1080, h: 1920 });
  assert.ok(Math.abs(left.src.w / left.src.h - 1080 / 1920) < 0.01);
  assert.equal(left.src.x, 0);
  assert.equal(right.src.x + right.src.w, 1920);
  const zoomed = layoutOf(look({ layout: 'crop', zoom: 1.5 }), ...SRC, 1080, 1920).layers[0];
  assert.ok(zoomed.src.w < left.src.w);
});

test('fit: the whole frame sits centred; padding narrows it and radius rounds it; zoom widens it past the canvas', () => {
  const base = layoutOf(look({ layout: 'fit' }), ...SRC, 1080, 1920).layers[0];
  assert.equal(base.dst.w, 1080);
  const padded = layoutOf(look({ layout: 'fit', canvas: { padding: 0.1, radius: 30 } }), ...SRC, 1080, 1920).layers[0];
  assert.ok(padded.dst.w <= 1080 * 0.8 + 2 && padded.radius === 30);
  const zoomed = layoutOf(look({ layout: 'fit', zoom: 1.3 }), ...SRC, 1080, 1920).layers[0];
  assert.ok(zoomed.dst.w > 1080 && zoomed.dst.x < 0);
});

test('layouts that need a webcam fall back to fit instead of failing', () => {
  assert.equal(layoutOf(look({ layout: 'stack' }), ...SRC, 1080, 1920).layout, 'fit');
  assert.equal(layoutOf(look({ layout: 'pip' }), ...SRC, 1080, 1920).layout, 'fit');
  assert.equal(layoutOf(look({ layout: 'split', cam: CAM }), ...SRC, 1080, 1920).layout, 'fit'); // no guest box
  assert.equal(layoutOf(look({ layout: 'stack', cam: CAM }), ...SRC, 1920, 1080).layout, 'fit'); // 16:9 output has no room
});

test('caption position: top, middle and bottom override the layout default', () => {
  const t = (captionPos) => layoutOf(look({ layout: 'fit', captionPos }), ...SRC, 1080, 1920).captionTop;
  assert.ok(t('top') < t('middle') && t('middle') < t('bottom'));
  assert.equal(t('top'), 192);
});

test('canvas mode: unset uses the layout default, a chosen mode and colour apply to every layout', () => {
  assert.equal(layoutOf(look({ layout: 'crop' }), ...SRC, 1080, 1920).bg.mode, 'color');
  const c = layoutOf(look({ layout: 'stack', cam: CAM, canvas: { mode: 'gradient', color: '#112233' } }), ...SRC, 1080, 1920);
  assert.deepEqual(c.bg, { mode: 'gradient', color: '#112233' });
});

test('cleanBox: rejects missing, tiny and non-numeric boxes and trims one that runs off the frame', () => {
  assert.equal(cleanBox(null), null);
  assert.equal(cleanBox({ x: 0.1, y: 0.1, w: 0.01, h: 0.3 }), null);
  assert.equal(cleanBox({ x: 'a', y: 0, w: 0.3, h: 0.3 }), null);
  assert.deepEqual(cleanBox({ x: 0.9, y: 0.5, w: 0.5, h: 0.2 }), { x: 0.9, y: 0.5, w: 0.1, h: 0.2 });
  assert.equal(cleanBox({ x: -5, y: 0, w: 0.3, h: 0.3 }).x, 0);
});

test('cleanLook: bad values fall back to the saved look, numbers are clamped, unknown fields are ignored', () => {
  const base = look({ layout: 'split', captionStyle: 'hormozi' });
  const l = cleanLook({ layout: 'sideways', captionStyle: 'rainbow', captionPos: 7, zoom: 9, cropX: -4, canvas: { mode: 'plaid', padding: 5, radius: 'x', color: 'red' }, evil: 1, __proto__: { x: 1 } }, base);
  assert.equal(l.layout, 'split');
  assert.equal(l.captionStyle, 'hormozi');
  assert.equal(l.captionPos, 'auto');
  assert.equal(l.zoom, 1.5);
  assert.equal(l.cropX, 0);
  assert.deepEqual(l.canvas, { mode: null, color: '#000000', padding: 0.2, radius: 0 });
  assert.equal('evil' in l, false);
});

test('cleanLook: trim stays inside the footage and keeps at least 3 seconds', () => {
  const l = (p) => cleanLook(p, defaultLook(), 40);
  assert.deepEqual([l({ start: 5, end: 20 }).start, l({ start: 5, end: 20 }).end], [5, 20]);
  assert.equal(l({ end: 99 }).end, null);
  assert.equal(l({ start: -3 }).start, 0);
  const tight = l({ start: 30, end: 31 });
  assert.ok(tight.end - tight.start >= 3 - 1e-9);
  assert.ok(l({ start: 39.9 }).start <= 37 + 1e-9, 'a start past the end is pulled back so 3 seconds remain');
});

test('cleanLook: hook text loses control characters and subtitle braces and is cut to 80 characters', () => {
  const l = cleanLook({ hook: { template: 'pill', text: 'WAIT {\\an8}FOR\nIT ' + 'x'.repeat(200), handle: '@me' } });
  assert.equal(l.hook.template, 'pill');
  assert.ok(!/[{}\\\n]/.test(l.hook.text) && l.hook.text.length <= 80);
  assert.equal(cleanLook({ hook: { template: 'banner' } }).hook.template, 'none');
});

test('cleanLook: cam can be cleared by sending null and is kept when the field is absent', () => {
  const base = look({ cam: CAM });
  assert.deepEqual(cleanLook({}, base).cam, CAM);
  assert.equal(cleanLook({ cam: null }, base).cam, null);
  assert.equal(cleanLook({ cam: { x: 0, y: 0, w: 0, h: 0 } }, base).cam, null);
});

test('cleanLook: clip volume is clamped and emoji are removed from hook text', () => {
  assert.equal(cleanLook({ audio: { volume: 9 } }).audio.volume, 2);
  assert.equal(cleanLook({ audio: { volume: -1 } }).audio.volume, 0);
  assert.equal(cleanLook({ hook: { text: 'WAIT FOR IT \u{1F480} \u2B50\uFE0F  now' } }).hook.text, 'WAIT FOR IT now');
});

test('cleanLook: audio riser settings are clamped', () => {
  const a = cleanLook({ audio: { riser: true, riserDur: 99, riserPeak: 0 } }).audio;
  assert.deepEqual(a, { volume: 1, riser: true, riserDur: 7, riserPeak: 0.2 });
});

// ---- the ffmpeg graphs, checked by running real ffmpeg on a synthetic video ----
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { renderArgs, maskArgs, maskName, buildAudio, buildVideo } from '../src/layouts.mjs';
import { cfg } from '../src/config.mjs';

const haveFfmpeg = fs.existsSync(cfg.ffmpeg);
const FFPROBE = cfg.ffmpeg.replace(/ffmpeg$/, 'ffprobe');
const probe = (file) => JSON.parse(execFileSync(FFPROBE, ['-v', 'error', '-show_entries', 'stream=codec_type,width,height:format=duration', '-of', 'json', file]).toString());

function workdir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipper-studio-'));
  execFileSync(cfg.ffmpeg, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=3', '-f', 'lavfi', '-i', 'sine=frequency=440:d=3', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', path.join(dir, 'src.mp4')]);
  fs.writeFileSync(path.join(dir, 'caps.ass'), '[Script Info]\nScriptType: v4.00+\nPlayResX: 1080\nPlayResY: 1920\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, BackColour, Bold, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV\nStyle: Cap,Arial,60,&H00FFFFFF,&H00000000,&H80000000,-1,1,4,0,8,60,60,900\n\n[Events]\nFormat: Layer, Start, End, Style, Text\nDialogue: 0,0:00:00.00,0:00:02.00,Cap,TEST\n');
  return dir;
}

// renders `lk` for 1.5 s with real ffmpeg and returns the probe of the result
function render(lk, { W = 1080, H = 1920, duration = 1.5, hasAudio = true } = {}) {
  const dir = workdir();
  try {
    const look = cleanLook(lk, defaultLook());
    const r = renderArgs({ source: 'src.mp4', out: 'out.mp4', look, srcW: 1280, srcH: 720, W, H, fps: 30, hasAudio, duration, hardware: false });
    for (const m of r.masks) execFileSync(cfg.ffmpeg, maskArgs(m, maskName(m)), { cwd: dir });
    execFileSync(cfg.ffmpeg, r.args, { cwd: dir, stdio: ['ignore', 'ignore', 'pipe'] });
    return { ...probe(path.join(dir, 'out.mp4')), layout: r.layout, masks: r.masks.length };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const dims = (p) => { const v = p.streams.find((s) => s.codec_type === 'video'); return `${v.width}x${v.height}`; };
const hasA = (p) => p.streams.some((s) => s.codec_type === 'audio');

const real = { skip: !haveFfmpeg && 'ffmpeg-full is not installed here' };
const BOX1 = { x: 0.7, y: 0.6, w: 0.28, h: 0.36 };
const BOX2 = { x: 0.02, y: 0.1, w: 0.3, h: 0.3 };

test('ffmpeg accepts the fit layout (blur fill) with padding and rounded corners', real, () => {
  const p = render({ layout: 'fit', canvas: { padding: 0.08, radius: 30 } });
  assert.equal(dims(p), '1080x1920'); assert.equal(p.masks, 1); assert.ok(hasA(p));
  assert.ok(Math.abs(Number(p.format.duration) - 1.5) < 0.2);
});
test('ffmpeg accepts the stack layout', real, () => assert.equal(dims(render({ layout: 'stack', cam: BOX1 })), '1080x1920'));
test('ffmpeg accepts the split layout (host over guest)', real, () => { const p = render({ layout: 'split', cam: BOX1, guestCam: BOX2 }); assert.equal(dims(p), '1080x1920'); assert.equal(p.layout, 'split'); });
test('ffmpeg accepts picture-in-picture with its border and rounded corners', real, () => { const p = render({ layout: 'pip', cam: BOX1 }); assert.equal(dims(p), '1080x1920'); assert.equal(p.layout, 'pip'); assert.equal(p.masks, 2); }); // the rim and the picture inside it each have a rounded mask
test('ffmpeg accepts the crop layout, off-centre and zoomed', real, () => assert.equal(dims(render({ layout: 'crop', cropX: 0.2, zoom: 1.3 })), '1080x1920'));
test('ffmpeg accepts a solid and a gradient canvas', real, () => {
  assert.equal(dims(render({ layout: 'fit', canvas: { mode: 'color', color: '#112233', padding: 0.05 } })), '1080x1920');
  assert.equal(dims(render({ layout: 'stack', cam: BOX1, canvas: { mode: 'gradient', color: '#2a1a4a' } })), '1080x1920');
});
test('ffmpeg renders the other shapes: 4:5 and a 16:9 that falls back to fit', real, () => {
  assert.equal(dims(render({ layout: 'stack', cam: BOX1 }, { W: 1080, H: 1350 })), '1080x1350');
  const p = render({ layout: 'stack', cam: BOX1 }, { W: 1920, H: 1080 });
  assert.equal(dims(p), '1920x1080'); assert.equal(p.layout, 'fit');
});
test('ffmpeg accepts a source with no audio', real, () => assert.equal(hasA(render({ layout: 'fit' }, { hasAudio: false })), false));

test('audio riser: no filter when off or when there is no audio; a mix under the original when on', () => {
  const off = cleanLook({}, defaultLook());
  assert.deepEqual(buildAudio({ look: off, duration: 10, hasAudio: true }), { filter: '', map: '0:a?' });
  assert.deepEqual(buildAudio({ look: cleanLook({ audio: { volume: 0.5 } }, defaultLook()), duration: 10, hasAudio: true }), { filter: '[0:a]volume=0.5[aout]', map: '[aout]' });
  const on = cleanLook({ audio: { riser: true, riserDur: 5, riserPeak: 0.85 } }, defaultLook());
  assert.deepEqual(buildAudio({ look: on, duration: 10, hasAudio: false }), { filter: '', map: null });
  const a = buildAudio({ look: on, duration: 10, hasAudio: true });
  assert.match(a.filter, /adelay=5000\|5000/); assert.match(a.filter, /normalize=0/); assert.equal(a.map, '[aout]');
  assert.match(buildAudio({ look: on, duration: 4, hasAudio: true }).filter, /adelay=0\|0/); // a clip shorter than the riser starts it at once
});
test('ffmpeg accepts the audio riser and keeps the clip length', real, () => {
  const p = render({ layout: 'fit', audio: { riser: true, riserDur: 1, riserPeak: 0.85 } });
  assert.ok(hasA(p)); assert.ok(Math.abs(Number(p.format.duration) - 1.5) < 0.25);
});
test('a corner mask is only made once per size, and the filter has no stray characters', () => {
  const look = cleanLook({ layout: 'pip', cam: BOX1, canvas: { radius: 20 } }, defaultLook());
  const v = buildVideo({ look, srcW: 1280, srcH: 720, W: 1080, H: 1920, fps: 30, duration: 2 });
  assert.equal(new Set(v.masks.map(maskName)).size, v.masks.length);
  assert.ok(!/undefined|NaN|null/.test(v.filter), v.filter);
});

// ---- caption presets ----
const W3 = [{ start: 0, end: 0.4, text: 'this' }, { start: 0.4, end: 0.8, text: 'is' }, { start: 0.8, end: 1.2, text: 'wild' }];
const ev = (ass) => ass.split('\n').filter((l) => l.startsWith('Dialogue:'));
const styleLine = (ass) => ass.split('\n').find((l) => l.startsWith('Style:'));

test('every caption style in the look list has a preset, and the legacy names still work', () => {
  for (const name of CAPTION_STYLES) assert.ok(PRESETS[name], name);
  assert.equal(buildAss(W3, 1380, 1080, 1920, true), buildAss(W3, 1380, 1080, 1920, false, { preset: 'highlight' }));
  assert.equal(buildAss(W3, 1380, 1080, 1920, false), buildAss(W3, 1380, 1080, 1920, true, { preset: 'plain' }));
});

test('hormozi lights the spoken word yellow; the others stay white; text is uppercase', () => {
  const lines = ev(buildAss(W3, 1380, 1080, 1920, true, { preset: 'hormozi' }));
  assert.equal(lines.length, 3);
  assert.match(lines[1], /THIS \{\\1c&H0000FFFF&\}IS\{\\1c&HFFFFFF&\}$/);
  assert.match(lines[2], /THIS IS \{\\1c&H0000FFFF&\}WILD\{\\1c&HFFFFFF&\}$/);
  assert.match(styleLine(buildAss(W3, 1380, 1080, 1920, true, { preset: 'hormozi' })), /Arial Black,92,/);
});

test('yellow_pop adds a scale animation to the spoken word only', () => {
  const lines = ev(buildAss(W3, 1380, 1080, 1920, true, { preset: 'yellow_pop' }));
  assert.match(lines[0], /\\t\(0,90,\\fscx118/);
  assert.equal((lines[0].match(/\\t\(/g) || []).length, 2);
});

test('one_word shows one word per line, large, and pops in', () => {
  const ass = buildAss(W3, 600, 1080, 1920, true, { preset: 'one_word' });
  const lines = ev(ass);
  assert.equal(lines.length, 3);
  assert.deepEqual(lines.map((l) => l.split(',Cap,')[1].replace(/\{[^}]*\}/g, '')), ['THIS', 'IS', 'WILD']);
  assert.match(styleLine(ass), /Arial Black,124,/);
  assert.match(lines[0], /\\fscx62/);
});

test('lime_box draws each caption twice: a lime rim on layer 0, a black box on layer 1', () => {
  const lines = ev(buildAss(W3, 1380, 1080, 1920, true, { preset: 'lime_box' }));
  assert.equal(lines.length, 6);
  assert.equal(lines.filter((l) => l.startsWith('Dialogue: 0,')).length, 3);
  assert.equal(lines.filter((l) => l.startsWith('Dialogue: 1,')).length, 3);
  assert.match(lines[0], /\\3c&H14FF39&/);
});

test('boxed uses an opaque box, pill a thick dark outline, clean keeps its case', () => {
  assert.match(styleLine(buildAss(W3, 1380, 1080, 1920, true, { preset: 'boxed' })), /,-1,3,14,0,8,/);
  assert.match(styleLine(buildAss(W3, 1380, 1080, 1920, true, { preset: 'pill' })), /&H1E141414,&H80000000,-1,1,24,0,8,/);
  assert.ok(ev(buildAss(W3, 1380, 1080, 1920, true, { preset: 'clean' })).at(-1).endsWith('this is wild'));
});

test('size S, M and L scale the font; other shapes scale with the short side', () => {
  const size = (s, W = 1080, H = 1920) => Number(styleLine(buildAss(W3, 600, W, H, true, { preset: 'plain', size: s })).split(',')[2]);
  assert.ok(size('S') < size('M') && size('M') < size('L'));
  assert.equal(size('M'), 84);
  assert.equal(size('M', 1920, 1080), 84);
  assert.equal(size('bogus'), 84);
});

test('extra lines (hook banners) are appended after the captions, and a lone word or no words still work', () => {
  const ass = buildAss(W3, 600, 1080, 1920, true, { preset: 'pill', extra: 'Dialogue: 5,0:00:00.00,0:00:02.00,Cap,HOOK' });
  assert.ok(ass.trimEnd().endsWith('HOOK'));
  assert.equal(ev(buildAss([], 600, 1080, 1920, true, { preset: 'one_word' })).length, 0);
  assert.equal(ev(buildAss([{ start: 1, end: 1.3, text: 'wow' }], 600, 1080, 1920, true, { preset: 'lime_box' })).length, 2);
});

// ---- keeping the source and re-rendering ----
import { rerenderClip, keepSource } from '../src/pipeline.mjs';
import { shiftWords } from '../src/reel.mjs';

test('shiftWords: counts from the start of the kept part, drops words outside it, and clips a word that runs past the end', () => {
  const words = [{ start: 1, end: 2, text: 'a' }, { start: 4, end: 5, text: 'b' }, { start: 9, end: 10, text: 'c' }, { start: 12, end: 13, text: 'd' }];
  // keep 3 s to 10 s (7 s long)
  assert.deepEqual(shiftWords(words, 3, 7).map((w) => [w.text, w.start, w.end]), [['b', 1, 2], ['c', 6, 7]]);
  // a word that starts exactly where the kept part ends is not in it; one that straddles the end is cut there
  assert.deepEqual(shiftWords(words, 3, 6).map((w) => w.text), ['b']);
  assert.deepEqual(shiftWords(words, 3, 6.5).map((w) => [w.text, w.start, w.end]), [['b', 1, 2], ['c', 6, 6.5]]);
  // a word that starts before the kept part begins is kept from time 0
  assert.deepEqual(shiftWords([{ start: 2, end: 4, text: 'x' }], 3, 5).map((w) => [w.start, w.end]), [[0, 1]]);
  assert.deepEqual(shiftWords([], 0, 5), []);
});

// a clip folder with a 4 s source, saved words and a meta.json, in a temp folder (never the real out/)
function clipDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipper-clip-'));
  execFileSync(cfg.ffmpeg, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=4', '-f', 'lavfi', '-i', 'sine=frequency=330:d=4', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', path.join(dir, 'source.mp4')]);
  fs.writeFileSync(path.join(dir, 'words.json'), JSON.stringify([{ start: 0.2, end: 0.6, text: 'hello' }, { start: 0.7, end: 1.1, text: 'there' }, { start: 2.5, end: 3, text: 'friend' }]));
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ channel: 'x', files: ['reel-9x16.mp4'], layout: 'fit', look: defaultLook({ layout: 'fit' }) }));
  fs.writeFileSync(path.join(dir, 'reel-9x16.mp4'), 'OLD REEL');
  return dir;
}

test('rerenderClip: trims, changes the look, replaces the reel, and keeps the source and words', real, async () => {
  const dir = clipDir();
  try {
    const look = await rerenderClip(dir, { look: { layout: 'crop', start: 0.5, end: 3.8, captionStyle: 'hormozi' } });
    assert.equal(look.layout, 'crop');
    const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
    assert.equal(meta.look.captionStyle, 'hormozi');
    assert.deepEqual(meta.files, ['reel-9x16.mp4']);
    const p = probe(path.join(dir, 'reel-9x16.mp4'));
    assert.equal(dims(p), '1080x1920');
    assert.ok(Math.abs(Number(p.format.duration) - 3.3) < 0.25, 'length ' + p.format.duration);
    assert.ok(fs.existsSync(path.join(dir, 'source.mp4')) && fs.existsSync(path.join(dir, 'words.json')));
    assert.deepEqual(fs.readdirSync(dir).filter((f) => /part-|mask-|caps/.test(f)), [], 'no temporary files left');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('rerenderClip: a failed render leaves the old reel untouched', real, async () => {
  const dir = clipDir();
  try {
    fs.writeFileSync(path.join(dir, 'source.mp4'), 'not a video');
    await assert.rejects(() => rerenderClip(dir, { look: { layout: 'crop' } }));
    assert.equal(fs.readFileSync(path.join(dir, 'reel-9x16.mp4'), 'utf8'), 'OLD REEL');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('rerenderClip: a clip without saved footage says so plainly', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipper-clip-'));
  try {
    fs.writeFileSync(path.join(dir, 'meta.json'), '{}');
    await assert.rejects(() => rerenderClip(dir, {}), /no saved original footage/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('rerenderClip: without saved words it listens again, and the words file is then written', { skip: !haveFfmpeg || !fs.existsSync(cfg.whisperModel) }, async () => {
  const dir = clipDir();
  try {
    fs.rmSync(path.join(dir, 'words.json'));
    await rerenderClip(dir, { look: { layout: 'fit' } });
    assert.ok(Array.isArray(JSON.parse(fs.readFileSync(path.join(dir, 'words.json'), 'utf8'))));
    fs.writeFileSync(path.join(dir, 'words.json'), '[{"start":0,"end":1,"text":"kept"}]');
    await rerenderClip(dir, { resync: true });
    assert.notDeepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'words.json'), 'utf8')).map((w) => w.text), ['kept'], 'resync listens again instead of reusing the saved words');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('keepSource: an mp4 is copied as it is; another container is remuxed to mp4 without re-encoding', real, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipper-keep-'));
  try {
    execFileSync(cfg.ffmpeg, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', path.join(dir, 'a.mkv')]);
    const dest = await keepSource(path.join(dir, 'a.mkv'), dir);
    assert.equal(path.basename(dest), 'source.mp4');
    assert.equal(dims(probe(dest)), '320x180');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---- the Studio's request checks ----
import { parseFrameQuery, parseWaveQuery, parseTweak, peaksOf, cleanClipName, Bad } from '../src/studio.mjs';
const q = (s) => new URLSearchParams(s);

test('clip names: folder names pass, anything path-like or empty is refused', () => {
  for (const ok of ['kick-asmongold-2026-11-16T19-22-14', 'delete-me_1.2', 'a']) assert.equal(cleanClipName(ok), ok);
  for (const bad of ['', '.', '..', '../out', 'a/b', 'a\\b', '/etc/passwd', 'x'.repeat(121), 'name with space', null, undefined, '%2e%2e']) assert.throws(() => cleanClipName(bad), Bad, String(bad));
});

test('frame query: a clip and a time in seconds; width is optional and bounded', () => {
  assert.deepEqual(parseFrameQuery(q('clip=abc&t=12.345')), { clip: 'abc', t: 12.35, w: 960 });
  assert.deepEqual(parseFrameQuery(q('clip=abc')), { clip: 'abc', t: 0, w: 960 });
  assert.equal(parseFrameQuery(q('clip=abc&t=3&w=1280')).w, 1280);
});

test('frame query: bad times, widths and names are refused with a Bad error', () => {
  for (const s of ['clip=abc&t=-1', 'clip=abc&t=abc', 'clip=abc&t=Infinity', 'clip=abc&t=99999999', 'clip=abc&w=50', 'clip=abc&w=99999', 'clip=abc&w=1.5', 'clip=../x&t=1', 't=1', 'clip=&t=1'])
    assert.throws(() => parseFrameQuery(q(s)), Bad, s);
});

test('waveform query: sample count is bounded', () => {
  assert.deepEqual(parseWaveQuery(q('clip=abc')), { clip: 'abc', samples: 200 });
  assert.equal(parseWaveQuery(q('clip=abc&samples=500')).samples, 500);
  for (const s of ['clip=abc&samples=5', 'clip=abc&samples=99999', 'clip=abc&samples=x']) assert.throws(() => parseWaveQuery(q(s)), Bad, s);
});

test('peaksOf: scales to the loudest slice, gives exactly the requested count, and copes with silence and tiny input', () => {
  const buf = Buffer.alloc(2000 * 2);
  for (let i = 0; i < 2000; i++) buf.writeInt16LE(i < 1000 ? 1000 : i === 1500 ? -20000 : 100, i * 2);
  const p = peaksOf(buf, 10);
  assert.equal(p.length, 10);
  assert.equal(Math.max(...p), 1);
  assert.ok(p[0] < 0.1 && p[7] === 1);
  assert.deepEqual(peaksOf(Buffer.alloc(0), 5), [0, 0, 0, 0, 0]);
  assert.deepEqual(peaksOf(Buffer.alloc(400), 4), [0, 0, 0, 0]);
  assert.equal(peaksOf(Buffer.from([1, 0]), 8).length, 8);
});

test('tweak body: needs a clip name and an object look; resync only counts when exactly true', () => {
  const t = { captionLang: 'auto', translate: true };
  assert.deepEqual(parseTweak({ clip: 'abc', look: { layout: 'crop' } }), { clip: 'abc', look: { layout: 'crop' }, resync: false, transcribe: t });
  assert.deepEqual(parseTweak({ clip: 'abc' }), { clip: 'abc', look: {}, resync: false, transcribe: t });
  assert.equal(parseTweak({ clip: 'abc', resync: 'yes' }).resync, false);
  for (const bad of [null, [], 'x', 5, { look: {} }, { clip: '../x' }, { clip: 'abc', look: 'crop' }, { clip: 'abc', look: [] }, { clip: 'abc', look: null }]) assert.throws(() => parseTweak(bad), Bad, JSON.stringify(bad));
});

// ---- marking a box with the mouse ----
import { boxFromCorners, moveBox, lockBox } from '../ui/geometry.mjs';
const AR = 16 / 9;
const px = (b) => ({ w: b.w * 1920, h: b.h * 1080 });

test('boxFromCorners: any drag direction gives a positive box with the dragged corners', () => {
  const near = (b, e) => Object.keys(e).every((k) => Math.abs(b[k] - e[k]) < 1e-9);
  assert.ok(near(boxFromCorners(0.2, 0.2, 0.5, 0.6), { x: 0.2, y: 0.2, w: 0.3, h: 0.4 })); // down right
  const up = boxFromCorners(0.5, 0.6, 0.2, 0.2); // up left
  assert.ok(Math.abs(up.x - 0.2) < 1e-9 && Math.abs(up.y - 0.2) < 1e-9 && Math.abs(up.w - 0.3) < 1e-9 && Math.abs(up.h - 0.4) < 1e-9);
});

test('boxFromCorners: a pointer outside the frame is held at the edge', () => {
  const b = boxFromCorners(0.5, 0.5, 3, -2);
  assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= 1 + 1e-9 && b.y + b.h <= 1 + 1e-9);
  assert.equal(b.x + b.w, 1);
  assert.equal(b.y, 0);
});

test('boxFromCorners: a locked shape keeps its pixel aspect, in every drag direction, and stays inside the frame', () => {
  for (const [px_, py_] of [[0.7, 0.9], [0.1, 0.9], [0.7, 0.1], [0.1, 0.1], [0.95, 0.99]]) {
    const b = boxFromCorners(0.4, 0.5, px_, py_, 1.125, AR);
    assert.ok(Math.abs(px(b).w / px(b).h - 1.125) < 1e-6, `${px_},${py_}`);
    assert.ok(b.x >= -1e-9 && b.y >= -1e-9 && b.x + b.w <= 1 + 1e-9 && b.y + b.h <= 1 + 1e-9, `${px_},${py_} stays inside`);
  }
});

test('moveBox: moves a box but never out of the frame', () => {
  const b = { x: 0.5, y: 0.5, w: 0.3, h: 0.3 };
  assert.deepEqual(moveBox(b, 0.1, -0.1), { x: 0.6, y: 0.4, w: 0.3, h: 0.3 });
  assert.deepEqual(moveBox(b, 5, 5), { x: 0.7, y: 0.7, w: 0.3, h: 0.3 });
  assert.deepEqual(moveBox(b, -5, -5), { x: 0, y: 0, w: 0.3, h: 0.3 });
});

test('lockBox: reshapes to the locked pixel aspect without leaving the frame', () => {
  const l = lockBox({ x: 0.8, y: 0.8, w: 0.5, h: 0.1 }, 0.75, AR);
  assert.ok(Math.abs(px(l).w / px(l).h - 0.75) < 1e-6);
  assert.ok(l.x + l.w <= 1 + 1e-9 && l.y + l.h <= 1 + 1e-9);
  assert.deepEqual(lockBox({ x: 0.1, y: 0.1, w: 0.2, h: 0.2 }, null), { x: 0.1, y: 0.1, w: 0.2, h: 0.2 });
});

// ---- hook banners ----
import { hookEvents, wrap } from '../src/hooks.mjs';

test('wrap never splits a word and keeps every word', () => {
  const l = wrap('He did not expect this to happen on stream today', 20);
  assert.ok(l.every((x) => x.length <= 20));
  assert.equal(l.join(' '), 'He did not expect this to happen on stream today');
  assert.deepEqual(wrap('supercalifragilistic', 5), ['supercalifragilistic']);
  assert.deepEqual(wrap('   ', 5), []);
});

test('hookEvents draws nothing for none or empty text', () => {
  assert.equal(hookEvents({ template: 'none', text: 'hi', handle: '' }), '');
  assert.equal(hookEvents({ template: 'pill', text: '  ', handle: '' }), '');
  assert.equal(hookEvents(null), '');
  assert.equal(hookEvents({ template: 'bogus', text: 'hi' }), '');
});

test('hookEvents makes layered events for each template and strips subtitle control characters', () => {
  for (const template of ['pill', 'card_light', 'card_dark', 'news']) {
    const out = hookEvents({ template, text: 'Big {\\an9} moment', handle: '@me' }, { W: 1080, H: 1920, duration: 10 });
    const lines = out.split('\n');
    assert.ok(lines.length >= 2, template);
    assert.ok(lines.every((x) => /^Dialogue: [23],0:00:00\.00,0:00:04\.00,Cap,/.test(x)), template);
    assert.ok(!out.includes('{\\an9}'), template);
  }
  assert.match(hookEvents({ template: 'card_light', text: 'x', handle: '@@me' }), /@me\\N/);
});

test('hookEvents ends with a short clip', () => {
  assert.match(hookEvents({ template: 'pill', text: 'hi' }, { duration: 2 }), /0:00:02\.00/);
});

test('hook banners are written into the subtitle file', () => {
  const extra = hookEvents({ template: 'news', text: 'Breaking thing' });
  const ass = buildAss([{ start: 0, end: 1, text: 'hi' }], 1380, 1080, 1920, true, { extra });
  assert.ok(ass.includes('BREAKING'));
  assert.ok(ass.includes('Dialogue: 0,'));
});

// ---- live caption preview ----
import { CAP_LOOKS, groupWords as uiGroupWords, groupAt } from '../ui/captionstyle.mjs';
import { groupWords as srcGroupWords } from '../src/captions.mjs';
import { cleanWords } from '../src/studio.mjs';

test('the preview caption looks match the renderer presets, name for name', () => {
  assert.deepEqual(Object.keys(CAP_LOOKS).sort(), Object.keys(PRESETS).sort());
  for (const [name, p] of Object.entries(PRESETS)) {
    const c = CAP_LOOKS[name];
    for (const f of ['font', 'size', 'outline', 'shadow']) assert.equal(c[f], p[f], `${name}.${f}`);
    assert.equal(!!c.middle, !!p.middle, `${name}.middle`);
    assert.equal(c.group || 3, p.group || 3, `${name}.group`);
    assert.equal(c.upper === false, p.upper === false, `${name}.upper`);
    assert.equal(!!c.hl, !!p.hl, `${name}.hl`);
  }
});

test('the preview groups words the way the subtitle file does', () => {
  const words = [0, 0.3, 0.6, 1.2, 1.4, 3, 3.2].map((s, i) => ({ start: s, end: s + 0.25, text: 'w' + i }));
  for (const n of [1, 3]) {
    const a = uiGroupWords(words, n).map((g) => g.items.map((x) => x.text));
    const b = srcGroupWords(words, n, 0.4, true).map((g) => g.items.map((x) => x.text));
    assert.deepEqual(a, b, 'n=' + n);
  }
});

test('groupAt finds the spoken word, goes quiet in a pause while playing and shows the nearest group when paused', () => {
  const groups = uiGroupWords([{ start: 1, end: 1.4, text: 'a' }, { start: 1.5, end: 2, text: 'b' }, { start: 6, end: 6.5, text: 'c' }]);
  assert.deepEqual(groupAt(groups, 1.6, false).hl, 1);
  assert.equal(groupAt(groups, 1.1, false).hl, 0);
  assert.equal(groupAt(groups, 4, false), null);
  assert.equal(groupAt(groups, 4, true).items[0].text, 'c');
  assert.equal(groupAt([], 1, true), null);
});

test('cleanWords keeps good words and drops the rest', () => {
  const out = cleanWords([{ start: 1, end: 2, text: ' hi ' }, { start: 'x', end: 2, text: 'no' }, { start: 3, end: 2, text: 'back' }, { start: 1, end: 2, text: '' }, { start: -1, end: 2, text: 'neg' }, { start: 1, end: 2, text: 'a\u0000b'.padEnd(80, 'z') }, null]);
  assert.equal(out.length, 2);
  assert.equal(out[0].text, 'hi');
  assert.ok(out[1].text.length <= 40 && !out[1].text.includes('\u0000'));
  assert.deepEqual(cleanWords('nope'), []);
  assert.equal(cleanWords(Array.from({ length: 7000 }, (_, i) => ({ start: i, end: i + 1, text: 'w' }))).length, 6000);
});

// ---- phone video rotation ----
import { displaySize, probe as realProbe } from '../src/reel.mjs';

test('displaySize swaps width and height for a quarter turn, from side data or the rotate tag', () => {
  const v = { width: 3840, height: 2160 };
  assert.deepEqual(displaySize({ ...v, side_data_list: [{ side_data_type: 'Display Matrix', rotation: -90 }] }), { w: 2160, h: 3840 });
  assert.deepEqual(displaySize({ ...v, side_data_list: [{ rotation: 90 }] }), { w: 2160, h: 3840 });
  assert.deepEqual(displaySize({ ...v, side_data_list: [{ rotation: 270 }] }), { w: 2160, h: 3840 });
  assert.deepEqual(displaySize({ ...v, tags: { rotate: '90' } }), { w: 2160, h: 3840 });
  assert.deepEqual(displaySize({ ...v, tags: { rotate: '270' } }), { w: 2160, h: 3840 });
});

test('displaySize keeps the size for no turn, a half turn, or unreadable notes', () => {
  const v = { width: 3840, height: 2160 };
  for (const extra of [{}, { tags: {} }, { side_data_list: [] }, { side_data_list: [{ side_data_type: 'Other' }] }, { tags: { rotate: '0' } }, { tags: { rotate: '180' } }, { side_data_list: [{ rotation: 180 }] }, { tags: { rotate: 'abc' } }]) {
    assert.deepEqual(displaySize({ ...v, ...extra }), { w: 3840, h: 2160 }, JSON.stringify(extra));
  }
});

test('probe reports the upright size of a real file with a rotation note', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipper-rot-'));
  const base = path.join(dir, 'base.mp4'), turned = path.join(dir, 'turned.mp4');
  execFileSync(cfg.ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=s=320x180:d=1:r=10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', base]);
  execFileSync(cfg.ffmpeg, ['-y', '-v', 'error', '-display_rotation:v', '90', '-i', base, '-c', 'copy', turned]);
  const a = await realProbe(base), b = await realProbe(turned);
  assert.deepEqual([a.w, a.h], [320, 180]);
  assert.deepEqual([b.w, b.h], [180, 320]);
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---- live hook preview ----
import { HOOK_SPECS, NEWS, wrap as uiWrap } from '../ui/hookstyle.mjs';

test('the preview hook specs match what the renderer writes into the subtitle file', () => {
  for (const [template, s] of Object.entries(HOOK_SPECS)) {
    const ass = hookEvents({ template, text: 'x' }, { W: 1080, H: 1920 });
    assert.ok(ass.includes(`\\fs${s.fs}`), template + ' font size');
    assert.ok(ass.includes(`\\bord${s.bord}`), template + ' card thickness');
  }
  const news = hookEvents({ template: 'news', text: 'x' }, { W: 1080, H: 1920 });
  assert.ok(news.includes(`l ${NEWS.tab} 0`) && news.includes(`${NEWS.bar}`), 'news bar and tab');
  assert.ok(news.includes(`\\fs${NEWS.label}`) && news.includes(`\\fs${NEWS.fs}`));
  assert.deepEqual(Object.keys(HOOK_SPECS).sort(), ['card_dark', 'card_light', 'pill']);
});

test('the preview wraps hook text exactly like the renderer', () => {
  const t = 'He did not expect this to happen on stream today {and} neither did chat';
  for (const max of [10, 20, 26, 30]) assert.deepEqual(uiWrap(t, max), wrap(t, max), 'max ' + max);
});

// ---- captions appear as they are spoken ----
test('a caption shows only the words spoken so far, and each word comes in at its own time', () => {
  const ass = buildAss([{ start: 1, end: 1.9, text: 'alpha' }, { start: 2, end: 2.9, text: 'beta' }, { start: 3, end: 3.9, text: 'gamma' }], 500, 1080, 1920, false, { preset: 'clean' });
  const lines = ass.split('\n').filter((l) => l.startsWith('Dialogue:'));
  const at = (t) => lines.filter((l) => l.split(',')[1] === '0:00:' + String(t).padStart(2, '0') + '.00');
  assert.equal(at(1).length, 1);
  assert.match(at(1)[0], /alpha$/);
  assert.doesNotMatch(at(1)[0], /beta|gamma/);
  assert.match(at(2)[0], /alpha beta$/);
  assert.match(at(3)[0], /alpha beta gamma$/);
});

test('a lit caption shows its words the same way: the preview hides words not yet spoken', () => {
  const groups = uiGroupWords([{ start: 1, end: 1.4, text: 'a' }, { start: 1.5, end: 2, text: 'b' }, { start: 2.1, end: 2.6, text: 'c' }]);
  assert.equal(groupAt(groups, 1.2, false).items.length, 1);
  assert.equal(groupAt(groups, 1.7, false).items.length, 2);
  assert.equal(groupAt(groups, 2.3, false).items.length, 3);
  assert.equal(groupAt(groups, 4, false), null);
  assert.equal(groupAt(groups, 4, true).items.length, 3);
});
