// How well does loudness agree with chat about where the moment is? For every saved clip that kept its footage, compare
//   spikeAt      where the chat spike was (seconds into the clip, from meta.json)
//   chat peak    the busiest second of chat, shifted by the reaction delay
//   audio peak   the loudest second, against the clip's usual level
//   combined     the best second of both together (src/moment.mjs)
// Read-only. Needs the chat logs in logs/ and each clip's source.mp4. Usage: node tools/moment-check.mjs [reactSec]
import fs from 'node:fs';
import path from 'node:path';
import { root } from '../src/config.mjs';
import { audioLevels } from '../src/loudness.mjs';
import { scoreSeconds, bestMoment } from '../src/moment.mjs';
import { probe } from '../src/reel.mjs';
import { readLog } from './tune.mjs';

const reactSec = Number(process.argv[2] ?? 4);
const out = path.join(root, 'out');
const rows = [];
for (const name of fs.readdirSync(out).sort()) {
  const dir = path.join(out, name), metaFile = path.join(dir, 'meta.json'), source = path.join(dir, 'source.mp4');
  if (!fs.existsSync(metaFile) || !fs.existsSync(source)) continue;
  const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
  const logFile = path.join(root, 'logs', (meta.camKey || '') + '.jsonl');
  if (!meta.spike || !Number.isFinite(meta.spikeAt) || !fs.existsSync(logFile)) continue;
  const length = Math.floor((await probe(source)).duration);
  const t0 = meta.spike.t - meta.spikeAt; // the clip's first second, in the chat log's clock
  const chat = readLog(fs.readFileSync(logFile, 'utf8')).messages.filter((m) => m.t >= t0 && m.t < t0 + length).map((m) => m.t - t0);
  const levels = await audioLevels(source);
  if (!levels?.length || chat.length < 5) continue;
  const s = scoreSeconds({ chat, levels, length, reactSec });
  const argmax = (a) => a.reduce((b, v, i) => (v > a[b] ? i : b), 0);
  const best = bestMoment({ chat, levels, length, reactSec }, { minStrength: 0 });
  rows.push({ name: name.slice(0, 28), spikeAt: meta.spikeAt, chatPk: argmax(s.chat), audioPk: argmax(s.audio), both: best.peak, length, audioStrength: +Math.max(...s.audio).toFixed(1) });
}
console.log(`reaction delay ${reactSec} s. Times are seconds into the clip.`);
console.log('clip                          len  spikeAt  chat  audio  both  audio strength');
for (const r of rows) console.log(`${r.name.padEnd(28)} ${String(r.length).padStart(4)}  ${String(r.spikeAt).padStart(6)}  ${String(r.chatPk).padStart(4)}  ${String(r.audioPk).padStart(5)}  ${String(r.both).padStart(4)}  ${String(r.audioStrength).padStart(6)}`);
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : NaN; };
const within = (a, k) => `${a.filter((d) => d <= k).length} of ${a.length}`;
for (const [label, key] of [['chat peak', 'chatPk'], ['audio peak', 'audioPk'], ['combined', 'both']]) {
  const d = rows.map((r) => Math.abs(r[key] - r.spikeAt));
  console.log(`${label.padEnd(11)} vs spikeAt: median ${med(d)} s apart, within 5 s: ${within(d, 5)}, within 10 s: ${within(d, 10)}`);
}
const ca = rows.map((r) => Math.abs(r.chatPk - r.audioPk));
console.log(`chat peak vs audio peak: median ${med(ca)} s apart, within 5 s: ${within(ca, 5)}`);
