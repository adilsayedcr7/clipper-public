// How close does the picture-only webcam finder (src/camedge.mjs) get to the webcam box saved on each clip?
// The saved box (meta.json look.cam) came from the AI and the face check, so it is a good reference, not perfect truth.
// Read-only. Usage: node tools/cam-check.mjs [minCover] [strong]   (the share of a side that must be a strong edge, and what counts as strong)
import fs from 'node:fs';
import path from 'node:path';
import { root } from '../src/config.mjs';
import { edgeFrames, findBoxByEdges } from '../src/camedge.mjs';
import { probe } from '../src/reel.mjs';

const iou = (a, b) => {
  const w = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)), h = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return (w * h) / (a.w * a.h + b.w * b.h - w * h);
};
const out = path.join(root, 'out');
const rows = [];
for (const name of fs.readdirSync(out).sort()) {
  const dir = path.join(out, name), source = path.join(dir, 'source.mp4'), metaFile = path.join(dir, 'meta.json');
  if (!fs.existsSync(source) || !fs.existsSync(metaFile)) continue;
  const cam = JSON.parse(fs.readFileSync(metaFile, 'utf8')).look?.cam;
  if (!cam) continue;
  const { duration } = await probe(source);
  const t0 = Date.now();
  const frames = await edgeFrames(source, { duration });
  const box = findBoxByEdges(frames, undefined, undefined, { ...(process.argv[2] ? { minCover: Number(process.argv[2]) } : {}), ...(process.argv[3] ? { strong: Number(process.argv[3]) } : {}) });
  rows.push({ name: name.slice(0, 27), saved: cam, box, ms: Date.now() - t0 });
}
const f = (b) => (b ? `${b.x.toFixed(2)} ${b.y.toFixed(2)} ${b.w.toFixed(2)} ${b.h.toFixed(2)}` : '        none      ');
console.log('clip                         saved box (x y w h)    found (x y w h)       IoU   score   ms');
for (const r of rows) console.log(`${r.name.padEnd(27)}  ${f(r.saved)}   ${f(r.box)}   ${r.box ? iou(r.saved, r.box).toFixed(2) : '  - '}  ${String(r.box?.score ?? '-').padStart(5)}  ${String(r.ms).padStart(4)}`);
const found = rows.filter((r) => r.box), good = found.filter((r) => iou(r.saved, r.box) >= 0.7);
console.log(`\n${rows.length} clips with a saved webcam box: found a box in ${found.length}, within IoU 0.7 of the saved one in ${good.length}, wrong (IoU under 0.3) in ${found.filter((r) => iou(r.saved, r.box) < 0.3).length}`);
