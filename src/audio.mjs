// Suggested audio levels for the Studio, from how loud the clip's speech is.
// The Studio has no music track: only the clip volume and the optional rising tone ("riser"). So the suggestion sets those two.
import { execFile } from 'node:child_process';
import { cfg } from './config.mjs';

const TARGET_DB = -16; // speech mean level the volume is moved toward (a common level for short-form video)
const PEAK_LIMIT_DB = -1; // a boost never takes the loudest peak above this, so the sound does not distort

// { mean, max } in dB from ffmpeg's volumedetect printout. A value is null when it is missing or silence ("-inf").
export const parseLevels = (text) => {
  const num = (key) => { const m = new RegExp(key + ':\\s*(-?[\\d.]+)\\s*dB').exec(String(text)); return m ? Number(m[1]) : null; };
  return { mean: num('mean_volume'), max: num('max_volume') };
};

// levels: { mean, max } from measureVolume, or null when it could not be measured.
// Labels and the riser loudness follow YIZERGE's own table: Quiet under -26 dB, Moderate under -18 dB, otherwise Loud.
// The volume part is not from YIZERGE (it has no speech boost): it moves the mean toward -16 dB, within 50 to 200 percent and without pushing the loudest peak past -1 dB.
export function suggestAudio(levels) {
  const mean = levels?.mean;
  if (!Number.isFinite(mean)) return { success: false, volume: 1, riserPeak: 0.85, label: 'Standard', message: 'Could not measure the loudness. Standard levels suggested.' };
  const [label, riserPeak] = mean < -26 ? ['Quiet', 0.7] : mean < -18 ? ['Moderate', 0.85] : ['Loud / Punchy', 0.9];
  const wanted = Math.min(2, Math.max(0.5, 10 ** ((TARGET_DB - mean) / 20)));
  const room = Number.isFinite(levels.max) ? 10 ** ((PEAK_LIMIT_DB - levels.max) / 20) : Infinity;
  const gain = wanted > 1 ? Math.max(1, Math.min(wanted, room)) : wanted; // a boost is held back by the peak, never turned into a cut
  const volume = Math.abs(gain - 1) < 0.1 ? 1 : Math.round(gain * 20) / 20; // within 10 percent of the clip as it is: leave it
  const pct = (v) => Math.round(v * 100) + '%';
  const held = wanted >= 1.1 && room < wanted ? ' The loudest peak is near the limit, so the volume is not raised as far.' : '';
  return { success: true, mean, volume, riserPeak, label, message: `Speech is ${label} (${mean.toFixed(1)} dB). Suggested clip volume ${pct(volume)}, rising tone loudness ${pct(riserPeak)}.${held}` };
}

// { mean, max } loudness of a file's audio from `start` to `end` seconds (end null = to the end), or null if ffmpeg cannot read it.
// start and end are numbers the caller has checked; nothing from a request goes into the arguments as text.
export function measureVolume(source, { start = 0, end = null } = {}) {
  const args = ['-hide_banner', '-nostats', '-v', 'info', ...(start > 0 ? ['-ss', String(start)] : []), ...(end !== null ? ['-t', String(Math.max(0.1, end - start))] : []), '-i', source, '-vn', '-sn', '-af', 'volumedetect', '-f', 'null', '-'];
  return new Promise((resolve) => execFile(cfg.ffmpeg, args, { maxBuffer: 1 << 22, timeout: 120000 }, (err, _out, stderr) => resolve(err ? null : parseLevels(stderr))));
}
