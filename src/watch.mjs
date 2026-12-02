import fs from 'node:fs';
import path from 'node:path';
import { cfg, root } from './config.mjs';
import { createDetector, settleOk } from './spike.mjs';
import { flagSpike } from './flags.mjs';
import { startRecorder, cutClip, run, recordingRateOf } from './recorder.mjs';
import { enqueue, finish, idle, stampNow } from './pipeline.mjs';
import { log } from './log.mjs';
import { parseSource } from './source.mjs';
import { freeGb } from './settings.mjs';
import { judgeSpike, createLoudness } from './judge.mjs';
import { diskStopReason, DISK_CHECK_MS } from './preflight.mjs';
import { startVoiceTrigger } from './voice.mjs';
import { isWhisperBusy } from './reel.mjs';

// Watches one live channel. Returns { info, stop() }. onEnd fires when the stream ends by itself.
export function startWatch({ channel: raw, topic = '', layout = cfg.layout, shapes = cfg.shapes, minBurst = cfg.minBurst, ratio = cfg.ratio, preSec = cfg.preSec, postSec = cfg.postSec, campaign = false, campaignTag = null }, onEnd = () => {}) {
  const source = parseSource(raw);
  const channel = source.name;
  const dir = path.join(root, 'work', source.key);
  fs.rmSync(dir, { recursive: true, force: true }); // leftovers from a previous run
  // kept across runs so thresholds can be tuned later by replaying real chat through createDetector
  const chatLog = path.join(root, 'logs', source.key + '.jsonl');
  fs.mkdirSync(path.dirname(chatLog), { recursive: true });
  const detect = createDetector({ ...cfg, minBurst, ratio });
  const info = { channel, platform: source.platform, topic, layout, shapes, campaign: Boolean(campaign), campaignName: campaignTag?.name || null, since: Date.now(), msgsLastMin: 0, spikes: 0, lastSpike: null, lastMsgAt: null, chatProblem: null, recordingRate: null, recordingBehind: false };
  const recent = [];
  const times = []; // every chat message time, for the settle check
  const droppedLog = path.join(root, 'logs', source.key + '-dropped.jsonl'); // spikes the settle check dropped, kept for tuning
  const pending = new Map(); // spikes still waiting for their after-roll
  const voiceTimers = new Set(); // voice triggers waiting for their post-roll
  let stopVoice = () => {};
  let count = 0;
  let stopped = false;
  let lastClipAt = Date.now() / 1000; // the quiet-spell clock for the forced pick
  let loudWarned = false;
  const loudness = createLoudness(dir);
  const loudTimer = setInterval(() => { loudness.update().catch(() => {}); }, 20000);

  const onChat = (msg) => {
    info.lastMsgAt = Date.now();
    count++;
    recent.push(msg);
    while (recent[0].t < msg.t - 15) recent.shift();
    times.push(msg.t);
    while (times[0] < msg.t - (cfg.settleSec * 2 + cfg.windowSec + 60)) times.shift();
    fs.appendFileSync(chatLog, JSON.stringify(msg) + '\n');
    const spike = detect(msg.t, msg.user, msg.text);
    if (!spike) return;
    const chat = recent.slice(-40).map((m) => m.text);
    const settleSec = cfg.settleSec;
    const wait = Math.max(postSec + cfg.segSec * 2, settleSec > 0 ? settleSec + 2 : 0); // long enough to see what chat did next
    const cutT = spike.t - cfg.chatLagSec; // the moment came before chat reacted
    info.spikes++;
    info.lastSpike = { at: Date.now(), score: spike.score, burst: spike.burst };
    log(`SPIKE x${spike.score.toFixed(1)} on ${channel} (${spike.burst} msgs in ${cfg.windowSec}s). Clip in ${wait}s`);
    const cut = async (force = false) => { // force: the watch is stopping, so the after-window is incomplete and the checks are skipped
      pending.delete(cut);
      if (!force) { // second opinion: the audio around the spike must agree (or chat be very strong, or a quiet spell force a pick)
        let loud = null;
        try { await loudness.update(); loud = loudness.levels(); } catch { loud = null; }
        const v = judgeSpike({ spike, loud, at: cutT, lastClipAt, now: Date.now() / 1000, minBurst, ratio });
        if (v.unavailable && !loudWarned) { loudWarned = true; log(`Second opinion unavailable on ${channel} (no audio or the loudness read failed): spikes are accepted on chat alone.`); }
        if (!v.ok) { log(`Chat spike not backed by a reaction: skipped (${v.why})`); return; }
        if (v.forced) log(`Spike accepted without the audio check (${v.why})`);
      }
      if (!force && settleSec > 0) {
        const s = settleOk(times, spike.t, { settleSec, ratio: cfg.settleRatio, windowSec: cfg.windowSec });
        if (!s.ok) {
          log(`Clip dropped: chat fell back after the spike (${s.after} messages in the next ${settleSec}s, ${s.before} in the ${settleSec}s before; needed ${cfg.settleRatio}x).`);
          fs.appendFileSync(droppedLog, JSON.stringify({ t: spike.t, score: spike.score, burst: spike.burst, before: s.before, after: s.after, settleSec, settleRatio: cfg.settleRatio }) + '\n');
          return;
        }
      }
      if (freeGb() < cfg.minFreeGb) { log(`Clip skipped: only ${freeGb().toFixed(1)} GB free, below your ${cfg.minFreeGb} GB limit. Delete clips or lower the limit in Settings.`); return; }
      lastClipAt = Date.now() / 1000;
      const name = `${source.key}-${stampNow()}`;
      enqueue(`Live clip from ${channel}`, async () => {
        const raw = path.join(dir, name + '.mp4');
        const { start } = await cutClip(dir, cutT, raw, preSec, postSec);
        // spikeAt: seconds into the clip at which chat spiked (about +-1 s)
        try { return await finish(raw, name, { channel, platform: source.platform, camKey: source.key, spike, spikeAt: +(cutT - start).toFixed(1), chat, chatFlag: flagSpike(chat), campaign: info.campaign }, { topic, layout, shapes, campaign: info.campaign, campaignTag }); } finally { fs.rmSync(raw, { force: true }); }
      });
    };
    pending.set(cut, setTimeout(() => { cut().catch((e) => log('Clip check failed: ' + e.message)); }, wait * 1000));
  };
  // imported per watch with the file's change time, so an AI repair of chat.mjs applies to the next watch
  const chatFile = path.join(root, 'src', 'chat.mjs');
  let stopChat = () => {};
  import(`./chat.mjs?v=${fs.statSync(chatFile).mtimeMs}`)
    .then((m) => { if (!stopped) stopChat = m.connectChat(source, onChat, (problem) => { info.chatProblem = problem; }); })
    .catch((e) => { info.chatProblem = 'The chat reader failed to load: ' + e.message; log(info.chatProblem); });
  let slowChecks = 0;
  const status = setInterval(() => {
    info.msgsLastMin = count; count = 0;
    // Judged only once a full minute of footage could exist. Two slow minutes in a row means a connection that cannot keep up.
    if (Date.now() - info.since > 90000) {
      info.recordingRate = +recordingRateOf(dir).toFixed(2);
      slowChecks = info.recordingRate < 0.8 ? slowChecks + 1 : 0;
      if (slowChecks === 2) log(`Recording is falling behind (${Math.round(info.recordingRate * 100)}% of real time): the connection is slower than the stream. Lower the recording quality in Settings.`);
      info.recordingBehind = slowChecks >= 2;
    }
  }, 60000);
  // Disk guard: under half the minFreeGb limit mid-watch, stop cleanly before the disk fills.
  const disk = setInterval(() => { const why = diskStopReason(); if (why && !stopped) { log(why); stop().then(onEnd); } }, DISK_CHECK_MS);
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    clearInterval(status);
    clearInterval(disk);
    clearInterval(loudTimer);
    stopChat();
    stopRec();
    stopVoice();
    for (const t of voiceTimers) clearTimeout(t);
    voiceTimers.clear();
    for (const [cut, timer] of pending) { clearTimeout(timer); cut(true); } // a spike in the last seconds is cut now, with whatever was recorded
    await idle(); // let a clip that is already rendering finish before its source is deleted
    fs.rmSync(dir, { recursive: true, force: true });
  };
  const stopRec = startRecorder(source.url, dir, (why) => { if (!stopped) { log(why || `Stream ended or recorder stopped: ${channel}`); stop().then(onEnd); } });
  if (cfg.voiceTrigger) {
    stopVoice = startVoiceTrigger({
      dir,
      phrases: cfg.voicePhrases,
      cooldownSec: cfg.voiceCooldownSec,
      chunkSec: cfg.voiceChunkSec,
      isWhisperBusy,
      onTrigger: ({ phrase, at }) => {
        if (stopped) return;
        const waitSec = postSec + cfg.segSec * 2;
        log(`Voice trigger: "${phrase}" heard on ${channel}. Clip in ${waitSec}s`);
        const timer = setTimeout(() => {
          voiceTimers.delete(timer);
          if (stopped) return;
          if (freeGb() < cfg.minFreeGb) {
            log(`Clip skipped: only ${freeGb().toFixed(1)} GB free, below your ${cfg.minFreeGb} GB limit. Delete clips or lower the limit in Settings.`);
            return;
          }
          const name = `${source.key}-${stampNow()}`;
          enqueue(`Voice clip from ${channel}`, async () => {
            const raw = path.join(dir, name + '.mp4');
            const { start } = await cutClip(dir, at, raw, preSec, postSec);
            try {
              return await finish(raw, name, { channel, platform: source.platform, camKey: source.key, spike: null, reason: 'voice', triggerPhrase: phrase, spikeAt: +(at - start).toFixed(1), chat: recent.slice(-40).map((m) => m.text), chatFlag: [], campaign: info.campaign }, { topic, layout, shapes, campaign: info.campaign, campaignTag });
            } finally {
              fs.rmSync(raw, { force: true });
            }
          });
        }, waitSec * 1000);
        voiceTimers.add(timer);
      },
    });
  }
  // No topic typed: ask the platform what is on air (its category and stream title). No AI call needed.
  if (!topic) {
    run('streamlink', ['--json', source.url], { timeout: 30000 })
      .then(({ stdout }) => {
        const m = JSON.parse(stdout).metadata || {};
        topic = [m.category, m.title].filter(Boolean).join(': ').slice(0, 200);
        info.topic = topic;
        info.topicAuto = true;
        if (topic) log(`Topic read from the stream: ${topic}`);
      })
      .catch(() => {}); // titles are then written from the transcript alone
  }
  log(`Watching ${source.url}`);
  return { info, stop };
}
