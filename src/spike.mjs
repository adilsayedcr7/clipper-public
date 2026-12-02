import { isHype as isHypeText } from './mood.mjs';

// Feed it every chat message: onMessage(t, user, text), t in seconds. Returns a spike object when chat
// bursts well above its own recent average, otherwise null.
// Safeguards, all optional (defaults keep the old behaviour): at least minUniqueUsers people in the burst, at most
// perUserCap messages counted per person, at most hourlyCap spikes an hour, and no new spike while the last one is
// still going (chat not yet under endRatio x baseline for endBuckets windows). A message with no user name counts as its own person.
// Two more, both off by default (from Clipper Engine's detector): maxSpikeSec ends a spike that has lasted that long even if chat is still busy
// (0 = off), and hypeBonus (above 1) multiplies the score when more than 30% of the burst's messages are hype words. The bonus only ranks
// spikes; it never decides whether one fires. Pass the chat text as the third argument of onMessage(t, user, text) to use it.
// shortcut: the baseline still includes the spike's own messages. Leaving them out drove a 60 s baseline to 0 after a busy spike (checked with tools/tune.mjs); redo it with a longer baseline.
export function createDetector({ windowSec, baselineSec, ratio, minBurst, cooldownSec, minUniqueUsers = 1, perUserCap = Infinity, hourlyCap = Infinity, endRatio = 1.5, endBuckets = 2, maxSpikeSec = 0, hypeBonus = 1, isHype = isHypeText }) {
  const msgs = []; // { t, user, h } h: this message is a hype message (only worked out when hypeBonus is above 1)
  const fired = [];
  let first = null;
  let lastFire = -Infinity;
  let lastT = null;
  let active = false;
  let quietSince = null;

  const windowStats = (t) => { // the last windowSec: capped message count, number of people and the share of hype messages
    const per = new Map();
    let burst = 0, total = 0, hype = 0;
    for (let i = msgs.length - 1; i >= 0 && msgs[i].t > t - windowSec; i--) {
      const key = msgs[i].user || '#' + i;
      const n = per.get(key) ?? 0;
      per.set(key, n + 1);
      if (n < perUserCap) burst++;
      total++;
      if (msgs[i].h) hype++;
    }
    return { burst, users: per.size, hypeShare: total ? hype / total : 0 };
  };
  const baselineAt = (t) => msgs.filter((m) => m.t <= t - windowSec).length / (baselineSec / windowSec); // avg messages per window

  return function onMessage(t, user, text) {
    first ??= t;
    msgs.push({ t, user, h: hypeBonus > 1 && isHype(text) });
    while (msgs[0].t < t - windowSec - baselineSec) msgs.shift();
    if (active) { // over when chat has been quiet for endBuckets windows, or went silent that long, or the spike has lasted maxSpikeSec
      if (windowStats(t).burst < endRatio * Math.max(baselineAt(t), 1)) quietSince ??= t; else quietSince = null;
      if ((quietSince !== null && t - quietSince >= endBuckets * windowSec) || t - lastT >= endBuckets * windowSec || (maxSpikeSec > 0 && t - lastFire >= maxSpikeSec)) { active = false; quietSince = null; }
    }
    lastT = t;
    // no baseline yet right after joining, so a busy chat would look like a spike
    if (active || t - first < baselineSec || t - lastFire < cooldownSec) return null;
    const { burst, users, hypeShare } = windowStats(t);
    const baseline = baselineAt(t);
    if (burst < minBurst || burst < ratio * Math.max(baseline, 1) || users < minUniqueUsers) return null;
    while (fired.length && fired[0] <= t - 3600) fired.shift();
    if (fired.length >= hourlyCap) return null;
    lastFire = t;
    fired.push(t);
    active = true;
    quietSince = null;
    const hype = hypeBonus > 1 && hypeShare > 0.3; // strictly above 30%, as in Clipper Engine
    return { t, burst, baseline, score: (burst / Math.max(baseline, 1)) * (hype ? hypeBonus : 1), users, hype };
  };
}

// Did chat keep going after a spike? `times` are chat message times in seconds, t is the spike time. The quiet stretch before the
// burst (settleSec long, ending where the burst window starts) is compared with the settleSec after the spike.
// Keep the clip when the after-count is at least `ratio` x the before-count (at least 1). settleSec <= 0 turns the check off.
// shortcut: the after window contains the burst itself, so only a spike that dies at once is dropped; raise ratio, or measure after the burst, if too many weak clips get through.
export function settleOk(times, t, { settleSec, ratio, windowSec }) {
  if (!(settleSec > 0)) return { ok: true, before: 0, after: 0 };
  let before = 0, after = 0;
  for (const m of times) {
    if (m > t && m <= t + settleSec) after++;
    else if (m >= t - windowSec - settleSec && m < t - windowSec) before++;
  }
  return { ok: after >= ratio * Math.max(before, 1), before, after };
}
