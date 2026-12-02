import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { cfg, root } from './config.mjs';

// Returns a fix-it message when a needed tool is missing, else null.
export function preflight(needStream) {
  let filters = '';
  try { filters = execFileSync(cfg.ffmpeg, ['-hide_banner', '-filters'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch {}
  if (!/ subtitles /.test(filters)) return `ffmpeg at ${cfg.ffmpeg} cannot burn captions. Fix: brew install ffmpeg-full`;
  if (!fs.existsSync(cfg.whisperModel)) return `Whisper model missing at ${cfg.whisperModel}`;
  for (const tool of needStream ? ['whisper-cli', 'streamlink'] : ['whisper-cli']) {
    try { execFileSync('which', [tool], { stdio: 'ignore' }); } catch { return `${tool} not installed. Fix: brew install ${tool === 'whisper-cli' ? 'whisper-cpp' : tool}`; }
  }
  return null;
}

// ---- disk-full guard: out/ and work/ live on the project's disk ----
export const DISK_CHECK_MS = 3 * 60 * 1000; // a watch checks this often

// Free GB on the disk holding each path (the lowest wins). Paths that cannot be read are skipped.
export function freeGbOf(paths = [root]) {
  let low = Infinity;
  for (const p of paths) {
    try { const s = fs.statfsSync(p); low = Math.min(low, (s.bavail * s.bsize) / 1e9); } catch {}
  }
  return low;
}

// Pure threshold math. min is the setting minFreeGb (0 = guard off). Starting needs min; a running watch is stopped under min / 2.
export const belowStart = (free, min) => min > 0 && free < min;
export const belowStop = (free, min) => min > 0 && free < min / 2;

// A fix-it message when there is too little room to start a watch or a render, else null. { free, min } can be passed for tests.
export function diskProblem({ free = freeGbOf([root, path.join(root, 'out'), path.join(root, 'work')].filter((p) => fs.existsSync(p))), min = cfg.minFreeGb } = {}) {
  if (!belowStart(free, min)) return null;
  return `Only ${free.toFixed(1)} GB free on the disk, below your ${min} GB limit. Delete old clips in out/ and files in work/, or lower the limit in Settings.`;
}

// For a running watch: call every DISK_CHECK_MS. Returns the reason to stop recording (for the activity log), else null.
export function diskStopReason({ free = freeGbOf([root]), min = cfg.minFreeGb } = {}) {
  if (!belowStop(free, min)) return null;
  return `Stopped watching: only ${free.toFixed(1)} GB free, under half of your ${min} GB limit. Delete old clips in out/ and files in work/, then start again.`;
}
