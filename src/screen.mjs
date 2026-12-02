// Game death and arrest screens (GTA's WASTED and BUSTED): the whole picture turns grey for a moment. A run of frames whose colour
// is far below the clip's usual colour, lasting at least 1.5 s, is reported as an event. Pixels only: ffmpeg hands over small RGB
// frames, Node measures colour. No model, no download, nothing leaves the Mac. Idea from clip-agent's "grey screen" signal.
// shortcut: judged against this clip's own median colour, so footage that is grey all the way through (a night mission) gives no events; a loading screen or pause menu can look like one.
import { spawn } from 'node:child_process';
import { cfg } from './config.mjs';

export const SAMPLE_FPS = 2; // frames looked at per second: 2 means a 1.5 s event is seen in 3 samples
export const FRAME_W = 160, FRAME_H = 90;

// Mean colour (HSV saturation, 0 to 1) of an RGB frame, counting only pixels bright enough to have a colour at all.
// null for a frame that is mostly dark: a black fade with a small bright webcam or chat box is not a grey screen (found on a live clip, 2026-11-20).
export function frameSaturation(rgb) {
  let sum = 0, n = 0;
  const pixels = rgb.length / 3;
  for (let i = 0; i < rgb.length; i += 3) {
    const max = Math.max(rgb[i], rgb[i + 1], rgb[i + 2]);
    if (max < 40) continue;
    sum += (max - Math.min(rgb[i], rgb[i + 1], rgb[i + 2])) / max;
    n++;
  }
  return n < pixels * 0.5 ? null : sum / n;
}

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };

// sats: one saturation (or null) per sample. Returns [{ start, end, depth }] in seconds: runs of at least minSec where the colour is
// under `ratio` x the clip's median colour, reached by a sharp drop: within the 1 s before the run the colour falls by at least `drop` x
// the median. A camera turning onto pale sand fades down slowly and is not a death screen (a false positive found on a real clip).
// depth is how much colour was lost (0.7 = 70% less than usual). A run that starts with the clip has no entry to judge and is skipped.
// maxSat: the colour must also be near grey (below this), because a sharp cut onto a pale scene looks like a sharp drop (found on a live clip, 2026-11-20: a sunny yacht at 0.18 was flagged).
export function desatRuns(sats, { fps = SAMPLE_FPS, minSec = 1.5, ratio = 0.5, minBaseline = 0.08, drop = 0.6, maxSat = 0.12 } = {}) {
  const valid = sats.filter((x) => x !== null);
  if (valid.length < 10) return [];
  const base = median(valid);
  if (base < minBaseline) return []; // grey or dark the whole way: nothing to compare against
  const need = Math.ceil(minSec * fps);
  const low = Math.min(ratio * base, maxSat);
  const out = [];
  let i = 0;
  while (i < sats.length) {
    if (sats[i] === null || sats[i] >= low) { i++; continue; }
    let j = i;
    while (j < sats.length && sats[j] !== null && sats[j] < low) j++;
    const before = Math.max(sats[i - 1] ?? 0, sats[i - 2] ?? 0);
    if (j - i >= need && i >= 1 && before - sats[i] >= drop * base) {
      const mean = sats.slice(i, j).reduce((a, b) => a + b, 0) / (j - i);
      out.push({ start: +(i / fps).toFixed(2), end: +(j / fps).toFixed(2), depth: +(1 - mean / base).toFixed(2) });
    }
    i = j;
  }
  return out;
}

// A video file -> its death or arrest screens. Never throws: any failure gives [] (a missed event costs nothing, a crash would cost a reel).
export function analyseScreen(file, opts = {}) {
  return new Promise((resolve) => {
    const size = FRAME_W * FRAME_H * 3;
    const sats = [];
    let buf = Buffer.alloc(0);
    const ff = spawn(cfg.ffmpeg, ['-v', 'error', '-i', file, '-an', '-vf', `fps=${SAMPLE_FPS},scale=${FRAME_W}:${FRAME_H}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { stdio: ['ignore', 'pipe', 'ignore'] });
    const timer = setTimeout(() => ff.kill('SIGKILL'), 120000);
    ff.stdout.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= size) { sats.push(frameSaturation(buf.subarray(0, size))); buf = buf.subarray(size); }
    });
    const done = () => { clearTimeout(timer); resolve(sats.length ? desatRuns(sats, opts) : []); };
    ff.on('error', () => { clearTimeout(timer); resolve([]); });
    ff.on('close', done);
  });
}
