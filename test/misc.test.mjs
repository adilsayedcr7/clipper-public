import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseSource } from '../src/source.mjs';
import { parsePlan } from '../src/montage.mjs';
import { postedRows, isUrl } from '../src/stats.mjs';
import { parseArgs } from '../clipper.mjs';

test('sources: names and links map to a platform and a folder-safe key', () => {
  assert.deepEqual(parseSource('https://www.twitch.tv/PirateSoftware/'), { platform: 'twitch', id: 'piratesoftware', name: 'piratesoftware', url: 'https://twitch.tv/piratesoftware', key: 'piratesoftware' });
  assert.equal(parseSource(' caseoh_ ').key, 'caseoh_');
  assert.deepEqual(parseSource('kick.com/xQc'), { platform: 'kick', id: 'xqc', name: 'xqc', url: 'https://kick.com/xqc', key: 'kick-xqc' });
  assert.equal(parseSource('https://www.youtube.com/watch?v=jfKfPfyJRdk&t=5').id, 'jfKfPfyJRdk');
  assert.equal(parseSource('https://youtu.be/jfKfPfyJRdk').url, 'https://www.youtube.com/watch?v=jfKfPfyJRdk');
  assert.equal(parseSource('youtube.com/live/jfKfPfyJRdk').key, 'youtube-jfkfpfyjrdk');
  const h = parseSource('https://www.youtube.com/@LofiGirl/live');
  assert.equal(h.url, 'https://www.youtube.com/@LofiGirl/live');
  assert.equal(h.key, 'youtube-lofigirl');
  assert.equal(h.id, undefined);
});

test('sources: anything path-like or from another site is refused', () => {
  for (const bad of ['..', '../..', 'a/b', '', 'x'.repeat(26), 'name with space', '.', 'kick.com/../x', 'evil.com/xqc', 'youtube.com/@a/../../b', 'kick.com/a/b'])
    assert.throws(() => parseSource(bad), bad);
});

test('edit plan: out-of-range and too-short segments are dropped, ends are clamped', () => {
  const plan = parsePlan('{"segments":[{"clip":0,"start":1,"end":4},{"clip":5,"start":0,"end":2},{"clip":1,"start":2,"end":2.1},{"clip":1,"start":3,"end":99},{"clip":0,"start":-1,"end":3}]}', [10, 8]);
  assert.deepEqual(plan, [{ clip: 0, start: 1, end: 4 }, { clip: 1, start: 3, end: 8 }]);
  assert.throws(() => parsePlan('{"segments":[]}', [10]));
});

test('analytics rows: only clips with a view count, views summed across platforms', () => {
  const rows = postedRows([
    { name: 'a', posts: { youtube: { views: 100, likes: 5 }, instagram: { views: 50 } }, spike: { score: 4.26 } },
    { name: 'b', posts: { youtube: { url: 'https://x' } } },
    { name: 'c' },
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].views, 150);
  assert.equal(rows[0].spikeScore, 4.3);
});

test('analytics rows reads from analytics/clips directory when posts is absent in clip', () => {
  // Fixed copy of the feed: the live analytics/ folder refreshes daily, so its numbers drift.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipper-analytics-'));
  fs.mkdirSync(path.join(dir, 'clips'));
  fs.writeFileSync(path.join(dir, 'clips', 'kaicenat-2026-11-20T20-14-56.json'),
    JSON.stringify({ platforms: { youtube: { views: 1000, likes: 20 }, instagram: { views: 348, likes: 7 } } }));
  let rows;
  try { rows = postedRows([{ name: 'kaicenat-2026-11-20T20-14-56' }], dir); }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
  assert.equal(rows.length, 1);
  assert.equal(rows[0].clip, 'kaicenat-2026-11-20T20-14-56');
  assert.equal(rows[0].views, 1348);
  assert.equal(rows[0].likes, 27);
});

test('links: only http and https pass', () => {
  assert.ok(isUrl('https://youtube.com/shorts/abc'));
  for (const bad of ['--exec=rm', 'file:///etc/passwd', 'youtube.com', 'https://a b']) assert.ok(!isUrl(bad), bad);
});

test('options: shapes and layout are parsed, unknown shape is refused', () => {
  const { opts, rest } = parseArgs(['watch', 'xqc', 'GTA', '6', '--fit', '--shape', '9:16,4:5']);
  assert.deepEqual(rest, ['watch', 'xqc', 'GTA', '6']);
  assert.equal(opts.layout, 'fit');
  assert.deepEqual(opts.shapes, ['9:16', '4:5']);
  assert.throws(() => parseArgs(['--shape', '3:2']));
});

test('settings: bad values fall back, good values are kept and clamped', async () => {
  const { cleanSettings } = await import('../src/settings.mjs');
  const s = cleanSettings({ ai: 'antigravity', quality: 'ultra', layout: 'fit', shapes: ['16:9', 'bogus'], minBurst: 9999, ratio: 'x', minFreeGb: 12 });
  assert.equal(s.ai, 'antigravity');
  assert.equal(s.quality, 'best');
  assert.equal(s.layout, 'fit');
  assert.deepEqual(s.shapes, ['16:9']);
  assert.equal(s.minBurst, 500);
  assert.equal(s.ratio, 3);
  assert.equal(s.minFreeGb, 12);
  assert.deepEqual(cleanSettings({ shapes: [] }).shapes, ['9:16']);
});

test('pickSegments: takes the segments from preSec before to postSec after, by time, across a gap', async () => {
  const { pickSegments } = await import('../src/recorder.mjs');
  const segs = [100, 104, 108, 120, 124, 128, 132].map((t) => ({ t, file: 'x' + t })); // 112 and 116 are missing (an ad)
  const got = pickSegments(segs, 120, 8, 8, 4).map((x) => x.t);
  assert.deepEqual(got, [120, 124, 128]); // the window is 112 to 128: 108 ends at 112 and 132 starts at 132
  // window 102 to 118 with 112 and 116 missing: the clip stops at 112, it never borrows later footage
  assert.deepEqual(pickSegments(segs, 110, 8, 8, 4).map((x) => x.t), [100, 104, 108]);
  assert.deepEqual(pickSegments([], 120, 8, 8, 4), []);
});

test('qualityChain: each setting becomes a fallback list that covers the names platforms really use', async () => {
  const { qualityChain } = await import('../src/recorder.mjs');
  assert.equal(qualityChain('best'), 'best');
  assert.equal(qualityChain('480p'), '480p30,480p,360p30,360p,worst'); // Twitch says 480p30, YouTube says 480p
  assert.equal(qualityChain('720p60').split(',')[0], '720p60');
  assert.ok(qualityChain('720p').split(',').includes('720p30') && qualityChain('720p').endsWith(',best'));
  assert.equal(qualityChain('nonsense'), 'best');
});

test('recordingRate: footage recorded per second of real time, so a recorder falling behind shows below 1', async () => {
  const { recordingRate } = await import('../src/recorder.mjs');
  const now = 1000;
  const steady = Array.from({ length: 15 }, (_, i) => 940 + i * 4); // one 4 s segment every 4 s for 60 s
  assert.ok(Math.abs(recordingRate(steady, now, 60, 4) - 1) < 0.07);
  const slow = [950, 962, 975, 990]; // 4 segments in 60 s
  assert.ok(recordingRate(slow, now, 60, 4) < 0.3);
  const catchingUp = Array.from({ length: 30 }, (_, i) => 940 + i * 2);
  assert.ok(recordingRate(catchingUp, now, 60, 4) > 1.5); // faster than real time: catching up
  assert.equal(recordingRate([], now, 60, 4), 0);
});
