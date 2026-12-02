import test from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase, dbOps } from '../../src/db.mjs';
import { cfg } from '../../src/config.mjs';
import { tickQueue, isApiQuotaReset, getNextPacificMidnight, MAYBE_PUBLISHED_PREFIX } from '../../src/scheduler.mjs';

function setup(id) {
  const db = createDatabase(':memory:');
  dbOps.insertAccount(db, { id: `acc_${id}`, platform: 'youtube', handle: `@${id}`, credentials_encrypted: 'x', daily_post_limit: 5 });
  dbOps.insertClip(db, { id: `clip_${id}`, clip_name: `clip-${id}`, folder_path: '/p', streamer: 's', copy_json: {} });
  dbOps.schedulePost(db, {
    id: `post_${id}`, clip_id: `clip_${id}`, account_id: `acc_${id}`, platform: 'youtube',
    status: 'scheduled', title: 'T #shorts', scheduled_at: new Date(Date.now() - 5000).toISOString()
  });
  return db;
}

function stubs({ apiError = null, browserResult = null } = {}) {
  const calls = { api: 0, browser: 0 };
  return {
    calls,
    publishers: {
      youtube: { async publish() { calls.api++; if (apiError) throw apiError; return { ok: true, live_url: 'https://youtube.com/shorts/api1', media_id: 'api1' }; } },
      'youtube-browser': { async publish() { calls.browser++; return browserResult || { ok: true, live_url: 'https://youtube.com/shorts/br1', media_id: 'br1' }; } }
    }
  };
}

function quotaErr() { const e = new Error('quotaExceeded'); e.reason = 'quotaExceeded'; return e; }
function limitErr() { const e = new Error('uploadLimitExceeded'); e.reason = 'uploadLimitExceeded'; return e; }
const post = (db, id) => db.prepare('SELECT * FROM posts WHERE id = ?').get(`post_${id}`);

async function withFallback(on, fn) {
  const prev = cfg.youtubeBrowserFallback;
  cfg.youtubeBrowserFallback = on;
  try { await fn(); } finally { cfg.youtubeBrowserFallback = prev; }
}

test('isApiQuotaReset: Pacific midnight yes, now+24h no', () => {
  assert.equal(isApiQuotaReset(getNextPacificMidnight().toISOString()), true);
  assert.equal(isApiQuotaReset(new Date(Date.now() + 24 * 3600 * 1000).toISOString()), false);
});

test('fallback off: API quota waits for the reset', async () => {
  await withFallback(false, async () => {
    const db = setup('off');
    const s = stubs({ apiError: quotaErr() });
    await tickQueue(db, s.publishers);
    const p = post(db, 'off');
    const acc = dbOps.getAccountById(db, 'acc_off');
    assert.equal(p.status, 'scheduled');
    assert.equal(p.scheduled_at, acc.quota_reset_at);
    assert.equal(p.retries, 0);
    const t2 = await tickQueue(db, s.publishers);
    assert.equal(t2.attempted, 0);
    assert.equal(s.calls.browser, 0);
    assert.equal(s.calls.api, 1);
  });
});

test('fallback on + API quota: rescheduled to now, next tick uses the browser, never both in one tick', async () => {
  await withFallback(true, async () => {
    const db = setup('on');
    const s = stubs({ apiError: quotaErr() });
    const before = Date.now();
    const t1 = await tickQueue(db, s.publishers);
    assert.equal(t1.attempted, 1);
    assert.deepEqual(s.calls, { api: 1, browser: 0 }, 'tick 1: API only');
    let p = post(db, 'on');
    assert.equal(p.status, 'scheduled');
    assert.equal(p.retries, 0);
    assert.ok(new Date(p.scheduled_at).getTime() >= before - 1000 && new Date(p.scheduled_at).getTime() <= Date.now() + 1000, 'scheduled for now');
    assert.ok(dbOps.getAccountById(db, 'acc_on').quota_reset_at, 'account still marked in quota wait');

    const t2 = await tickQueue(db, s.publishers);
    assert.equal(t2.succeeded, 1);
    assert.deepEqual(s.calls, { api: 1, browser: 1 }, 'tick 2: browser only, API not called again');
    p = post(db, 'on');
    assert.equal(p.status, 'published');
    assert.equal(p.live_url, 'https://youtube.com/shorts/br1');
  });
});

test('fallback on + upload limit: still waits for the reset', async () => {
  await withFallback(true, async () => {
    const db = setup('lim');
    const s = stubs({ apiError: limitErr() });
    await tickQueue(db, s.publishers);
    const p = post(db, 'lim');
    const acc = dbOps.getAccountById(db, 'acc_lim');
    assert.equal(p.status, 'scheduled');
    assert.equal(p.scheduled_at, acc.quota_reset_at);
    assert.ok(new Date(p.scheduled_at).getTime() > Date.now() + 23 * 3600 * 1000);
    const t2 = await tickQueue(db, s.publishers);
    assert.equal(t2.attempted, 0);
    assert.deepEqual(s.calls, { api: 1, browser: 0 });
  });
});

test('browser publish resolving ok without live_url: failed as maybe-published, not retried', async () => {
  await withFallback(true, async () => {
    const db = setup('maybe');
    const s = stubs({ apiError: quotaErr(), browserResult: { ok: true } });
    await tickQueue(db, s.publishers);
    await tickQueue(db, s.publishers);
    const p = post(db, 'maybe');
    assert.equal(p.status, 'failed');
    assert.ok(p.error_message.startsWith(MAYBE_PUBLISHED_PREFIX));
    const t3 = await tickQueue(db, s.publishers);
    assert.equal(t3.attempted, 0);
    assert.deepEqual(s.calls, { api: 1, browser: 1 });
  });
});
