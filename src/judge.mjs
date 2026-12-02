// Second opinion before a live clip (peakcut pick 6): a chat spike is clipped only when the audio agrees, or chat is very strong on its own.
// Loudness comes from the recorded segments (each analysed once, cached), compared as plain level, not dB, like peakcut's live.py.
import fs from 'node:fs';
import path from 'node:path';
import { cfg } from './config.mjs';
import { audioLevels } from './loudness.mjs';

// Defaults live here; cfg.secondOpinion, cfg.jumpPct and cfg.forcedPickMin override them when config.mjs has them.
export const JUDGE_DEFAULTS = { secondOpinion: true, jumpPct: 50, forcedPickMin: 20, strongChat: 2, nearSec: 10, baseSec: 180, minBaseSec: 30 };
export const judgeSettings = (c = cfg) => ({
  secondOpinion: c.secondOpinion ?? JUDGE_DEFAULTS.secondOpinion,
  jumpPct: Number(c.jumpPct ?? JUDGE_DEFAULTS.jumpPct),
  forcedPickMin: Number(c.forcedPickMin ?? JUDGE_DEFAULTS.forcedPickMin),
});

const amp = (db) => 10 ** (db / 20);
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;

// levels: [{ t, db }] (epoch seconds). The nearSec seconds centred on `at` against the baseSec before them.
// Returns { jump } (0.5 = 50% louder) or null when there is too little footage or it is silent throughout (no audio).
export function loudnessJump(levels, at, { nearSec = JUDGE_DEFAULTS.nearSec, baseSec = JUDGE_DEFAULTS.baseSec, minBaseSec = JUDGE_DEFAULTS.minBaseSec } = {}) {
  const lo = at - nearSec / 2, hi = at + nearSec / 2;
  const cur = levels.filter((l) => l.t >= lo && l.t < hi).map((l) => amp(l.db));
  const base = levels.filter((l) => l.t >= lo - baseSec && l.t < lo).map((l) => amp(l.db));
  if (cur.length < Math.min(3, nearSec) || base.length < minBaseSec) return null;
  if (!levels.some((l) => l.db > -90)) return null; // nothing but silence: no audio to judge
  const b = Math.max(mean(base), 1e-6);
  return { jump: mean(cur) / b - 1, cur: mean(cur), base: b };
}

// Decide one spike. Returns { ok, why }. loud: levels array, or null when the read failed (then the spike is accepted as before).
// lastClipAt, now: seconds. spike: { burst, baseline }.
export function judgeSpike({ spike, loud, at, lastClipAt, now, minBurst = cfg.minBurst, ratio = cfg.ratio, settings = judgeSettings(), tune = JUDGE_DEFAULTS }) {
  if (!settings.secondOpinion) return { ok: true, why: 'second opinion off' };
  if (settings.forcedPickMin > 0 && now - lastClipAt >= settings.forcedPickMin * 60) return { ok: true, why: `forced pick: no clip for ${settings.forcedPickMin} min`, forced: true };
  const strong = spike.burst >= tune.strongChat * Math.max(minBurst, ratio * Math.max(spike.baseline ?? 0, 1));
  if (strong) return { ok: true, why: 'chat burst very strong on its own' };
  const j = loud ? loudnessJump(loud, at, tune) : null;
  if (!j) return { ok: true, why: 'loudness unavailable', unavailable: true };
  const pct = Math.round(j.jump * 100);
  return j.jump * 100 >= settings.jumpPct ? { ok: true, why: `loudness +${pct}%`, jump: j.jump } : { ok: false, why: `loudness ${pct >= 0 ? '+' : ''}${pct}% (needs +${settings.jumpPct}%)`, jump: j.jump };
}

// Rolling loudness of a recording dir. Each finished segment is read once (audio only); the newest, still being written, is skipped.
// read is injectable for tests: (file) => Promise<[{t, db}] | null>, t from the file start.
export function createLoudness(dir, { read = (f) => audioLevels(f), keepSec = 330, segSec = cfg.segSec } = {}) {
  const cache = new Map(); // file -> [{ t, db }] epoch
  let failed = false;
  const list = () => { try { return fs.readdirSync(dir).filter((f) => /^seg_\d+\.ts$/.test(f)).map((f) => { const file = path.join(dir, f), st = fs.statSync(file, { throwIfNoEntry: false }); return st && { n: parseInt(f.slice(4)), file, t: (st.birthtimeMs > 0 ? st.birthtimeMs : st.mtimeMs - segSec * 1000) / 1000 }; }).filter(Boolean).sort((a, b) => a.n - b.n); } catch { return []; } };
  let busy = null;
  const update = () => busy ??= (async () => {
    try {
      const segs = list().slice(0, -1);
      for (const s of segs) {
        if (cache.has(s.file)) continue;
        const r = await read(s.file);
        if (!r) { failed = true; cache.set(s.file, []); continue; }
        cache.set(s.file, r.map((x) => ({ t: s.t + x.t, db: x.db })));
      }
      const keep = new Set(segs.map((s) => s.file));
      for (const k of cache.keys()) if (!keep.has(k)) cache.delete(k);
    } finally { busy = null; }
  })();
  return {
    update,
    // all levels read so far, or null when every read failed
    levels() { const all = [...cache.values()].flat().sort((a, b) => a.t - b.t); return all.length ? all : (failed ? null : []); },
    get failed() { return failed; },
  };
}
