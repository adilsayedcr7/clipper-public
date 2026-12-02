import test from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase, dbOps, estimateEarnings } from '../../src/db.mjs';
import { encrypt } from '../../src/crypto.mjs';
import {
  checkYoutubeStates, mapYoutubeVideoState, mapVideosListReply, extractVideoId, chunk, YT_RECHECK_MS
} from '../../src/youtube_state.mjs';
import { tickQueue } from '../../src/scheduler.mjs';

const NOW = Date.parse('2026-11-26T12:00:00Z');
const tokenFor = async () => 'tok'; // never ask the real clock or Google for a token
const vid = (n) => `vid${String(n).padStart(8, '0')}`; // 11 characters

function setup() {
  const db = createDatabase(':memory:');
  dbOps.insertAccount(db, {
    id: 'acc_yt', platform: 'youtube', handle: '@yt',
    credentials_encrypted: encrypt(JSON.stringify({ accessToken: 'tok', expiresAt: NOW + 3600000 }))
  });
  return db;
}

function addPost(db, n, extra = {}) {
  dbOps.insertClip(db, { id: `clip_${n}`, clip_name: `clip-${n}`, streamer: 'kai', folder_path: `/tmp/none-${n}` });
  dbOps.schedulePost(db, {
    id: `post_${n}`, account_id: 'acc_yt', clip_id: `clip_${n}`, platform: 'youtube', status: 'published',
    title: `t${n}`, scheduled_at: new Date(NOW - 3600000).toISOString(), ...extra
  });
  db.prepare('UPDATE posts SET published_at = ?, platform_media_id = ?, live_url = ? WHERE id = ?')
    .run(new Date(NOW - 3600000).toISOString(), vid(n), `https://youtube.com/shorts/${vid(n)}`, `post_${n}`);
}

function stubFetch(handler) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url: String(url), init });
    return handler(String(url), calls.length);
  };
  fn.calls = calls;
  return fn;
}
const ok = (body) => ({ ok: true, status: 200, json: async () => body });

test('estimateEarnings: views / 1000 x rate, null when the rate is unknown', () => {
  assert.equal(estimateEarnings(12500, 2), 25);
  assert.equal(estimateEarnings(1234, 0.5), 0.62);
  assert.equal(estimateEarnings(5000, 0), null);
  assert.equal(estimateEarnings(5000, null), null);
  assert.equal(estimateEarnings(5000, undefined), null);
  assert.equal(estimateEarnings(5000, 'abc'), null);
  assert.equal(estimateEarnings(0, 3), 0);
});

test('campaign results use the latest stats row per post and only count submitted rows', () => {
  const db = setup();
  addPost(db, 1);
  addPost(db, 2);
  dbOps.insertCampaign(db, { id: 'camp_a', name: 'A', platform_type: 'webhook', endpoint_url: 'https://x.test', payout_per_view: 2 });
  dbOps.insertBountySubmission(db, { id: 's1', post_id: 'post_1', campaign_id: 'camp_a', clip_id: 'clip_1', live_url: 'https://y/1', submission_status: 'submitted' });
  dbOps.insertBountySubmission(db, { id: 's2', post_id: 'post_2', campaign_id: 'camp_a', clip_id: 'clip_2', live_url: 'https://y/2', submission_status: 'failed' });
  dbOps.recordAnalytics(db, { id: 'a1', post_id: 'post_1', clip_id: 'clip_1', views: 100, checked_at: '2026-11-25T00:00:00Z' });
  dbOps.recordAnalytics(db, { id: 'a2', post_id: 'post_1', clip_id: 'clip_1', views: 900, checked_at: '2026-11-26T00:00:00Z' });
  dbOps.recordAnalytics(db, { id: 'a3', post_id: 'post_2', clip_id: 'clip_2', views: 5000, checked_at: '2026-11-26T00:00:00Z' });

  const r = dbOps.getCampaignResults(db).camp_a;
  assert.deepEqual(r, { submitted: 1, views: 900 });
  assert.equal(estimateEarnings(r.views, 2), 1.8);

  const subs = dbOps.getCampaignSubmissions(db, 'camp_a');
  assert.equal(subs.length, 2);
  assert.ok(subs.every(s => !('response_payload' in s)));
  assert.deepEqual(subs.map(s => s.status).sort(), ['failed', 'submitted']);
  assert.equal(subs.find(s => s.id === 's1').views, 900);
});

