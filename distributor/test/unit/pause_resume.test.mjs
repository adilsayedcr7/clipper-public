import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createDatabase, dbOps, calculateOverallStatus, pauseClips, resumeClips } from '../../src/db.mjs';

test('pauseClips and resumeClips manage post statuses cleanly and isolate from getDuePosts', () => {
  const tmpDbPath = path.join(os.tmpdir(), `test_pause_resume_${Date.now()}.sqlite`);
  const db = createDatabase(tmpDbPath);

  try {
    // Insert active accounts
    dbOps.insertAccount(db, {
      id: 'acc_yt_test',
      platform: 'youtube',
      handle: '@testchannel',
      account_name: 'Test Channel',
      credentials_encrypted: 'mock_creds',
      status: 'active'
    });

    dbOps.insertAccount(db, {
      id: 'acc_ig_test',
      platform: 'instagram',
      handle: '@testinsta',
      account_name: 'Test Insta',
      credentials_encrypted: 'mock_creds',
      status: 'active'
    });

    // Insert 2 clips
    dbOps.insertClip(db, {
      id: 'clip_alpha',
      clip_name: 'clip-alpha',
      folder_path: '/tmp/clip-alpha',
      streamer: 'streamerA',
      ingested_at: new Date().toISOString()
    });

    dbOps.insertClip(db, {
      id: 'clip_beta',
      clip_name: 'clip-beta',
      folder_path: '/tmp/clip-beta',
      streamer: 'streamerB',
      ingested_at: new Date().toISOString()
    });

    // Schedule posts for clip_alpha (YouTube scheduled, Instagram published)
    const pastTime = new Date(Date.now() - 10000).toISOString();
    dbOps.schedulePost(db, {
      id: 'post_alpha_yt',
      clip_id: 'clip_alpha',
      account_id: 'acc_yt_test',
      platform: 'youtube',
      status: 'scheduled',
      title: 'Alpha YT',
      scheduled_at: pastTime
    });

    dbOps.schedulePost(db, {
      id: 'post_alpha_ig',
      clip_id: 'clip_alpha',
      account_id: 'acc_ig_test',
      platform: 'instagram',
      status: 'published',
      title: 'Alpha IG',
      scheduled_at: pastTime,
      live_url: 'https://instagram.com/reel/123'
    });

    // Schedule post for clip_beta (YouTube failed)
    dbOps.schedulePost(db, {
      id: 'post_beta_yt',
      clip_id: 'clip_beta',
      account_id: 'acc_yt_test',
      platform: 'youtube',
      status: 'failed',
      title: 'Beta YT',
      scheduled_at: pastTime,
      error_message: 'uploadLimitExceeded'
    });

    // 1. Before pausing, post_alpha_yt is due
    let due = dbOps.getDuePosts(db, new Date().toISOString());
    assert.equal(due.length, 1);
    assert.equal(due[0].id, 'post_alpha_yt');

    // 2. Pause clip_alpha
    const pausedCount = pauseClips(db, ['clip_alpha']);
    assert.equal(pausedCount, 1); // Only post_alpha_yt was paused, published post_alpha_ig is unchanged

    const alphaYtPost = dbOps.getPostById(db, 'post_alpha_yt');
    assert.equal(alphaYtPost.status, 'paused');

    const alphaIgPost = dbOps.getPostById(db, 'post_alpha_ig');
    assert.equal(alphaIgPost.status, 'published');

    // 3. Now getDuePosts should NOT return post_alpha_yt
    due = dbOps.getDuePosts(db, new Date().toISOString());
    assert.equal(due.length, 0);

    // 4. Test calculateOverallStatus
    const alphaPosts = db.prepare('SELECT * FROM posts WHERE clip_id = ?').all('clip_alpha');
    const overallAlpha = calculateOverallStatus(alphaPosts);
    assert.equal(overallAlpha, 'partial_paused');

    // 5. Pause clip_beta (which was in failed state)
    const pausedBeta = pauseClips(db, 'clip_beta');
    assert.equal(pausedBeta, 1);
    const betaPosts = db.prepare('SELECT * FROM posts WHERE clip_id = ?').all('clip_beta');
    assert.equal(betaPosts[0].status, 'paused');
    assert.equal(calculateOverallStatus(betaPosts), 'paused');

    // 6. Resume both clips
    const resumed = resumeClips(db, ['clip_alpha', 'clip_beta']);
    assert.equal(resumed, 2);

    const alphaYtResumed = dbOps.getPostById(db, 'post_alpha_yt');
    assert.equal(alphaYtResumed.status, 'scheduled');
    assert.equal(alphaYtResumed.error_message, null);

    const betaYtResumed = dbOps.getPostById(db, 'post_beta_yt');
    assert.equal(betaYtResumed.status, 'scheduled');
    assert.equal(betaYtResumed.error_message, null);

    // 7. Both are now scheduled and due
    due = dbOps.getDuePosts(db, new Date().toISOString());
    assert.equal(due.length, 2);
  } finally {
    db.close();
    try { fs.unlinkSync(tmpDbPath); } catch {}
  }
});
