import test from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase, dbOps } from '../../src/db.mjs';
import {
  calculateNextPostTime,
  formatCopyForPlatform,
  scheduleClipForAccounts,
  tickQueue,
  getAITimingInsights,
  getPlatformOptimalWindows,
  autoOptimizeQueue,
  getZonedDateParts,
  dateFromZonedParts
} from '../../src/scheduler.mjs';

test('scheduler formatting and schedule calculation', () => {
  const db = createDatabase(':memory:');

  dbOps.insertAccount(db, {
    id: 'acc_yt',
    platform: 'youtube',
    handle: '@YTChannel',
    credentials_encrypted: 'creds',
    daily_post_limit: 2
  });

  // Calculate next post time
  const t1 = calculateNextPostTime(db, 'acc_yt', { minIntervalMinutes: 10, minJitterMinutes: 1, maxJitterMinutes: 2 });
  assert.ok(new Date(t1).getTime() > Date.now());

  // Test copy formatting
  const ytCopy = formatCopyForPlatform('youtube', { youtube_title: 'Speed Reacts' }, { streamer: 'speed' });
  assert.equal(ytCopy.title, 'Speed Reacts #shorts');
  assert.match(ytCopy.description, /Streamer: speed/);

  const igCopy = formatCopyForPlatform('instagram', { instagram_caption: 'Wild moment on stream' }, { streamer: 'kai' });
  assert.equal(igCopy.title, 'Wild moment on stream');
  assert.match(igCopy.description, /#reels/);
});

test('scheduler queue scheduling and tick execution', async () => {
  const db = createDatabase(':memory:');

  dbOps.insertAccount(db, {
    id: 'acc_yt_01',
    platform: 'youtube',
    handle: '@ShortsMaster',
    credentials_encrypted: 'creds',
    daily_post_limit: 5
  });

  dbOps.insertClip(db, {
    id: 'clip_kai_1',
    clip_name: 'kai-clip-1',
    folder_path: '/dummy/path',
    streamer: 'kaicenat',
    copy_json: { youtube_title: 'Unbelievable Kai moment' }
  });

  const clip = dbOps.getClipByName(db, 'kai-clip-1');
  const scheduled = scheduleClipForAccounts(db, clip, { minIntervalMinutes: 0, minJitterMinutes: 0, maxJitterMinutes: 0 });

  assert.equal(scheduled.length, 1);
  assert.equal(scheduled[0].platform, 'youtube');
  assert.equal(scheduled[0].status, 'scheduled');

  // Duplicate scheduling should be ignored
  const scheduledAgain = scheduleClipForAccounts(db, clip);
  assert.equal(scheduledAgain.length, 0);

  // Set post scheduled_at to past so it's due
  db.prepare(`UPDATE posts SET scheduled_at = datetime('now', '-1 minute') WHERE id = ?`).run(scheduled[0].id);

  // Mock publisher
  let publishedPostId = null;
  const mockPublishers = {
    youtube: {
      async publish(post) {
        publishedPostId = post.id;
        return { ok: true, live_url: 'https://youtube.com/shorts/mock_published_123', media_id: 'm123' };
      }
    }
  };

  let hookFired = false;
  const results = await tickQueue(db, mockPublishers, async (post) => {
    hookFired = true;
    assert.equal(post.live_url, 'https://youtube.com/shorts/mock_published_123');
  });

  assert.equal(results.attempted, 1);
  assert.equal(results.succeeded, 1);
  assert.equal(publishedPostId, scheduled[0].id);
  assert.equal(hookFired, true);

  // Verify status in DB
  const updatedPost = db.prepare('SELECT * FROM posts WHERE id = ?').get(scheduled[0].id);
  assert.equal(updatedPost.status, 'published');
  assert.equal(updatedPost.live_url, 'https://youtube.com/shorts/mock_published_123');
});

test('scheduler streamer routing filter routes clips only to matching accounts', () => {
  const db = createDatabase(':memory:');

  dbOps.insertAccount(db, {
    id: 'acc_kai_only',
    platform: 'youtube',
    handle: '@KaiDaily',
    credentials_encrypted: 'creds',
    streamer_filter: 'kaicenat',
    daily_post_limit: 5
  });

  dbOps.insertAccount(db, {
    id: 'acc_speed_only',
    platform: 'youtube',
    handle: '@SpeedShorts',
    credentials_encrypted: 'creds',
    streamer_filter: 'ishowspeed',
    daily_post_limit: 5
  });

  dbOps.insertAccount(db, {
    id: 'acc_general',
    platform: 'youtube',
    handle: '@AllStreamers',
    credentials_encrypted: 'creds',
    streamer_filter: null, // Accepts all streamers
    daily_post_limit: 5
  });

  // Schedule Kai clip
  dbOps.insertClip(db, {
    id: 'clip_kai',
    clip_name: 'kai-clip-test',
    folder_path: '/path/kai',
    streamer: 'kaicenat',
    copy_json: { youtube_title: 'Kai GTA 6' }
  });

  const kaiClip = dbOps.getClipByName(db, 'kai-clip-test');
  const kaiScheduled = scheduleClipForAccounts(db, kaiClip);

  assert.equal(kaiScheduled.length, 2);
  const kaiAccounts = kaiScheduled.map(p => p.account_id);
  assert.ok(kaiAccounts.includes('acc_kai_only'));
  assert.ok(kaiAccounts.includes('acc_general'));
  assert.ok(!kaiAccounts.includes('acc_speed_only')); // Speed account was filtered out

  // Schedule Speed clip
  dbOps.insertClip(db, {
    id: 'clip_speed',
    clip_name: 'speed-clip-test',
    folder_path: '/path/speed',
    streamer: 'ishowspeed',
    copy_json: { youtube_title: 'Speed Crash' }
  });

  const speedClip = dbOps.getClipByName(db, 'speed-clip-test');
  const speedScheduled = scheduleClipForAccounts(db, speedClip);

  assert.equal(speedScheduled.length, 2);
  const speedAccounts = speedScheduled.map(p => p.account_id);
  assert.ok(speedAccounts.includes('acc_speed_only'));
  assert.ok(speedAccounts.includes('acc_general'));
  assert.ok(!speedAccounts.includes('acc_kai_only')); // Kai account was filtered out
});

test('scheduler enforces posting window boundaries', () => {
  const db = createDatabase(':memory:');

  dbOps.insertAccount(db, {
    id: 'acc_window_test',
    platform: 'youtube',
    handle: '@WindowTest',
    credentials_encrypted: 'creds',
    daily_post_limit: 5
  });

  // Force window 10 to 22 (10 AM to 10 PM)
  const scheduledIso = calculateNextPostTime(db, 'acc_window_test', {
    minIntervalMinutes: 1,
    minJitterMinutes: 0,
    maxJitterMinutes: 0,
    postingWindowStart: 10,
    postingWindowEnd: 22
  });

  const parts = getZonedDateParts(scheduledIso);
  const hour = parts.hour;

  assert.ok(hour >= 10 && hour <= 22, `Scheduled hour ${hour} in target timezone must be within 10..22`);
});

test('scheduler pauses automated ticks when paused option is set', async () => {
  const db = createDatabase(':memory:');

  dbOps.insertAccount(db, { id: 'acc_pause_test', platform: 'youtube', handle: '@PauseTest', credentials_encrypted: 'creds' });
  dbOps.insertClip(db, { id: 'clip_pause_test', clip_name: 'pause-test', folder_path: '/dummy', streamer: 'test_creator' });
  dbOps.schedulePost(db, {
    id: 'post_pause_test',
    account_id: 'acc_pause_test',
    clip_id: 'clip_pause_test',
    platform: 'youtube',
    scheduled_at: new Date(Date.now() - 1000).toISOString() // due now
  });

  let publishCalled = false;
  const mockPublishers = {
    youtube: {
      publish: async () => {
        publishCalled = true;
        return { ok: true, live_url: 'https://youtube.com/shorts/test' };
      }
    }
  };

  // 1. Paused execution
  const res = await tickQueue(db, mockPublishers, null, { paused: true });
  assert.equal(res.paused, true);
  assert.equal(publishCalled, false, 'tickQueue must not invoke publisher when paused');

  // 2. Normal / forced execution
  const runRes = await tickQueue(db, mockPublishers, null);
  assert.equal(runRes.succeeded, 1);
  assert.equal(publishCalled, true, 'tickQueue must invoke publisher when active');
});

test('getAITimingInsights accurately classifies prime, surge and off-peak hours', () => {
  // 1. YouTube Super Prime (19:00 ET)
  const ytPrimeDate = dateFromZonedParts({ year: 2026, month: 11, day: 22, hour: 19, minute: 30, second: 0 });
  const ytPrime = getAITimingInsights('youtube', ytPrimeDate);
  assert.equal(ytPrime.tier, 'super-prime');
  assert.equal(ytPrime.isPrime, true);
  assert.ok(ytPrime.score >= 95);

  // 2. YouTube Off-Hours (03:00 ET)
  const ytOffDate = dateFromZonedParts({ year: 2026, month: 11, day: 22, hour: 3, minute: 0, second: 0 });
  const ytOff = getAITimingInsights('youtube', ytOffDate);
  assert.equal(ytOff.tier, 'off-peak');
  assert.equal(ytOff.isOffHours, true);
  assert.ok(ytOff.score <= 40);

  // 3. Instagram Lunch Rush (12:30 ET)
  const igLunchDate = dateFromZonedParts({ year: 2026, month: 11, day: 22, hour: 12, minute: 30, second: 0 });
  const igLunch = getAITimingInsights('instagram', igLunchDate);
  assert.equal(igLunch.tier, 'prime');
  assert.equal(igLunch.isPrime, true);
  assert.ok(igLunch.score >= 88);

  // 4. Instagram Evening Prime (20:00 ET)
  const igEveningDate = dateFromZonedParts({ year: 2026, month: 11, day: 22, hour: 20, minute: 0, second: 0 });
  const igEvening = getAITimingInsights('instagram', igEveningDate);
  assert.equal(igEvening.tier, 'super-prime');
  assert.equal(igEvening.isPrime, true);
  assert.ok(igEvening.score >= 95);
});

test('calendar query and autoOptimizeQueue re-distribute queue into valid windows', () => {
  const db = createDatabase(':memory:');

  dbOps.insertAccount(db, { id: 'acc_opt_1', platform: 'youtube', handle: '@Opt1', credentials_encrypted: 'creds' });
  dbOps.insertClip(db, { id: 'clip_opt_1', clip_name: 'opt-1', folder_path: '/dummy1', streamer: 'kai' });
  dbOps.insertClip(db, { id: 'clip_opt_2', clip_name: 'opt-2', folder_path: '/dummy2', streamer: 'kai' });

  dbOps.schedulePost(db, {
    id: 'post_opt_1',
    account_id: 'acc_opt_1',
    clip_id: 'clip_opt_1',
    platform: 'youtube',
    scheduled_at: new Date('2026-11-22T02:00:00').toISOString() // off-hours
  });

  dbOps.schedulePost(db, {
    id: 'post_opt_2',
    account_id: 'acc_opt_1',
    clip_id: 'clip_opt_2',
    platform: 'youtube',
    scheduled_at: new Date('2026-11-22T02:10:00').toISOString() // too close
  });

  // Calendar query returns them
  const calPosts = dbOps.getCalendarPosts(db);
  assert.equal(calPosts.length, 2);
  assert.equal(calPosts[0].clip_name, 'opt-1');

  // Auto-optimize queue
  const res = autoOptimizeQueue(db);
  assert.equal(res.count, 2);

  const updatedPosts = dbOps.getCalendarPosts(db);
  const t1 = new Date(updatedPosts[0].scheduled_at);
  const t2 = new Date(updatedPosts[1].scheduled_at);

  // Verify posts were spaced apart
  const diffMinutes = Math.abs(t2.getTime() - t1.getTime()) / (60 * 1000);
  assert.ok(diffMinutes >= 40, `Optimized posts must be spaced at least 40 mins apart (got ${diffMinutes}m)`);
});

test('multi-day rollover schedules 11 clips across days without dropping any', () => {
  const db = createDatabase(':memory:');

  dbOps.insertAccount(db, {
    id: 'acc_multi_day',
    platform: 'youtube',
    handle: '@MultiDayTester',
    credentials_encrypted: 'creds',
    daily_post_limit: 4
  });

  for (let i = 1; i <= 11; i++) {
    dbOps.insertClip(db, {
      id: `clip_multi_${i}`,
      clip_name: `multi-clip-${i}`,
      folder_path: `/path/to/clip_${i}`,
      streamer: 'streamer_a',
      copy_json: { youtube_title: `Clip Title ${i}` }
    });
  }

  const allScheduled = [];
  for (let i = 1; i <= 11; i++) {
    const clip = dbOps.getClipByName(db, `multi-clip-${i}`);
    const scheduled = scheduleClipForAccounts(db, clip);
    allScheduled.push(...scheduled);
  }

  // Ensure NO clips were dropped
  assert.equal(allScheduled.length, 11);

  // Check distribution by day in US Eastern timezone
  const dayBuckets = {};
  for (const post of allScheduled) {
    const parts = getZonedDateParts(post.scheduled_at);
    const day = `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
    dayBuckets[day] = (dayBuckets[day] || 0) + 1;
  }

  const days = Object.keys(dayBuckets).sort();
  assert.equal(days.length, 3, '11 clips with limit of 4/day should span across exactly 3 days');
  assert.equal(dayBuckets[days[0]], 4, 'Day 1 should have exactly 4 posts scheduled');
  assert.equal(dayBuckets[days[1]], 4, 'Day 2 should have exactly 4 posts scheduled');
  assert.equal(dayBuckets[days[2]], 3, 'Day 3 should have exactly 3 posts scheduled');
});
