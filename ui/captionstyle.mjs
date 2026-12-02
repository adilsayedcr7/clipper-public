// Draws the chosen caption look on the Studio's preview canvas. Pure: no imports, so the server tests can load it too.
// CAP_LOOKS mirrors PRESETS in src/captions.mjs (same sizes and colours); a test keeps the two lists in step.
// Not drawn here: the pop animation. The words are placed and coloured as the render does it.

export const SIZES = { S: 0.78, M: 1, L: 1.28 };
// Fonts the owner can pick for captions. '' keeps the look's own font. Each one is installed on macOS and was checked to render (not fall back) in the subtitle file.
// Granular caption sizes (pixels in a 1080-wide reel) for the Studio's size menu. S, M and L stay the fixed steps; a chosen size replaces them.
export const CAPTION_PX = Array.from({ length: 31 }, (_, i) => 40 + i * 4);
export const CAPTION_FONTS = ['', 'Arial Black', 'Arial', 'Arial Narrow', 'Impact', 'Georgia', 'Courier New', 'Avenir Next', 'Futura', 'Gill Sans', 'Helvetica Neue', 'Verdana', 'Trebuchet MS', 'Tahoma', 'Comic Sans MS', 'Times New Roman', 'Palatino', 'Rockwell', 'Chalkboard SE', 'Marker Felt', 'Copperplate', 'Noteworthy'];
const AMBER = '#ffb224', YELLOW = '#ffff00', LIME = '#39ff14';

export const CAP_LOOKS = {
  highlight: { font: 'Arial Black', size: 84, outline: 7, shadow: 2, hl: AMBER },
  plain: { font: 'Arial Black', size: 84, outline: 7, shadow: 2, hl: null },
  none: { font: 'Arial Black', size: 84, outline: 7, shadow: 2, hl: null },
  clean: { font: 'Arial', size: 76, outline: 3, shadow: 0, hl: null, upper: false },
  hormozi: { font: 'Arial Black', size: 92, outline: 8, shadow: 4, hl: YELLOW },
  yellow_pop: { font: 'Arial Black', size: 88, outline: 8, shadow: 3, hl: YELLOW },
  boxed: { font: 'Arial Black', size: 78, outline: 14, shadow: 0, hl: AMBER, box: '#000' },
  pill: { font: 'Arial Black', size: 78, outline: 24, shadow: 0, hl: AMBER, pill: 'rgba(20,20,20,0.88)' },
  lime_box: { font: 'Arial Black', size: 78, outline: 22, shadow: 0, hl: LIME, rim: { colour: LIME, extra: 8 } },
  one_word: { font: 'Arial Black', size: 124, outline: 9, shadow: 4, hl: null, group: 1, middle: true },
  buildup: { font: 'Arial Black', size: 76, outline: 7, shadow: 2, hl: null, group: 6 },
  fullline: { font: 'Arial Black', size: 84, outline: 7, shadow: 2, hl: null, reveal: false }, // reveal: false = every word of a caption is on screen from its first word
  fullline_hl: { font: 'Arial Black', size: 84, outline: 7, shadow: 2, hl: AMBER, reveal: false },
};

// Same grouping as the subtitle file: up to n words, a pause of more than maxGap starts a new group.
export function groupWords(words, n = 3, maxGap = 0.4) {
  const groups = [];
  for (const w of words) {
    const g = groups.at(-1);
    const lastWord = g?.items.at(-1)?.text ?? '';
    const endsSentence = /[.!?]$/.test(lastWord.trim());
    const same = g && Math.abs(w.start - g.items.at(-1).start) < 0.02;
    if (g && !w.brk && (!endsSentence || same) && ((g.items.length < n && w.start - g.end <= maxGap) || same)) { g.items.push(w); g.end = w.end; } else groups.push({ start: w.start, end: w.end, items: [w] });
  }
  groups.forEach((g, i) => { g.stop = Math.min(Math.max(g.end, g.start + 0.25), g.end + 0.15, g.start + 0.35 + 0.4 * g.items.length, groups[i + 1]?.start ?? Infinity); });
  return groups;
}

// The group on screen at time t and which of its words is being spoken.
// A paused preview with nothing said at t shows the nearest group instead, so the style can always be seen.
export function groupAt(groups, t, nearest, reveal = true) {
  let g = groups.find((x) => t >= x.start && t < x.stop);
  let live = !!g;
  if (!g && nearest && groups.length) { g = groups.reduce((a, b) => (Math.abs(b.start - t) < Math.abs(a.start - t) ? b : a)); live = false; }
  if (!g) return null;
  if (!live) return { items: g.items, hl: 0, hlEnd: 0 };
  // while playing, only the words spoken so far are on screen. Words that start together (one burst of speech) show together.
  let last = 0;
  g.items.forEach((w, i) => { if (w.start <= t) last = i; });
  const s = g.items[last].start;
  let first = last;
  while (first > 0 && s - g.items[first - 1].start < 0.02) first--;
  let end = last;
  while (end + 1 < g.items.length && g.items[end + 1].start - s < 0.02 && g.items[end + 1].start <= t) end++;
  return { items: reveal ? g.items.slice(0, end + 1) : g.items, hl: first, hlEnd: end }; // reveal false: the whole caption, with the spoken word lit
}

