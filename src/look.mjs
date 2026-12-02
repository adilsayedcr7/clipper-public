// A "look" is every choice that changes how a clip is drawn. It is saved in the clip's meta.json and sent by the Studio.
// cleanLook turns anything (a form, a saved file, a stranger's request) into a complete look with safe values.
export const LAYOUTS = ['fit', 'crop', 'stack', 'split', 'trio', 'pip'];
export const CAPTION_STYLES = ['highlight', 'plain', 'clean', 'hormozi', 'yellow_pop', 'boxed', 'pill', 'lime_box', 'one_word', 'buildup', 'fullline', 'fullline_hl', 'none']; // none: no spoken captions (hook banners and templates still show)
export const CAPTION_POS = ['auto', 'top', 'middle', 'bottom'];
export const CAPTION_SIZES = ['S', 'M', 'L'];
import { CAPTION_FONTS } from '../ui/captionstyle.mjs';
import { installedFonts } from './fonts.mjs';
export { CAPTION_FONTS };
export const HOOKS = ['none', 'pill', 'card_light', 'card_dark', 'news'];
export const TEMPLATES = ['none', 'x_light', 'x_dark', 'tiktok_hook', 'breaking_news', 'podcast_show', 'quote', 'linkedin']; // full-frame templates: a header, a 16:9 card, captions below
export const CANVAS_MODES = ['blur', 'color', 'gradient'];
export const MIN_LENGTH = 3; // shortest clip, in seconds
const DROP_KEY = /^-?\d+\.\d{2}\|.{0,40}$/; // a word key: start time and text (see wordKey in ui/captionstyle.mjs)
export const MAX_DROPS = 6000;
export const SHIFT_LIMIT = 2; // seconds a caption may be moved by hand
// The captions the owner removed: only well-formed keys, no repeats.

const num = (v, lo, hi, fallback) => (Number.isFinite(Number(v)) && v !== '' && v !== null ? Math.min(hi, Math.max(lo, Number(v))) : fallback);
const pick = (v, list, fallback) => (list.includes(v) ? v : fallback);
const colour = (v, fallback) => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v.toLowerCase() : fallback);
// emoji and joiners are removed: the subtitle renderer cannot draw colour emoji and would show empty boxes
const text = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f{}\\]|\p{Extended_Pictographic}|[\uFE0F\u200D\u20E3]/gu, '').replace(/\s+/g, ' ').trim().slice(0, max) : '');

// a webcam box as fractions of the frame, or null when it is missing or unusable
export function cleanBox(b) {
  if (!b || typeof b !== 'object') return null;
  const x = num(b.x, 0, 1, NaN), y = num(b.y, 0, 1, NaN), w = num(b.w, 0, 1, NaN), h = num(b.h, 0, 1, NaN);
  if ([x, y, w, h].some(Number.isNaN) || w < 0.05 || h < 0.05) return null;
  const t = (n) => +n.toFixed(4);
  return { x: t(x), y: t(y), w: t(Math.min(w, 1 - x)), h: t(Math.min(h, 1 - y)) };
}

// The Studio options that make sense as a default for every new clip, set on the Settings screen (Reel defaults). Per-clip things
// (trim, webcam boxes, headline text, hook, template, caption sync) are not here.
export const REEL_DEFAULT_KEYS = ['punchIn', 'removePauses', 'layout', 'cropX', 'zoom', 'stackFill', 'pipZoom', 'pipY', 'canvas', 'captionStyle', 'captionColor', 'captionBoxColor', 'captionPos', 'captionSize', 'captionFont', 'captionSizePx', 'captionBold', 'captionItalic', 'captionUnderline', 'captionStrike', 'audio'];
// The Stacked / Whole frame switch (sidebar, Make) picks the family of layouts; the reel default picks the variant inside it.
// Split and trio need extra boxes drawn per clip, so they are never a default.
export const layoutFor = (job, want) => { const family = job === 'stack' ? ['stack', 'pip'] : ['fit', 'crop']; return family.includes(want) ? want : family[0]; };
const onlyReelKeys = (o) => Object.fromEntries(REEL_DEFAULT_KEYS.filter((k) => o && typeof o === 'object' && k in o).map((k) => [k, o[k]]));
// anything in -> the complete, checked set of reel defaults (missing or broken values become the built-in ones)
export const cleanReelDefaults = (input, cfg = {}) => onlyReelKeys(cleanLook(onlyReelKeys(input), builtinLook(cfg), 1e9));

