// The fonts installed on this Mac, as the subtitle renderer sees them. ffmpeg's libass finds fonts through fontconfig,
// so `fc-list` shows exactly which family names a caption can use.
import { execFileSync } from 'node:child_process';

// `fc-list : family` lines ("Mukta Malar,मुक्ता मलार,Mukta Malar Medium") -> the first, primary name of each, sorted and without repeats.
// Only plain names are kept: no comma (the subtitle Style line is comma-separated), no brace, backslash or quote, and nothing
// starting with a dot (hidden system fonts). A name that passes here is safe to put in a subtitle file and a canvas font string.
export function parseFcList(text) {
  const names = new Set();
  for (const line of String(text ?? '').split('\n')) {
    const name = line.split(',')[0].trim();
    if (/^[\p{L}\p{N}][\p{L}\p{N} ._'()-]{0,59}$/u.test(name)) names.add(name);
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}

let cache = null;
// A Set of family names, read once per process (about 0.1 s). Empty when fc-list is missing: the fixed font list still works.
export const installedFonts = () => (cache ??= (() => {
  try { return new Set(parseFcList(execFileSync('fc-list', [':', 'family'], { encoding: 'utf8', timeout: 10000, maxBuffer: 1 << 24, stdio: ['ignore', 'pipe', 'ignore'] }))); } catch { return new Set(); }
})());

// Replaces the list (tests); null reads it again from the system.
export const setInstalledFonts = (list) => { cache = list ? new Set(list) : null; };
