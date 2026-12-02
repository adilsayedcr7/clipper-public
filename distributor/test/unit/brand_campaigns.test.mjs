import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sqlite3 from 'node:sqlite';
import { createDatabase, dbOps } from '../../src/db.mjs';
import { CampaignManager } from '../../src/campaigns/manager.mjs';
import { ingestClip, inspectClipFolder, campaignTagFromMeta } from '../../src/watcher.mjs';

const MIN = 60 * 1000;
const OLD = '2000-01-01T00:00:00.000Z';

function setup() {
  const db = createDatabase(':memory:');
  dbOps.insertAccount(db, { id: 'acc', platform: 'youtube', handle: '@x', credentials_encrypted: 'x' });
  dbOps.insertCampaign(db, { id: 'c_kai', name: 'Kai', platform_type: 'webhook', endpoint_url: 'mock://x', streamer_filter: 'kaicenat', created_at: OLD });
  dbOps.insertCampaign(db, { id: 'c_lucia', name: 'Lucia', kind: 'brand', platform_type: 'webhook', endpoint_url: 'mock://x', streamer_filter: 'kaicenat', created_at: OLD });
  return db;
}

function addPost(db, id, streamer, tag, publishedAt = new Date().toISOString()) {
  dbOps.insertClip(db, { id: `clip_${id}`, clip_name: `n_${id}`, folder_path: '/x', streamer, topic: 't', campaign_tag: tag });
  dbOps.schedulePost(db, {
    id, clip_id: `clip_${id}`, account_id: 'acc', platform: 'youtube', status: 'published',
    title: 'T', scheduled_at: publishedAt, published_at: publishedAt, live_url: 'https://youtube.com/shorts/abc'
  });
}

async function sentFor(db, postId) {
  const m = new CampaignManager(db);
  const sent = [];
  m.dispatchSubmission = async (c, p) => { sent.push(`${p.id}:${c.id}`); return { ok: true, externalId: 'E' }; };
  await m.submitPostToCampaigns(db.prepare('SELECT * FROM posts WHERE id = ?').get(postId));
  return sent;
}

test('migration adds kind (default streamer) and campaign_tag to an old database', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'distro-brand-'));
  const file = path.join(dir, 'old.db');
  const old = new sqlite3.DatabaseSync(file);
  old.exec(`CREATE TABLE campaigns (id TEXT PRIMARY KEY, name TEXT NOT NULL, platform_type TEXT NOT NULL, endpoint_url TEXT NOT NULL, auth_token_encrypted TEXT, creator_handle TEXT, streamer_filter TEXT, payload_template TEXT, min_views_required INTEGER DEFAULT 0, payout_per_view REAL DEFAULT 0.0, is_active INTEGER DEFAULT 1, created_at TEXT NOT NULL);
    INSERT INTO campaigns (id, name, platform_type, endpoint_url, created_at) VALUES ('old1', 'Old', 'webhook', 'mock://x', '2000-01-01');`);
  old.close();
  const db = createDatabase(file);
  assert.equal(db.prepare('SELECT kind FROM campaigns WHERE id = ?').get('old1').kind, 'streamer');
  assert.ok(db.prepare('PRAGMA table_info(clips)').all().some(c => c.name === 'campaign_tag'));
  createDatabase(file).close?.(); // a second run does not fail
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a tagged clip goes to its brand campaign only, even when its streamer matches a streamer campaign', async () => {
  const db = setup();
  addPost(db, 'p1', 'kaicenat', 'c_lucia');
  assert.deepEqual(await sentFor(db, 'p1'), ['p1:c_lucia']);
});

test('an untagged clip never goes to a brand campaign, even with a matching streamer', async () => {
  const db = setup();
  addPost(db, 'p2', 'kaicenat', null);
  assert.deepEqual(await sentFor(db, 'p2'), ['p2:c_kai']);
  assert.deepEqual(dbOps.getActiveCampaigns(db, 'kaicenat').map(c => c.id), ['c_kai']);
});

