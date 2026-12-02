import test from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase, dbOps } from '../../src/db.mjs';
import { scheduleClipForAccounts } from '../../src/scheduler.mjs';
import { postCampaignComment } from '../../src/comments.mjs';
import { encrypt } from '../../src/crypto.mjs';

const OPTS = { minIntervalMinutes: 0, minJitterMinutes: 0, maxJitterMinutes: 0 };

function setup() {
  const db = createDatabase(':memory:');
  for (const [id, platform] of [['ig_lauren', 'instagram'], ['ig_gaming', 'instagram'], ['tt_gaming', 'tiktok'], ['yt_main', 'youtube']]) {
    dbOps.insertAccount(db, { id, platform, handle: '@' + id, credentials_encrypted: 'x' });
  }
  return db;
}
function clip(db, id, streamer, tag = null) {
  const c = { id, clip_name: 'n_' + id, folder_path: '/x', streamer, topic: 't', campaign_tag: tag, copy_json: {} };
  dbOps.insertClip(db, c);
  return c;
}
const accountsOf = (db, c) => scheduleClipForAccounts(db, c, OPTS).map(p => p.account_id).sort();

test('a brand campaign clip posts only to its accounts; dedicated accounts are skipped by other clips', () => {
  const db = setup();
  dbOps.insertCampaign(db, { id: 'lucia', name: 'Lucia', kind: 'brand', platform_type: 'webhook', endpoint_url: 'mock://x' });
  dbOps.setCampaignPosting(db, 'lucia', { account_ids: ['ig_gaming', 'tt_gaming'] });
  assert.equal(db.prepare("SELECT dedicated FROM campaigns WHERE id='lucia'").get().dedicated, 1);
  assert.deepEqual(accountsOf(db, clip(db, 'a', 'kai', 'lucia')), ['ig_gaming', 'tt_gaming']);
  // unmatched clip: today's behaviour minus the claimed accounts
  assert.deepEqual(accountsOf(db, clip(db, 'b', 'kai')), ['ig_lauren', 'yt_main']);
});

test('a streamer campaign clip posts only to its account', () => {
  const db = setup();
  dbOps.insertCampaign(db, { id: 'lauren', name: 'Lauren', platform_type: 'webhook', endpoint_url: 'mock://x', streamer_filter: 'laurenhamden' });
  dbOps.setCampaignPosting(db, 'lauren', { account_ids: ['ig_lauren'] });
  assert.deepEqual(accountsOf(db, clip(db, 'a', 'laurenhamden')), ['ig_lauren']);
  assert.deepEqual(accountsOf(db, clip(db, 'b', 'someoneelse')), ['ig_gaming', 'tt_gaming', 'yt_main']);
});

test('not dedicated: other clips may still use the accounts; null account_ids keeps today\'s behaviour', () => {
  const db = setup();
  dbOps.insertCampaign(db, { id: 'c', name: 'C', kind: 'brand', platform_type: 'webhook', endpoint_url: 'mock://x' });
  assert.deepEqual(accountsOf(db, clip(db, 'a', 'kai', 'c')), ['ig_gaming', 'ig_lauren', 'tt_gaming', 'yt_main']);
  dbOps.setCampaignPosting(db, 'c', { account_ids: ['ig_gaming'], dedicated: false });
  assert.deepEqual(accountsOf(db, clip(db, 'b', 'kai')), ['ig_gaming', 'ig_lauren', 'tt_gaming', 'yt_main']);
  dbOps.setCampaignPosting(db, 'c', { account_ids: [] });
  const row = db.prepare("SELECT account_ids, dedicated FROM campaigns WHERE id='c'").get();
  assert.equal(row.account_ids, null);
  assert.equal(row.dedicated, 0);
});

// ---- comments ----
function published(db, platform, creds, mediaId = 'M1') {
  dbOps.insertCampaign(db, { id: 'lucia', name: 'Lucia', kind: 'brand', platform_type: 'webhook', endpoint_url: 'mock://x' });
  dbOps.setCampaignPosting(db, 'lucia', { comment_text: "she's AI btw" });
  const c = clip(db, 'k', 'kai', 'lucia');
  const acc = `acc_${platform}`;
  dbOps.insertAccount(db, { id: acc, platform, handle: '@a', credentials_encrypted: encrypt(JSON.stringify(creds)) });
  dbOps.schedulePost(db, { id: 'p1', clip_id: c.id, account_id: acc, platform, status: 'published', title: 'T', scheduled_at: new Date().toISOString(), live_url: 'https://x/p' });
  dbOps.updatePostStatus(db, 'p1', { platform_media_id: mediaId });
  return { ...db.prepare('SELECT p.*, a.credentials_encrypted FROM posts p JOIN accounts a ON a.id = p.account_id WHERE p.id = ?').get('p1') };
}
const state = db => db.prepare("SELECT status, comment_status, comment_text, comment_attempts FROM posts WHERE id='p1'").get();

