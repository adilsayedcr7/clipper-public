import test from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase, dbOps } from '../../src/db.mjs';
import { parseYouTubeApiError } from '../../src/publishers/youtube.mjs';
import { tickQueue, getNextPacificMidnight, getZonedDateParts } from '../../src/scheduler.mjs';

test('parseYouTubeApiError formats uploadLimitExceeded and quotaExceeded clearly', () => {
  // 1. uploadLimitExceeded JSON from YouTube API
  const uploadLimitJson = JSON.stringify({
    error: {
      code: 400,
      message: 'The user has exceeded the number of videos they may upload.',
      errors: [
        {
          message: 'The user has exceeded the number of videos they may upload.',
          domain: 'youtube.video',
          reason: 'uploadLimitExceeded'
        }
      ]
    }
  });

  const err1 = parseYouTubeApiError(400, uploadLimitJson, 'upload initialization');
  assert.equal(
    err1.message,
    'YouTube channel daily upload limit reached (resets in 24h). Enable Advanced Features in YouTube Studio to increase upload capacity.'
  );
  assert.equal(err1.reason, 'uploadLimitExceeded');
  assert.equal(err1.status, 400);

  // 2. quotaExceeded JSON from YouTube API
  const quotaExceededJson = JSON.stringify({
    error: {
      code: 403,
      message: 'The request cannot be completed because you have exceeded your quota.',
      errors: [
        {
          message: 'The request cannot be completed because you have exceeded your quota.',
          domain: 'youtube.quota',
          reason: 'quotaExceeded'
        }
      ]
    }
  });

  const err2 = parseYouTubeApiError(403, quotaExceededJson, 'upload initialization');
  assert.equal(
    err2.message,
    'YouTube API 10,000 daily quota units exceeded (resets midnight PT). Next uploads will resume after reset.'
  );
  assert.equal(err2.reason, 'quotaExceeded');
  assert.equal(err2.status, 403);

  // 3. Raw text string containing error code
  const err3 = parseYouTubeApiError(400, 'Error: uploadLimitExceeded occurred', 'upload');
  assert.equal(
    err3.message,
    'YouTube channel daily upload limit reached (resets in 24h). Enable Advanced Features in YouTube Studio to increase upload capacity.'
  );

  const err4 = parseYouTubeApiError(403, 'Error: quotaExceeded occurred', 'upload');
  assert.equal(
    err4.message,
    'YouTube API 10,000 daily quota units exceeded (resets midnight PT). Next uploads will resume after reset.'
  );

  // 4. Generic error passes through stage, status and detail
  const err5 = parseYouTubeApiError(500, 'Internal Server Error', 'video upload stream');
  assert.equal(err5.message, 'YouTube video upload stream failed (500): Internal Server Error');
  assert.equal(err5.status, 500);
});

test('getNextPacificMidnight returns tomorrow 00:00 Pacific Time', () => {
  const midnight = getNextPacificMidnight();
  const ptParts = getZonedDateParts(midnight, 'America/Los_Angeles');

  assert.equal(ptParts.hour, 0);
  assert.equal(ptParts.minute, 0);
  assert.equal(ptParts.second, 0);
  assert.ok(midnight.getTime() > Date.now());
  assert.ok(midnight.getTime() <= Date.now() + 25 * 60 * 60 * 1000);
});

