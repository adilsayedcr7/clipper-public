import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { cfg } from './config.mjs';
import { log } from './log.mjs';

export const run = promisify(execFile);

// Segment files are named seg_<counter>.ts. The counter never repeats, so footage that arrives in a burst (the recorder catching
// up after a stall) cannot overwrite itself, which whole-second names did: 60 s fed at once left 1 file in 6. The clock time a segment
// starts at is the time its file was created (the moment ffmpeg opened it). A clip is found by that time, never by index
// (Twitch ads and reconnects leave gaps).
// shortcut: creation time is read from the file system (reliable on macOS and Windows, not on every Linux file system), so this is for the owner's Mac.
const segments = (dir, segSec = cfg.segSec) => fs.readdirSync(dir).filter((f) => /^seg_\d+\.ts$/.test(f)).flatMap((f) => {
  const file = path.join(dir, f), st = fs.statSync(file, { throwIfNoEntry: false }); // a file the prune just removed has no stat
  return st ? [{ n: parseInt(f.slice(4)), t: +((st.birthtimeMs > 0 ? st.birthtimeMs : st.mtimeMs - segSec * 1000) / 1000).toFixed(3), file }] : [];
}).sort((a, b) => a.n - b.n);

// The ffmpeg arguments that cut the incoming stream into segments. The counter continues after any segments already in dir.
export const segmenterArgs = (dir, segSec = cfg.segSec) =>
  ['-loglevel', 'error', '-i', 'pipe:0', '-c', 'copy', '-f', 'segment', '-segment_time', String(segSec), '-segment_start_number', String(Math.max(-1, ...segments(dir).map((s) => s.n)) + 1), path.join(dir, 'seg_%06d.ts')];

// The setting names a quality, but each platform names its streams differently (Twitch: 480p30 and 720p60; YouTube:
// 480p and 720p). streamlink takes a comma-separated list and uses the first name the stream has.
const CHAINS = {
  best: ['best'],
  '720p60': ['720p60', '720p', '720p30', '480p30', '480p', 'best'],
  '720p': ['720p30', '720p', '720p60', '480p30', '480p', 'best'],
  '480p': ['480p30', '480p', '360p30', '360p', 'worst'],
};
export const qualityChain = (q) => (CHAINS[q] || CHAINS.best).join(',');

// Seconds of footage recorded per second of real time over the last windowSec, from the times segments were written.
// Near 1 is healthy. Well below 1 means the recording is falling behind (the connection cannot keep up with the stream).
export const recordingRate = (times, now, windowSec = 60, segSec = cfg.segSec) =>
  (times.filter((t) => t > now - windowSec && t <= now).length * segSec) / windowSec;

// Same, read from the segment files in dir.
export const recordingRateOf = (dir, windowSec = 60) => recordingRate(segments(dir).map((s) => s.t), Date.now() / 1000, windowSec);

// Stuck-stream recovery thresholds.
export const STALL_SEC = 90; // no new video segment for this long while recording: restart the capture
export const MAX_START_FAILS = 8; // starts in a row that produce no video before the watch ends (waits 10+20+...+600 s, about 20 min)
export const BACKOFF_FIRST_SEC = 10;
export const BACKOFF_CAP_SEC = 600;
export const AD_HOLD_SEC = 300; // streamlink pauses its output during a Twitch ad break; the stall check waits that long at most
// Seconds to wait before start attempt number n+1, after n failures in a row: 10, 20, 40, ... capped at 600.
export const backoffSec = (fails) => Math.min(BACKOFF_CAP_SEC, BACKOFF_FIRST_SEC * 2 ** Math.max(0, fails - 1));

// The clock time (epoch ms) the newest segment file was last written, or 0.
const newestWriteMs = (dir) => { try { return Math.max(0, ...segments(dir).map((s) => fs.statSync(s.file, { throwIfNoEntry: false })?.mtimeMs || 0)); } catch { return 0; } };

