// words: [{ start, end, text }] in seconds. Returns an ASS subtitle file showing 1 to 3 words at a time.
const stamp = (s) => {
  const cs = Math.round(s * 100);
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${Math.floor(cs / 360000)}:${p(Math.floor(cs / 6000) % 60)}:${p(Math.floor(cs / 100) % 60)}.${p(cs % 100)}`;
};

export function groupWords(words, maxWords = 3, maxGap = 0.4, keepItems = false) {
  const lines = [];
  for (const w of words) {
    const last = lines.at(-1);
    // words that start together share a group even past maxWords, so no word is cut off from its burst
    const same = last && Math.abs(w.start - (last.items?.at(-1)?.start ?? last.start)) < 0.02;
    const lastWord = last ? (last.items?.at(-1)?.text ?? last.text.split(' ').at(-1) ?? '') : '';
    const endsSentence = /[.!?]$/.test(lastWord.trim());
    if (last && !w.brk && (!endsSentence || same) && ((last.words < maxWords && w.start - last.end <= maxGap) || same)) {
      last.text += ' ' + w.text;
      last.end = w.end;
      last.words++;
      if (keepItems) last.items.push(w);
    } else lines.push({ start: w.start, end: w.end, text: w.text, words: 1, ...(keepItems ? { items: [w] } : {}) });
  }
  return lines;
}

const AMBER = '{\\1c&H24B2FF&}'; // #ffb224, the screen's one accent, in the subtitle file's BGR order
const YELLOW = '{\\1c&H0000FFFF&}';
const LIME = '{\\1c&H14FF39&}'; // #39ff14
const WHITE = '{\\1c&HFFFFFF&}';
const clean = (t, upper = true) => (upper ? t.toUpperCase() : t).replace(/[{}\\\n]/g, '');

// Caption looks. size is the font size in a 1080-wide reel; outline and shadow are in the same units.
// hl: the colour tag of the word being spoken (null = no highlight, each line stays white).
// A pill is a very thick outline in a dark colour: the outline has rounded corners, so it reads as a rounded box.
// box: draw each caption twice, a coloured thick outline underneath and a black one on top, for a coloured rim.
export const PRESETS = {
  highlight: { font: 'Arial Black', size: 84, outline: 7, shadow: 2, hl: AMBER },
  plain: { font: 'Arial Black', size: 84, outline: 7, shadow: 2, hl: null },
  clean: { font: 'Arial', size: 76, outline: 3, shadow: 0, hl: null, upper: false },
  hormozi: { font: 'Arial Black', size: 92, outline: 8, shadow: 4, hl: YELLOW },
  yellow_pop: { font: 'Arial Black', size: 88, outline: 8, shadow: 3, hl: YELLOW, pop: true },
  boxed: { font: 'Arial Black', size: 78, outline: 14, shadow: 0, hl: AMBER, borderStyle: 3, outlineColour: '&H00000000' },
  pill: { font: 'Arial Black', size: 78, outline: 24, shadow: 0, hl: AMBER, outlineColour: '&H1E141414' },
  lime_box: { font: 'Arial Black', size: 78, outline: 22, shadow: 0, hl: LIME, outlineColour: '&H00000000', rim: { colour: '{\\3c&H14FF39&}', extra: 8 } },
  one_word: { font: 'Arial Black', size: 124, outline: 9, shadow: 4, hl: null, group: 1, pop: true, middle: true },
  // buildup: words are added as they are spoken and stay until the caption ends, up to 6 words (the others clear after 3)
  buildup: { font: 'Arial Black', size: 76, outline: 7, shadow: 2, hl: null, group: 6 },
  // reveal: false = a static caption: every word of it is on screen for the whole caption, not added as it is spoken
  fullline: { font: 'Arial Black', size: 84, outline: 7, shadow: 2, hl: null, reveal: false },
  fullline_hl: { font: 'Arial Black', size: 84, outline: 7, shadow: 2, hl: AMBER, reveal: false },
  none: { font: 'Arial Black', size: 84, outline: 7, shadow: 2, hl: null }, // no spoken captions: the reel passes no words, so this only sets the look of the hook banners' neighbours; kept so every style has a preset
};
export const SIZES = { S: 0.78, M: 1, L: 1.28 };

// marginV = distance of the caption's top edge from the top of the frame (W x H).
// highlight: the old on/off flag (true = the amber preset, false = plain). style.preset, when given, wins.
// style = { preset, size: 'S'|'M'|'L', extra: raw Dialogue lines appended (used by hook banners) }
export function buildAss(words, marginV = 1380, W = 1080, H = 1920, highlight = true, style = {}) {
  const p0 = PRESETS[style.preset] || PRESETS[highlight ? 'highlight' : 'plain'];
  const p = style.font ? { ...p0, font: style.font } : p0; // style.font: the owner's pick in the Studio, from CAPTION_FONTS
  // style.ink / stroke / hl (#rrggbb) recolour the text, its outline and the lit word: a template on a white canvas needs dark ink
  const bgr = (h) => (String(h).slice(5, 7) + String(h).slice(3, 5) + String(h).slice(1, 3)).toUpperCase();
  const ink = style.ink ? `&H00${bgr(style.ink)}` : '&H00FFFFFF', stroke = style.stroke ? `&H00${bgr(style.stroke)}` : '&H00000000';
  const inkTag = style.ink ? `{\\1c&H${bgr(style.ink)}&}` : WHITE, hlTag = p.hl && style.hl ? `{\\1c&H${bgr(style.hl)}&}` : p.hl;
  const outlineCol = style.box ? (p.borderStyle === 3 ? `&H00${bgr(style.box)}` : (p.outlineColour && p.outlineColour.startsWith('&H1E') ? `&H1E${bgr(style.box)}` : `&H00${bgr(style.box)}`)) : (p.outlineColour || stroke);
  const rimCol = style.box ? `{\\3c&H${bgr(style.box)}&}` : (p.rim ? p.rim.colour : '');
  const k = (Math.min(W, H) / 1080) * (style.sizePx > 0 ? style.sizePx / p.size : SIZES[style.size] || 1); // style.sizePx (the Studio's size menu) replaces S, M and L
  // bold, italic, underline and strikethrough from the Studio go on the caption lines only, so hook banners and templates keep their own
  const flags = (style.bold === false ? '\\b0' : '') + (style.italic ? '\\i1' : '') + (style.underline ? '\\u1' : '') + (style.strike ? '\\s1' : '');
  const fmt = flags ? `{${flags}}` : '';
  const px = (n) => Math.round(n * k);
  const head = `[Script Info]
ScriptType: v4.00+
PlayResX: ${W}
PlayResY: ${H}

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, BackColour, Bold, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV
Style: Cap,${p.font},${px(p.size)},${ink},${outlineCol},&H80000000,-1,${p.borderStyle || 1},${px(p.outline)},${px(p.shadow)},8,60,60,${marginV}

[Events]
Format: Layer, Start, End, Style, Text
`;
  const upper = p.upper !== false;
  const events = [];
  const emit = (a, b, body) => {
    const text = fmt + body;
    if (p.rim) { events.push([a, b, `{\\bord${px(p.outline + p.rim.extra)}}${rimCol}${text}`, 0]); events.push([a, b, text, 1]); } else events.push([a, b, text, 0]);
  };
  if (style.staticText) {
    const dur = style.duration || 3600;
    emit(0, dur, clean(style.staticText, upper));
    const lines = events.map(([a, b, t, layer]) => `Dialogue: ${layer},${stamp(a)},${stamp(b)},Cap,${t}`).join('\n');
    return head + lines + '\n' + (style.extra ? style.extra + '\n' : '');
  }
  const groups = groupWords(words, p.group || 3, 0.4, true);
  groups.forEach((g, gi) => {
    // a group never runs over the next one, and always shows for at least 0.25 s
    // and a caption never hangs on screen more than 0.15 s after its last word: no captions over a long pause
    const stop = Math.min(Math.max(g.end, g.start + 0.25), g.end + 0.15, g.start + 0.35 + 0.4 * g.items.length, groups[gi + 1]?.start ?? Infinity); // a caption never outstays its words
    const pop = p.pop ? '{\\fscx62\\fscy62\\t(0,110,\\fscx100\\fscy100)}' : '';
    if (p.reveal === false && !p.hl) { emit(g.start, stop, pop + g.items.map((y) => clean(y.text, upper)).join(' ')); return; } // static: the whole caption at once
    // Words appear as they are heard (unless reveal is false). Words that start together (one burst of speech) appear together.
    const clusters = [];
    g.items.forEach((x, i) => { const c = clusters.at(-1); if (c && x.start - c.start < 0.02) c.last = i; else clusters.push({ start: x.start, first: i, last: i }); });
    clusters.forEach((c, ci) => {
      const next = Math.max(clusters[ci + 1]?.start ?? stop, c.start + 0.05); // a burst stays until the next one starts
      const shown = p.reveal === false ? g.items : g.items.slice(0, c.last + 1);
      if (!p.hl) { emit(c.start, next, pop + shown.map((y) => clean(y.text, upper)).join(' ')); return; }
      const bump = p.pop ? '\\fscx100\\fscy100\\t(0,90,\\fscx118\\fscy118)\\t(90,190,\\fscx100\\fscy100)' : '';
      const on = p.pop ? hlTag.replace('}', bump + '}') : hlTag;
      const off = p.pop ? inkTag.replace('}', '\\fscx100\\fscy100}') : inkTag;
      const text = shown.map((y, j) => (j >= c.first && j <= c.last ? on + clean(y.text, upper) + off : clean(y.text, upper))).join(' ');
      emit(c.start, next, text);
    });
  });
  const lines = events.map(([a, b, t, layer]) => `Dialogue: ${layer},${stamp(a)},${stamp(b)},Cap,${t}`).join('\n');
  return head + lines + '\n' + (style.extra ? style.extra + '\n' : '');
}

// whisper-cli -oj -ml 1 -sow output -> words. Drops sound tags like [BLANK_AUDIO] and (music).
// Words from Whisper's phrases. Whisper's own per-word times are guesses (a word can be shown lasting seconds), but a phrase's
// start comes with the speech detector and is reliable, so each phrase's words are spread over it by their letter count.
// A phrase is never allowed to run longer than about half a second a word: its end is the least trustworthy part.
export function wordsFromPhrases(json, { perWord = 0.55 } = {}) {
  const out = [];
  let run = 0;
  for (const s of json.transcription || []) {
    const text = String(s.text || '').trim();
    if (!text || /^[\[(*\u266a]/.test(text)) continue; // sound tags like [BLANK_AUDIO] and (music)
    const toks = text.split(/\s+/).filter((t) => /[\p{L}\p{N}]/u.test(t));
    if (!toks.length) continue;
    const start = s.offsets.from / 1000;
    let end = s.offsets.to / 1000; // a phrase keeps its whole length: cutting it short squeezed its words into the start
    if (!(end > start)) end = start + 0.3 * toks.length;
    const weights = toks.map((t) => t.replace(/[^\p{L}\p{N}]/gu, '').length + 1), total = weights.reduce((a, b) => a + b, 0);
    let t0 = start;
    toks.forEach((t, i) => {
      const d = ((end - start) * weights[i]) / total;
      run = out.at(-1)?.text.toLowerCase() === t.toLowerCase() ? run + 1 : 1;
      if (run <= 2) out.push({ start: +t0.toFixed(3), end: +(t0 + d).toFixed(3), text: t }); // a word repeated in a loop is Whisper's usual hallucination
      t0 += d;
    });
  }
  return out;
}

export function wordsFromWhisper(json) {
  const out = [];
  let run = 0;
  for (const s of json.transcription || []) {
    const w = { start: s.offsets.from / 1000, end: s.offsets.to / 1000, text: String(s.text || '').trim() };
    if (!w.text || /^[\[(*♪]/.test(w.text) || /[\])*]$/.test(w.text)) continue; // sound tags like [BLANK_AUDIO] and (music)
    if (!Number.isFinite(w.start) || !Number.isFinite(w.end) || w.end <= w.start) continue; // ghost words with no duration
    if (!/[\p{L}\p{N}]/u.test(w.text)) continue; // punctuation alone
    run = out.at(-1)?.text.toLowerCase() === w.text.toLowerCase() ? run + 1 : 1;
    if (run > 2) continue; // a word repeated in a loop (Whisper's usual hallucination)
    out.push(w);
  }
  return out;
}