test('mapYoutubeVideoState: removed, processing and fine', () => {
  assert.equal(mapYoutubeVideoState(undefined), 'removed');
  assert.equal(mapYoutubeVideoState({ status: { uploadStatus: 'rejected' } }), 'removed');
  assert.equal(mapYoutubeVideoState({ status: { uploadStatus: 'deleted' } }), 'removed');
  assert.equal(mapYoutubeVideoState({ status: { uploadStatus: 'failed' } }), 'removed');
  assert.equal(mapYoutubeVideoState({ status: { uploadStatus: 'processed' }, processingDetails: { processingStatus: 'failed' } }), 'removed');
  assert.equal(mapYoutubeVideoState({ status: { uploadStatus: 'uploaded' } }), 'processing');
  assert.equal(mapYoutubeVideoState({ status: { uploadStatus: 'processed' }, processingDetails: { processingStatus: 'processing' } }), 'processing');
  assert.equal(mapYoutubeVideoState({ status: { uploadStatus: 'processed' }, processingDetails: { processingStatus: 'succeeded' } }), null);
  const m = mapVideosListReply({ items: [{ id: 'a', status: { uploadStatus: 'uploaded' } }, { id: 'b', status: { uploadStatus: 'processed' } }] }, ['a', 'b', 'c']);
  assert.deepEqual(m, { a: 'processing', b: null, c: 'removed' });
});

test('extractVideoId uses the media id, then the link, and skips mock ids', () => {
  assert.equal(extractVideoId({ platform_media_id: 'dQw4w9WgXcQ' }), 'dQw4w9WgXcQ');
  assert.equal(extractVideoId({ live_url: 'https://youtube.com/shorts/dQw4w9WgXcQ' }), 'dQw4w9WgXcQ');
  assert.equal(extractVideoId({ live_url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }), 'dQw4w9WgXcQ');
  assert.equal(extractVideoId({ platform_media_id: 'yt_mock_abc1234', live_url: 'https://youtube.com/shorts/yt_mock_abc1234' }), null);
  assert.equal(extractVideoId({}), null);
});

test('120 posts make 3 videos.list calls of at most 50 ids, one per batch', async () => {
  assert.deepEqual(chunk(Array.from({ length: 120 }, (_, i) => i)).map(c => c.length), [50, 50, 20]);
  const db = setup();
  for (let i = 1; i <= 120; i++) addPost(db, i);
  const f = stubFetch((url) => {
    const ids = new URL(url).searchParams.get('id').split(',');
    return ok({ items: ids.map(id => ({ id, status: { uploadStatus: 'processed' } })) });
  });
  const r = await checkYoutubeStates(db, { tokenFor, now: NOW, fetchImpl: f });
  assert.equal(r.calls, 3);
  assert.deepEqual(f.calls.map(c => new URL(c.url).searchParams.get('id').split(',').length), [50, 50, 20]);
  assert.ok(f.calls.every(c => new URL(c.url).searchParams.get('part') === 'status,processingDetails'));
  assert.ok(f.calls.every(c => c.init.headers.Authorization === 'Bearer tok'));
  assert.equal(r.checked, 120);
});

test('removed and processing states are stored; status stays published; cleared when fine again', async () => {
  const db = setup();
  addPost(db, 1); addPost(db, 2); addPost(db, 3);
  const f = stubFetch(() => ok({ items: [
    { id: vid(1), status: { uploadStatus: 'processed' } },
    { id: vid(2), status: { uploadStatus: 'uploaded' } }
  ] })); // vid(3) is missing from the reply
  const r = await checkYoutubeStates(db, { tokenFor, now: NOW, fetchImpl: f });
  assert.equal(r.removed, 1);
  assert.equal(r.processing, 1);
  const get = (id) => db.prepare('SELECT status, yt_state FROM posts WHERE id = ?').get(id);
  assert.deepEqual({ ...get('post_1') }, { status: 'published', yt_state: null });
  assert.deepEqual({ ...get('post_2') }, { status: 'published', yt_state: 'processing' });
  assert.deepEqual({ ...get('post_3') }, { status: 'published', yt_state: 'removed' });

  const f2 = stubFetch((url) => ok({ items: new URL(url).searchParams.get('id').split(',').map(id => ({ id, status: { uploadStatus: 'processed' } })) }));
  await checkYoutubeStates(db, { tokenFor, now: NOW + YT_RECHECK_MS + 1000, fetchImpl: f2 });
  assert.equal(get('post_2').yt_state, null);
});