// Records the live stream into rolling segments. Returns stop(). onEnd(reason) fires when the recording is over for good:
// the stream ended, the channel is offline, or the starts kept failing. A capture that stalls is restarted; the segment counter
// continues after the existing files and every segment keeps its own creation time, so the gap shows as a gap and clip timing holds.
// opts (for tests): spawnFn, stallSec, maxFails, tickMs, lastWriteOf(dir) -> epoch ms.
export function startRecorder(url, dir, onEnd, opts = {}) {
  const { spawnFn = spawn, stallSec = STALL_SEC, maxFails = MAX_START_FAILS, tickMs = 5000, lastWriteOf = newestWriteMs } = opts;
  fs.mkdirSync(dir, { recursive: true });
  let stopped = false, fails = 0, cur = null, retry = null;
  const prune = setInterval(() => {
    const cutoff = Date.now() / 1000 - cfg.keepSec;
    for (const s of segments(dir)) if (s.t < cutoff) fs.rmSync(s.file, { force: true });
  }, 30000);
  const kill = (a) => { a.done = true; try { a.sl.kill(); } catch {} try { a.ff.kill(); } catch {} };
  const shutdown = () => { stopped = true; clearInterval(prune); clearInterval(tick); clearTimeout(retry); if (cur) kill(cur); };
  const end = (why) => { if (stopped) return; shutdown(); onEnd(why); };
  // A start that produced no video: wait and try again, or end after too many.
  const failed = (why) => {
    fails++;
    if (fails >= maxFails) return end(`Recording of ${url} would not start after ${fails} tries (${why}). Giving up.`);
    const wait = backoffSec(fails);
    log(`Recording did not start (${why}). Try ${fails + 1} of ${maxFails} in ${wait} s.`);
    retry = setTimeout(begin, wait * 1000);
  };
  function begin() {
    if (stopped) return;
    const a = cur = { start: Date.now(), gotData: false, ad: false, adSince: 0, adEnd: 0, done: false, err: '' };
    a.sl = spawnFn('streamlink', ['--stdout', url, qualityChain(cfg.quality)], { stdio: ['ignore', 'pipe', 'pipe'] });
    a.ff = spawnFn(cfg.ffmpeg, segmenterArgs(dir), { stdio: ['pipe', 'ignore', 'inherit'] });
    a.sl.stdout.pipe(a.ff.stdin);
    a.sl.stdout.on('data', () => { a.gotData = true; fails = 0; });
    a.ff.stdin.on('error', () => {}); // ffmpeg gone first: the exit handler reports it
    // streamlink's messages: the reason a start failed, and Twitch ad breaks (it drops the ad segments itself and pauses its output)
    a.sl.stderr.on('data', (chunk) => {
      const text = String(chunk);
      a.err = (a.err + text).slice(-2000);
      if (/Detected advertisement break|Waiting for pre-roll ads|Filtering out segments/i.test(text) && !a.ad) {
        a.ad = true; a.adSince = Date.now();
        const m = text.match(/advertisement break of (\d+) second/i);
        log(`Twitch ad break${m ? ` of ${m[1]} s` : ''}: streamlink skips the ads, so the recording has a gap there.`);
      }
      if (/Resuming stream output/i.test(text)) { a.ad = false; a.adEnd = Date.now(); }
    });
    a.sl.on('error', (e) => { if (!a.done) { kill(a); end(`Could not run streamlink: ${e.message}`); } });
    a.ff.on('exit', () => {
      if (a.done || stopped) return;
      kill(a);
      if (a.gotData) return end(''); // it was recording and the stream stopped: the stream ended
      if (/No playable streams|offline/i.test(a.err)) return end(`${url} is offline. Watch ended.`);
      failed(a.err.trim().split('\n').pop() || 'streamlink exited at once');
    });
  }
  // Stall check: no segment written for stallSec while the watch is on. Ad breaks are not stalls (for at most AD_HOLD_SEC).
  const tick = setInterval(() => {
    const a = cur;
    if (stopped || !a || a.done) return;
    const now = Date.now();
    const lastWrite = Math.max(a.start, a.adEnd, lastWriteOf(dir));
    if (now - lastWrite < stallSec * 1000) return;
    if (a.ad && now - a.adSince < AD_HOLD_SEC * 1000) return;
    log(`No new video for ${stallSec} s, restarting the recording`);
    const had = a.gotData;
    kill(a);
    if (had) begin(); else failed('no video after the start');
  }, tickMs);
  begin();
  return shutdown;
}

// Which of the recorded segments a clip around time t needs.
export const pickSegments = (segs, t, preSec, postSec, segSec = cfg.segSec) =>
  segs.filter((s) => s.t > t - preSec - segSec && s.t + segSec <= t + postSec + segSec);

// Joins the segments covering [t - preSec, t + postSec] into outFile. Call it after postSec has passed.
// Returns { start }: the clock time (epoch seconds, about +-1 s) at which the clip begins, so the spike's place inside the clip is t - start.
export async function cutClip(dir, t, outFile, preSec = cfg.preSec, postSec = cfg.postSec) {
  const picked = pickSegments(segments(dir), t, preSec, postSec);
  if (!picked.length) throw new Error('no recorded segments around the spike');
  const list = outFile + '.txt';
  fs.writeFileSync(list, picked.map((s) => `file '${s.file}'`).join('\n'));
  await run(cfg.ffmpeg, ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', outFile]);
  fs.rmSync(list);
  return { start: picked[0].t };
}
