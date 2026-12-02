import test from 'node:test';
import assert from 'node:assert/strict';
import { cfg } from '../src/config.mjs';
import { cleanLook, defaultLook, TEMPLATES } from '../src/look.mjs';
import { templatePrims, templateCaption, textWidth, TEMPLATE_LIST, TEMPLATE_FIELDS, SAMPLE_HEADLINE } from '../ui/templatestyle.mjs';
import { TEMPLATE_BG } from '../ui/geometry.mjs';
import { templateEvents } from '../src/templates.mjs';

const tpl = (t, extra = {}) => cleanLook({ layout: 'fit', template: t, templateText: SAMPLE_HEADLINE[t], displayName: 'Alex Rivera', handle: '@alexrivera', verified: true, ...extra }, defaultLook(cfg), 60);
const prims = (t, extra, W = 1080, H = 1920) => templatePrims(tpl(t, extra), W, H).prims;
const texts = (p) => p.filter((x) => x.t === 'text');

test('every template is listed once, with a colour, an example headline, its fields and a caption rule', () => {
  assert.deepEqual(TEMPLATE_LIST.map(([id]) => id), TEMPLATES.filter((t) => t !== 'none'));
  for (const [id, label] of TEMPLATE_LIST) {
    assert.ok(label && TEMPLATE_BG[id] && SAMPLE_HEADLINE[id] && TEMPLATE_FIELDS[id], id);
    assert.ok(templateCaption(id), id + ' caption');
  }
});

test('the fields of the older templates are as before', () => {
  for (const t of ['x_light', 'x_dark']) assert.deepEqual([!!TEMPLATE_FIELDS[t].name, !!TEMPLATE_FIELDS[t].handle, TEMPLATE_FIELDS[t].verified], [true, true, true], t);
  assert.deepEqual([!!TEMPLATE_FIELDS.tiktok_hook.name, !!TEMPLATE_FIELDS.tiktok_hook.handle, !!TEMPLATE_FIELDS.tiktok_hook.verified], [false, true, false]);
  assert.deepEqual(TEMPLATE_FIELDS.breaking_news, {});
});

test('podcast: the show name in an indigo pill, the topic, and the host', () => {
  const p = prims('podcast_show', { displayName: 'The Founder Show', handle: '@alexrivera' });
  const pill = p.find((x) => x.t === 'rect' && x.fill === '#6366f1');
  assert.ok(pill && pill.r >= pill.h / 2 - 1, 'a rounded pill');
  assert.ok(texts(p).some((x) => x.text === 'THE FOUNDER SHOW' && x.bold));
  assert.ok(texts(p).some((x) => x.text === 'Hosted by @alexrivera'));
  assert.ok(texts(prims('podcast_show', { displayName: '' })).some((x) => x.text === 'CREATOR'), 'no name: the pill says CREATOR');
});

test('quote: an amber mark, the quote, a rule, and the author', () => {
  const p = prims('quote', { displayName: 'Maya Lin' });
  assert.ok(texts(p).some((x) => x.text === '“' && x.fill === '#f59e0b' && x.size > 150));
  assert.ok(texts(p).some((x) => x.text === '— Maya Lin'));
  assert.ok(texts(p).filter((x) => x.fill === '#f4f4f5').length >= 1, 'the quote in light type');
  assert.ok(p.some((x) => x.t === 'rect' && x.fill === '#f59e0b' && x.h < 10), 'a thin rule');
});

test('linkedin: the role line with "1st", the blue "in" badge, dark type on a light canvas', () => {
  const p = prims('linkedin', { handle: 'Founder & CEO' });
  assert.ok(texts(p).some((x) => x.text === 'Founder & CEO • 1st'));
  assert.ok(texts(p).some((x) => x.text === 'Alex Rivera' && x.bold));
  const badge = p.find((x) => x.t === 'rect' && x.fill === '#0a66c2');
  assert.ok(badge && badge.w === badge.h, 'a square badge');
  assert.ok(texts(p).some((x) => x.text === 'in' && x.fill === '#ffffff'));
  assert.ok(texts(prims('linkedin', { handle: '@founder' })).some((x) => x.text === 'founder • 1st'), 'an @ is dropped from the role');
  assert.ok(texts(prims('linkedin', { handle: '' })).some((x) => x.text === 'Creator • 1st'));
  assert.deepEqual(templateCaption('linkedin'), { ink: '#191919', stroke: '#ffffff', hl: '#0a66c2', light: true });
  assert.equal(TEMPLATE_BG.linkedin, '#f3f2ef');
});

test('long text and long names stay inside the canvas, in both shapes', () => {
  const long = 'word '.repeat(19).trim();
  for (const t of ['podcast_show', 'quote', 'linkedin']) for (const [W, H] of [[1080, 1920], [1080, 1350]]) {
    const tp = templatePrims(tpl(t, { templateText: long, displayName: 'N'.repeat(30), handle: 'H'.repeat(30) }), W, H);
    for (const x of tp.prims.filter((q) => q.t === 'text')) assert.ok(x.x >= 0 && x.x + textWidth(x.text, x.size, x.bold) <= W + 1, `${t} ${W}x${H} "${x.text}"`);
    for (const x of tp.prims.filter((q) => q.t === 'rect')) assert.ok(x.x >= 0 && x.x + x.w <= W && x.y >= 0 && x.y + x.h <= tp.frame.card.y, `${t} rect`);
  }
});

test('the renderer draws the new templates with safe text', () => {
  for (const t of ['podcast_show', 'quote', 'linkedin']) {
    const ev = templateEvents(tpl(t, { displayName: 'a{\\fs999}b', templateText: 'x{\\p1}y' }), { duration: 5 });
    assert.ok(ev.includes('Dialogue: 3,') && ev.includes('\\p1'), t);
    assert.ok(!/\\fs999|\{\\p1\}y/.test(ev), t + ' text is cleaned');
  }
});
