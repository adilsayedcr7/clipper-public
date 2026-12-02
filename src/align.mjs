// Word timing from the audio itself. Whisper's per-word times are only guesses (a word can be shown to last several seconds),
// so each word is snapped to the nearest burst of speech found in the loudness of the sound. Words that land in the same
// burst start together, so two words said together appear together.
import { execFile } from 'node:child_process';
import { cfg } from './config.mjs';

export const FRAME = 0.01; // seconds per loudness frame
export const RATE = 16000; // the sample rate the transcription uses

// The bursts of speech in mono 16-bit samples: [{ start, end }] in seconds. A quiet frame is one 12 dB under the loud frames
// (the 10th percentile is the room's quiet floor). Bursts closer than maxGap join; shorter than minRun are dropped.
export function speechRuns(samples, { rate = RATE, minRun = 0.08, maxGap = 0.12, rise = 12 } = {}) {
  const hop = Math.round(rate * FRAME), n = Math.floor(samples.length / hop);
  if (n < 2) return [];
  const db = new Float64Array(n);
  for (let f = 0; f < n; f++) {
    let e = 0;
    for (let j = f * hop; j < (f + 1) * hop; j++) e += samples[j] * samples[j];
    db[f] = 10 * Math.log10(e / hop + 1e-9);
  }
  const floor = [...db].sort((a, b) => a - b)[Math.floor(n * 0.1)];
  const thr = floor + rise;
  const runs = [];
  let start = null;
  for (let f = 0; f <= n; f++) {
    const loud = f < n && db[f] > thr;
    if (loud && start === null) start = f;
    if (!loud && start !== null) { runs.push([start, f]); start = null; }
  }
  const merged = [];
  for (const r of runs) {
    const last = merged.at(-1);
    if (last && (r[0] - last[1]) * FRAME < maxGap) last[1] = r[1];
    else merged.push([...r]);
  }
  return merged.map(([a, b]) => ({ start: +(a * FRAME).toFixed(3), end: +(b * FRAME).toFixed(3) })).filter((r) => r.end - r.start >= minRun);
}

// Each word moves to the speech burst it falls in, or the nearest one within `window` seconds. Words keep their order: a word
// never moves back before the one before it. A word with no burst nearby keeps Whisper's time.
export function snapWords(words, runs, { window = 0.6 } = {}) {
  if (!runs.length) return words;
  let prev = 0;
  return words.map((w) => {
    let best = -1, bd = Infinity;
    runs.forEach((r, i) => {
      const d = w.start >= r.start && w.start <= r.end ? 0 : Math.min(Math.abs(w.start - r.start), Math.abs(w.start - r.end));
      if (d < bd) { bd = d; best = i; }
    });
    if (bd > window) return w;
    const i = Math.max(best, prev);
    prev = i;
    return { ...w, start: runs[i].start, end: Math.max(runs[i].end, runs[i].start + 0.05) };
  });
}

// Inside each burst, the words are spread over the dips in the sound. The burst's words are shared out across the finer
// bursts by how many letters each word has, so a long run of speech gets a start time per word. Words that have no room
// to split still share a start.
export function refineWords(words, coarse, fine) {
  if (!coarse.length || !fine.length) return words;
  const byBurst = new Map();
  words.forEach((w, i) => { const k = coarse.findIndex((r) => Math.abs(r.start - w.start) < 0.01); const key = k < 0 ? 'x' + i : k; byBurst.set(key, [...(byBurst.get(key) || []), i]); });
  const out = [...words];
  for (const [key, idx] of byBurst) {
    if (typeof key !== 'number' || idx.length < 2) continue;
    const inside = fine.filter((f) => f.start >= coarse[key].start - 0.01 && f.end <= coarse[key].end + 0.01);
    if (inside.length < 2) continue;
    const chars = idx.map((i) => Math.max(1, words[i].text.length)), total = chars.reduce((a, b) => a + b, 0);
    const dur = inside.map((f) => f.end - f.start), dsum = dur.reduce((a, b) => a + b, 0);
    let acc = 0;
    idx.forEach((wi, k) => {
      const mid = (acc + chars[k] / 2) / total; acc += chars[k];
      let t = 0, j = 0;
      while (j < inside.length - 1 && (t + dur[j]) / dsum < mid) { t += dur[j]; j++; }
      const f = inside[j];
      out[wi] = { ...words[wi], start: f.start, end: f.end };
    });
  }
  // a word that would flash on screen for under 0.12 s is shown with the one before it
  for (let i = 1; i < out.length; i++) if (out[i].start - out[i - 1].start < 0.12) out[i] = { ...out[i], start: out[i - 1].start };
  return out;
}

// Each word's start moves to the nearest real onset of sound within `window` seconds (the onsets come from the voice track).
// Words keep their order and a word never moves past the one after it. A word with no onset close by keeps its time.
export function snapToOnsets(words, onsets, { window = 0.25 } = {}) {
  if (!onsets.length) return words;
  const out = words.map((w) => {
    let best = null;
    for (const o of onsets) if (best === null || Math.abs(o - w.start) < Math.abs(best - w.start)) best = o;
    const start = best !== null && Math.abs(best - w.start) <= window ? best : w.start;
    return { ...w, start, end: Math.max(w.end, +(start + 0.05).toFixed(3)) };
  });
  for (let i = 1; i < out.length; i++) {
    if (out[i].start < out[i - 1].start) {
      out[i] = { ...out[i], start: out[i - 1].start, end: Math.max(out[i].end, +(out[i - 1].start + 0.05).toFixed(3)) };
    }
  }
  return out;
}