test('a tag naming a streamer campaign, a missing id or an off brand campaign sends nowhere', async () => {
  const db = setup();
  addPost(db, 'p3', 'kaicenat', 'c_kai');
  addPost(db, 'p4', 'kaicenat', 'nope');
  addPost(db, 'p5', 'kaicenat', 'c_lucia');
  db.prepare("UPDATE campaigns SET is_active = 0 WHERE id = 'c_lucia'").run();
  assert.deepEqual(await sentFor(db, 'p3'), []);
  assert.deepEqual(await sentFor(db, 'p4'), []);
  assert.deepEqual(await sentFor(db, 'p5'), []);
});

test('the old-post guard still applies to a brand campaign', async () => {
  const db = setup();
  db.prepare("UPDATE campaigns SET created_at = ? WHERE id = 'c_lucia'").run(new Date().toISOString());
  addPost(db, 'p6', 'kaicenat', 'c_lucia', new Date(Date.now() - 10 * MIN).toISOString());
  assert.deepEqual(await sentFor(db, 'p6'), []);
});

test('the topic fallback (no streamer) never picks a brand campaign', () => {
  const db = createDatabase(':memory:');
  dbOps.insertCampaign(db, { id: 'b', name: 'B', kind: 'brand', platform_type: 'webhook', endpoint_url: 'mock://x', streamer_filter: 'lucia' });
  const m = new CampaignManager(db);
  assert.deepEqual(m.resolveCampaigns({ streamer: '', topic: 'lucia clip' }, { title: 'lucia' }), []);
});

test('insertCampaign keeps the saved kind when an edit leaves it out', () => {
  const db = setup();
  dbOps.insertCampaign(db, { id: 'c_lucia', name: 'Lucia 2', platform_type: 'webhook', endpoint_url: 'mock://x', payout_per_view: 2 });
  const row = db.prepare('SELECT kind, name FROM campaigns WHERE id = ?').get('c_lucia');
  assert.equal(row.kind, 'brand');
  assert.equal(row.name, 'Lucia 2');
});

function makeReel(dir, name, meta) {
  const d = path.join(dir, name);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'meta.json'), JSON.stringify(meta));
  fs.writeFileSync(path.join(d, 'reel-9x16.mp4'), Buffer.alloc(2048));
  return d;
}

test('watcher reads meta.campaign.id, picks up a tag added on re-render, and ignores unsafe ids', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'distro-brand-w-'));
  const db = createDatabase(':memory:');
  const a = makeReel(dir, 'a', { channel: 'kai', campaign: { id: 'camp_cr_abc12345', name: 'Lucia', kind: 'brand' } });
  const { clip } = ingestClip(db, inspectClipFolder(a));
  assert.equal(clip.campaign_tag, 'camp_cr_abc12345');
  assert.equal(dbOps.getClipByName(db, 'a').campaign_tag, 'camp_cr_abc12345');

  const b = makeReel(dir, 'b', { channel: 'kai' });
  ingestClip(db, inspectClipFolder(b));
  assert.equal(dbOps.getClipByName(db, 'b').campaign_tag, null);
  fs.writeFileSync(path.join(b, 'meta.json'), JSON.stringify({ channel: 'kai', campaign: { id: 'camp_x', name: 'X', kind: 'brand' } }));
  const again = ingestClip(db, inspectClipFolder(b));
  assert.equal(again.isNew, false);
  assert.equal(dbOps.getClipByName(db, 'b').campaign_tag, 'camp_x');

  assert.equal(campaignTagFromMeta({ campaign: { id: '../x' } }), null);
  assert.equal(campaignTagFromMeta({ campaign: { id: 5 } }), null);
  assert.equal(campaignTagFromMeta({}), null);
  fs.rmSync(dir, { recursive: true, force: true });
});
