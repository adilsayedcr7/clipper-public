// The header of a template reel (X post, TikTok hook card, breaking news, podcast, quote, LinkedIn post): what is drawn and where.
// One layout for two drawers: the Studio's canvas preview draws these shapes, and the renderer turns the same shapes into
// subtitle drawing events, so the preview and the reel cannot disagree. Pure apart from the geometry import.
import { templateFrame } from './geometry.mjs';

export const TEMPLATE_LIST = [['x_light', 'X Light'], ['x_dark', 'X Dark'], ['tiktok_hook', 'TikTok Hook'], ['breaking_news', 'Breaking News'], ['podcast_show', 'Podcast'], ['quote', 'Quote'], ['linkedin', 'LinkedIn']];

// Which fields each template uses, and what the Studio calls them: [label, example]. A missing name or handle means the template has none;
// verified shows the tick box. The headline (templateText) is used by every template.
const XFIELDS = { name: ['Display name', 'Alex Rivera'], handle: ['Handle', '@alexrivera'], verified: true };
export const TEMPLATE_FIELDS = {
  x_light: XFIELDS, x_dark: XFIELDS,
  tiktok_hook: { handle: ['Handle', '@alexrivera'] },
  breaking_news: {},
  podcast_show: { name: ['Show name', 'The Founder Show'], handle: ['Host', '@alexrivera'] },
  quote: { name: ['Author', 'Alex Rivera'] },
  linkedin: { name: ['Display name', 'Alex Rivera'], handle: ['Role', 'Founder & CEO'] },
};

// The headline each template shows as an example. The Studio fills it in when a template is chosen: nothing is invented at render time.
export const SAMPLE_HEADLINE = {
  x_light: 'What is the single most valuable lesson you learned this year?',
  x_dark: 'The difference between top 1% creators and everyone else is consistency.',
  tiktok_hook: 'The #1 secret nobody tells you about building true wealth:',
  breaking_news: 'MAJOR BREAKTHROUGH CONFIRMED: REVOLUTIONARY UPDATE ANNOUNCED',
  podcast_show: 'Why most founders quit one year too early',
  quote: 'Consistency beats talent when talent does not show up.',
  linkedin: 'I was rejected 47 times before I landed my first client. Here is what changed.',
};
export const NEWS_SUB = 'SPECIAL COVERAGE • DEVELOPING STORY';
export const TIKTOK_BADGE = 'WAIT FOR IT';

// The subtitle renderer sizes a font by its whole line height (ascent + descent), not by its em square, so a font of size 40
// is drawn with an em of 40 / (ascent + descent). These are Arial's metrics; the canvas preview uses the same numbers.
const ASC = 0.905, DESC = 0.212;
export const EM = 1 / (ASC + DESC);

// Letter widths of Arial and Arial Bold, in em. Rough, but the same table feeds the preview and the render.
const table = (spec) => { const m = {}; for (const [chars, w] of spec) for (const c of chars) m[c] = w; return m; };
const REG = table([[' ', 0.278], ['ijl', 0.222], ['ft', 0.278], ['r', 0.333], ['I', 0.278], ['m', 0.833], ['w', 0.722], ['abdeghnopqu', 0.556], ['cksvxyz', 0.5], ['0123456789', 0.556],
  ['ABCDEFGHJKLMNOPQRSTUVXYZ', 0.68], ['W', 0.944], ['.,;:', 0.278], ['!', 0.278], ['?', 0.556], ['@', 1.015], ['#', 0.556], ['%', 0.889], ['()', 0.333], ['-', 0.333], ["'", 0.191], ['"', 0.355], ['•', 0.35], ['&', 0.667], ['$', 0.556], ['+', 0.584], ['/', 0.278]]);
