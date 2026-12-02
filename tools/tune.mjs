// Replay a saved chat log through the spike detector and list every spike it would have fired.
// Usage: node tools/tune.mjs logs/<channel>.jsonl [--window 5] [--baseline 60] [--ratio 3] [--min-burst 8] [--cooldown 90] [--min-users 8] [--user-cap 3] [--hourly-cap 20]
// Read-only: no clips, no files written, no network. Flags override the values in src/config.mjs.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createDetector, settleOk } from '../src/spike.mjs';

// The chat log is one JSON message per line: { t, user, text }. Lines that do not parse are counted, not fatal.
export function readLog(text) {
  const messages = [];
  let bad = 0;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const m = JSON.parse(line);
      if (Number.isFinite(m.t)) messages.push(m); else bad++;
    } catch { bad++; }
  }
  return { messages: messages.sort((a, b) => a.t - b.t), bad };
}

// Every spike the detector fires over `messages`, with the people and a sample line from the burst window.
export function replay(messages, opts) {
  const detect = createDetector(opts);
  const spikes = [];
  for (const m of messages) {
    const s = detect(m.t, m.user, m.text);
    if (s) spikes.push({ ...s, sample: m.text });
  }
  // the settle check, as the live watch applies it: would chat have kept going after each spike?
  if (opts.settleSec > 0) {
    const times = messages.map((m) => m.t);
    for (const s of spikes) s.settle = settleOk(times, s.t, { settleSec: opts.settleSec, ratio: opts.settleRatio, windowSec: opts.windowSec });
  }
  return spikes;
}

const FLAGS = { '--window': 'windowSec', '--baseline': 'baselineSec', '--ratio': 'ratio', '--min-burst': 'minBurst', '--cooldown': 'cooldownSec', '--min-users': 'minUniqueUsers', '--user-cap': 'perUserCap', '--hourly-cap': 'hourlyCap', '--settle': 'settleSec', '--settle-ratio': 'settleRatio', '--max-spike': 'maxSpikeSec', '--hype-bonus': 'hypeBonus' };

async function main(argv) {
  const file = argv.find((a, i) => !a.startsWith('--') && !(argv[i - 1] in FLAGS));
  if (!file) { console.error('Usage: node tools/tune.mjs <chat log .jsonl> [--window s] [--baseline s] [--ratio n] [--min-burst n] [--cooldown s]'); process.exit(2); }
  const { cfg } = await import('../src/config.mjs'); // loaded here so tests of replay() do not read settings
  const opts = Object.fromEntries(Object.values(FLAGS).map((k) => [k, cfg[k]]));
  for (const [flag, key] of Object.entries(FLAGS)) {
    const i = argv.indexOf(flag);
    if (i < 0) continue;
    const v = Number(argv[i + 1]);
    if (!Number.isFinite(v) || v <= 0) { console.error(`${flag} needs a number above 0`); process.exit(2); }
    opts[key] = v;
  }
  if (!fs.existsSync(file)) { console.error(`No such file: ${file}`); process.exit(2); }
  const { messages, bad } = readLog(fs.readFileSync(file, 'utf8'));
  if (messages.length < 2) { console.error(`Chat log '${file}' has fewer than 2 messages. Nothing to replay.`); process.exit(1); }
  const minutes = (messages.at(-1).t - messages[0].t) / 60;
  console.log(`Chat log: ${messages.length} messages over ${minutes.toFixed(1)} min (${(messages.length / Math.max(minutes, 1 / 60)).toFixed(1)}/min)${bad ? `, ${bad} unreadable lines skipped` : ''}`);
  console.log(`Settings: window ${opts.windowSec}s, baseline ${opts.baselineSec}s, ratio ${opts.ratio}, min burst ${opts.minBurst}, cooldown ${opts.cooldownSec}s, min people ${opts.minUniqueUsers}, per-person cap ${opts.perUserCap}, hourly cap ${opts.hourlyCap}, max spike ${opts.maxSpikeSec ? opts.maxSpikeSec + 's' : 'off'}, hype bonus ${opts.hypeBonus > 1 ? opts.hypeBonus + 'x' : 'off'}, settle ${opts.settleSec}s at ${opts.settleRatio}x`);
  const spikes = replay(messages, opts);
  if (!spikes.length) { console.log('No spikes. If you expected some, lower --ratio or --min-burst.'); return; }
  console.log('\n  time      +min    score  burst  normal  users  sample');
  const t0 = messages[0].t;
  for (const s of spikes) {
    const at = new Date(s.t * 1000).toTimeString().slice(0, 8);
    console.log(`  ${at}  ${((s.t - t0) / 60).toFixed(1).padStart(5)}  ${s.score.toFixed(1).padStart(6)}  ${String(s.burst).padStart(5)}  ${s.baseline.toFixed(1).padStart(6)}  ${String(s.users).padStart(5)}  ${String(s.sample).slice(0, 40).padEnd(40)}  ${s.settle ? (s.settle.ok ? 'kept' : `dropped (${s.settle.after} after, ${s.settle.before} before)`) : ''}`);
  }
  const kept = spikes.filter((s) => !s.settle || s.settle.ok).length;
  console.log(`\nResult: ${kept} clips would be made${spikes.length > kept ? ` (${spikes.length - kept} more spikes dropped by the settle check)` : ''}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv.slice(2));
