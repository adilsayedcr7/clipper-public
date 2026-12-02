import test from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase, dbOps } from '../../src/db.mjs';
import { CampaignManager } from '../../src/campaigns/manager.mjs';

const MIN = 60 * 1000;

function setup() {
  const db = createDatabase(':memory:');
  dbOps.insertAccount(db, { id: 'acc', platform: 'youtube', handle: '@x', credentials_encrypted: 'x' });
  const camp = (id, name, filter) => dbOps.insertCampaign(db, {
    id, name, platform_type: 'webhook', endpoint_url: 'mock://x', streamer_filter: filter,
    created_at: '2000-01-01T00:00:00.000Z' // added long ago, so the old-post guard does not apply to these fixtures
  });
  camp('c_kai', 'Kai', 'kaicenat');
  camp('c_lacy', 'Lacy', 'lacy,lacylive');
  camp('c_rage', 'Rage', 'yourrage,yourragegaming,rage');
  camp('c_any', 'Empty', '');
  return db;
}

function addPost(db, id, streamer, publishedAt, extra = {}) {
  dbOps.insertClip(db, { id: `clip_${id}`, clip_name: `n_${id}`, folder_path: '/x', streamer, topic: 't' });
  dbOps.schedulePost(db, {
    id, clip_id: `clip_${id}`, account_id: 'acc', platform: 'youtube', status: 'published',
    title: 'T', scheduled_at: publishedAt, published_at: publishedAt,
    live_url: 'https://youtube.com/shorts/abc', ...extra
  });
}

test('getActiveCampaigns matches only on equality of the normalized streamer', () => {
  const db = setup();
  const names = s => dbOps.getActiveCampaigns(db, s).map(c => c.name);
  assert.deepEqual(names('kaicenat'), ['Kai']);
  assert.deepEqual(names('Kai Cenat'), ['Kai']);
  assert.deepEqual(names('rage'), ['Rage']);
  assert.deepEqual(names('yourrage'), ['Rage']);
  assert.deepEqual(names('garagegamer'), []);
  assert.deepEqual(names('nobody'), []);
  assert.deepEqual(names(null), []);
  assert.deepEqual(names(''), []);
});

test('submitDuePosts submits a published post with no bounty row, not one older than 28 min', async () => {
  const db = setup();
  const now = Date.now();
  addPost(db, 'p_new', 'kaicenat', new Date(now - 5 * MIN).toISOString());
  addPost(db, 'p_old', 'kaicenat', new Date(now - 29 * MIN).toISOString());
  const m = new CampaignManager(db);
  const sent = [];
  m.dispatchSubmission = async (c, p) => { sent.push(`${p.id}:${c.id}`); return { ok: true, externalId: 'E' }; };
  await m.submitDuePosts(now);
  assert.deepEqual(sent, ['p_new:c_kai']);
  const row = db.prepare('SELECT submission_status FROM bounty_submissions WHERE post_id = ?').get('p_new');
  assert.equal(row.submission_status, 'submitted');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM bounty_submissions WHERE post_id = ?').get('p_old').n, 0);
});

test('failed dispatch is retried after 2 minutes, not before, and stops after 6 attempts', async () => {
  const db = setup();
  const now = Date.now();
  addPost(db, 'p1', 'lacy', new Date(now).toISOString());
  const m = new CampaignManager(db);
  let calls = 0;
  m.dispatchSubmission = async () => { calls++; throw new Error('boom'); };
  await m.submitDuePosts(now);
  assert.equal(calls, 1);
  await m.submitDuePosts(now + 60 * 1000);
  assert.equal(calls, 1);
  await m.submitDuePosts(now + 2 * MIN);
  assert.equal(calls, 2);
  for (let i = 2; i < 13; i++) await m.submitDuePosts(now + i * 2 * MIN);
  assert.equal(calls, 6); // capped at 6 although sweeps continue inside the 28 min window
  const row = db.prepare('SELECT submission_status FROM bounty_submissions WHERE post_id = ?').get('p1');
  assert.equal(row.submission_status, 'failed');
});