const BOLD = table([[' ', 0.278], ['ijl', 0.278], ['ft', 0.333], ['r', 0.389], ['I', 0.278], ['m', 0.889], ['w', 0.778], ['bdghnopqu', 0.611], ['aekcsvxyz', 0.556], ['0123456789', 0.556],
  ['ABCDEFGHJKLMNOPQRSTUVXYZ', 0.7], ['W', 0.944], ['.,;:', 0.278], ['!', 0.333], ['?', 0.611], ['@', 0.975], ['#', 0.556], ['%', 0.889], ['()', 0.333], ['-', 0.333], ["'", 0.238], ['"', 0.474], ['•', 0.35], ['&', 0.722], ['$', 0.556], ['+', 0.584], ['/', 0.278]]);

// Width in pixels of `str` drawn at `size` (the renderer's font size).
export function textWidth(str, size, bold = false) {
  const t = bold ? BOLD : REG;
  let em = 0;
  for (const c of String(str)) em += t[c] ?? 0.6;
  return em * size * EM;
}

// Greedy wrap into lines no wider than maxPx, at most maxLines (the last line is cut with an ellipsis if text is left over).
export function wrapPx(text, maxPx, size, bold, maxLines) {
  const lines = [];
  let cur = '';
  for (const w of String(text).split(/\s+/).filter(Boolean)) {
    const next = cur ? cur + ' ' + w : w;
    if (cur && textWidth(next, size, bold) > maxPx) { lines.push(cur); cur = w; } else cur = next;
  }
  if (cur) lines.push(cur);
  if (lines.length <= maxLines) return lines;
  let last = lines.slice(maxLines - 1).join(' ');
  while (last.length > 1 && textWidth(last + '…', size, bold) > maxPx) last = last.slice(0, -1).trimEnd();
  return [...lines.slice(0, maxLines - 1), last + '…'];
}

const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 15);
// "@name": what the viewer sees as the handle
export function handleOf(handle, name) {
  const h = String(handle || '').trim().replace(/\s+/g, '').replace(/^@+/, '');
  return '@' + (h || slug(name) || 'creator');
}

// How the captions must be drawn so they can be read on the template's colour. null: leave the chosen look alone.
// light: the canvas is white, so dark ink, and the boxed looks (which assume a dark canvas) are drawn as plain text.
export function templateCaption(template) {
  if (template === 'x_light') return { ink: '#0f1419', stroke: '#ffffff', hl: '#1d9bf0', light: true };
  if (template === 'linkedin') return { ink: '#191919', stroke: '#ffffff', hl: '#0a66c2', light: true };
  if (template === 'x_dark' || template === 'tiktok_hook' || template === 'breaking_news' || template === 'podcast_show' || template === 'quote') return { ink: '#ffffff', stroke: '#000000', hl: '#ffe600', light: false };
  return null;
}

const CHECK = [[-0.5, 0.05], [-0.36, -0.09], [-0.14, 0.13], [0.34, -0.36], [0.48, -0.22], [-0.14, 0.41]]; // a check mark, in units of the badge radius