// The look a new clip starts from: the built-in one with the owner's reel defaults on top.
export function defaultLook(cfg = {}) {
  const base = builtinLook(cfg);
  return cfg.reelDefaults ? { ...base, ...onlyReelKeys(cleanLook(onlyReelKeys(cfg.reelDefaults), base, 1e9)) } : base;
}

function builtinLook(cfg = {}) {
  return {
    layout: cfg.layout === 'fit' ? 'fit' : 'stack', cam: null, guestCam: null, thirdCam: null, zoom: Math.min(1.5, Math.max(1, cfg.zoom ?? 1)), cropX: 0.5, stackFill: cfg.stackFill ?? 0.75,
    canvas: { mode: null, color: '#000000', padding: 0, radius: 0 },
    captionStyle: cfg.captionStyle ?? 'highlight', captionPos: 'auto', captionSize: 'M', captionFont: '',
    captionColor: '', captionBoxColor: '', // custom font and box colors (#rrggbb); '' keeps the style's default
    captionSizePx: null, captionBold: true, captionItalic: false, captionUnderline: false, captionStrike: false, // a size in pixels replaces S, M and L
    start: 0, end: null,
    removePauses: false, // shorten pauses between words (jump cuts): see keepRanges in src/align.mjs
    punchIn: false, // a small push toward the streamer on loud moments: see src/punch.mjs
    captionShift: 0, wordShifts: {}, // manual sync, see applyShifts
    breakWords: [], // words a caption was broken before in the Studio: word keys, see wordKey
    dropWords: [], // captions the owner removed in the Studio: word keys, see wordKey
    hook: { template: 'none', text: '', handle: '' }, // the older 4 second banner: still drawn for clips that have one
    template: 'none', templateText: '', displayName: '', handle: '', verified: true,
    staticCaption: '', // a single line that stays on screen for the whole clip
    audio: { volume: 1, riser: false, riserDur: 5, riserPeak: 0.85 },
  };
}

// input over base (the clip's saved look): every field is checked; a missing field keeps the saved value.
// duration: length of the source footage in seconds, so start and end stay inside it.
// Manual sync: a whole-reel shift in seconds (-1 to 1) and a shift per word key (-2 to 2). Anything else is dropped.
const cleanShifts = (v, fallback) => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return fallback || {};
  const out = {};
  for (const [k, n] of Object.entries(v)) if (DROP_KEY.test(k) && Number.isFinite(+n) && +n !== 0 && Object.keys(out).length < MAX_DROPS) out[k] = Math.max(-SHIFT_LIMIT, Math.min(SHIFT_LIMIT, +(+n).toFixed(3)));
  return out;
};
const cleanDrops = (v, fallback) => (Array.isArray(v) ? [...new Set(v.filter((k) => typeof k === 'string' && DROP_KEY.test(k)))].slice(0, MAX_DROPS) : fallback || []);

