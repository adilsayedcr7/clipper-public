// Punch-in: a small push toward the speaker on the loud moments of the voice, so the picture reads as edited. Idea from openshorts' punch_in.py,
// rebuilt for Clipper's layouts: only the webcam panel moves (the streamer), never the gameplay, and the push is capped at 10% so a crop stays
// inside the webcam box. The curve is fast in, hold, slow out. Pure: loudness in, a list of times and an ffmpeg expression out.

// riseDb 10 and minGap 4: on a real 48 s clip (kaicenat) 6 dB and 1.5 s found 15 moments, one every 3 s, which would pulse; 10 dB and 4 s found 6, one every 8 s.
export const PUNCH = { max: 0.10, inSec: 0.15, holdSec: 0.4, outSec: 0.5, riseDb: 10, minGap: 4, frameSec: 0.05 };

// samples: the voice-only sound (16 kHz, -1 to 1). runs: where the voice is ([{ start, end }]). Returns the times (seconds) of the loud
// moments: loudness at least riseDb above the typical loudness of speech in this clip, a local peak, and at least minGap seconds apart.
// shortcut: loudness only; it finds shouts and laughs, not a funny line said quietly.
export function emphasisPeaks(samples, runs, { rate = 16000, frameSec = PUNCH.frameSec, riseDb = PUNCH.riseDb, minGap = PUNCH.minGap } = {}) {
  const per = Math.round(rate * frameSec), n = Math.floor(samples.length / per);
  if (n < 20 || !runs.length) return [];
  const db = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let j = i * per; j < (i + 1) * per; j++) sum += samples[j] * samples[j];
    db[i] = 20 * Math.log10(Math.sqrt(sum / per) + 1e-6);
  }
  const speaking = (i) => { const t = (i + 0.5) * frameSec; return runs.some((r) => t >= r.start && t <= r.end); };
  const inSpeech = Array.from({ length: n }, (_, i) => speaking(i));
  const loud = [];
  for (let i = 0; i < n; i++) if (inSpeech[i]) loud.push(db[i]);
  if (loud.length < 20) return [];
  loud.sort((a, b) => a - b);
  const threshold = loud[Math.floor(loud.length / 2)] + riseDb;
  const cands = [];
  const side = Math.round(0.25 / frameSec);
  for (let i = 0; i < n; i++) {
    if (!inSpeech[i] || db[i] < threshold) continue;
    let top = true;
    for (let k = Math.max(0, i - side); k <= Math.min(n - 1, i + side); k++) if (db[k] > db[i]) { top = false; break; }
    if (top) cands.push({ t: (i + 0.5) * frameSec, db: db[i] });
  }
  const chosen = [];
  for (const c of cands.sort((a, b) => b.db - a.db)) if (chosen.every((x) => Math.abs(x - c.t) >= minGap)) chosen.push(c.t);
  return chosen.sort((a, b) => a - b).map((t) => +t.toFixed(2));
}

const smooth = (x) => x * x * (3 - 2 * x);
// The push (0 to 1) at time t around a loud moment at e: fast in, hold, slow out.
export function bump(t, e, { inSec, holdSec, outSec } = PUNCH) {
  const u = t - e;
  if (u < 0) return 0;
  if (u < inSec) return smooth(u / inSec);
  if (u < inSec + holdSec) return 1;
  if (u < inSec + holdSec + outSec) return smooth(1 - (u - inSec - holdSec) / outSec);
  return 0;
}
// The zoom factor (1 to 1 + max) at time t for loud moments at `times`.
export const zoomAt = (t, times, o = PUNCH) => 1 + o.max * times.reduce((m, e) => Math.max(m, bump(t, e, o)), 0);

// The same curve as an ffmpeg zoompan expression in `time`, or null when there are no moments.
export function zoomExpr(times, o = PUNCH) {
  if (!times?.length) return null;
  const { inSec: A, holdSec: H, outSec: O } = o, f = (n) => +Number(n).toFixed(3);
  const sm = (x) => `(${x})*(${x})*(3-2*(${x}))`;
  const one = (e) => { const u = `(time-${f(e)})`; return `if(lt(${u},0),0,if(lt(${u},${A}),${sm(`${u}/${A}`)},if(lt(${u},${f(A + H)}),1,if(lt(${u},${f(A + H + O)}),${sm(`1-(${u}-${f(A + H)})/${O}`)},0))))`; };
  const peak = times.map(one).reduce((a, b) => `max(${a},${b})`);
  return `1+${o.max}*${peak}`;
}
