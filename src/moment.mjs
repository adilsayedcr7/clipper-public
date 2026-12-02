// Which second of a stretch of stream was the moment, from chat and loudness. Pure: numbers in, numbers out.
// Experimental and off by default (cfg.momentScoring): the timing study found loudness alone did not locate the moment, so this
// exists to be measured against chat (tools/moment-check.mjs) before anything depends on it.
//
// For every second: how much busier than usual chat was a few seconds later (people react after they see something),
// and how much louder than usual the sound was. "Usual" is the median and the median absolute deviation, so one huge
// burst does not hide the rest. Only the excess counts.
const median = (a) => { const s = [...a].sort((x, y) => x - y), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : 0; };
const robustZ = (v, floorSd) => { const m = median(v), sd = Math.max(floorSd, 1.4826 * median(v.map((x) => Math.abs(x - m)))); return v.map((x) => Math.max(0, (x - m) / sd)); };

// chat: message times in seconds from the start of the stretch. levels: [{ t, db }] from the same start, or null.
// length: seconds in the stretch. Returns per-second { chat, audio, total } arrays (each `length` long).
export function scoreSeconds({ chat = [], levels = null, length, reactSec = 4, wChat = 0.6, wAudio = 0.4 }) {
  const N = Math.max(0, Math.floor(length));
  const counts = new Array(N).fill(0);
  for (const t of chat) if (t >= 0 && t < N) counts[Math.floor(t)]++;
  const z = robustZ(counts, 1);
  const chatSig = Array.from({ length: N }, (_, s) => z[s + reactSec] ?? 0); // chat reacts reactSec after the moment
  let audioSig = new Array(N).fill(0);
  const haveAudio = !!levels?.length;
  if (haveAudio) { const db = new Array(N).fill(-100); for (const l of levels) if (l.t >= 0 && l.t < N) db[l.t] = l.db; audioSig = robustZ(db, 3); } // 3 dB: a quiet stream does not make small swings count
  const total = chatSig.map((c, s) => (haveAudio ? wChat * c + wAudio * audioSig[s] : c));
  return { chat: chatSig, audio: audioSig, total, haveAudio };
}

const argmax = (a) => a.reduce((b, v, i) => (v > a[b] ? i : b), 0);

// The strongest second (smoothed over 3 s) and a window of lead seconds before it and tail after, or null when nothing stands out.
export function bestMoment(input, { lead = 20, tail = 15, minStrength = 2 } = {}) {
  const s = scoreSeconds(input);
  const N = s.total.length;
  if (!N) return null;
  const sm = s.total.map((_, i) => (s.total[i - 1] ?? s.total[i]) / 3 + s.total[i] / 3 + (s.total[i + 1] ?? s.total[i]) / 3);
  const peak = argmax(sm);
  if (sm[peak] < minStrength) return null;
  const signals = [];
  if (s.chat[peak] > 1) signals.push('chat');
  if (s.haveAudio && s.audio[peak] > 1) signals.push('audio');
  return { peak, strength: +sm[peak].toFixed(2), signals, chatPeak: argmax(s.chat), audioPeak: s.haveAudio ? argmax(s.audio) : null, t0: Math.max(0, peak - lead), t1: Math.min(N, peak + tail) };
}
