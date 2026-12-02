import { askClaude, jsonFrom } from './ai.mjs';
import { stackGeometry as stackGeo } from '../ui/geometry.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { cfg, root } from './config.mjs';
import { run } from './recorder.mjs';
import { log } from './log.mjs';

const even = (n) => Math.round(n / 2) * 2;

// Model reply -> { x, y, w, h } as fractions of the frame, or null when there is no usable webcam box.
// Accepts fractions, or the 0-1000 corner format vision models prefer: {"box_2d":[ymin,xmin,ymax,xmax]}.
export function parseCam(reply) {
  let b;
  try { b = jsonFrom(reply); } catch { return null; }
  if (Array.isArray(b.box_2d) && b.box_2d.length === 4) { const [ymin, xmin, ymax, xmax] = b.box_2d.map(Number); b = { x: xmin / 1000, y: ymin / 1000, w: (xmax - xmin) / 1000, h: (ymax - ymin) / 1000 }; }
  const ok = ['x', 'y', 'w', 'h'].every((k) => typeof b[k] === 'number' && b[k] >= 0 && b[k] <= 1);
  if (!ok || b.w < 0.05 || b.h < 0.05 || b.w > 0.7) return null; // too small to be a cam, or it is a full-screen cam
  return { x: b.x, y: b.y, w: Math.min(b.w, 1 - b.x), h: Math.min(b.h, 1 - b.y) };
}

// Pixel sizes for the stacked reel: streamer panel on top, below it everything left of the frame once the
// streamer's column is cut off. The stack fills about cfg.stackFill of the reel height; the rest is black border.
// The geometry lives in ui/geometry.mjs so the screen's live preview draws exactly what the render draws.
export const stackGeometry = (srcW, srcH, cam, W = 1080, H = 1920, fill = cfg.stackFill) => stackGeo(srcW, srcH, cam, W, H, fill);

// ---- local face check -------------------------------------------------------------------------------------------
// A face detector built into macOS (tools/face.swift, 0.2 s, free) finds the streamer's face. It does NOT find the webcam's
// rectangle: tested on 4 live streams, the webcam was 3.6x to 7.4x the face width, and finding its border by image
// analysis was exact on one stream and off by up to 0.14 on three. So the face is used only to CHECK a webcam box:
// to trust a saved one without asking the AI, and to reject an AI box that has no face in it.
// Tried again on 12 saved clips with a stricter "steady border" finder (src/camedge.mjs, measured by tools/cam-check.mjs): at its
// default settings it found no box, and at the loosest it found 2, both wrong. It is not used here.

const centre = (f) => [f.x + f.w / 2, f.y + f.h / 2];

// perFrame: faces found in each sampled frame. Returns the faces seen in at least 2 frames (1 when only one frame was
// taken), so a face in the game for one moment does not count.
export function persistentFaces(perFrame) {
  const need = perFrame.length <= 1 ? 1 : 2;
  const kept = [];
  for (const f of perFrame.flat()) {
    const [cx, cy] = centre(f);
    const seen = perFrame.filter((fr) => fr.some((g) => { const [gx, gy] = centre(g); return Math.abs(gx - cx) < 0.05 && Math.abs(gy - cy) < 0.05; })).length;
    if (seen >= need && !kept.some((k) => { const [kx, ky] = centre(k); return Math.abs(kx - cx) < 0.05 && Math.abs(ky - cy) < 0.05; })) kept.push(f);
  }
  return kept;
}

// 'yes' a face sits in the box, 'no' faces exist but none is in it, 'unknown' no faces to judge by.
export function confirmCam(box, faces, slack = 0.02) {
  if (!faces.length) return 'unknown';
  return faces.some((f) => { const [cx, cy] = centre(f); return cx >= box.x - slack && cx <= box.x + box.w + slack && cy >= box.y - slack && cy <= box.y + box.h + slack; }) ? 'yes' : 'no';
}

const faceSrc = path.join(root, 'tools', 'face.swift');
const faceBin = path.join(root, 'tools', 'face');
let faceTool; // path once ready, null once it failed to build