test('Instagram Graph publish: the comment is posted on the new media, status stays published', async () => {
  const db = setup();
  const post = published(db, 'instagram', { igUserId: '1', accessToken: 'SECRET' });
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, body: String(init.body) }); return { ok: true, json: async () => ({ id: 'C1' }) }; };
  assert.equal(await postCampaignComment(db, post, { fetchImpl, sleep: async () => {} }), 'posted, pin manually');
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /\/M1\/comments$/);
  assert.match(calls[0].body, /message=she%27s\+AI\+btw/);
  const s = state(db);
  assert.equal(s.status, 'published');
  assert.equal(s.comment_status, 'posted, pin manually');
  // asking again does not post twice
  await postCampaignComment(db, post, { fetchImpl, sleep: async () => {} });
  assert.equal(calls.length, 1);
});

test('a comment failure leaves the post published, tries at most 3 times (2 retries), then manual, never leaks the token', async () => {
  const db = setup();
  const post = published(db, 'instagram', { igUserId: '1', accessToken: 'SECRET' });
  let n = 0;
  const logs = [];
  const warn = console.warn; console.warn = (...a) => logs.push(a.join(' '));
  try {
    const fetchImpl = async () => { n++; return { ok: false, json: async () => ({ error: { message: 'bad SECRET' } }) }; };
    assert.equal(await postCampaignComment(db, post, { fetchImpl, sleep: async () => {} }), 'manual');
  } finally { console.warn = warn; }
  assert.equal(n, 3);
  const s = state(db);
  assert.equal(s.status, 'published');
  assert.equal(s.comment_status, 'manual');
  assert.equal(s.comment_text, "she's AI btw");
  assert.ok(!logs.join('\n').includes('SECRET'));
});

test('a thrown network error also ends as manual and never throws', async () => {
  const db = setup();
  const post = published(db, 'instagram', { igUserId: '1', accessToken: 'T' });
  const fetchImpl = async () => { throw new Error('offline'); };
  const warn = console.warn; console.warn = () => {};
  try { assert.equal(await postCampaignComment(db, post, { fetchImpl, sleep: async () => {} }), 'manual'); } finally { console.warn = warn; }
  assert.equal(state(db).status, 'published');
});

test('TikTok and browser-posted Instagram get manual with the text, no API call', async () => {
  for (const [platform, creds] of [['tiktok', {}], ['instagram', { upload_mode: 'browser' }]]) {
    const db = setup();
    const post = published(db, platform, creds);
    const fetchImpl = async () => { throw new Error('must not be called'); };
    assert.equal(await postCampaignComment(db, post, { fetchImpl }), 'manual');
    assert.equal(state(db).comment_text, "she's AI btw");
  }
});

test('no comment text on the campaign: nothing happens', async () => {
  const db = setup();
  const post = published(db, 'tiktok', {});
  dbOps.setCampaignPosting(db, 'lucia', { comment_text: '' });
  assert.equal(await postCampaignComment(db, post), null);
  assert.equal(state(db).comment_status, null);
});

test('just posting clip (__none__): never submitted even when its streamer matches, skips dedicated accounts', async () => {
  const { CampaignManager } = await import('../../src/campaigns/manager.mjs');
  const { campaignTagFromMeta } = await import('../../src/watcher.mjs');
  assert.equal(campaignTagFromMeta({ campaign: { kind: 'none' } }), '__none__');
  const db = setup();
  dbOps.insertCampaign(db, { id: 'lauren', name: 'Lauren', platform_type: 'webhook', endpoint_url: 'mock://x', streamer_filter: 'laurenhamden' });
  dbOps.setCampaignPosting(db, 'lauren', { account_ids: ['ig_lauren'] });
  const c = clip(db, 'n', 'laurenhamden', '__none__');
  assert.deepEqual(dbOps.getCampaignsForClip(db, c), []);
  assert.deepEqual(new CampaignManager(db).resolveCampaigns(c, { title: 'laurenhamden' }), []);
  assert.deepEqual(accountsOf(db, c), ['ig_gaming', 'tt_gaming', 'yt_main']);
});
