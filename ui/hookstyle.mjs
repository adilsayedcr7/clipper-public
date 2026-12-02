// Draws the chosen hook banner on the Studio's preview canvas. Pure: no imports, so the server tests can load it too.
// HOOK_SPECS mirrors the table in src/hooks.mjs (same sizes, colours and line lengths); a test keeps the two in step.
// Not drawn here: the fade. In the render the banner shows for the first 4 seconds of the clip.

export const SHOW_SEC = 4;

export const HOOK_SPECS = {
  pill: { fill: '#ffffff', ink: '#000000', sub: '#555555', fs: 50, bord: 26, max: 26 },
  card_light: { fill: '#ffffff', ink: '#000000', sub: '#808080', fs: 46, bord: 30, max: 30 },
  card_dark: { fill: '#0f2032', ink: '#ffffff', sub: '#8ba5b9', fs: 46, bord: 30, max: 30 },
};
export const NEWS = { bar: 132, label: 46, fs: 46, tab: 250, red: '#c82626', yellow: '#ffe600', max: 30 };

export const clean = (t) => String(t ?? '').replace(/[{}\\\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();

// Breaks text into lines of at most `max` characters, never inside a word.
export function wrap(text, max) {
  const lines = [];
  let cur = '';
  for (const w of clean(text).split(' ').filter(Boolean)) {
    if (cur && (cur + ' ' + w).length > max) { lines.push(cur); cur = w; } else cur = cur ? cur + ' ' + w : w;
  }
  if (cur) lines.push(cur);
  return lines;
}

// hook = { template, text, handle }. font: the caption look's font (the render draws hooks in it). cw: canvas width. k: cw / 1080.
// H1080 is the reel height in the same 1080-wide units (1920). Returns true if anything was drawn.
export function drawHook(ctx, hook, font, cw, k, reelH = 1920) {
  const text = clean(hook?.text);
  if (!hook || hook.template === 'none' || !text) return false;
  const y = reelH * 0.045 * k;
  ctx.save();
  ctx.textBaseline = 'top'; ctx.textAlign = 'left'; ctx.lineJoin = 'round'; ctx.miterLimit = 2;
  if (hook.template === 'news') {
    const n = NEWS, bar = n.bar * k;
    ctx.fillStyle = n.red; ctx.fillRect(0, y, cw, bar);
    ctx.fillStyle = n.yellow; ctx.fillRect(0, y, n.tab * k, bar);
    ctx.fillStyle = '#000'; ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
    // The label shrinks to fit its tab. The browser's font metrics run wider than the render's, so this keeps the preview inside the tab.
    let lf = n.label * k; ctx.font = `bold ${lf}px "${font}", Arial, sans-serif`;
    const room = n.tab * k - 24 * k;
    if (ctx.measureText('BREAKING').width > room) { lf *= room / ctx.measureText('BREAKING').width; ctx.font = `bold ${lf}px "${font}", Arial, sans-serif`; }
    ctx.fillText('BREAKING', (n.tab * k) / 2, y + bar / 2);
    const lines = wrap(text, n.max).slice(0, 2);
    ctx.fillStyle = '#fff'; ctx.font = `bold ${n.fs * k}px "${font}", Arial, sans-serif`; ctx.textAlign = 'left';
    const lh = n.fs * k * 1.2, top = y + bar / 2 - (lines.length * lh) / 2 + lh / 2;
    lines.forEach((l, i) => ctx.fillText(l, 280 * k, top + i * lh));
    ctx.restore();
    return true;
  }
  const spec = HOOK_SPECS[hook.template];
  if (!spec) { ctx.restore(); return false; }
  const handle = clean(hook.handle).replace(/^@+/, '');
  const rows = []; // { text, fs, colour }
  if (handle && hook.template !== 'pill') rows.push({ text: '@' + handle, fs: spec.fs * 0.72, colour: spec.sub });
  for (const l of wrap(text, spec.max).slice(0, 4)) rows.push({ text: l, fs: spec.fs, colour: spec.ink });
  const lineH = (r) => r.fs * k * 1.2;
  let top = y + spec.bord * k;
  const placed = rows.map((r) => { const o = { ...r, top }; top += lineH(r); return o; });
  const widthOf = (r) => { ctx.font = `bold ${r.fs * k}px "${font}", Arial, sans-serif`; return ctx.measureText(r.text).width; };
  for (const r of placed) { // the card: each line stroked thickly in the card colour, so the outlines join into one rounded shape
    ctx.font = `bold ${r.fs * k}px "${font}", Arial, sans-serif`;
    ctx.strokeStyle = spec.fill; ctx.lineWidth = spec.bord * 2 * k;
    ctx.strokeText(r.text, (cw - widthOf(r)) / 2, r.top);
  }
  for (const r of placed) {
    ctx.font = `bold ${r.fs * k}px "${font}", Arial, sans-serif`;
    ctx.fillStyle = spec.fill; ctx.fillText(r.text, (cw - widthOf(r)) / 2, r.top);
    ctx.fillStyle = r.colour; ctx.fillText(r.text, (cw - widthOf(r)) / 2, r.top);
  }
  ctx.restore();
  return true;
}
