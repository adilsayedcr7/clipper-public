// Instagram caption text helpers: the fold, and the humanizer. Pure: no imports, so the server and the browser share them.

export const FOLD = 125; // Instagram shows about this many characters of a reel caption before "... more"

// The part of a caption that shows, and the part hidden behind "... more".
export function captionFold(text) {
  const t = String(text ?? '');
  return t.length <= FOLD ? { shown: t, hidden: '', cut: false } : { shown: t.slice(0, FOLD), hidden: t.slice(FOLD), cut: true };
}

// Puts a hook in the visible part: the first line is at most `max` characters (cut at a word), the overflow starts line two.
export function foldFit(text, max = 120) {
  const t = String(text ?? '').replace(/\r/g, '').trim();
  if (!t) return '';
  const nl = t.indexOf('\n');
  const first = nl === -1 ? t : t.slice(0, nl), rest = nl === -1 ? '' : t.slice(nl + 1).trim();
  if (first.length <= max) return rest ? first + '\n' + rest : first;
  let cut = first.lastIndexOf(' ', max);
  if (cut < max * 0.5) cut = max; // no good space: break inside the word rather than lose the hook
  const over = first.slice(cut).trim();
  return first.slice(0, cut).trim() + '\n' + [over, rest].filter(Boolean).join('\n');
}

// Words an AI writes that people read as robotic, and what to say instead.
const SWAPS = [
  [/\bin today'?s fast[- ]paced world,?\s*/gi, ''],
  [/\bbuckle up[,!.]?\s*/gi, ''],
  [/\bfollow (?:me |us )?for more[^.!\n]*[.!]?/gi, ''],
  [/\bgame[- ]chang(?:er|ing)\b/gi, (m) => (/ing$/i.test(m) ? 'huge' : 'big deal')],
  [/\ba testament to\b/gi, 'proof of'],
  [/\btestament\b/gi, 'proof'],
  [/\bdelves into\b/gi, 'digs into'],
  [/\bdelve into\b/gi, 'dig into'],
  [/\bdelved into\b/gi, 'dug into'],
  [/\bdelve\b/gi, 'dig'],
  [/\bunlocking\b/gi, 'getting'],
  [/\bunlocked\b/gi, 'got'],
  [/\bunlocks\b/gi, 'gets'],
  [/\bunlock\b/gi, 'get'],
  [/\s*—\s*/g, ', '], // the em dash
  [/\b(\w+), (\w+), and (\w+)\b/g, '$1, $2 and $3'], // the list of three with its stiff "and"
];

export function humanize(text) {
  let t = String(text ?? '');
  for (const [re, to] of SWAPS) t = t.replace(re, to);
  return t
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ +([,.!?])/g, '$1')
    .replace(/(^|[.!?]\s+|\n)([a-z])/g, (m, a, b) => a + b.toUpperCase())
    .split('\n').map((l) => l.trim()).join('\n').trim();
}

// True when the text still has something humanize would change.
export const needsHumanizing = (text) => humanize(text) !== String(text ?? '').trim();