// The shapes of a template header in a W x H canvas, or null for no template.
// look: { template, templateText, displayName, handle, verified }.
// Shapes: rect { x, y, w, h, r, fill }, circle { cx, cy, r, fill }, poly { pts, fill }, text { x, cy, size, bold, fill, text } (x is the left edge, cy the middle of the line).
export function templatePrims(look, W, H) {
  const t = look?.template;
  if (!t || t === 'none') return null;
  const f = templateFrame(W, H), u = f.u, M = Math.round(64 * u);
  const avail = f.headerBottom - f.headerTop;
  const name = look.displayName || 'Creator', handle = handleOf(look.handle, name);
  const body = String(look.templateText || '').trim();
  const prims = [];
  const text = (x, cy, size, bold, fill, str) => prims.push({ t: 'text', x: Math.round(x), cy: Math.round(cy), size: Math.round(size), bold, fill, text: str });
  const start = (contentH) => f.headerTop + Math.max(0, Math.round((avail - contentH) / 2)); // the header is centred in its zone

  if (t === 'x_light' || t === 'x_dark') {
    const dark = t === 'x_dark';
    const c = dark ? { name: '#ffffff', handle: '#71767b', text: '#e7e9ea', avatar: '#334155', initial: '#e2e8f0' } : { name: '#0f1419', handle: '#64748b', text: '#0f1419', avatar: '#cbd5e1', initial: '#334155' };
    const rowH = 88 * u, gap = 26 * u, size = 54 * u, lh = 70 * u, maxPx = W - 2 * M;
    const maxLines = Math.max(1, Math.min(6, Math.floor((avail - rowH - gap) / lh)));
    const lines = body ? wrapPx(body, maxPx, size, false, maxLines) : [];
    const y0 = start(rowH + (lines.length ? gap + lines.length * lh : 0));
    const ar = 44 * u, ax = M + ar, ay = y0 + ar;
    prims.push({ t: 'circle', cx: Math.round(ax), cy: Math.round(ay), r: Math.round(ar), fill: c.avatar });
    const initial = name.trim()[0]?.toUpperCase() || 'C';
    text(ax - textWidth(initial, 40 * u, true) / 2, ay, 40 * u, true, c.initial, initial);
    const nx = M + 2 * ar + 22 * u, nsize = 40 * u;
    text(nx, y0 + 26 * u, nsize, true, c.name, name);
    if (look.verified) {
      const br = 16 * u, bx = nx + textWidth(name, nsize, true) + 10 * u + br, by = y0 + 26 * u;
      prims.push({ t: 'circle', cx: Math.round(bx), cy: Math.round(by), r: Math.round(br), fill: '#1d9bf0' });
      prims.push({ t: 'poly', pts: CHECK.map(([px, py]) => [Math.round(bx + px * br), Math.round(by + py * br)]), fill: '#ffffff' });
    }
    text(nx, y0 + 66 * u, 34 * u, false, c.handle, handle);
    lines.forEach((l, i) => text(M, y0 + rowH + gap + lh * i + lh / 2, size, false, c.text, l));
  } else if (t === 'tiktok_hook') {
    const pillH = 64 * u, gap1 = 30 * u, size = 66 * u, lh = 86 * u, gap2 = 14 * u, hh = 44 * u;
    const maxLines = Math.max(1, Math.min(5, Math.floor((avail - pillH - gap1 - gap2 - hh) / lh)));
    const lines = body ? wrapPx(body, W - 2 * M, size, true, maxLines) : [];
    const y0 = start(pillH + gap1 + lines.length * lh + gap2 + hh);
    const pw = textWidth(TIKTOK_BADGE, 34 * u, true) + 56 * u;
    prims.push({ t: 'rect', x: M, y: Math.round(y0), w: Math.round(pw), h: Math.round(pillH), r: Math.round(pillH / 2), fill: '#ef4444' });
    text(M + 28 * u, y0 + pillH / 2, 34 * u, true, '#ffffff', TIKTOK_BADGE);
    lines.forEach((l, i) => text(M, y0 + pillH + gap1 + lh * i + lh / 2, size, true, '#ffffff', l));
    text(M, y0 + pillH + gap1 + lines.length * lh + gap2 + hh / 2, 34 * u, false, '#a1a1aa', handle);
  } else if (t === 'breaking_news') {
    // Shaped like a news lower-third: a rounded red bar inset to the margins, a dark panel with a red edge for the headline, then the yellow sub-line.
    const barH = 84 * u, gap = 26 * u, size = 56 * u, lh = 72 * u, pad = 22 * u, gap2 = 20 * u, sh = 40 * u, ind = 34 * u, innerW = W - 2 * M;
    const maxLines = Math.max(1, Math.min(5, Math.floor((avail - barH - gap - 2 * pad - gap2 - sh) / lh)));
    const lines = body ? wrapPx(body.toUpperCase(), innerW - ind - 56 * u, size, true, maxLines) : [];
    const panelH = lines.length ? lines.length * lh + 2 * pad : 0;
    const y0 = start(barH + gap + panelH + gap2 + sh);
    prims.push({ t: 'rect', x: M, y: Math.round(y0), w: innerW, h: Math.round(barH), r: Math.round(14 * u), fill: '#dc2626' });
    prims.push({ t: 'circle', cx: Math.round(M + 36 * u), cy: Math.round(y0 + barH / 2), r: Math.round(10 * u), fill: '#ffffff' });
    text(M + 60 * u, y0 + barH / 2, 40 * u, true, '#ffffff', 'BREAKING NEWS');
    const lw = textWidth('LIVE', 28 * u, true) + 44 * u, lx = W - M - 22 * u - lw;
    prims.push({ t: 'rect', x: Math.round(lx), y: Math.round(y0 + (barH - 48 * u) / 2), w: Math.round(lw), h: Math.round(48 * u), r: Math.round(24 * u), fill: '#ffffff' });
    text(lx + 22 * u, y0 + barH / 2, 28 * u, true, '#dc2626', 'LIVE');
    const py = y0 + barH + gap;
    if (lines.length) {
      prims.push({ t: 'rect', x: M, y: Math.round(py), w: innerW, h: Math.round(panelH), r: Math.round(8 * u), fill: '#111a2b' });
      prims.push({ t: 'rect', x: M, y: Math.round(py), w: Math.round(10 * u), h: Math.round(panelH), r: 0, fill: '#dc2626' });
    }
    lines.forEach((l, i) => text(M + ind, py + pad + lh * i + lh / 2, size, true, '#ffffff', l));
    text(M, py + panelH + gap2 + sh / 2, 30 * u, true, '#facc15', NEWS_SUB);
  } else if (t === 'podcast_show') {
    // The show's name in an indigo pill, the topic as the headline, and the host underneath.
    const pillH = 60 * u, gap1 = 34 * u, size = 62 * u, lh = 80 * u, gap2 = 16 * u, hh = 42 * u;
    const maxLines = Math.max(1, Math.min(5, Math.floor((avail - pillH - gap1 - gap2 - hh) / lh)));
    const lines = body ? wrapPx(body, W - 2 * M, size, true, maxLines) : [];
    const y0 = start(pillH + gap1 + lines.length * lh + gap2 + hh);
    const show = name.toUpperCase();
    const pw = Math.min(W - 2 * M, textWidth(show, 30 * u, true) + 56 * u);
    prims.push({ t: 'rect', x: M, y: Math.round(y0), w: Math.round(pw), h: Math.round(pillH), r: Math.round(pillH / 2), fill: '#6366f1' });
    text(M + 28 * u, y0 + pillH / 2, 30 * u, true, '#ffffff', show);
    lines.forEach((l, i) => text(M, y0 + pillH + gap1 + lh * i + lh / 2, size, true, '#ffffff', l));
    text(M, y0 + pillH + gap1 + lines.length * lh + gap2 + hh / 2, 34 * u, false, '#a1a1aa', 'Hosted by ' + handle);
  } else if (t === 'quote') {
    // Quiet on purpose: a big amber quote mark, the quote in light type, then the author. No card, no badge.
    const markH = 80 * u, gap = 16 * u, size = 58 * u, lh = 80 * u, gap2 = 28 * u, ah = 48 * u;
    const maxLines = Math.max(1, Math.min(5, Math.floor((avail - markH - gap - gap2 - ah) / lh)));
    const lines = body ? wrapPx(body, W - 2 * M, size, false, maxLines) : [];
    const y0 = start(markH + gap + lines.length * lh + gap2 + ah);
    text(M, y0 + markH / 2 + 44 * u, 200 * u, true, '#f59e0b', '“'); // the mark sits high in its line, so the line is centred low
    lines.forEach((l, i) => text(M, y0 + markH + gap + lh * i + lh / 2, size, false, '#f4f4f5', l));
    const ey = y0 + markH + gap + lines.length * lh; // a short amber rule between the quote and its author
    prims.push({ t: 'rect', x: M, y: Math.round(ey + gap2 / 2 - 2 * u), w: Math.round(96 * u), h: Math.round(4 * u), r: Math.round(2 * u), fill: '#f59e0b' });
    text(M, ey + gap2 + ah / 2, 38 * u, false, '#a1a1aa', '— ' + name);
  } else if (t === 'linkedin') {
    // Like an X post, but with the role line and the blue "in" badge. The Handle field is the role ("Founder & CEO").
    const rowH = 96 * u, gap = 28 * u, size = 52 * u, lh = 68 * u, maxPx = W - 2 * M;
    const maxLines = Math.max(1, Math.min(6, Math.floor((avail - rowH - gap) / lh)));
    const lines = body ? wrapPx(body, maxPx, size, false, maxLines) : [];
    const y0 = start(rowH + (lines.length ? gap + lines.length * lh : 0));
    const ar = 44 * u, ax = M + ar, ay = y0 + ar;
    prims.push({ t: 'circle', cx: Math.round(ax), cy: Math.round(ay), r: Math.round(ar), fill: '#cbd5e1' });
    const initial = name.trim()[0]?.toUpperCase() || 'C';
    text(ax - textWidth(initial, 40 * u, true) / 2, ay, 40 * u, true, '#334155', initial);
    const nx = M + 2 * ar + 22 * u;
    text(nx, y0 + 26 * u, 38 * u, true, '#191919', name);
    text(nx, y0 + 66 * u, 30 * u, false, '#666666', (String(look.handle || '').trim().replace(/^@+/, '') || 'Creator') + ' • 1st');
    const bs = 56 * u;
    prims.push({ t: 'rect', x: Math.round(W - M - bs), y: Math.round(y0 + 6 * u), w: Math.round(bs), h: Math.round(bs), r: Math.round(10 * u), fill: '#0a66c2' });
    text(W - M - bs + (bs - textWidth('in', 38 * u, true)) / 2, y0 + 6 * u + bs / 2, 38 * u, true, '#ffffff', 'in');
    lines.forEach((l, i) => text(M, y0 + rowH + gap + lh * i + lh / 2, size, false, '#191919', l));
  }
  return { frame: f, prims, caption: templateCaption(t) };
}

