import test from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase, dbOps } from '../../src/db.mjs';
import { tickQueue, isQueueTicking, selectReschedulablePosts, rescheduleBatchClips, isMaybePublished, MAYBE_PUBLISHED_PREFIX } from '../../src/scheduler.mjs';

function setup(platform = 'youtube', status = 'scheduled') {
  const db = createDatabase(':memory:');
  dbOps.insertAccount(db, { id: 'acc1', platform, handle: '@t', credentials_encrypted: 'c', daily_post_limit: 5 });
  dbOps.insertClip(db, { id: 'clip1', clip_name: 'c1', folder_path: '/x', streamer: 's', copy_json: {} });
  dbOps.schedulePost(db, {
    id: 'p1', clip_id: 'clip1', account_id: 'acc1', platform, status, title: 't',
    scheduled_at: new Date(Date.now() - 5000).toISOString()
  });
  return db;
}
const row = (db, id = 'p1') => db.prepare('SELECT * FROM posts WHERE id = ?').get(id);

test('selectReschedulablePosts never returns published, uploading or deleted posts', () => {
  const posts = ['published', 'uploading', 'deleted', 'failed', 'scheduled', 'paused', 'staged']
    .map((status, i) => ({ id: i, status, platform: i % 2 ? 'youtube' : 'tiktok' }));
  const all = selectReschedulablePosts(posts).map(p => p.status);
  assert.deepEqual(all, ['failed', 'scheduled', 'paused', 'staged']);
  assert.ok(selectReschedulablePosts(posts, 'youtube').every(p => p.platform === 'youtube'));
  assert.deepEqual(selectReschedulablePosts([{ status: 'published', platform: 'youtube' }], 'youtube'), []);
});

test('ok without live_url ends failed with maybe-published prefix and is not due again', async () => {
  const db = setup();
  let calls = 0;
  const pubs = { youtube: { async publish() { calls++; return { ok: true }; } } };
  const r = await tickQueue(db, pubs);
  assert.equal(r.failed, 1);
  const p = row(db);
  assert.equal(p.status, 'failed');
  assert.ok(p.error_message.startsWith('May have been published: check the platform before retrying. '));
  assert.equal(dbOps.getDuePosts(db, new Date().toISOString(), true).length, 0);
  await tickQueue(db, pubs);
  assert.equal(calls, 1);
});

test('publish() throwing a normal error still retries', async () => {
  const db = setup();
  await tickQueue(db, { youtube: { async publish() { throw new Error('boom'); } } });
  const p = row(db);
  assert.equal(p.status, 'scheduled');
  assert.equal(p.retries, 1);
});

test('hung publisher times out, post fails as maybe-published, queue is released', { timeout: 5000 }, async () => {
  const db = setup();
  const pubs = { youtube: { publish: () => new Promise(() => {}) } };
  const r = await tickQueue(db, pubs, null, { publishTimeoutMs: 50 });
  assert.equal(r.attempted, 1);
  assert.equal(r.failed, 1);
  assert.equal(isQueueTicking(), false);
  const p = row(db);
  assert.equal(p.status, 'failed');
  assert.ok(p.error_message.startsWith('May have been published:'));
  const r2 = await tickQueue(db, pubs, null, { publishTimeoutMs: 50 });
  assert.equal(r2.locked, undefined, 'second tick runs');
});

test('quota error leaves post scheduled at reset time with retries unchanged', async () => {
  const db = setup();
  const pubs = { youtube: { async publish() { const e = new Error('x'); e.reason = 'quotaExceeded'; throw e; } } };
  await tickQueue(db, pubs);
  const p = row(db);
  const acc = dbOps.getAccountById(db, 'acc1');
  assert.equal(p.status, 'scheduled');
  assert.equal(p.retries, 0);
  assert.equal(p.scheduled_at, acc.quota_reset_at);
});

test('batch reschedule does not touch uploading, published or deleted rows', () => {
  for (const mode of ['delay_24h', 'custom', 'prime']) {
    for (const status of ['uploading', 'published', 'deleted']) {
      const db = setup('youtube', status);
      const before = row(db).scheduled_at;
      rescheduleBatchClips(db, ['clip1'], { mode, startTime: new Date(Date.now() + 3600e3).toISOString() });
      const after = row(db);
      assert.equal(after.status, status, `${mode}/${status}`);
      assert.equal(after.scheduled_at, before, `${mode}/${status}`);
    }
  }
});

test('maybe-published rows are skipped by default and kept with allowMaybePublished', () => {
  const rows = [
    { id: 1, status: 'failed', platform: 'youtube', error_message: MAYBE_PUBLISHED_PREFIX + 'x' },
    { id: 2, status: 'failed', platform: 'youtube', error_message: 'Interrupted during upload: check the platform before retrying' },
    { id: 3, status: 'failed', platform: 'youtube', error_message: 'plain failure' },
    { id: 4, status: 'failed', platform: 'youtube', error_message: null }
  ];
  assert.deepEqual(selectReschedulablePosts(rows).map(p => p.id), [3, 4]);
  assert.deepEqual(selectReschedulablePosts(rows, null, { allowMaybePublished: true }).map(p => p.id), [1, 2, 3, 4]);
  assert.equal(isMaybePublished(rows[0]), true);
  assert.equal(isMaybePublished({ status: 'scheduled', error_message: MAYBE_PUBLISHED_PREFIX }), false);
});

test('batch reschedule leaves maybe-published failed rows alone but moves plain failed ones', () => {
  for (const mode of ['delay_24h', 'custom', 'prime']) {
    for (const [msg, moved] of [[MAYBE_PUBLISHED_PREFIX + 'x', false], ['Interrupted during upload: check', false], ['plain', true], [null, true]]) {
      const db = setup('youtube', 'failed');
      db.prepare(`UPDATE posts SET error_message = ? WHERE id = 'p1'`).run(msg);
      rescheduleBatchClips(db, ['clip1'], { mode, startTime: new Date(Date.now() + 3600e3).toISOString() });
      const after = row(db);
      assert.equal(after.status, moved ? 'scheduled' : 'failed', `${mode}/${msg}`);
    }
  }
});
