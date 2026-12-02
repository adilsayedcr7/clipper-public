// Hook banners: a line of text shown over the first seconds of the reel, drawn as subtitle (ASS) events.
// Templates: pill (TikTok pill), card_light / card_dark (a post card), news (a breaking-news ticker). No avatar and no badge:
// the owner's own handle is typed text only.
// Returns raw Dialogue lines for captions.buildAss's style.extra. Layers 2 and 3, so they sit above the captions.

const SHOW_SEC = 4;
const clean = (t) => String(t ?? '').replace(/[{}\\\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
const stamp = (s) => {
  const cs = Math.round(Math.max(0, s) * 100);
  return `${Math.floor(cs / 360000)}:${String(Math.floor(cs / 6000) % 60).padStart(2, '0')}:${String(Math.floor(cs / 100) % 60).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
};

// Breaks text into lines of at most `max` characters, never inside a word (a longer word stays whole).
export function wrap(text, max) {
  const lines = [];
  let cur = '';
  for (const w of clean(text).split(' ').filter(Boolean)) {
    if (cur && (cur + ' ' + w).length > max) { lines.push(cur); cur = w; } else cur = cur ? cur + ' ' + w : w;
  }
  if (cur) lines.push(cur);
  return lines;
}

const BLACK = '&H00000000&', WHITE = '&H00FFFFFF&';

// hook = { template, text, handle }; W, H = the reel size; duration = clip length in seconds.
export function hookEvents(hook, { W = 1080, H = 1920, duration = 10 } = {}) {
  const text = clean(hook?.text);
  if (!hook || hook.template === 'none' || !text) return '';
  const end = Math.min(SHOW_SEC, Math.max(1, duration));
  const k = Math.min(W, H) / 1080;
  const px = (n) => Math.round(n * k);
  const y = Math.round(H * 0.045);
  const fade = '\\fad(200,250)';
  const ev = (layer, t, body) => `Dialogue: ${layer},${stamp(0)},${stamp(end)},Cap,{\\an${t.an}\\pos(${t.x},${t.y})${fade}${t.over}}${body}`;
  const handle = clean(hook.handle).replace(/^@+/, '');

  if (hook.template === 'news') {
    const bar = px(132), label = px(46), fs = px(46);
    const rect = `{\\an7\\pos(0,${y})\\p1\\bord0\\shad0\\1c&H002626C8&${fade}}m 0 0 l ${W} 0 l ${W} ${bar} l 0 ${bar}{\\p0}`;
    const tag = `{\\an7\\pos(0,${y})\\p1\\bord0\\shad0\\1c&H0000E6FF&${fade}}m 0 0 l ${px(250)} 0 l ${px(250)} ${bar} l 0 ${bar}{\\p0}`;
    const lines = wrap(text, 30).slice(0, 2).join('\\N');
    return [
      `Dialogue: 2,${stamp(0)},${stamp(end)},Cap,${rect}`,
      `Dialogue: 2,${stamp(0)},${stamp(end)},Cap,${tag}`,
      ev(3, { an: 5, x: px(125), y: y + bar / 2, over: `\\fs${label}\\bord0\\shad0\\1c${BLACK}` }, 'BREAKING'),
      ev(3, { an: 4, x: px(280), y: y + bar / 2, over: `\\fs${fs}\\bord0\\shad0\\1c${WHITE}` }, lines),
    ].join('\n');
  }

  // Cards and the pill are text with a very thick outline: libass rounds the corners, so the outline reads as a box.
  const spec = {
    pill: { fill: WHITE, ink: BLACK, sub: '&H00555555&', fs: 50, bord: 26, max: 26 },
    card_light: { fill: WHITE, ink: BLACK, sub: '&H00808080&', fs: 46, bord: 30, max: 30 },
    card_dark: { fill: '&H0032200F&', ink: WHITE, sub: '&H00B9A58B&', fs: 46, bord: 30, max: 30 }, // #0f2032
  }[hook.template];
  if (!spec) return '';
  const lines = wrap(text, spec.max).slice(0, 4).join('\\N');
  const sub = handle && hook.template !== 'pill' ? `{\\fs${px(spec.fs * 0.72)}\\1c${spec.sub}}@${handle}\\N{\\fs${px(spec.fs)}\\1c${spec.ink}}` : '';
  const body = sub + lines;
  const at = `\\an8\\pos(${W / 2},${y + px(spec.bord)})`;
  const box = body.replace(/\\1c&H[0-9A-F]+&/g, `\\1c${spec.fill}`); // same text in the card colour: only its thick outline shows
  return [
    `Dialogue: 2,${stamp(0)},${stamp(end)},Cap,{${at}\\fs${px(spec.fs)}\\bord${px(spec.bord)}\\shad0\\1c${spec.fill}\\3c${spec.fill}${fade}}${box}`,
    `Dialogue: 3,${stamp(0)},${stamp(end)},Cap,{${at}\\fs${px(spec.fs)}\\bord0\\shad0\\1c${spec.ink}${fade}}${body}`,
  ].join('\n');
}
