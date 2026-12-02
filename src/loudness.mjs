// How loud each second of a recording is. ffmpeg's astats prints the RMS level (dB) of every one-second block;
// shouting, laughing and explosions stand out. Used only by the experimental moment scoring (src/moment.mjs).
import { execFile } from 'node:child_process';
import { cfg } from './config.mjs';

// ffmpeg's ametadata printout -> [{ t, db }], t the whole second the block starts at. Silence ("-inf") is -100 dB.
export function parseRms(text) {
  const out = [];
  let t = null;
  for (const line of String(text ?? '').split('\n')) {
    const m = /pts_time:([0-9.]+)/.exec(line);
    if (m) t = Number(m[1]);
    const r = /RMS_level=(-?inf|-?[0-9.]+)/.exec(line);
    if (r && t !== null) { out.push({ t: Math.round(t), db: /inf/.test(r[1]) ? -100 : Number(r[1]) }); t = null; }
  }
  return out;
}

// The loudness of `source` from `start` to `end` seconds (end null = to the end), t counted from `start`. Null when ffmpeg cannot read it.
// start and end are numbers the caller has checked; nothing from a request goes into the arguments as text.
export function audioLevels(source, { start = 0, end = null } = {}) {
  const args = ['-hide_banner', '-nostats', '-v', 'error', ...(start > 0 ? ['-ss', String(start)] : []), ...(end !== null ? ['-t', String(Math.max(1, end - start))] : []),
    '-i', source, '-vn', '-af', 'aresample=8000,asetnsamples=n=8000:p=0,astats=metadata=1:reset=1,ametadata=mode=print:key=lavfi.astats.Overall.RMS_level:file=-', '-f', 'null', '-'];
  return new Promise((resolve) => execFile(cfg.ffmpeg, args, { maxBuffer: 1 << 26, timeout: 300000 }, (err, stdout) => resolve(err ? null : parseRms(stdout))));
}
