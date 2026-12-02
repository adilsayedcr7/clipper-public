// What the Studio's routes accept and return. Pure and testable; server.mjs does the file and ffmpeg work around it.
import { CAPTION_LANGS } from './config.mjs';
export class Bad extends Error {} // a mistake in the request: reported to the screen as a 400

// A clip is named by its folder name under out/, never by a path.
export function cleanClipName(v) {
  const s = String(v ?? '');
  if (!/^[\w.-]{1,120}$/.test(s) || /^\.+$/.test(s)) throw new Bad('not a clip name');
  return s;
}

// ?clip=<name>&t=<seconds>&w=<width px> -> { clip, t, w }
export function parseFrameQuery(sp) {
  const clip = cleanClipName(sp.get('clip'));
  const t = Number(sp.get('t') ?? 0);
  if (!Number.isFinite(t) || t < 0 || t > 86400) throw new Bad('t must be a number of seconds');
  const w = sp.has('w') ? Number(sp.get('w')) : 960;
  if (!Number.isInteger(w) || w < 160 || w > 1920) throw new Bad('w must be a whole number from 160 to 1920');
  return { clip, t: +t.toFixed(2), w };
}

// ?clip=<name>&samples=<n> -> { clip, samples }
export function parseWaveQuery(sp) {
  const samples = sp.has('samples') ? Number(sp.get('samples')) : 200;
  if (!Number.isInteger(samples) || samples < 20 || samples > 2000) throw new Bad('samples must be a whole number from 20 to 2000');
  return { clip: cleanClipName(sp.get('clip')), samples };
}

// ?clip=<name>&start=<seconds>&end=<seconds> (start and end optional) -> { clip, start, end }, end null = to the end
export function parseSuggestQuery(sp) {
  const clip = cleanClipName(sp.get('clip'));
  const sec = (k) => {
    if (!sp.has(k) || sp.get(k) === '') return null;
    const v = Number(sp.get(k));
    if (!Number.isFinite(v) || v < 0 || v > 86400) throw new Bad(`${k} must be a number of seconds`);
    return +v.toFixed(2);
  };
  const start = sec('start') ?? 0, end = sec('end');
  if (end !== null && end <= start) throw new Bad('end must be after start');
  return { clip, start, end };
}

// signed 16-bit little-endian mono audio -> `samples` loudness values from 0 to 1 (the peak of each slice, scaled to the loudest slice)
export function peaksOf(buf, samples) {
  const n = Math.floor(buf.length / 2);
  if (!n) return Array(samples).fill(0);
  const out = Array(samples).fill(0);
  for (let i = 0; i < n; i++) {
    const a = Math.abs(buf.readInt16LE(i * 2));
    const b = Math.min(samples - 1, Math.floor((i * samples) / n));
    if (a > out[b]) out[b] = a;
  }
  const max = Math.max(...out) || 1;
  return out.map((v) => +(v / max).toFixed(3));
}

// POST body -> { clip, look, resync }. The look itself is checked field by field by cleanLook.
export function parseTweak(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw new Bad('send a JSON object');
  if (b.look !== undefined && (typeof b.look !== 'object' || b.look === null || Array.isArray(b.look))) throw new Bad('look must be an object');
  const t = b.transcribe && typeof b.transcribe === 'object' ? b.transcribe : {};
  return { clip: cleanClipName(b.clip), look: b.look || {}, resync: b.resync === true, transcribe: { captionLang: CAPTION_LANGS.includes(t.captionLang) ? t.captionLang : 'auto', translate: t.translate !== false } };
}

// The saved speech of a clip, cleaned for the screen: finite times, short text, a sane count. Anything else is dropped.
export function cleanWords(arr) {
  if (!Array.isArray(arr)) return [];
  const out = [];
  for (const w of arr) {
    const start = Number(w?.start), end = Number(w?.end), text = typeof w?.text === 'string' ? w.text.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40) : '';
    if (Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end >= start && text) out.push({ start: +start.toFixed(3), end: +end.toFixed(3), text });
    if (out.length >= 6000) break;
  }
  return out;
}
