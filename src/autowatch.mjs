// Auto-record: every 2 minutes, when no watch is running, start a watch for the first followed creator who is live.
// The list order is the priority. It never stops a watch and never starts while one runs (one stream at a time).
import { execFile } from 'node:child_process';
import { log as realLog } from './log.mjs';
import { parseSource } from './source.mjs';

export const TICK_MS = 2 * 60 * 1000;
export const FIRST_TICK_MS = 30 * 1000;
export const CACHE_MS = 75 * 1000;
export const BACKOFF_FIRST_MS = 10 * 60 * 1000;
export const BACKOFF_CAP_MS = 6 * 60 * 60 * 1000;
export const SHORT_WATCH_MS = 2 * 60 * 1000; // a watch that ends sooner than this counts as a failed start
// The recorder's backoffSec (10 s, cap 10 min) is for retries inside one watch, so this has its own steps: 10 min, doubling, cap 6 h.
export const backoffMs = (fails) => Math.min(BACKOFF_CAP_MS, BACKOFF_FIRST_MS * 2 ** Math.max(0, fails - 1));

const run = (cmd, args, timeout) => new Promise((resolve) => {
  execFile(cmd, args, { timeout, maxBuffer: 1 << 22 }, (err, stdout) => resolve({ err, stdout: String(stdout || '') }));
});

// Is this channel live? One streamlink call that only lists the streams (no video is downloaded): `streamlink --json <url>`.
// Returns { live: true|false, error?: string }. Anything that is not a clear answer is live: false with an error note.
export async function checkLive(source, exec = run) {
  const { stdout } = await exec('streamlink', ['--json', source.url], 25000);
  let j = null;
  try { j = JSON.parse(stdout); } catch { /* not JSON */ }
  if (j && j.streams && Object.keys(j.streams).length) return { live: true };
  const noStream = /no playable streams|no streams found|offline|not currently live/i.test(String(j?.error || ''));
  if (j && (noStream || !j.error)) return { live: false };
  if (source.platform === 'youtube') { // second opinion: yt-dlp reads the page, still no download
    const y = await exec('yt-dlp', ['--dump-json', '--skip-download', '--no-warnings', '--playlist-items', '1', source.url], 40000);
    try { return { live: JSON.parse(y.stdout.split('\n')[0]).is_live === true }; } catch { /* fall through */ }
    if (/not currently live|no video|offline/i.test(String(y.stdout))) return { live: false };
  }
  return { live: false, error: 'live check gave no clear answer' };
}

// deps: getList() -> followed entries, enabled() -> master switch, isWatching() -> bool, startFor(entry, onEnd) -> starts a watch (throws on failure),
// check(source) -> { live }, now() -> ms. All injectable so tests never touch the network or start a watch.
export function createAutoWatch({ getList, enabled, isWatching, startFor, check = checkLive, now = Date.now, log = realLog } = {}) {
  const cache = new Map(); // key -> { at, live, error }
  const fails = new Map(); // key -> { n, until }
  const seen = new Map(); // key -> last status shown on the screen
  let busy = false, timer = null, first = null;

  const keyOf = (e) => { try { return parseSource(e.channel).key; } catch { return null; } };
  const fail = (key, why) => {
    const n = (fails.get(key)?.n || 0) + 1;
    const until = now() + backoffMs(n);
    fails.set(key, { n, until });
    log(`Auto-record: ${key} did not start (${why}). Waiting until ${new Date(until).toLocaleTimeString('en-GB')}.`);
  };

  async function tick() {
    if (busy || !enabled() || isWatching()) return null;
    busy = true;
    try {
      for (const entry of getList()) {
        if (!entry.autoRecord) continue;
        if (isWatching() || !enabled()) return null; // the owner started one meanwhile, or switched off
        let source; try { source = parseSource(entry.channel); } catch { continue; }
        const key = source.key;
        const f = fails.get(key);
        if (f && f.until > now()) { seen.set(key, { ...seen.get(key), waitUntil: f.until }); continue; }
        let c = cache.get(key);
        if (!c || now() - c.at >= CACHE_MS) {
          let r; try { r = await check(source); } catch (e) { r = { live: false, error: e.message }; }
          c = { at: now(), live: !!r.live, error: r.error || null };
          cache.set(key, c);
        }
        seen.set(key, { live: c.live, checkedAt: c.at, error: c.error, waitUntil: 0 });
        if (!c.live) continue;
        if (isWatching()) return null; // re-check right before starting: never start while one runs
        const startedAt = now();
        try {
          log(`Auto-record: ${source.name} is live (first live creator in the list). Starting a watch.`);
          await startFor(entry, (why) => {
            cache.delete(key); // checked again fresh at the next tick
            const short = now() - startedAt < SHORT_WATCH_MS;
            log(`Auto-record: watch of ${source.name} ended${why ? ' (' + String(why).slice(0, 120) + ')' : ''}${short ? ', too soon, counted as a failed start' : ''}.`);
            if (short) fail(key, 'the watch ended within 2 minutes'); else fails.delete(key);
          });
          return key;
        } catch (e) {
          if (isWatching()) return null; // someone else won the race: not this channel's fault
          fail(key, e.message);
          seen.set(key, { ...seen.get(key), waitUntil: fails.get(key).until });
          return null;
        }
      }
      return null;
    } finally { busy = false; }
  }

  // Per followed entry, keyed by its channel text: { live: true|false|null, checkedAt, error, waitUntil }. null = not checked yet.
  const status = () => Object.fromEntries(getList().map((e) => { const k = keyOf(e); const s = seen.get(k) || {}; const f = fails.get(k); return [e.channel, { live: s.live ?? null, checkedAt: s.checkedAt || 0, error: s.error || null, waitUntil: f && f.until > now() ? f.until : 0 }]; }));

  function start() {
    if (timer) return;
    first = setTimeout(() => { tick().catch((e) => log('Auto-record check failed: ' + e.message)); timer = setInterval(() => tick().catch((e) => log('Auto-record check failed: ' + e.message)), TICK_MS); timer.unref?.(); }, FIRST_TICK_MS);
    first.unref?.();
    timer = first; // marks started
  }
  const stop = () => { clearTimeout(first); clearInterval(timer); timer = first = null; };
  return { tick, status, start, stop, keyOf };
}
