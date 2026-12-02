import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFcList, installedFonts, setInstalledFonts } from '../src/fonts.mjs';
import { cleanLook, defaultLook, CAPTION_FONTS } from '../src/look.mjs';
import { buildAss } from '../src/captions.mjs';

const dur = 30;
const look = (patch) => cleanLook({ captionFont: 'Zapfino', ...patch }, defaultLook(), dur);

test('parseFcList keeps the first name of each family, sorted, without repeats', () => {
  const out = parseFcList('Arial\nArial Narrow,Arial\nGurmukhi MN,गुरुमुखी एमएन,ਗੁਰਮੁਖੀ ਐਮਐੱਨ\nHelvetica Neue\nHelvetica Neue\nMukta Malar,मुक्ता मलार,Mukta Malar Medium\n  Zapfino  \n');
  assert.deepEqual(out, ['Arial', 'Arial Narrow', 'Gurmukhi MN', 'Helvetica Neue', 'Mukta Malar', 'Zapfino']);
});

test('parseFcList refuses hidden system fonts and names that could break a subtitle file or a font string', () => {
  const bad = ['.SF Georgian Rounded', 'Evil{\\fs1}Font', 'Back\\slash', 'Quote"d', '', '   ', 'A'.repeat(61), '-Leading dash', 'Line\rbreak'];
  assert.deepEqual(parseFcList(bad.join('\n')), []);
  assert.deepEqual(parseFcList(undefined), []);
});

test('an installed font is accepted for the captions, anything else falls back', () => {
  try {
    setInstalledFonts(['Zapfino', 'Skia']);
    assert.equal(look({}).captionFont, 'Zapfino');
    assert.equal(look({ captionFont: 'Skia' }).captionFont, 'Skia');
    assert.equal(look({ captionFont: 'Not Installed' }).captionFont, '', 'unknown: back to the look\'s own font');
    for (const evil of ['Evil,Font', 'A\nB', '{\\fs1}', 'Zapfino,Bold', 42, null, {}, ['Zapfino']]) assert.equal(look({ captionFont: evil }).captionFont, '', JSON.stringify(evil));
    assert.equal(look({ captionFont: 'Impact' }).captionFont, 'Impact', 'the listed fonts need no system list');
    assert.equal(look({ captionFont: '' }).captionFont, '');
  } finally { setInstalledFonts(null); }
});

test('without a system list the listed fonts still work and others are refused', () => {
  try {
    setInstalledFonts([]);
    assert.equal(look({ captionFont: 'Futura' }).captionFont, 'Futura');
    assert.equal(look({ captionFont: 'Zapfino' }).captionFont, '');
  } finally { setInstalledFonts(null); }
});

test('the chosen installed font goes into the subtitle file as the font name', () => {
  const ass = buildAss([{ start: 0, end: 1, text: 'hi' }], 1380, 1080, 1920, true, { font: 'Zapfino' });
  assert.match(ass, /^Style: Cap,Zapfino,/m);
});

test('the real system list has the usual fonts, and every name in it is safe', (t) => {
  setInstalledFonts(null);
  const real = installedFonts();
  if (!real.size) return t.skip('fc-list is not installed here');
  assert.ok(real.size > 100, 'a Mac has hundreds of font families, got ' + real.size);
  for (const f of ['Arial', 'Helvetica Neue', 'Georgia']) assert.ok(real.has(f), f);
  assert.ok([...real].every((n) => !/[,{}\\"\n]/.test(n) && !n.startsWith('.')));
  assert.ok(CAPTION_FONTS.filter(Boolean).every((f) => real.has(f)), 'every listed caption font is installed');
});
