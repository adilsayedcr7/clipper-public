import test from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase, dbOps } from '../../src/db.mjs';
import {
  getZonedDateParts,
  dateFromZonedParts,
  getAITimingInsights,
  getPlatformOptimalWindows,
  calculateNextPostTime,
  scheduleClipForAccounts,
  autoOptimizeQueue
} from '../../src/scheduler.mjs';
import { analyzeAudiencePostingTimes } from '../../src/analytics.mjs';

test('getZonedDateParts and dateFromZonedParts roundtrip in US Eastern Time', () => {
  // 1. Standard Time (EST, November, UTC-5)
  const estTarget = { year: 2026, month: 11, day: 21, hour: 15, minute: 30, second: 0 };
  const estDate = dateFromZonedParts(estTarget, 'America/New_York');
  assert.equal(estDate.toISOString(), '2026-11-21T20:30:00.000Z');

  const estParts = getZonedDateParts(estDate, 'America/New_York');
  assert.equal(estParts.year, 2026);
  assert.equal(estParts.month, 11);
  assert.equal(estParts.day, 21);
  assert.equal(estParts.hour, 15);
  assert.equal(estParts.minute, 30);
  assert.equal(estParts.second, 0);
  assert.equal(estParts.weekday, 'Sat');

  // 2. Daylight Saving Time (EDT, July, UTC-4)
  const edtTarget = { year: 2026, month: 7, day: 15, hour: 18, minute: 0, second: 0 };
  const edtDate = dateFromZonedParts(edtTarget, 'America/New_York');
  assert.equal(edtDate.toISOString(), '2026-07-15T22:00:00.000Z');

  const edtParts = getZonedDateParts(edtDate, 'America/New_York');
  assert.equal(edtParts.year, 2026);
  assert.equal(edtParts.month, 7);
  assert.equal(edtParts.day, 15);
  assert.equal(edtParts.hour, 18);
  assert.equal(edtParts.minute, 0);
  assert.equal(edtParts.second, 0);
  assert.equal(edtParts.weekday, 'Wed');

  // 3. Midnight hour strictly 0 (hourCycle: 'h23')
  const midnightDate = new Date('2026-11-21T05:00:00.000Z'); // 00:00 EST
  const midParts = getZonedDateParts(midnightDate, 'America/New_York');
  assert.equal(midParts.hour, 0);

  // 4. US Pacific Time check (PST, UTC-8)
  const pstTarget = { year: 2026, month: 11, day: 21, hour: 12, minute: 0, second: 0 };
  const pstDate = dateFromZonedParts(pstTarget, 'America/Los_Angeles');
  assert.equal(pstDate.toISOString(), '2026-11-21T20:00:00.000Z');
  const pstParts = getZonedDateParts(pstDate, 'America/Los_Angeles');
  assert.equal(pstParts.hour, 12);
});