// A word's key: its start time and text. Saved in a clip's look as dropWords, so a removed caption stays removed on re-render.
export const wordKey = (w) => `${Number(w.start).toFixed(2)}|${String(w.text).slice(0, 40)}`;
// The words that are kept: everything except the removed ones. Kept words keep their own times, so nothing else moves.
export function applyDrops(words, drops) {
  if (!drops || !drops.length) return words;
  const gone = new Set(drops);
  return words.filter((w) => !gone.has(wordKey(w)));
}

// Words the owner broke a caption before: they start a new caption (brk is read by groupWords). Run before drops and shifts,
// because the keys are those of the words as transcribed.
export function applyBreaks(words, breaks) {
  if (!breaks || !breaks.length) return words;
  const at = new Set(breaks);
  return words.map((w) => (at.has(wordKey(w)) ? { ...w, brk: true } : w));
}

// Manual sync: every caption moved by the whole-reel shift, plus its own shift (wordShifts, by word key). Moves never go below 0.
export function applyShifts(words, globalShift = 0, wordShifts = {}) {
  if (!globalShift && !Object.keys(wordShifts || {}).length) return words;
  return words.map((w) => {
    const d = (globalShift || 0) + ((wordShifts || {})[wordKey(w)] || 0);
    const start = Math.max(0, w.start + d);
    return { ...w, start: +start.toFixed(3), end: +Math.max(start + 0.05, w.end + d).toFixed(3) };
  });
}

export const SAMPLE = [{ start: 0, end: 1, text: 'Captions' }, { start: 1, end: 2, text: 'look like' }, { start: 2, end: 3, text: 'this' }];

// ctx: the canvas context. top: where the caption's top edge sits (canvas pixels). k: canvas width / 1080.
// over: { ink, stroke, hl } (#rrggbb) from a template, so the words can be read on its canvas colour
export function drawCaption(ctx, group, styleName, sizeKey, top, cw, k, over = {}) {
  const p = CAP_LOOKS[styleName] || CAP_LOOKS.highlight;
  const fs = p.size * (over.sizePx ? over.sizePx / p.size : SIZES[sizeKey] || 1) * k; // over.sizePx (the size menu) replaces S, M and L
  const words = group.items.map((w) => (p.upper === false ? w.text : w.text.toUpperCase()));
  ctx.save();
  ctx.font = `${over.italic ? 'italic ' : ''}${over.bold === false ? '' : 'bold '}${fs}px "${over.font || p.font}", Arial, sans-serif`;
  ctx.textBaseline = 'top'; ctx.textAlign = 'left'; ctx.lineJoin = 'round'; ctx.miterLimit = 2;
  const space = ctx.measureText(' ').width, maxW = cw - 2 * 60 * k;
  const wid = words.map((w) => ctx.measureText(w).width);
  const lines = []; // each: { from, to } word indices
  let from = 0, lw = 0;
  words.forEach((_, i) => {
    const add = (i > from ? space : 0) + wid[i];
    if (i > from && lw + add > maxW) { lines.push({ from, to: i }); from = i; lw = wid[i]; } else lw += add;
  });
  lines.push({ from, to: words.length });
  const lineH = fs * 1.2;
  lines.forEach((ln, li) => {
    const text = words.slice(ln.from, ln.to).join(' ');
    const w = ctx.measureText(text).width, x0 = (cw - w) / 2, y = top + li * lineH;
    const stroke = (colour, px) => { ctx.strokeStyle = colour; ctx.lineWidth = px * 2 * k; ctx.strokeText(text, x0, y); };
    if (p.box) { const pad = p.outline * k, boxH = fs * 0.95 + pad * 2; ctx.fillStyle = over.box || p.box; ctx.fillRect(x0 - pad, y + fs * 0.45 - boxH / 2, w + pad * 2, boxH); }
    else if (p.pill) stroke(over.box || p.pill, p.outline);
    else if (p.rim) { stroke(over.box || p.rim.colour, p.outline + p.rim.extra); stroke(over.stroke || '#000', p.outline); }
    else if (p.outline) stroke(over.stroke || '#000', p.outline);
    if (p.shadow) { ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fillText(text, x0 + p.shadow * k, y + p.shadow * k); }
    for (let i = ln.from; i < ln.to; i++) { // each word on its own, so the spoken one can be coloured
      const before = words.slice(ln.from, i).join(' ');
      const x = x0 + (i > ln.from ? ctx.measureText(before + ' ').width : 0);
      ctx.fillStyle = p.hl && i >= group.hl && i <= (group.hlEnd ?? group.hl) ? over.hl || p.hl : over.ink || '#fff';
      ctx.fillText(words[i], x, y);
    }
    if (over.underline || over.strike) { // the preview's own lines; the render draws them with the subtitle file's tags
      const th = Math.max(2, fs * 0.06); ctx.fillStyle = over.ink || '#fff';
      if (over.underline) ctx.fillRect(x0, y + fs * 0.98, w, th);
      if (over.strike) ctx.fillRect(x0, y + fs * 0.52, w, th);
    }
  });
  ctx.restore();
}
