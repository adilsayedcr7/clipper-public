import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createDatabase, dbOps } from '../../src/db.mjs';
import { rescheduleBatchClips } from '../../src/scheduler.mjs';

test('rescheduleBatchClips supports delay_24h, prime windows, and custom schedules', () => {
  const tmpDbPath = path.join(os.tmpdir(), `test_reschedule_batch_${Date.now()}.sqlite`);
  const db = createDatabase(tmpDbPath);

  try {
    dbOps.insertAccount(db, {
      id: 'acc_batch',
      platform: 'youtube',
      handle: '@batchchannel',
      account_name: 'Batch Channel',
      credentials_encrypted: 'mock_creds',
      status: 'active'
    });

    const now = Date.now();
    const t1 = new Date(now + 3600000).toISOString();
    const t2 = new Date(now + 7200000).toISOString();

    dbOps.insertClip(db, { id: 'c1', clip_name: 'clip1', folder_path: '/tmp/c1', streamer: 's1' });
    dbOps.insertClip(db, { id: 'c2', clip_name: 'clip2', folder_path: '/tmp/c2', streamer: 's1' });

    dbOps.schedulePost(db, {
      id: 'p1',
      clip_id: 'c1',
      account_id: 'acc_batch',
      platform: 'youtube',
      status: 'failed',
      title: 'Clip 1',
      scheduled_at: t1
    });

    dbOps.schedulePost(db, {
      id: 'p2',
      clip_id: 'c2',
      account_id: 'acc_batch',
      platform: 'youtube',
      status: 'scheduled',
      title: 'Clip 2',
      scheduled_at: t2
    });

    // 1. Test delay_24h
    const res24h = rescheduleBatchClips(db, ['c1', 'c2'], { mode: 'delay_24h' });
    assert.equal(res24h.ok, true);
    assert.equal(res24h.scheduled_posts, 2);

    const p1After = dbOps.getPostById(db, 'p1');
    const p2After = dbOps.getPostById(db, 'p2');
    assert.equal(p1After.status, 'scheduled');
    assert.equal(p1After.error_message, null);
    // Verified pushed forward ~24h
    const diff1 = new Date(p1After.scheduled_at).getTime() - new Date(t1).getTime();
    assert.ok(diff1 >= 24 * 3600000 - 1000);

    // 2. Test custom mode
    const customStart = new Date(now + 48 * 3600000).toISOString();
    const resCustom = rescheduleBatchClips(db, ['c1', 'c2'], {
      mode: 'custom',
      startTime: customStart,
      intervalMinutes: 120
    });
    assert.equal(resCustom.ok, true);
    assert.equal(resCustom.scheduled_posts, 2);

    const p1Custom = dbOps.getPostById(db, 'p1');
    const p2Custom = dbOps.getPostById(db, 'p2');
    assert.equal(p1Custom.scheduled_at, customStart);
    assert.equal(
      new Date(p2Custom.scheduled_at).getTime(),
      new Date(customStart).getTime() + 120 * 60 * 1000
    );

    // 3. Test prime mode
    const resPrime = rescheduleBatchClips(db, ['c1', 'c2'], { mode: 'prime' });
    assert.equal(resPrime.ok, true);
    assert.equal(resPrime.scheduled_posts, 2);
    const p1Prime = dbOps.getPostById(db, 'p1');
    assert.equal(p1Prime.status, 'scheduled');
    assert.ok(p1Prime.scheduled_at);
  } finally {
    db.close();
    try { fs.unlinkSync(tmpDbPath); } catch {}
  }
});