// ---- the canvas preview ----
const rr = (ctx, x, y, w, h, r) => {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
};

// Draws the shapes onto a canvas that shows the W-wide reel at `scale` (canvas width / W).
export function drawTemplate(ctx, tp, scale) {
  if (!tp) return;
  ctx.save();
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  for (const p of tp.prims) {
    if (p.t === 'rect') { ctx.fillStyle = p.fill; rr(ctx, p.x * scale, p.y * scale, p.w * scale, p.h * scale, p.r * scale); ctx.fill(); }
    else if (p.t === 'circle') { ctx.fillStyle = p.fill; ctx.beginPath(); ctx.arc(p.cx * scale, p.cy * scale, p.r * scale, 0, Math.PI * 2); ctx.fill(); }
    else if (p.t === 'poly') { ctx.fillStyle = p.fill; ctx.beginPath(); p.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x * scale, y * scale) : ctx.moveTo(x * scale, y * scale))); ctx.closePath(); ctx.fill(); }
    else if (p.t === 'text') {
      const em = p.size * EM * scale;
      ctx.font = `${p.bold ? 'bold ' : ''}${em}px Arial, Helvetica, sans-serif`;
      ctx.fillStyle = p.fill;
      ctx.fillText(p.text, p.x * scale, p.cy * scale + ((ASC - DESC) / 2) * em); // the line's middle is where the renderer centres it
    }
  }
  ctx.restore();
}