// A word does not stay on screen after the speaker stops: its end is cut to the end of the speech burst it starts in (plus a
// short tail). Whisper's phrase ends often run on through a pause, which made a caption hang while fast talk moved on.
export function trimEnds(words, runs, { tail = 0.12, lead = 0.25 } = {}) {
  if (!runs.length) return words;
  return words.map((w) => {
    const r = runs.find((x) => w.start >= x.start - 0.02 && w.start <= x.end) || runs.find((x) => x.start > w.start && x.start - w.start <= lead);
    if (!r) return w;
    const end = Math.max(Math.min(w.end, r.end + tail), w.start + 0.1);
    return end < w.end ? { ...w, end: +end.toFixed(3) } : w;
  });
}

// No word hangs on screen far longer than people say words (faster-whisper does the same: a stretched word is cut to a multiple of the
// median word length). factor x median, never under `floor` seconds. A word keeps at least 0.1 s.
export function clampLongWords(words, { factor = 3, floor = 0.6 } = {}) {
  const d = words.map((w) => w.end - w.start).filter((x) => x > 0).sort((a, b) => a - b);
  if (!d.length) return words;
  const max = Math.max(floor, factor * d[Math.floor(d.length / 2)]);
  return words.map((w) => (w.end - w.start > max ? { ...w, end: +(w.start + Math.max(0.1, max)).toFixed(3) } : w));
}

// Words Whisper heard where the voice track has no sound at all (it invents words in silence and over game noise) are dropped.
// A word survives when a speech run touches it, give or take `pad` seconds. With no runs at all nothing is dropped.
export function dropSilentWords(words, runs, { pad = 0.2 } = {}) {
  if (!runs.length) return words;
  return words.filter((w) => runs.some((r) => w.end >= r.start - pad && w.start <= r.end + pad));
}

// The sound of a wav file as 16 kHz mono samples. Throws if ffmpeg cannot read it.
export function readSamples(wav) {
  return new Promise((resolve, reject) => {
    execFile(cfg.ffmpeg, ['-v', 'error', '-i', wav, '-f', 's16le', '-ac', '1', '-ar', String(RATE), 'pipe:1'], { encoding: 'buffer', maxBuffer: 1 << 28 }, (err, out) => {
      if (err) return reject(err);
      const buf = out.buffer.slice(out.byteOffset, out.byteOffset + out.length - (out.length % 2));
      resolve(new Int16Array(buf));
    });
  });
}

// ---- shortening pauses (jump cuts) ----
// Only pauses between minSec and maxSec are shortened, to padSec of quiet on each side of the words. A longer silence is kept: in a game
// clip it is usually a moment (a chase, a crash), not dead air. A piece of clip shorter than minPiece is never left on its own.
export const PAUSE = { minSec: 0.5, padSec: 0.15, maxSec: 3, minPiece: 0.3 };

// words: every spoken word in clip time (captioned or not). Returns the ranges of the clip to KEEP, [[start, end], ...], or null when
// nothing is cut. The silence before the first word and after the last one is left alone.
export function keepRanges(words, duration, { minSec = PAUSE.minSec, padSec = PAUSE.padSec, maxSec = PAUSE.maxSec, minPiece = PAUSE.minPiece } = {}) {
  const ws = [...words].sort((a, b) => a.start - b.start);
  const cuts = [];
  let reach = ws.length ? ws[0].end : 0; // the furthest end so far, so overlapping words leave no false gap
  for (let i = 1; i < ws.length; i++) {
    const gap = ws[i].start - reach;
    if (gap >= minSec && gap <= maxSec) cuts.push([reach + padSec, ws[i].start - padSec]);
    reach = Math.max(reach, ws[i].end);
  }
  const keep = [];
  let from = 0;
  for (const [a, b] of cuts) {
    if (a - from < minPiece) continue; // the piece before this cut would be too short: leave the pause in
    keep.push([+from.toFixed(3), +a.toFixed(3)]);
    from = b;
  }
  if (!keep.length) return null;
  keep.push([+from.toFixed(3), +Number(duration).toFixed(3)]);
  return keep;
}

export const keepLength = (keep) => +keep.reduce((n, [a, b]) => n + (b - a), 0).toFixed(3);

// A clip time -> its time in the shortened clip. A time inside a removed range lands on the start of the next kept piece.
export function toOutputTime(t, keep) {
  let off = 0;
  for (const [a, b] of keep) {
    if (t < a) return +off.toFixed(3);
    if (t <= b) return +(off + (t - a)).toFixed(3);
    off += b - a;
  }
  return +off.toFixed(3);
}

// Words moved onto the shortened timeline. A word that ends up with no length (it lay inside a removed range) is dropped.
export function remapWords(words, keep) {
  return words
    .map((w) => ({ ...w, start: +toOutputTime(w.start, keep).toFixed(3), end: +toOutputTime(w.end, keep).toFixed(3) }))
    .filter((w) => w.end - w.start > 0.02);
}
