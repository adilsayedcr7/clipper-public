import test from 'node:test';
import assert from 'node:assert/strict';
import { createAutoWatch, backoffMs, checkLive, CACHE_MS, BACKOFF_CAP_MS } from '../src/autowatch.mjs';
import { cleanFollowed, cleanSettings } from '../src/settings.mjs';

const E = (channel, autoRecord = true) => ({ channel, autoRecord, campaign: false, campaignId: null });
function rig(o = {}) {
  const t = { now: 1_000_000, watching: false, on: true, live: new Set(), checks: [], starts: [], ends: {} };
  const aw = createAutoWatch({
    getList: () => o.list || [E('alpha'), E('beta'), E('gamma')],
    enabled: () => t.on,
    isWatching: () => t.watching,
    startFor: async (e, onEnd) => { if (o.failStart) throw new Error('disk full'); t.starts.push(e.channel); t.ends[e.channel] = onEnd; t.watching = true; },
    check: async (s) => { t.checks.push(s.name); return { live: t.live.has(s.name) }; },
    now: () => t.now,
    log: () => {},
  });
  return { t, aw };
}

test('priority: the first live creator in list order is started', async () => {
  const { t, aw } = rig();
  t.live = new Set(['beta', 'gamma']);
  assert.equal(await aw.tick(), 'beta');
  assert.deepEqual(t.starts, ['beta']);
  assert.deepEqual(t.checks, ['alpha', 'beta']); // gamma is never checked once beta is live
});

test('never starts while a watch runs (owner watch is left alone, no checks made)', async () => {
  const { t, aw } = rig();
  t.live = new Set(['alpha']);
  t.watching = true;
  assert.equal(await aw.tick(), null);
  assert.deepEqual(t.starts, []);
  assert.deepEqual(t.checks, []);
  assert.equal(typeof aw.stop, 'function');
  assert.ok(!('stopWatch' in aw)); // auto-record has no way to stop a watch
});

test('a watch started during a check is not replaced', async () => {
  const { t, aw } = rig();
  const orig = createAutoWatch({ getList: () => [E('alpha')], enabled: () => true, isWatching: () => t.watching, startFor: async () => { t.starts.push('x'); }, check: async () => { t.watching = true; return { live: true }; }, now: () => t.now, log: () => {} });
  assert.equal(await orig.tick(), null);
  assert.deepEqual(t.starts, []);
});

test('master switch off does nothing', async () => {
  const { t, aw } = rig();
  t.live = new Set(['alpha']);
  t.on = false;
  assert.equal(await aw.tick(), null);
  assert.deepEqual(t.checks, []);
  assert.deepEqual(t.starts, []);
});

test('entries with auto-record off are skipped', async () => {
  const { t, aw } = rig({ list: [E('alpha', false), E('beta')] });
  t.live = new Set(['alpha', 'beta']);
  await aw.tick();
  assert.deepEqual(t.starts, ['beta']);
});

test('results are cached for 75 s, then checked again', async () => {
  const { t, aw } = rig();
  await aw.tick();
  assert.equal(t.checks.length, 3);
  t.now += CACHE_MS - 1000;
  await aw.tick();
  assert.equal(t.checks.length, 3);
  t.now += 1001;
  await aw.tick();
  assert.equal(t.checks.length, 6);
});

test('after the watch ends the channel is checked fresh at the next tick', async () => {
  const { t, aw } = rig({ list: [E('alpha')] });
  t.live = new Set(['alpha']);
  await aw.tick();
  t.now += 10 * 60 * 1000; // a long watch, not a failed start
  t.watching = false;
  t.ends['alpha']('stream ended');
  t.live = new Set();
  t.now += 1000;
  await aw.tick();
  assert.equal(t.checks.length, 2);
  assert.equal(aw.status()['alpha'].live, false);
});

test('backoff: 10 min doubling, capped at 6 h', () => {
  assert.equal(backoffMs(1), 10 * 60 * 1000);
  assert.equal(backoffMs(2), 20 * 60 * 1000);
  assert.equal(backoffMs(3), 40 * 60 * 1000);
  assert.equal(backoffMs(7), BACKOFF_CAP_MS);
  assert.equal(backoffMs(40), BACKOFF_CAP_MS);
});

test('a failed start puts the channel in backoff and the next creator is tried', async () => {
  const { t, aw } = rig({ failStart: true });
  t.live = new Set(['alpha', 'beta']);
  await aw.tick();
  assert.deepEqual(t.checks, ['alpha']);
  const st = aw.status()['alpha'];
  assert.equal(st.waitUntil, t.now + backoffMs(1));
  t.now += 125000; // next tick: alpha skipped without a check, beta tried
  await aw.tick();
  assert.deepEqual(t.checks, ['alpha', 'beta']);
  t.now = st.waitUntil + 1; // wait is over: alpha checked again, fails twice -> 20 min
  await aw.tick();
  assert.equal(aw.status()['alpha'].waitUntil, t.now + backoffMs(2));
});

test('a watch that ends within 2 minutes counts as a failed start', async () => {
  const { t, aw } = rig({ list: [E('alpha')] });
  t.live = new Set(['alpha']);
  await aw.tick();
  t.watching = false;
  t.now += 30000;
  t.ends['alpha']('gone');
  assert.ok(aw.status()['alpha'].waitUntil > t.now);
});

test('checkLive reads streamlink --json', async () => {
  const src = { platform: 'twitch', name: 'x', url: 'https://twitch.tv/x' };
  let args;
  assert.deepEqual(await checkLive(src, async (c, a) => { args = [c, ...a]; return { stdout: '{"plugin":"twitch","streams":{"best":{}}}' }; }), { live: true });
  assert.deepEqual(args, ['streamlink', '--json', 'https://twitch.tv/x']);
  assert.deepEqual(await checkLive(src, async () => ({ stdout: '{"error":"No playable streams found on this URL: https://twitch.tv/x"}' })), { live: false });
  assert.equal((await checkLive(src, async () => ({ stdout: 'garbage' }))).live, false);
});

test('followed list validation', () => {
  const ok = cleanFollowed([{ channel: 'Alpha', autoRecord: true }, { channel: 'kick.com/Beta', campaignId: 'brand_1' }, { channel: 'https://youtube.com/@Gamma' }], true);
  assert.deepEqual(ok.map((e) => e.channel), ['https://twitch.tv/alpha', 'https://kick.com/beta', 'https://www.youtube.com/@Gamma/live']);
  assert.equal(ok[1].campaign, true);
  assert.equal(ok[2].autoRecord, false);
  assert.throws(() => cleanFollowed([{ channel: '../etc' }], true));
  assert.throws(() => cleanFollowed([{ channel: 'evil.com/x' }], true));
  assert.throws(() => cleanFollowed([{ channel: 'a' }, { channel: 'twitch.tv/A' }], true), /already/);
  assert.throws(() => cleanFollowed([{ channel: 'a', campaignId: 'bad id!' }], true));
  assert.throws(() => cleanFollowed('x', true));
  assert.throws(() => cleanFollowed(Array.from({ length: 31 }, (_, i) => ({ channel: 'c' + i })), true), /at most/);
  assert.deepEqual(cleanFollowed([{ channel: '../x' }, { channel: 'ok' }]).map((e) => e.channel), ['https://twitch.tv/ok']); // lenient: broken entries dropped
  const s = cleanSettings({});
  assert.equal(s.autoRecord, false);
  assert.deepEqual(s.followed, []);
  assert.equal(cleanSettings({ autoRecord: 'yes' }).autoRecord, false);
});