test('getAITimingInsights evaluates US Prime windows in US Eastern Time', () => {
  // 1. YouTube Super Prime Evening (17:00-21:00 ET, score 98)
  const ytEvening = dateFromZonedParts({ year: 2026, month: 11, day: 20, hour: 18, minute: 30, second: 0 }); // Friday
  const ytEveningInsight = getAITimingInsights('youtube', ytEvening);
  assert.equal(ytEveningInsight.tier, 'super-prime');
  assert.equal(ytEveningInsight.score, 98);
  assert.equal(ytEveningInsight.isPrime, true);
  assert.equal(ytEveningInsight.isOffHours, false);
  assert.equal(ytEveningInsight.usHour, 18);
  assert.equal(ytEveningInsight.timeZone, 'America/New_York');
  assert.equal(ytEveningInsight.usFormattedTime, '6:30 PM ET');

  // 2. YouTube Afternoon Surge (12:00-16:00 ET, score 90)
  const ytAfternoon = dateFromZonedParts({ year: 2026, month: 11, day: 20, hour: 13, minute: 15, second: 0 });
  const ytAfternoonInsight = getAITimingInsights('youtube', ytAfternoon);
  assert.equal(ytAfternoonInsight.tier, 'prime');
  assert.equal(ytAfternoonInsight.score, 90);
  assert.equal(ytAfternoonInsight.isPrime, true);
  assert.equal(ytAfternoonInsight.usHour, 13);
  assert.equal(ytAfternoonInsight.usFormattedTime, '1:15 PM ET');

  // 3. YouTube Weekend Morning Prime (10:00-13:00 ET Saturday/Sunday, score 88)
  const ytWeekendMorning = dateFromZonedParts({ year: 2026, month: 11, day: 21, hour: 11, minute: 0, second: 0 }); // Saturday
  const ytWeekendInsight = getAITimingInsights('youtube', ytWeekendMorning);
  assert.equal(ytWeekendInsight.tier, 'prime');
  assert.equal(ytWeekendInsight.score, 88);
  assert.equal(ytWeekendInsight.badge, 'Weekend Prime');
  assert.equal(ytWeekendInsight.isPrime, true);

  // 4. YouTube Off-Hours (hour < 10 or hour >= 23 ET, score 35)
  const ytOff = dateFromZonedParts({ year: 2026, month: 11, day: 21, hour: 3, minute: 0, second: 0 });
  const ytOffInsight = getAITimingInsights('youtube', ytOff);
  assert.equal(ytOffInsight.tier, 'off-peak');
  assert.equal(ytOffInsight.score, 35);
  assert.equal(ytOffInsight.isOffHours, true);
  assert.equal(ytOffInsight.isPrime, false);

  // 5. Instagram Midday Lunch (11:30-14:00 ET, score 92)
  const igLunch = dateFromZonedParts({ year: 2026, month: 11, day: 20, hour: 12, minute: 30, second: 0 });
  const igLunchInsight = getAITimingInsights('instagram', igLunch);
  assert.equal(igLunchInsight.tier, 'prime');
  assert.equal(igLunchInsight.score, 92);
  assert.equal(igLunchInsight.badge, 'Midday Lunch');
  assert.equal(igLunchInsight.isPrime, true);

  // 6. Instagram Super Prime Evening (18:00-22:00 ET, score 98)
  const igEvening = dateFromZonedParts({ year: 2026, month: 11, day: 20, hour: 19, minute: 45, second: 0 });
  const igEveningInsight = getAITimingInsights('instagram', igEvening);
  assert.equal(igEveningInsight.tier, 'super-prime');
  assert.equal(igEveningInsight.score, 98);
  assert.equal(igEveningInsight.isPrime, true);

  // 7. Instagram Weekend Social (14:00-18:00 ET Sunday, score 87)
  const igWeekend = dateFromZonedParts({ year: 2026, month: 11, day: 22, hour: 15, minute: 0, second: 0 }); // Sunday
  const igWeekendInsight = getAITimingInsights('instagram', igWeekend);
  assert.equal(igWeekendInsight.tier, 'prime');
  assert.equal(igWeekendInsight.score, 87);
  assert.equal(igWeekendInsight.badge, 'Weekend Social');
  assert.equal(igWeekendInsight.isPrime, true);
});

test('getPlatformOptimalWindows returns US Eastern optimal windows', () => {
  const ytWindows = getPlatformOptimalWindows('youtube', 'America/New_York');
  assert.equal(ytWindows.length, 3);
  assert.equal(ytWindows[0].label, 'Weekend Morning Surge');
  assert.equal(ytWindows[1].label, 'Afternoon Surge');
  assert.equal(ytWindows[2].label, 'Super Prime Evening');

  const igWindows = getPlatformOptimalWindows('instagram', 'America/New_York');
  assert.equal(igWindows.length, 3);
  assert.equal(igWindows[0].label, 'Midday Lunch Rush');
  assert.equal(igWindows[1].label, 'Weekend Social Surge');
  assert.equal(igWindows[2].label, 'Super Prime Evening');
});