test('tickQueue handles uploadLimitExceeded without retrying in subsequent ticks', async () => {
  const db = createDatabase(':memory:');

  dbOps.insertAccount(db, {
    id: 'acc_yt_limit',
    platform: 'youtube',
    handle: '@TestShorts',
    credentials_encrypted: 'creds',
    daily_post_limit: 5
  });

  dbOps.insertClip(db, {
    id: 'clip_limit_1',
    clip_name: 'test-limit-clip-1',
    folder_path: '/path/to/clip1',
    streamer: 'kaicenat',
    copy_json: { youtube_title: 'Limit Test 1' }
  });

  dbOps.insertClip(db, {
    id: 'clip_limit_2',
    clip_name: 'test-limit-clip-2',
    folder_path: '/path/to/clip2',
    streamer: 'kaicenat',
    copy_json: { youtube_title: 'Limit Test 2' }
  });

  const dueTime = new Date(Date.now() - 5000).toISOString();

  dbOps.schedulePost(db, {
    id: 'post_yt_limit_1',
    clip_id: 'clip_limit_1',
    account_id: 'acc_yt_limit',
    platform: 'youtube',
    status: 'scheduled',
    title: 'Limit Test 1 #shorts',
    scheduled_at: dueTime
  });

  dbOps.schedulePost(db, {
    id: 'post_yt_limit_2',
    clip_id: 'clip_limit_2',
    account_id: 'acc_yt_limit',
    platform: 'youtube',
    status: 'scheduled',
    title: 'Limit Test 2 #shorts',
    scheduled_at: dueTime
  });

  let publishCallCount = 0;
  const mockPublishers = {
    youtube: {
      async publish(post) {
        publishCallCount++;
        const limitErr = new Error(
          'YouTube channel daily upload limit reached (resets in 24h). Enable Advanced Features in YouTube Studio to increase upload capacity.'
        );
        limitErr.reason = 'uploadLimitExceeded';
        limitErr.status = 400;
        throw limitErr;
      }
    }
  };

  // Tick 1
  const tick1 = await tickQueue(db, mockPublishers);
  assert.equal(tick1.attempted, 1, 'Only first post attempted; second post skipped because quota limit was hit');
  assert.equal(tick1.failed, 1);
  assert.equal(publishCallCount, 1);

  // Check post 1 status in DB
  const post1 = db.prepare('SELECT * FROM posts WHERE id = ?').get('post_yt_limit_1');
  assert.equal(post1.status, 'scheduled', 'Quota-blocked post waits for the reset, not failed');
  assert.equal(post1.retries, 0, 'Quota hit must not consume a retry');
  assert.equal(post1.scheduled_at, account_resetAt(db), 'Post is moved to the reset time');
  assert.equal(
    post1.error_message,
    'YouTube channel daily upload limit reached (resets in 24h). Enable Advanced Features in YouTube Studio to increase upload capacity.'
  );

  // Check account quota_reset_at in DB
  const account = dbOps.getAccountById(db, 'acc_yt_limit');
  assert.ok(account.quota_reset_at, 'Account quota_reset_at must be populated');
  const resetMs = new Date(account.quota_reset_at).getTime();
  assert.ok(resetMs > Date.now() + 23 * 60 * 60 * 1000, 'Reset must be ~24 hours in future');

  // Tick 2 (subsequent automated tick 1 minute later)
  const tick2 = await tickQueue(db, mockPublishers);
  assert.equal(tick2.attempted, 0, 'Subsequent automated tick must NOT retry failed post or attempt posts for quota-exceeded account');
  assert.equal(publishCallCount, 1, 'No additional publish calls made');

  // Verify post 2 remains scheduled for after reset
  const post2 = db.prepare('SELECT * FROM posts WHERE id = ?').get('post_yt_limit_2');
  assert.equal(post2.status, 'scheduled');
});

test('tickQueue handles quotaExceeded and formats exact error message', async () => {
  const db = createDatabase(':memory:');

  dbOps.insertAccount(db, {
    id: 'acc_yt_quota',
    platform: 'youtube',
    handle: '@QuotaShorts',
    credentials_encrypted: 'creds',
    daily_post_limit: 5
  });

  dbOps.insertClip(db, {
    id: 'clip_quota_1',
    clip_name: 'test-quota-clip-1',
    folder_path: '/path/to/clip1',
    streamer: 'kaicenat',
    copy_json: { youtube_title: 'Quota Test' }
  });

  const dueTime = new Date(Date.now() - 5000).toISOString();

  dbOps.schedulePost(db, {
    id: 'post_yt_quota_1',
    clip_id: 'clip_quota_1',
    account_id: 'acc_yt_quota',
    platform: 'youtube',
    status: 'scheduled',
    title: 'Quota Test #shorts',
    scheduled_at: dueTime
  });

  const mockPublishers = {
    youtube: {
      async publish(post) {
        const quotaErr = new Error(
          'YouTube API 10,000 daily quota units exceeded (resets midnight PT). Next uploads will resume after reset.'
        );
        quotaErr.reason = 'quotaExceeded';
        quotaErr.status = 403;
        throw quotaErr;
      }
    }
  };

  const tickResult = await tickQueue(db, mockPublishers);
  assert.equal(tickResult.attempted, 1);
  assert.equal(tickResult.failed, 1);

  const post = db.prepare('SELECT * FROM posts WHERE id = ?').get('post_yt_quota_1');
  assert.equal(post.status, 'scheduled');
  assert.equal(post.retries, 0);
  assert.equal(post.scheduled_at, dbOps.getAccountById(db, 'acc_yt_quota').quota_reset_at);
  assert.equal(
    post.error_message,
    'YouTube API 10,000 daily quota units exceeded (resets midnight PT). Next uploads will resume after reset.'
  );

  const account = dbOps.getAccountById(db, 'acc_yt_quota');
  assert.ok(account.quota_reset_at);
  const ptParts = getZonedDateParts(new Date(account.quota_reset_at), 'America/Los_Angeles');
  assert.equal(ptParts.hour, 0);
  assert.equal(ptParts.minute, 0);
});

function account_resetAt(db) {
  return dbOps.getAccountById(db, 'acc_yt_limit').quota_reset_at;
}