async function ensureFaceTool() {
  if (faceTool !== undefined) return faceTool;
  try {
    if (!fs.existsSync(faceBin) || fs.statSync(faceBin).mtimeMs < fs.statSync(faceSrc).mtimeMs) {
      log('Building the face detector (one time, about 15 seconds)');
      await run('swiftc', ['-O', faceSrc, '-o', faceBin], { timeout: 180000 });
    }
    faceTool = faceBin;
  } catch (e) {
    log('Face detector not available, the AI alone will find the webcam: ' + String(e.message).split('\n')[0].slice(0, 120));
    faceTool = null;
  }
  return faceTool;
}

// Faces that persist across 3 frames spread over the clip. [] when the tool is missing or nothing was found.
async function facesIn(input, dir, duration) {
  const tool = await ensureFaceTool();
  if (!tool) return [];
  const times = duration >= 6 ? [0.25, 0.5, 0.75].map((f) => f * duration) : [Math.min(2, duration / 2)];
  const perFrame = [];
  for (const [i, t] of times.entries()) {
    const jpg = path.join(dir, `face${i}.jpg`);
    try {
      await run(cfg.ffmpeg, ['-y', '-loglevel', 'error', '-ss', String(t), '-i', input, '-frames:v', '1', jpg]);
      perFrame.push(JSON.parse((await run(tool, [jpg])).stdout));
    } catch { /* a frame that cannot be read counts as no faces */ } finally { fs.rmSync(jpg, { force: true }); }
  }
  return persistentFaces(perFrame);
}

const cacheFile = (key) => path.join(root, 'logs', `cam-${key}.json`);
const readCache = (key) => { try { return key ? parseCam(fs.readFileSync(cacheFile(key), 'utf8')) : null; } catch { return null; } };

// The webcam box for a clip, or null (the caller then uses the whole-frame layout).
// Order: a box saved for this streamer that a face check still confirms (no AI call), else the AI, checked against the
// faces, else the saved box unless a face check says it is stale.
export async function findCam(input, outDir, { camKey = null, duration = 0 } = {}) {
  const cached = readCache(camKey);
  const faces = await facesIn(input, outDir, duration);
  if (cached && confirmCam(cached, faces) === 'yes') { log('Webcam position confirmed by a face check, no AI call'); return cached; }
  let box = await askCam(input, outDir);
  if (box && confirmCam(box, faces) === 'no') { log('The AI webcam box has no face in it, ignoring it'); box = null; }
  if (box) {
    if (camKey) { fs.mkdirSync(path.dirname(cacheFile(camKey)), { recursive: true }); fs.writeFileSync(cacheFile(camKey), JSON.stringify(box)); }
    return box;
  }
  if (cached && confirmCam(cached, faces) !== 'no') { log('Webcam not found this time, reusing the last known position for ' + camKey); return cached; }
  return null;
}

// Asks Claude to look at one frame and locate the webcam. Returns a box or null (caller falls back to the fit layout).
async function askCam(input, outDir) {
  const frame = path.join(outDir, 'frame.jpg');
  try {
    await run(cfg.ffmpeg, ['-y', '-loglevel', 'error', '-ss', '2', '-i', input, '-frames:v', '1', frame]);
    // Claude answers well in fractions. The API vision models are trained on 0-1000 corner boxes, so ask for those.
    // Groq's vision model put the box in a different place on every try (tested 2026-11-17), so with Groq chosen
    // the webcam is found by Gemini when a Gemini key is saved.
    const ai = cfg.ai === 'groq' && cfg.geminiApiKey ? 'antigravity' : cfg.ai;
    const shape = ai === 'claude'
      ? '{"x":..,"y":..,"w":..,"h":..} as fractions from 0 to 1 of the image width and height for the rectangle around the whole webcam area'
      : '{"box_2d":[ymin,xmin,ymax,xmax]} with each number from 0 to 1000 (0 is the top or left edge, 1000 the bottom or right edge) for the rectangle around the whole webcam area';
    const reply = await askClaude(`Look at the image frame.jpg (attached, or in the current folder). It is a frame from a live stream. Find the streamer webcam (the real person on camera, not game characters). Reply with ONE JSON object and nothing else: ${shape}, or {"none":true} if no real person is visible.`, { model: cfg.smartModel, cwd: outDir, tools: ['Read'], image: frame, json: true, ai });
    return parseCam(reply);
  } catch (e) {
    log('webcam detection failed: ' + e.message);
    return null;
  }
}
