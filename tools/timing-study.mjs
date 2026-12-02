// Measures where "the moment" sits relative to the chat spike in real live clips.
// usage: CLIP_QUALITY=480p node tools/timing-study.mjs <minutes> <stream> [<stream> ...]
// Use 480p unless the connection carries every stream at full quality: a recorder that falls behind makes short clips and meaningless lags.
// Count only clips of 43 s or more. See docs/research/timing-study.md for what the first studies showed.
// For each spike it cuts a clip, measures loudness per second, and appends one line to logs/timing-study.jsonl.
// The moment is approximated by the loudest rise in the audio (a proxy: it finds reactions, not silent plays).
import fs from 'node:fs';
import path from 'node:path';
import { root, cfg } from '../src/config.mjs';
import { parseSource } from '../src/source.mjs';
import { connectChat } from '../src/chat.mjs';
import { startRecorder, cutClip, run } from '../src/recorder.mjs';
import { createDetector } from '../src/spike.mjs';

const [minutes, ...targets] = process.argv.slice(2);
const out = path.join(root, 'logs', 'timing-study.jsonl');
const keep = path.join(root, 'work', 'study');
fs.mkdirSync(keep, { recursive: true });
const opts = { ...cfg, ratio: 2.5, minBurst: 6, cooldownSec: 45 };
const stops = [];
let clips = 0;

// loudness (dB) of each second of a file
async function loudness(file) {
  const { stdout } = await run(cfg.ffmpeg, ['-v', 'error', '-i', file, '-vn', '-af', 'aresample=16000,asetnsamples=n=16000:p=0,astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level:file=-', '-f', 'null', '-'], { maxBuffer: 1 << 26 });
  return [...stdout.matchAll(/RMS_level=(-?[\d.]+|-inf)/g)].map((m) => (m[1] === '-inf' ? -90 : Number(m[1])));
}

// second with the biggest rise over the previous 8 s average
function onset(rms) {
  let best = -1, at = 0;
  for (let i = 8; i < rms.length; i++) {
    const base = rms.slice(i - 8, i).reduce((a, b) => a + b, 0) / 8;
    if (rms[i] - base > best) { best = rms[i] - base; at = i; }
  }
  return { at, rise: +best.toFixed(1) };
}

for (const target of targets) {
  const source = parseSource(target);
  const dir = path.join(root, 'work', 'study-' + source.key);
  fs.rmSync(dir, { recursive: true, force: true });
  const detect = createDetector(opts);
  const rec = startRecorder(source.url, dir, () => console.log('recorder ended: ' + source.key));
  let queue = Promise.resolve();
  const chat = connectChat(source, (m) => {
    const spike = detect(m.t);
    if (!spike) return;
    console.log(`SPIKE ${source.key} x${spike.score.toFixed(1)} (${spike.burst} msgs)`);
    setTimeout(() => { queue = queue.then(async () => {
      const file = path.join(keep, `${source.key}-${Math.round(spike.t)}.mp4`);
      const { start } = await cutClip(dir, spike.t, file, cfg.preSec, cfg.postSec);
      const rms = await loudness(file);
      const spikeAt = +(spike.t - start).toFixed(1);
      const o = onset(rms);
      fs.appendFileSync(out, JSON.stringify({ stream: source.key, spike: { burst: spike.burst, score: +spike.score.toFixed(1) }, spikeAt, seconds: rms.length, onsetAt: o.at, rise: o.rise, lag: +(spikeAt - o.at).toFixed(1), loudestAt: rms.indexOf(Math.max(...rms)), file }) + '\n');
      clips++;
      console.log(`CLIP ${source.key} spikeAt ${spikeAt}s onset ${o.at}s rise ${o.rise} dB -> lag ${(spikeAt - o.at).toFixed(1)}s`);
    }).catch((e) => console.log('failed: ' + e.message)); }, (cfg.postSec + cfg.segSec * 2) * 1000);
  });
  stops.push(() => { chat(); rec(); });
}
setTimeout(async () => { stops.forEach((s) => s()); await new Promise((r) => setTimeout(r, 90000)); console.log(`STUDY_DONE ${clips} clips`); process.exit(0); }, Number(minutes) * 60000);
console.log(`Study started: ${targets.join(', ')} for ${minutes} min`);