test('runs at most every 6 hours, even after a restart, and only looks 14 days back', async () => {
  const db = setup();
  addPost(db, 1);
  addPost(db, 2);
  db.prepare('UPDATE posts SET published_at = ? WHERE id = ?').run(new Date(NOW - 15 * 86400000).toISOString(), 'post_2');
  const f = stubFetch((url) => ok({ items: new URL(url).searchParams.get('id').split(',').map(id => ({ id, status: { uploadStatus: 'processed' } })) }));
  const r1 = await checkYoutubeStates(db, { tokenFor, now: NOW, fetchImpl: f });
  assert.equal(r1.checked, 1);
  assert.equal(f.calls.length, 1);
  const r2 = await checkYoutubeStates(db, { tokenFor, now: NOW + 5 * 3600000, fetchImpl: f });
  assert.equal(r2.gated, true);
  assert.equal(f.calls.length, 1);
  await checkYoutubeStates(db, { tokenFor, now: NOW + 6 * 3600000 + 1000, fetchImpl: f });
  assert.equal(f.calls.length, 2);
});

test('a failed API call (403, 500, network) leaves the state untouched and never marks removed', async () => {
  const db = setup();
  addPost(db, 1);
  for (const h of [() => ({ ok: false, status: 403, json: async () => ({}) }), () => ({ ok: false, status: 500, json: async () => ({}) }), () => { throw new Error('offline'); }]) {
    const r = await checkYoutubeStates(db, { tokenFor, force: true, now: NOW, fetchImpl: stubFetch(h) });
    assert.equal(r.errors, 1);
    assert.equal(db.prepare('SELECT yt_state FROM posts WHERE id = ?').get('post_1').yt_state, null);
  }
});

test('accounts without API credentials are skipped (no call, no state)', async () => {
  const db = setup();
  db.prepare("UPDATE accounts SET credentials_encrypted = ? WHERE id = 'acc_yt'").run(encrypt(JSON.stringify({ browser: true })));
  addPost(db, 1);
  const f = stubFetch(() => ok({ items: [] }));
  const r = await checkYoutubeStates(db, { tokenFor, now: NOW, fetchImpl: f });
  assert.equal(f.calls.length, 0);
  assert.equal(r.removed, 0);
  assert.equal(db.prepare('SELECT yt_state FROM posts WHERE id = ?').get('post_1').yt_state, null);
});

test('a removed post is never retried or re-uploaded and keeps its status', async () => {
  const db = setup();
  addPost(db, 1);
  await checkYoutubeStates(db, { tokenFor, now: NOW, fetchImpl: stubFetch(() => ok({ items: [] })) });
  assert.equal(db.prepare('SELECT yt_state FROM posts WHERE id = ?').get('post_1').yt_state, 'removed');

  let published = 0;
  const publishers = { youtube: { async publish() { published++; return { ok: true, media_id: 'x', live_url: 'https://y' }; } } };
  await tickQueue(db, publishers);
  await tickQueue(db, publishers, undefined, { forced: true });
  assert.equal(published, 0);
  const row = db.prepare('SELECT status, retries, platform_media_id FROM posts WHERE id = ?').get('post_1');
  assert.equal(row.status, 'published');
  assert.equal(row.retries || 0, 0);
  assert.equal(row.platform_media_id, vid(1));
  assert.equal(dbOps.getDuePosts(db, new Date(NOW + 86400000).toISOString(), true).some(p => p.id === 'post_1'), false);

});

test('queue and analytics carry the YouTube state', async () => {
  const db = setup();
  addPost(db, 1);
  await checkYoutubeStates(db, { tokenFor, now: NOW, fetchImpl: stubFetch(() => ok({ items: [] })) });
  const q = dbOps.getClipQueue(db, null, { checkDisk: false });
  const item = q.items.find(i => i.clip_id === 'clip_1');
  assert.equal(item.platforms.youtube.yt_state, 'removed');
  const a = dbOps.getVideoAnalytics(db, {});
  assert.equal(a.videos[0].yt_state, 'removed');
  assert.equal(a.videos[0].tier_badge, 'Removed by YouTube');
});

test('campaign is_active round trips through insertCampaign and an off campaign gets no new submissions', () => {
  const db = setup();
  dbOps.insertCampaign(db, { id: 'c1', name: 'C', platform_type: 'webhook', endpoint_url: 'https://x.test', streamer_filter: 'kai', is_active: 0, payout_per_view: 1.5 });
  assert.equal(db.prepare('SELECT is_active, payout_per_view FROM campaigns WHERE id = ?').get('c1').is_active, 0);
  assert.equal(dbOps.getActiveCampaigns(db, 'kai').length, 0);
  dbOps.insertCampaign(db, { id: 'c1', name: 'C', platform_type: 'webhook', endpoint_url: 'https://x.test', streamer_filter: 'kai', is_active: 1, payout_per_view: 1.5 });
  assert.equal(dbOps.getActiveCampaigns(db, 'kai').length, 1);
});