test('rejected rows are retried and an already submitted pair is never resent', async () => {
  const db = setup();
  const now = Date.now();
  addPost(db, 'p2', 'kaicenat', new Date(now).toISOString());
  const m = new CampaignManager(db);
  let calls = 0;
  let ok = false;
  m.dispatchSubmission = async () => { calls++; return { ok, externalId: 'E' }; };
  await m.submitDuePosts(now);
  assert.equal(db.prepare('SELECT submission_status s FROM bounty_submissions').get().s, 'rejected');
  ok = true;
  await m.submitDuePosts(now + 2 * MIN);
  assert.equal(db.prepare('SELECT submission_status s FROM bounty_submissions').get().s, 'submitted');
  assert.equal(calls, 2);
  await m.submitDuePosts(now + 10 * MIN);
  await m.submitDuePosts(now + 20 * MIN);
  assert.equal(calls, 2);
});

test('a post whose streamer matches no campaign is never dispatched', async () => {
  const db = setup();
  const now = Date.now();
  addPost(db, 'p3', 'nobody', new Date(now).toISOString());
  const m = new CampaignManager(db);
  m.dispatchSubmission = async () => { throw new Error('must not be called'); };
  const r = await m.submitDuePosts(now);
  assert.deepEqual(r, []);
});

test('28 minute boundary: 27m59s is submitted, 28m01s is not', async () => {
  const db = setup();
  const now = Date.now();
  addPost(db, 'p_in', 'kaicenat', new Date(now - (27 * 60 + 59) * 1000).toISOString());
  addPost(db, 'p_out', 'kaicenat', new Date(now - (28 * 60 + 1) * 1000).toISOString());
  const m = new CampaignManager(db);
  const sent = [];
  m.dispatchSubmission = async (c, p) => { sent.push(p.id); return { ok: true }; };
  await m.submitDuePosts(now);
  assert.deepEqual(sent, ['p_in']);
});

test('guessing the campaign without clip.streamer uses whole words and a single match', () => {
  const db = setup();
  const m = new CampaignManager(db);
  const names = (topic, title) => m.resolveCampaigns({ streamer: '', topic }, { title }).map(c => c.name);
  assert.deepEqual(names('average gameplay', 'garage sale'), []);
  assert.deepEqual(names('', 'YourRAGE plays GTA'), ['Rage']);
  assert.deepEqual(names('Kai Cenat x Lacy', ''), []);
  assert.deepEqual(names('Kai Cenat stream', ''), ['Kai']);
});

test('a dispatch still in flight is not sent again by the next sweep', async () => {
  const db = setup();
  const now = Date.now();
  addPost(db, 'p_fl', 'kaicenat', new Date(now).toISOString());
  const m = new CampaignManager(db);
  let calls = 0;
  let release;
  m.dispatchSubmission = () => { calls++; return new Promise(r => { release = () => r({ ok: true, externalId: 'E' }); }); };
  const first = m.submitDuePosts(now);
  await new Promise(r => setImmediate(r));
  await m.submitDuePosts(now + 3 * MIN);
  release();
  await first;
  assert.equal(calls, 1);
});

test('retrySubmission never re-dispatches a submitted pair', async () => {
  const db = setup();
  const now = Date.now();
  addPost(db, 'p_sub', 'kaicenat', new Date(now).toISOString());
  const m = new CampaignManager(db);
  let calls = 0;
  m.dispatchSubmission = async () => { calls++; return { ok: true, externalId: 'E' }; };
  await m.submitDuePosts(now);
  assert.equal(calls, 1);
  await m.retrySubmission('p_sub');
  assert.equal(calls, 1);
});

test('accepted remotely but row write fails: not resent and not marked failed', async () => {
  const db = setup();
  const now = Date.now();
  addPost(db, 'p_w', 'kaicenat', new Date(now).toISOString());
  const m = new CampaignManager(db);
  let calls = 0;
  m.dispatchSubmission = async () => { calls++; return { ok: true, externalId: 'E' }; };
  const orig = dbOps.insertBountySubmission;
  dbOps.insertBountySubmission = () => { throw new Error('disk'); };
  try {
    await m.submitDuePosts(now);
    await m.submitDuePosts(now + 3 * MIN);
  } finally {
    dbOps.insertBountySubmission = orig;
  }
  assert.equal(calls, 1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM bounty_submissions').get().n, 0);
});
