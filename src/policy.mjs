// Pre-post checks that need the footage. Advisory only: they add a warning on the clip and never block or change it.
// Letterbox: black bars above and below the picture are the mark of a game cutscene, and publishers take down standalone cutscenes.
// Idea from easyclip's policy-guard, rebuilt with ffmpeg cropdetect.
// shortcut: a webcam or HUD drawn over the bars would hide them; the check then says nothing instead of guessing.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { cfg } from './config.mjs';

const exec = promisify(execFile);

// ffmpeg's cropdetect prints "crop=W:H:X:Y" for each frame. The last one is the result for the frames seen so far.
export function lastCrop(text) {
  const all = [...String(text).matchAll(/crop=(\d+):(\d+):(\d+):(\d+)/g)];
  if (!all.length) return null;
  const [, w, h, x, y] = all.at(-1).map(Number);
  return { w, h, x, y };
}

// The picture's width-to-height ratio when it has black bars above and below it (each at least minBar of the height, the two about equal),
// otherwise null.
export function barsOf(crop, srcH, { minBar = 0.04, tilt = 0.3 } = {}) {
  if (!crop || !(srcH > 0)) return null;
  const top = crop.y, bottom = srcH - crop.y - crop.h;
  if (top < minBar * srcH || bottom < minBar * srcH) return null;
  if (Math.abs(top - bottom) > tilt * (top + bottom)) return null;
  return +(crop.w / crop.h).toFixed(2);
}

// A video -> { ratio } when at least 4 of 5 sampled moments have black bars of the same shape (a dark night scene changes from moment to moment; a
// cutscene's bars do not), else null. GTA's cutscene bars are thin, about 5.5% of the height top and bottom, so the minimum is 4%. Never throws.
export async function detectLetterbox(file, { h, duration }) {
  try {
    const ratios = [];
    for (const at of [0.15, 0.3, 0.5, 0.7, 0.85]) {
      const { stderr } = await exec(cfg.ffmpeg, ['-v', 'info', '-ss', String(+(duration * at).toFixed(2)), '-i', file, '-frames:v', '6', '-an', '-vf', 'cropdetect=limit=24:round=2:reset=0', '-f', 'null', '-'], { timeout: 30000, maxBuffer: 1 << 24 });
      const r = barsOf(lastCrop(stderr), h);
      if (r) ratios.push(r);
    }
    ratios.sort((a, b) => a - b);
    return ratios.length >= 4 && ratios.at(-1) - ratios[0] <= 0.1 ? { ratio: ratios[Math.floor(ratios.length / 2)] } : null;
  } catch { return null; }
}
