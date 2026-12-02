// A webcam box found from the picture alone, with no AI and no face detector (PeakCut's idea). A webcam picture has straight
// borders that sit in exactly the same place in every frame; a wall in the game moves, a HUD bar changes, but the edge of the webcam
// box does not. So: take frames spread through the clip, keep only the edges that are strong in most of them, and look for
// a rectangle whose four sides are all such edges. Pure functions on grey frames; edgeFrames() reads them with ffmpeg.
import { execFile } from 'node:child_process';
import { cfg } from './config.mjs';

export const SIZE = { W: 320, H: 180 }; // the picture is looked at small: only the lines matter

// `count` grey frames spread through the video, each a Uint8Array of W*H. [] when ffmpeg cannot read the file.
export function edgeFrames(input, { duration, count = 24, W = SIZE.W, H = SIZE.H } = {}) {
  const rate = duration > 0 ? Math.max(count / duration, 0.02) : 0.2;
  return new Promise((resolve) => execFile(cfg.ffmpeg, ['-v', 'error', '-i', input, '-vf', `fps=${rate.toFixed(4)},scale=${W}:${H},format=gray`, '-frames:v', String(count), '-f', 'rawvideo', '-'],
    { encoding: 'buffer', maxBuffer: 1 << 27, timeout: 180000 }, (err, out) => {
      if (err || !out?.length) return resolve([]);
      const size = W * H, frames = [];
      for (let o = 0; o + size <= out.length; o += size) frames.push(new Uint8Array(out.buffer, out.byteOffset + o, size));
      resolve(frames);
    }));
}

// The strength of an edge that is there, and the same, in most frames. At each pixel the edge strength is taken in every frame; it
// counts only if it is steady (the 75th percentile is within 40 percent more than the 25th) and then its value is the 25th percentile.
// A moving picture has an edge in a few frames only, or one that changes from frame to frame (noise has strong gradients everywhere,
// but never the same one twice), so it scores zero.
export function persistentEdges(frames, W, H) {
  const n = frames.length, V = new Float32Array(W * H), Hz = new Float32Array(W * H);
  const gx = new Float32Array(n), gy = new Float32Array(n), lo = Math.floor(n * 0.25), hi = Math.min(n - 1, Math.floor(n * 0.75));
  const steady = (a) => { const s = a.slice().sort(); return s[hi] - s[lo] <= 0.4 * s[hi] ? s[lo] : 0; };
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const i = y * W + x;
    for (let f = 0; f < n; f++) { const g = frames[f]; gx[f] = Math.abs(g[i + 1] - g[i - 1]); gy[f] = Math.abs(g[i + W] - g[i - W]); }
    V[i] = steady(gx); Hz[i] = steady(gy); // V: a vertical line (a left or right side), Hz: a horizontal one (top or bottom)
  }
  return { V, Hz };
}

const peaks = (profile, count, gap = 3) => { // the strongest local maxima of a profile, at least `gap` apart
  const idx = profile.map((v, i) => [v, i]).filter(([v, i]) => v > 0 && v >= (profile[i - 1] ?? 0) && v >= (profile[i + 1] ?? 0)).sort((a, b) => b[0] - a[0]);
  const out = [];
  for (const [, i] of idx) if (out.every((j) => Math.abs(j - i) >= gap)) out.push(i);
  return out.slice(0, count);
};

// frames -> { x, y, w, h, score } as fractions of the frame, or null when no rectangle has four strong, steady sides.
// score: the mean strength of the four sides (0 to 255) times the share of each side that is a strong edge.
export function findBoxByEdges(frames, W = SIZE.W, H = SIZE.H, { minSize = 0.12, maxSize = 0.6, strong = 14, minScore = 12, minCover = 0.75 } = {}) {
  if (frames.length < 4) return null;
  const { V, Hz } = persistentEdges(frames, W, H);
  const colV = Array.from({ length: W }, (_, x) => { let s = 0; for (let y = 1; y < H - 1; y++) s += V[y * W + x]; return s; });
  const rowH = Array.from({ length: H }, (_, y) => { let s = 0; for (let x = 1; x < W - 1; x++) s += Hz[y * W + x]; return s; });
  const xs = peaks(colV, 10), ys = peaks(rowH, 10);
  const side = (get, from, to) => { let sum = 0, hit = 0, n = 0; for (let t = from; t < to; t++) { const v = get(t); sum += v; if (v >= strong) hit++; n++; } return n ? [sum / n, hit / n] : [0, 0]; };
  let best = null;
  for (const x0 of xs) for (const x1 of xs) {
    if (x1 <= x0 || (x1 - x0) < minSize * W || (x1 - x0) > maxSize * W) continue;
    for (const y0 of ys) for (const y1 of ys) {
      if (y1 <= y0 || (y1 - y0) < minSize * H || (y1 - y0) > maxSize * H) continue;
      const asp = (x1 - x0) / (y1 - y0);
      if (asp < 0.55 || asp > 3.2) continue;
      const sides = [side((y) => V[y * W + x0], y0 + 2, y1 - 1), side((y) => V[y * W + x1], y0 + 2, y1 - 1), side((x) => Hz[y0 * W + x], x0 + 2, x1 - 1), side((x) => Hz[y1 * W + x], x0 + 2, x1 - 1)];
      if (sides.some(([, c]) => c < minCover)) continue;
      const score = (sides.reduce((a, [m]) => a + m, 0) / 4) * (sides.reduce((a, [, c]) => a + c, 0) / 4);
      if (score >= minScore && (!best || score > best.score)) best = { x: x0 / W, y: y0 / H, w: (x1 - x0) / W, h: (y1 - y0) / H, score: +score.toFixed(1) };
    }
  }
  return best;
}
