import test from 'node:test';
import assert from 'node:assert/strict';
import { pinComment } from '../../src/publishers/instagram_pin.mjs';
import { postCampaignComment } from '../../src/comments.mjs';
import { createDatabase, dbOps } from '../../src/db.mjs';
import { encrypt } from '../../src/crypto.mjs';

// Fake page: dispatches on the "// name" marker of each script. Records every click.
function fake({ signedIn = true, hasComment = true, hasMenu = true, hasPinItem = true, pinned = true } = {}) {
  const clicks = [];
  let closed = 0;
  const page = {
    async evaluate(s) {
      if (s.includes('// loginState')) return signedIn ? 'ok' : 'other';
      if (s.includes('// findComment')) return hasComment;
      if (s.includes('// openMenu')) { if (hasMenu) clicks.push('menu'); return hasMenu; }
      if (s.includes('// clickPin')) { if (hasPinItem) clicks.push('Pin comment'); return hasPinItem; }
      if (s.includes('// confirmPin')) { clicks.push('confirm'); return true; }
      if (s.includes('// verifyPinned')) return pinned;
      throw new Error('unexpected script');
    }
  };
  const chrome = { isChromeRunning: async () => true, openTab: async () => ({ page, close: async () => { closed++; } }) };
  return { chrome, clicks, closed: () => closed };
}
const args = { permalink: 'https://www.instagram.com/reel/abc/', commentText: "she's  AI btw", accountHandle: '@lucia' };
const opts = chrome => ({ chrome, sleep: async () => {}, attempts: 2 });

test('finds and pins its own comment, closes its own tab', async () => {
  const f = fake();
  assert.deepEqual(await pinComment(args, opts(f.chrome)), { ok: true });
  assert.deepEqual(f.clicks, ['menu', 'Pin comment', 'confirm']);
  assert.equal(f.closed(), 1);
});

test('never clicks forbidden items: scripts only target the menu, Pin and a Pin confirm', async () => {
  const seen = [];
  const f = fake();
  const orig = f.chrome.openTab;
  f.chrome.openTab = async (...a) => { const t = await orig(...a); const ev = t.page.evaluate; t.page.evaluate = async s => { seen.push(s); return ev(s); }; return t; };
  await pinComment(args, opts(f.chrome));
  const clickers = seen.filter(s => s.includes('.click()'));
  assert.equal(clickers.length, 3);
  for (const s of clickers) assert.ok(/openMenu|clickPin|confirmPin/.test(s));
  const confirm = seen.find(s => s.includes('// confirmPin'));
  assert.match(confirm, /delete\|report\|restrict/i);
  assert.ok(!seen.some(s => /\.click\(\)/.test(s) && /querySelectorAll\('a/.test(s)));
});

test('missing comment gives step find comment', async () => {
  const f = fake({ hasComment: false });
  assert.deepEqual(await pinComment(args, opts(f.chrome)), { ok: false, step: 'find comment', reason: 'own comment not found' });
  assert.equal(f.closed(), 1);
});

test('missing menu item gives step pin; nothing clicked after', async () => {
  const f = fake({ hasPinItem: false });
  const r = await pinComment(args, opts(f.chrome));
  assert.equal(r.ok, false); assert.equal(r.step, 'pin');
  assert.ok(!f.clicks.includes('confirm'));
});

test('wrong or signed-out account skips before touching anything', async () => {
  const f = fake({ signedIn: false });
  const r = await pinComment(args, opts(f.chrome));
  assert.equal(r.step, 'account'); assert.deepEqual(f.clicks, []);
});

test('Chrome not running: skipped, never launched', async () => {
  const r = await pinComment(args, { chrome: { isChromeRunning: async () => false, openTab: async () => { throw new Error('no'); } } });
  assert.equal(r.step, 'open');
});

// comments.mjs: failure keeps 'posted, pin manually'; success sets 'posted and pinned'. Pin runs after, never blocks.
function postedReel() {
  const db = createDatabase(':memory:');
  dbOps.insertCampaign(db, { id: 'lucia', name: 'Lucia', kind: 'brand', platform_type: 'webhook', endpoint_url: 'mock://x' });
  dbOps.setCampaignPosting(db, 'lucia', { comment_text: 'hello there' });
  dbOps.insertClip(db, { id: 'k', clip_name: 'n_k', folder_path: '/x', streamer: 'kai', topic: 't', campaign_tag: 'lucia', copy_json: {} });
  dbOps.insertAccount(db, { id: 'ig', platform: 'instagram', handle: '@lucia', credentials_encrypted: encrypt(JSON.stringify({ igUserId: '1', accessToken: 'T' })) });
  dbOps.schedulePost(db, { id: 'p1', clip_id: 'k', account_id: 'ig', platform: 'instagram', status: 'published', title: 'T', scheduled_at: new Date().toISOString(), live_url: 'https://www.instagram.com/reel/abc/' });
  dbOps.updatePostStatus(db, 'p1', { platform_media_id: 'M1' });
  const post = db.prepare('SELECT p.*, a.credentials_encrypted, a.handle AS account_handle FROM posts p JOIN accounts a ON a.id = p.account_id WHERE p.id = ?').get('p1');
  return { db, post };
}
const fetchImpl = async () => ({ ok: true, json: async () => ({ id: 'C1' }) });
const status = db => ({ ...db.prepare("SELECT status, comment_status FROM posts WHERE id='p1'").get() });
const settle = () => new Promise(r => setTimeout(r, 20));

test('failed pin keeps posted, pin manually and the post status', async () => {
  const { db, post } = postedReel();
  const calls = [];
  const pin = async a => { calls.push(a); return { ok: false, step: 'pin', reason: 'x' }; };
  assert.equal(await postCampaignComment(db, post, { fetchImpl, pinComment: pin }), 'posted, pin manually');
  await settle();
  assert.deepEqual(status(db), { status: 'published', comment_status: 'posted, pin manually' });
  assert.equal(calls[0].accountHandle, '@lucia');
});

test('a throwing pin changes nothing', async () => {
  const { db, post } = postedReel();
  const w = console.warn; console.warn = () => {};
  try { await postCampaignComment(db, post, { fetchImpl, pinComment: async () => { throw new Error('boom'); } }); await settle(); } finally { console.warn = w; }
  assert.equal(status(db).comment_status, 'posted, pin manually');
});

test('successful pin sets posted and pinned', async () => {
  const { db, post } = postedReel();
  await postCampaignComment(db, post, { fetchImpl, pinComment: async () => ({ ok: true }) });
  await settle();
  assert.deepEqual(status(db), { status: 'published', comment_status: 'posted and pinned' });
});
