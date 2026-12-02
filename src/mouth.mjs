// Captions only while the streamer's mouth moves. The webcam part of the saved footage is cut into frames (10 a second), a macOS face
// landmark tool (tools/mouth.swift, Vision, local, free) measures how open the mouth is in each, and a word whose time shows no
// mouth movement is removed (look.dropWords). Measured on one real clip: words he said moved the mouth by 0.04 to 0.10 of the face
// width, game-voice words by under 0.02. Whisper's word times are approximate, so each word is judged over a window padded by `pad`.
// Limits: needs a marked webcam; chewing or laughing looks like talking; a word with no face in view is kept.
import fs from 'node:fs';
import path from 'node:path';
import { root, cfg } from './config.mjs';
import { run } from './recorder.mjs';
import { wordKey } from '../ui/captionstyle.mjs';

export const FPS = 10;
const SRC = path.join(root, 'tools', 'mouth.swift'), BIN = path.join(root, 'tools', 'mouth');

// How much the mouth opening changes between a and b seconds (max minus min), or null when the face is seen in fewer than 3 frames.
export function mouthRange(series, a, b, fps = FPS) {
  const xs = series.slice(Math.max(0, Math.floor(a * fps)), Math.ceil(b * fps) + 1).filter((x) => Number.isFinite(x));
  return xs.length < 3 ? null : Math.max(...xs) - Math.min(...xs);
}

// Word keys to remove: the mouth was still around the word. Words with no face to judge by stay.
export function dropKeysByMouth(words, series, { threshold = 0.03, pad = 0.35, fps = FPS } = {}) {
  return words.filter((w) => { const r = mouthRange(series, w.start - pad, w.end + pad, fps); return r !== null && r < threshold; }).map(wordKey);
}

export async function mouthSeries(dir, cam) {
  if (!cam) throw new Error('Mark the webcam first (Studio, Webcam): the mouth is read from that box.');
  if (process.platform !== 'darwin') throw new Error('Mouth reading needs macOS.');
  if (!fs.existsSync(BIN) || fs.statSync(BIN).mtimeMs < fs.statSync(SRC).mtimeMs) await run('swiftc', ['-O', SRC, '-o', BIN], { timeout: 180000 });
  const tmp = path.join(dir, 'mouth-' + process.hrtime.bigint());
  fs.mkdirSync(tmp);
  try {
    const f = (n) => Number(n).toFixed(4);
    await run(cfg.ffmpeg, ['-y', '-loglevel', 'error', '-i', path.join(dir, 'source.mp4'), '-vf', `fps=${FPS},crop=iw*${f(cam.w)}:ih*${f(cam.h)}:iw*${f(cam.x)}:ih*${f(cam.y)},scale=640:-2`, '-q:v', '3', path.join(tmp, 'f%05d.jpg')]);
    const { stdout: out } = await run(BIN, [tmp], { timeout: 300000, maxBuffer: 1 << 24 });
    return JSON.parse(out);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

export async function mouthVoices(dir, words, cam) {
  const series = await mouthSeries(dir, cam);
  if (series.filter((x) => x !== null).length < 10) throw new Error('No face found in the webcam box.');
  const drop = dropKeysByMouth(words, series);
  return { drop, voices: [], streamer: null, by: 'mouth', removed: drop.length };
}

// The keys of words whose mouth was still: for the "AI and mouth agree" check. [] when there is no webcam or no face (then nothing is confirmed).
export async function stillKeys(dir, words, cam) {
  if (!cam) return [];
  try { const series = await mouthSeries(dir, cam); return series.filter((x) => x !== null).length < 10 ? [] : dropKeysByMouth(words, series); } catch { return []; }
}