export function cleanLook(input = {}, base = defaultLook(), duration = Infinity) {
  const i = input || {};
  const c = i.canvas || {}, h = i.hook || {}, a = i.audio || {};
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const out = {
    dropWords: cleanDrops(i.dropWords, base.dropWords),
    breakWords: cleanDrops(i.breakWords, base.breakWords),
    captionShift: Number.isFinite(+i.captionShift) ? Math.max(-1, Math.min(1, +(+i.captionShift).toFixed(3))) : (base.captionShift || 0),
    wordShifts: cleanShifts(i.wordShifts, base.wordShifts),
    layout: pick(i.layout, LAYOUTS, base.layout),
    cam: has(i, 'cam') ? cleanBox(i.cam) : base.cam,
    guestCam: has(i, 'guestCam') ? cleanBox(i.guestCam) : base.guestCam,
    thirdCam: has(i, 'thirdCam') ? cleanBox(i.thirdCam) : base.thirdCam ?? null, // the third speaker of the trio layout; a look saved before it existed has none
    removePauses: typeof i.removePauses === 'boolean' ? i.removePauses : base.removePauses ?? false,
    punchIn: typeof i.punchIn === 'boolean' ? i.punchIn : base.punchIn ?? false,
    zoom: num(i.zoom, 1, 1.5, base.zoom),
    pipZoom: num(i.pipZoom, 1, 1.5, base.pipZoom ?? 1), // picture-in-picture: how close the webcam is cropped (1 = the whole marked box, as before)
    pipY: num(i.pipY, 0, 1, base.pipY ?? 0.5), // picture-in-picture: where the crop sits up and down inside the marked box (0 top, 0.5 centre, 1 bottom)
    cropX: num(i.cropX, 0, 1, base.cropX),
    stackFill: num(i.stackFill, 0.5, 1, base.stackFill),
    canvas: {
      mode: has(c, 'mode') ? (c.mode === null ? null : pick(c.mode, CANVAS_MODES, base.canvas.mode)) : base.canvas.mode,
      color: colour(c.color, base.canvas.color),
      padding: num(c.padding, 0, 0.2, base.canvas.padding),
      radius: num(c.radius, 0, 80, base.canvas.radius),
    },
    captionStyle: pick(i.captionStyle, CAPTION_STYLES, base.captionStyle),
    captionFont: typeof i.captionFont === 'string' && !CAPTION_FONTS.includes(i.captionFont) && installedFonts().has(i.captionFont) ? i.captionFont : pick(i.captionFont, CAPTION_FONTS, base.captionFont || ''), // any font installed on this Mac, or one of the listed ones
    captionSizePx: i.captionSizePx === undefined ? (base.captionSizePx ?? null) : (() => { const v = i.captionSizePx === null || i.captionSizePx === '' ? null : num(i.captionSizePx, 24, 220, null); return v === null ? null : Math.round(v); })(),
    captionBold: typeof i.captionBold === 'boolean' ? i.captionBold : base.captionBold ?? true,
    captionItalic: typeof i.captionItalic === 'boolean' ? i.captionItalic : base.captionItalic ?? false,
    captionUnderline: typeof i.captionUnderline === 'boolean' ? i.captionUnderline : base.captionUnderline ?? false,
    captionStrike: typeof i.captionStrike === 'boolean' ? i.captionStrike : base.captionStrike ?? false,
    captionPos: pick(i.captionPos, CAPTION_POS, base.captionPos),
    captionSize: pick(i.captionSize, CAPTION_SIZES, base.captionSize),
    captionColor: has(i, 'captionColor') ? (i.captionColor === '' || i.captionColor === null ? '' : colour(i.captionColor, base.captionColor || '')) : (base.captionColor || ''),
    captionBoxColor: has(i, 'captionBoxColor') ? (i.captionBoxColor === '' || i.captionBoxColor === null ? '' : colour(i.captionBoxColor, base.captionBoxColor || '')) : (base.captionBoxColor || ''),
    hook: { template: pick(h.template, HOOKS, base.hook.template), text: has(h, 'text') ? text(h.text, 80) : base.hook.text, handle: has(h, 'handle') ? text(h.handle, 30) : base.hook.handle },
    // clips saved before templates existed have none of these fields: they keep the defaults
    template: pick(i.template, TEMPLATES, base.template ?? 'none'),
    templateText: has(i, 'templateText') ? text(i.templateText, 100) : base.templateText ?? '',
    staticCaption: has(i, 'staticCaption') ? text(i.staticCaption, 120) : base.staticCaption ?? '', // a single line that stays on screen for the whole clip
    displayName: has(i, 'displayName') ? text(i.displayName, 30) : base.displayName ?? '',
    handle: has(i, 'handle') ? text(i.handle, 30) : base.handle ?? '',
    verified: typeof i.verified === 'boolean' ? i.verified : base.verified ?? true,
    audio: { volume: num(a.volume, 0, 2, base.audio.volume ?? 1), riser: typeof a.riser === 'boolean' ? a.riser : base.audio.riser, riserDur: num(a.riserDur, 3, 7, base.audio.riserDur), riserPeak: num(a.riserPeak, 0.2, 1, base.audio.riserPeak) },
  };
  let start = num(i.start, 0, duration, base.start);
  let end = has(i, 'end') && i.end === null ? null : num(i.end, 0, duration, base.end ?? duration);
  if (end !== null && Number.isFinite(duration) && end >= duration - 0.05) end = null; // the very end of the footage means "no end trim"
  const stop = end ?? duration;
  if (Number.isFinite(stop) && stop - start < MIN_LENGTH) start = Math.max(0, stop - MIN_LENGTH);
  out.start = +start.toFixed(2);
  out.end = end === null ? null : +end.toFixed(2);
  return out;
}