test('calculateNextPostTime respects US Eastern posting window and daily limits', () => {
  const db = createDatabase(':memory:');

  dbOps.insertAccount(db, {
    id: 'acc_us_sched',
    platform: 'youtube',
    handle: '@USScheduler',
    credentials_encrypted: 'creds',
    daily_post_limit: 3
  });

  // 1. Force schedule from future off-hours (e.g. tomorrow at 03:00 EST)
  const tomorrowParts = getZonedDateParts(new Date(Date.now() + 24 * 60 * 60 * 1000), 'America/New_York');
  const nightBase = dateFromZonedParts({
    year: tomorrowParts.year,
    month: tomorrowParts.month,
    day: tomorrowParts.day,
    hour: 3,
    minute: 0,
    second: 0
  }, 'America/New_York');
  dbOps.insertClip(db, {
    id: 'clip_seed',
    clip_name: 'seed-clip',
    folder_path: '/dummy',
    streamer: 'streamer_a'
  });
  dbOps.schedulePost(db, {
    id: 'post_seed',
    account_id: 'acc_us_sched',
    clip_id: 'clip_seed',
    platform: 'youtube',
    scheduled_at: nightBase.toISOString()
  });

  const nextIso = calculateNextPostTime(db, 'acc_us_sched', {
    minIntervalMinutes: 10,
    minJitterMinutes: 0,
    maxJitterMinutes: 0,
    postingWindowStart: 10,
    postingWindowEnd: 22,
    targetTimezone: 'America/New_York',
    ignoreWindows: true
  });

  const nextParts = getZonedDateParts(nextIso, 'America/New_York');
  assert.equal(nextParts.hour, 10, 'Off-hours post must advance to 10:00 AM US Eastern');
  assert.equal(nextParts.minute, 0);

  // 2. Schedule multiple clips to verify multi-day rollover across US calendar days
  const db2 = createDatabase(':memory:');
  dbOps.insertAccount(db2, {
    id: 'acc_rollover',
    platform: 'youtube',
    handle: '@RolloverTest',
    credentials_encrypted: 'creds',
    daily_post_limit: 3
  });

  for (let i = 1; i <= 8; i++) {
    dbOps.insertClip(db2, {
      id: `clip_${i}`,
      clip_name: `clip-rollover-${i}`,
      folder_path: `/dummy/${i}`,
      streamer: 'streamer_b',
      copy_json: { youtube_title: `Title ${i}` }
    });
    const clip = dbOps.getClipByName(db2, `clip-rollover-${i}`);
    scheduleClipForAccounts(db2, clip, {
      minIntervalMinutes: 30,
      minJitterMinutes: 0,
      maxJitterMinutes: 0,
      targetTimezone: 'America/New_York'
    });
  }

  const posts = db2.prepare("SELECT * FROM posts WHERE account_id = 'acc_rollover' ORDER BY scheduled_at ASC").all();
  assert.equal(posts.length, 8);

  const dayCounts = {};
  for (const p of posts) {
    const parts = getZonedDateParts(p.scheduled_at, 'America/New_York');
    const dayKey = `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
    dayCounts[dayKey] = (dayCounts[dayKey] || 0) + 1;
    assert.ok(parts.hour >= 10 && parts.hour <= 22, `Post hour ${parts.hour} ET must stay inside posting window`);
  }

  const sortedDays = Object.keys(dayCounts).sort();
  assert.equal(sortedDays.length, 3, '8 posts with limit of 3/day should span exactly 3 US calendar days');
  assert.equal(dayCounts[sortedDays[0]], 3, 'Day 1 should have exactly 3 posts');
  assert.equal(dayCounts[sortedDays[1]], 3, 'Day 2 should have exactly 3 posts');
  assert.equal(dayCounts[sortedDays[2]], 2, 'Day 3 should have exactly 2 posts');
});

test('analyzeAudiencePostingTimes groups and computes metrics by US Eastern hour', () => {
  const db = createDatabase(':memory:');

  dbOps.insertAccount(db, {
    id: 'acc_analytics',
    platform: 'youtube',
    handle: '@AnalyticsTest',
    credentials_encrypted: 'creds'
  });

  // Post 1: Published at 20:00 UTC = 15:00 EST (Hour 15 in US Eastern)
  dbOps.insertClip(db, { id: 'c1', clip_name: 'clip-1', folder_path: '/p1', streamer: 'streamer1' });
  dbOps.schedulePost(db, {
    id: 'p1',
    account_id: 'acc_analytics',
    clip_id: 'c1',
    platform: 'youtube',
    scheduled_at: '2026-11-20T20:00:00.000Z',
    status: 'published'
  });
  dbOps.recordAnalytics(db, {
    id: 'stat1',
    post_id: 'p1',
    clip_id: 'c1',
    views: 1200,
    likes: 120,
    comments: 20,
    shares: 10,
    checked_at: '2026-11-20T21:00:00.000Z'
  });

  // Post 2: Published at 20:30 UTC = 15:30 EST (Hour 15 in US Eastern)
  dbOps.insertClip(db, { id: 'c2', clip_name: 'clip-2', folder_path: '/p2', streamer: 'streamer1' });
  dbOps.schedulePost(db, {
    id: 'p2',
    account_id: 'acc_analytics',
    clip_id: 'c2',
    platform: 'youtube',
    scheduled_at: '2026-11-20T20:30:00.000Z',
    status: 'published'
  });
  dbOps.recordAnalytics(db, {
    id: 'stat2',
    post_id: 'p2',
    clip_id: 'c2',
    views: 800,
    likes: 80,
    comments: 10,
    shares: 5,
    checked_at: '2026-11-20T21:30:00.000Z'
  });

  // Post 3: Published at 23:00 UTC = 18:00 EST (Hour 18 in US Eastern)
  dbOps.insertClip(db, { id: 'c3', clip_name: 'clip-3', folder_path: '/p3', streamer: 'streamer2' });
  dbOps.schedulePost(db, {
    id: 'p3',
    account_id: 'acc_analytics',
    clip_id: 'c3',
    platform: 'youtube',
    scheduled_at: '2026-11-20T23:00:00.000Z',
    status: 'published'
  });
  dbOps.recordAnalytics(db, {
    id: 'stat3',
    post_id: 'p3',
    clip_id: 'c3',
    views: 3000,
    likes: 350,
    comments: 50,
    shares: 40,
    checked_at: '2026-11-21T00:00:00.000Z'
  });

  const result = analyzeAudiencePostingTimes(db, 'America/New_York');

  assert.equal(result.targetTimezone, 'America/New_York');
  assert.equal(result.hasEmpiricalData, true);
  assert.equal(result.totalTrackedPosts, 3);

  // Hour 15 ET stats: 2 posts, avg views = (1200 + 800) / 2 = 1000
  const hour15 = result.hourlyStats[15];
  assert.equal(hour15.sampleCount, 2);
  assert.equal(hour15.avgViews, 1000);
  assert.equal(hour15.avgLikes, 100);

  // Hour 18 ET stats: 1 post, views = 3000
  const hour18 = result.hourlyStats[18];
  assert.equal(hour18.sampleCount, 1);
  assert.equal(hour18.avgViews, 3000);
  assert.equal(hour18.avgLikes, 350);

  // Best empirical hours: Hour 18 leads, followed by Hour 15
  assert.equal(result.bestEmpiricalHours.length, 2);
  assert.equal(result.bestEmpiricalHours[0].hour, 18);
  assert.equal(result.bestEmpiricalHours[0].avgViews, 3000);
  assert.equal(result.bestEmpiricalHours[1].hour, 15);
  assert.equal(result.bestEmpiricalHours[1].avgViews, 1000);

  // Recommendations contains peak empirical hour
  assert.ok(result.recommendations.length > 0);
  assert.ok(result.recommendations[0].includes('6:00 PM ET'));
  assert.ok(result.recommendations[0].includes('3,000 avg views'));

  // Empty DB test
  const emptyDb = createDatabase(':memory:');
  const emptyResult = analyzeAudiencePostingTimes(emptyDb, 'America/New_York');
  assert.equal(emptyResult.hasEmpiricalData, false);
  assert.equal(emptyResult.totalTrackedPosts, 0);
  assert.equal(emptyResult.bestEmpiricalHours.length, 0);
  assert.ok(emptyResult.recommendations[0].includes('defaults to US Eastern Prime Windows'));
});
