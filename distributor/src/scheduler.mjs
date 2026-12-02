import crypto from 'node:crypto';
import { cfg } from './config.mjs';
import { dbOps } from './db.mjs';

/**
 * Generates an integer jitter between min and max (inclusive).
 */
export function randomJitter(minMinutes = 3, maxMinutes = 7) {
  const minMs = minMinutes * 60 * 1000;
  const maxMs = maxMinutes * 60 * 1000;
  return Math.floor(Math.random() * (maxMs - minMs + 1)) + minMs;
}

/**
 * Returns date parts in the given target timezone using Intl.DateTimeFormat with hourCycle: 'h23'.
 * hour is strictly 0-23.
 */
export function getZonedDateParts(date = new Date(), timeZone = cfg.targetTimezone || 'America/New_York') {
  const d = typeof date === 'string' || typeof date === 'number' ? new Date(date) : (date instanceof Date ? date : new Date());
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
    weekday: 'short',
    hourCycle: 'h23'
  });
  const parts = formatter.formatToParts(d);
  const p = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      p[part.type] = part.value;
    }
  }
  return {
    year: Number(p.year),
    month: Number(p.month),
    day: Number(p.day),
    hour: Number(p.hour) % 24,
    minute: Number(p.minute),
    second: Number(p.second),
    weekday: p.weekday
  };
}

/**
 * Converts { year, month, day, hour, minute, second } in timeZone back to an exact UTC Date.
 */
export function dateFromZonedParts(parts = {}, timeZone = cfg.targetTimezone || 'America/New_York') {
  const { year, month, day, hour = 0, minute = 0, second = 0 } = parts;
  let utcMs = Date.UTC(year, month - 1, day, hour, minute, second);
  for (let i = 0; i < 3; i++) {
    const zoned = getZonedDateParts(new Date(utcMs), timeZone);
    const zonedMs = Date.UTC(zoned.year, zoned.month - 1, zoned.day, zoned.hour, zoned.minute, zoned.second);
    const targetMs = Date.UTC(year, month - 1, day, hour, minute, second);
    const diff = targetMs - zonedMs;
    if (diff === 0) break;
    utcMs += diff;
  }
  return new Date(utcMs);
}

/**
 * Calculates the exact next midnight in US Pacific Time (when YouTube API quota resets).
 */
export function getNextPacificMidnight(now = new Date()) {
  const parts = getZonedDateParts(now, 'America/Los_Angeles');
  const nextDay = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + 1, 12, 0, 0));
  const nextParts = getZonedDateParts(nextDay, 'America/Los_Angeles');
  const midnightParts = {
    year: nextParts.year,
    month: nextParts.month,
    day: nextParts.day,
    hour: 0,
    minute: 0,
    second: 0
  };
  return dateFromZonedParts(midnightParts, 'America/Los_Angeles');
}

/**
 * AI Timing Intelligence: Returns engagement score, tier, and rationale for a given slot.
 * Evaluates US Prime windows in targetTimezone (defaulting to America/New_York).
 */
export function getAITimingInsights(platform = 'youtube', scheduledAt = new Date(), options = {}) {
  const timeZone = options.timeZone || options.targetTimezone || cfg.targetTimezone || 'America/New_York';
  const parts = getZonedDateParts(scheduledAt, timeZone);
  const hour = parts.hour;
  const minute = parts.minute;
  const weekday = parts.weekday;
  const isWeekend = (weekday === 'Sun' || weekday === 'Sat');
  const plat = (platform || 'youtube').toLowerCase();

  const windowStart = options.postingWindowStart ?? cfg.postingWindowStart ?? 10;
  const windowEnd = options.postingWindowEnd ?? 23; // Off-hours: hour < 10 or hour >= 23 in US Eastern

  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  const ampm = hour >= 12 ? 'PM' : 'AM';
  const minPad = String(minute).padStart(2, '0');
  const tzAbbr = timeZone === 'America/New_York' ? 'ET' : timeZone;
  const usFormattedTime = `${h12}:${minPad} ${ampm} ${tzAbbr}`;

  const isOffHours = (hour < windowStart || hour >= windowEnd);

  if (isOffHours) {
    return {
      score: 35,
      tier: 'off-peak',
      badge: 'Off-Peak',
      label: 'Off-Hours',
      rationale: 'US Overnight Quiet Window: Social feeds experience low traffic; algorithmic velocity is sluggish.',
      isPrime: false,
      isOffHours: true,
      hour,
      usHour: hour,
      timeZone,
      usFormattedTime
    };
  }

  if (plat === 'youtube') {
    if (hour >= 17 && hour < 21) {
      return {
        score: 98,
        tier: 'super-prime',
        badge: 'Evening Peak',
        label: 'Super Prime Evening',
        rationale: 'YouTube Shorts Super Prime Evening (17:00–21:00 ET): Peak mobile viewer session density & rapid initial view velocity.',
        isPrime: true,
        isOffHours: false,
        hour,
        usHour: hour,
        timeZone,
        usFormattedTime
      };
    }
    if (hour >= 12 && hour < 16) {
      return {
        score: 90,
        tier: 'prime',
        badge: 'Afternoon Surge',
        label: 'Afternoon Surge',
        rationale: 'YouTube Shorts Afternoon Surge (12:00–16:00 ET): Strong student, lunch & commute browsing peak.',
        isPrime: true,
        isOffHours: false,
        hour,
        usHour: hour,
        timeZone,
        usFormattedTime
      };
    }
    if (isWeekend && hour >= 10 && hour < 13) {
      return {
        score: 88,
        tier: 'prime',
        badge: 'Weekend Prime',
        label: 'Weekend Prime',
        rationale: 'Weekend Morning Surge (10:00–13:00 ET): Elevated leisure consumption and gaming interest.',
        isPrime: true,
        isOffHours: false,
        hour,
        usHour: hour,
        timeZone,
        usFormattedTime
      };
    }
    return {
      score: 76,
      tier: 'active',
      badge: 'Active Window',
      label: 'Active Hours',
      rationale: 'Standard US daylight window (10:00–23:00 ET): Stable audience reach and healthy delivery velocity.',
      isPrime: false,
      isOffHours: false,
      hour,
      usHour: hour,
      timeZone,
      usFormattedTime
    };
  }

  if (plat === 'instagram') {
    if (hour >= 18 && hour < 22) {
      return {
        score: 98,
        tier: 'super-prime',
        badge: 'Evening Peak',
        label: 'Super Prime Evening',
        rationale: 'Instagram Reels Super Prime Evening (18:00–22:00 ET): Peak daily reels consumption and highest share/save velocity.',
        isPrime: true,
        isOffHours: false,
        hour,
        usHour: hour,
        timeZone,
        usFormattedTime
      };
    }
    if ((hour === 11 && minute >= 30) || (hour >= 12 && hour < 14)) {
      return {
        score: 92,
        tier: 'prime',
        badge: 'Midday Lunch',
        label: 'Midday Lunch',
        rationale: 'Midday Lunch Break (11:30–14:00 ET): High-frequency feed refresh spike.',
        isPrime: true,
        isOffHours: false,
        hour,
        usHour: hour,
        timeZone,
        usFormattedTime
      };
    }
    if (isWeekend && hour >= 14 && hour < 18) {
      return {
        score: 87,
        tier: 'prime',
        badge: 'Weekend Social',
        label: 'Weekend Social',
        rationale: 'Weekend Afternoon (14:00–18:00 ET): Extended leisure browse & explore feed sessions.',
        isPrime: true,
        isOffHours: false,
        hour,
        usHour: hour,
        timeZone,
        usFormattedTime
      };
    }
    return {
      score: 75,
      tier: 'active',
      badge: 'Active Window',
      label: 'Active Hours',
      rationale: 'Standard US daylight window (10:00–23:00 ET): Steady algorithmic distribution.',
      isPrime: false,
      isOffHours: false,
      hour,
      usHour: hour,
      timeZone,
      usFormattedTime
    };
  }

  return {
    score: 75,
    tier: 'active',
    badge: 'Active Window',
    label: 'Standard',
    rationale: 'Standard posting window.',
    isPrime: false,
    isOffHours: false,
    hour,
    usHour: hour,
    timeZone,
    usFormattedTime
  };
}

/**
 * Returns platform-specific recommended peak hourly windows in targetTimezone.
 */
export const MIN_POSTS_TO_LEARN = 20;

/**
 * Learns the best posting hours from our own analytics (latest views per published post).
 * Returns up to 2 windows, or null when there is not enough data.
 */
export function learnPostingWindows(db, platform, timeZone = cfg.targetTimezone || 'America/New_York') {
  const rows = db.prepare(`
    SELECT p.published_at AS published_at, a.views AS views
    FROM posts p
    JOIN analytics a ON a.rowid = (
      SELECT a2.rowid FROM analytics a2 WHERE a2.post_id = p.id
      ORDER BY a2.checked_at DESC, a2.rowid DESC LIMIT 1
    )
    WHERE p.platform = ? AND p.status = 'published' AND p.published_at IS NOT NULL
  `).all((platform || 'youtube').toLowerCase());
  if (rows.length < MIN_POSTS_TO_LEARN) return null;

  const buckets = new Map();
  for (const r of rows) {
    if (Number.isNaN(new Date(r.published_at).getTime())) continue;
    const hour = getZonedDateParts(r.published_at, timeZone).hour;
    const b = buckets.get(hour) || { hour, total: 0, n: 0 };
    b.total += Number(r.views) || 0;
    b.n++;
    buckets.set(hour, b);
  }
  const hours = [...buckets.values()]
    // Owner rule: post for American viewers, so learn only inside the US posting day.
    .filter(b => b.n >= 3 && b.hour >= (cfg.postingWindowStart ?? 10) && b.hour < (cfg.postingWindowEnd ?? 22))
    .map(b => ({ hour: b.hour, score: b.total / b.n, sample: b.n }))
    .sort((a, b) => b.score - a.score || a.hour - b.hour);
  if (hours.length < 3) return null;

  const mk = h => ({
    startHour: h.hour,
    endHour: Math.min(h.hour + 2, cfg.postingWindowEnd ?? 22),
    weekendOnly: false,
    label: 'Learned from analytics',
    tier: 'learned',
    score: h.score,
    timeZone,
    sample: h.sample
  });
  const first = mk(hours[0]);
  const windows = [first];
  const second = hours.slice(1).map(mk).find(w => w.startHour >= first.endHour || w.endHour <= first.startHour);
  if (second) windows.push(second);
  return windows;
}

export function getPlatformOptimalWindows(platform = 'youtube', timeZone = cfg.targetTimezone || 'America/New_York', db = null) {
  const plat = (platform || 'youtube').toLowerCase();
  if (db) {
    const learned = learnPostingWindows(db, plat, timeZone);
    if (learned) return learned;
  }
  if (plat === 'youtube') {
    return [
      { startHour: 10, endHour: 13, weekendOnly: true, label: 'Weekend Morning Surge', tier: 'prime', score: 88, timeZone },
      { startHour: 12, endHour: 16, weekendOnly: false, label: 'Afternoon Surge', tier: 'prime', score: 90, timeZone },
      { startHour: 17, endHour: 21, weekendOnly: false, label: 'Super Prime Evening', tier: 'super-prime', score: 98, timeZone }
    ];
  }
  if (plat === 'instagram') {
    return [
      { startHour: 11, endHour: 14, weekendOnly: false, label: 'Midday Lunch Rush', tier: 'prime', score: 92, timeZone },
      { startHour: 14, endHour: 18, weekendOnly: true, label: 'Weekend Social Surge', tier: 'prime', score: 87, timeZone },
      { startHour: 18, endHour: 22, weekendOnly: false, label: 'Super Prime Evening', tier: 'super-prime', score: 98, timeZone }
    ];
  }
  return [
    { startHour: 12, endHour: 15, weekendOnly: false, label: 'Midday Peak', tier: 'prime', score: 85, timeZone },
    { startHour: 17, endHour: 21, weekendOnly: false, label: 'Evening Peak', tier: 'super-prime', score: 95, timeZone }
  ];
}

/**
 * Auto-optimizes pending scheduled posts into high-engagement prime windows in targetTimezone.
 */
export function autoOptimizeQueue(db, options = {}) {
  const scheduledPosts = db.prepare(`
    SELECT p.*, a.platform, a.handle
    FROM posts p
    JOIN accounts a ON p.account_id = a.id
    WHERE p.status = 'scheduled'
    ORDER BY p.scheduled_at ASC
  `).all();

  if (!scheduledPosts.length) {
    return { count: 0, message: 'No scheduled posts to optimize' };
  }

  const accountQueues = {};
  for (const post of scheduledPosts) {
    if (!accountQueues[post.account_id]) {
      accountQueues[post.account_id] = [];
    }
    accountQueues[post.account_id].push(post);
  }

  let totalOptimized = 0;
  const now = new Date();
  const targetTimezone = options.targetTimezone || options.timeZone || cfg.targetTimezone || 'America/New_York';
  const windowStart = options.postingWindowStart ?? cfg.postingWindowStart ?? 10;
  const windowEnd = options.postingWindowEnd ?? cfg.postingWindowEnd ?? 22;
  const minIntervalMs = (options.minIntervalMinutes ?? cfg.minIntervalMinutes ?? 45) * 60 * 1000;

  for (const [accountId, posts] of Object.entries(accountQueues)) {
    const platform = posts[0].platform;
    const nowParts = getZonedDateParts(now, targetTimezone);

    let baseTime = now.getTime() + 5 * 60 * 1000;
    if (nowParts.hour >= windowEnd - 1) {
      const nextDay = new Date(Date.UTC(nowParts.year, nowParts.month - 1, nowParts.day + 1, 12, 0, 0));
      const nextMorning = dateFromZonedParts({
        year: nextDay.getUTCFullYear(),
        month: nextDay.getUTCMonth() + 1,
        day: nextDay.getUTCDate(),
        hour: windowStart,
        minute: 0,
        second: 0
      }, targetTimezone);
      baseTime = Math.max(baseTime, nextMorning.getTime());
    } else if (nowParts.hour < windowStart) {
      const todayMorning = dateFromZonedParts({
        year: nowParts.year,
        month: nowParts.month,
        day: nowParts.day,
        hour: windowStart,
        minute: 0,
        second: 0
      }, targetTimezone);
      baseTime = Math.max(baseTime, todayMorning.getTime());
    }

    let lastScheduledTime = baseTime;

    for (const post of posts) {
      let candidate = new Date(lastScheduledTime + minIntervalMs);
      let candParts = getZonedDateParts(candidate, targetTimezone);

      if (candParts.hour >= windowEnd) {
        const nextDay = new Date(Date.UTC(candParts.year, candParts.month - 1, candParts.day + 1, 12, 0, 0));
        candidate = dateFromZonedParts({
          year: nextDay.getUTCFullYear(),
          month: nextDay.getUTCMonth() + 1,
          day: nextDay.getUTCDate(),
          hour: windowStart,
          minute: 0,
          second: 0
        }, targetTimezone);
      } else if (candParts.hour < windowStart) {
        candidate = dateFromZonedParts({
          year: candParts.year,
          month: candParts.month,
          day: candParts.day,
          hour: windowStart,
          minute: 0,
          second: 0
        }, targetTimezone);
      }

      const jitterMs = (Math.floor(Math.random() * 4) + 2) * 60 * 1000;
      candidate = new Date(candidate.getTime() + jitterMs);

      const newScheduledAt = candidate.toISOString();
      dbOps.updatePostStatus(db, post.id, { scheduled_at: newScheduledAt });
      lastScheduledTime = candidate.getTime();
      totalOptimized++;
    }
  }

  return { count: totalOptimized, message: `Successfully optimized ${totalOptimized} scheduled posts into peak engagement windows` };
}

/**
 * Reschedules a batch of clips forward, either via US Prime distribution, a 24h delay (for quota reset), or custom time.
 */
export function rescheduleBatchClips(db, clipIds, options = {}) {
  const ids = (Array.isArray(clipIds) ? clipIds : [clipIds]).filter(Boolean);
  if (!ids.length) return { ok: true, count: 0, scheduled_posts: 0 };

  const mode = options.mode || 'prime'; // 'prime' | 'delay_24h' | 'custom'
  let updatedPostsCount = 0;
  const now = Date.now();

  if (mode === 'delay_24h') {
    const delayMs = 24 * 60 * 60 * 1000;
    const placeholders = ids.map(() => '?').join(',');
    const posts = db.prepare(`
      SELECT id, scheduled_at FROM posts
      WHERE clip_id IN (${placeholders}) AND status IN ('scheduled','failed','paused','staged') ${NOT_MAYBE_SQL}
    `).all(...ids, ...NOT_MAYBE_ARGS);

    for (const p of posts) {
      const orig = p.scheduled_at ? new Date(p.scheduled_at).getTime() : now;
      const base = orig > now ? orig : now;
      const newTime = new Date(base + delayMs).toISOString();
      dbOps.updatePostStatus(db, p.id, {
        scheduled_at: newTime,
        status: 'scheduled',
        error_message: null
      });
      updatedPostsCount++;
    }
  } else if (mode === 'custom' && options.startTime) {
    const startMs = new Date(options.startTime).getTime();
    const intervalMs = (options.intervalMinutes || 120) * 60 * 1000;
    let clipIndex = 0;

    for (const clipId of ids) {
      const clipPosts = db.prepare(`
        SELECT id FROM posts
        WHERE clip_id = ? AND status IN ('scheduled','failed','paused','staged') ${NOT_MAYBE_SQL}
      `).all(clipId, ...NOT_MAYBE_ARGS);

      const clipTime = new Date(startMs + clipIndex * intervalMs).toISOString();
      for (const p of clipPosts) {
        dbOps.updatePostStatus(db, p.id, {
          scheduled_at: clipTime,
          status: 'scheduled',
          error_message: null
        });
        updatedPostsCount++;
      }
      clipIndex++;
    }
  } else {
    // mode === 'prime': auto-distribute across high-engagement US prime windows
    const targetTz = options.timezone || cfg.targetTimezone || 'America/New_York';
    let clipIndex = 0;

    for (const clipId of ids) {
      const clipPosts = db.prepare(`
        SELECT id, account_id FROM posts
        WHERE clip_id = ? AND status IN ('scheduled','failed','paused','staged') ${NOT_MAYBE_SQL}
      `).all(clipId, ...NOT_MAYBE_ARGS);

      for (const p of clipPosts) {
        const nextTime = calculateNextPostTime(db, p.account_id, {
          targetTimezone: targetTz,
          minIntervalMinutes: 60,
          minJitterMinutes: 2,
          maxJitterMinutes: 5,
          offsetMinutes: clipIndex * 90
        });
        dbOps.updatePostStatus(db, p.id, {
          scheduled_at: nextTime,
          status: 'scheduled',
          error_message: null
        });
        updatedPostsCount++;
      }
      clipIndex++;
    }
  }

  return {
    ok: true,
    clips_count: ids.length,
    scheduled_posts: updatedPostsCount
  };
}

/**
 * Calculates the next available scheduled time for an account in targetTimezone.
 */
export function calculateNextPostTime(db, accountId, options = {}) {
  const targetTimezone = options.targetTimezone || options.timeZone || cfg.targetTimezone || 'America/New_York';
  const minIntervalMs = (options.minIntervalMinutes ?? cfg.minIntervalMinutes ?? 45) * 60 * 1000;
  const jitterMs = (options.minJitterMinutes === 0 && options.maxJitterMinutes === 0)
    ? 0
    : randomJitter(
        options.minJitterMinutes ?? 3,
        options.maxJitterMinutes ?? 7
      );

  // Find the latest scheduled post for this account
  const latestPost = db.prepare(`
    SELECT scheduled_at FROM posts 
    WHERE account_id = ? AND status IN ('scheduled', 'uploading')
    ORDER BY scheduled_at DESC LIMIT 1
  `).get(accountId);

  const now = Date.now();
  let baseTime = now;

  if (latestPost && latestPost.scheduled_at) {
    const latestTime = new Date(latestPost.scheduled_at).getTime();
    if (latestTime > now) {
      baseTime = latestTime;
    }
  }

  let scheduledDate = new Date(baseTime + minIntervalMs + jitterMs);

  // Apply posting window in targetTimezone (e.g. 10:00 to 22:00 / 23:00 US Eastern)
  const windowStart = options.postingWindowStart ?? cfg.postingWindowStart ?? 10;
  const windowEnd = options.postingWindowEnd ?? cfg.postingWindowEnd ?? 22;

  if (windowStart < windowEnd) {
    let parts = getZonedDateParts(scheduledDate, targetTimezone);
    if (parts.hour >= windowEnd) {
      // Past window end: advance to next morning at windowStart + jitter in targetTimezone
      const nextDay = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + 1, 12, 0, 0));
      const nextMorningParts = {
        year: nextDay.getUTCFullYear(),
        month: nextDay.getUTCMonth() + 1,
        day: nextDay.getUTCDate(),
        hour: windowStart,
        minute: 0,
        second: 0
      };
      scheduledDate = dateFromZonedParts(nextMorningParts, targetTimezone);
      if (jitterMs > 0) {
        scheduledDate = new Date(scheduledDate.getTime() + jitterMs);
      }
    } else if (parts.hour < windowStart) {
      // Before window start: push to today at windowStart + jitter in targetTimezone
      const todayParts = {
        year: parts.year,
        month: parts.month,
        day: parts.day,
        hour: windowStart,
        minute: 0,
        second: 0
      };
      scheduledDate = dateFromZonedParts(todayParts, targetTimezone);
      if (jitterMs > 0) {
        scheduledDate = new Date(scheduledDate.getTime() + jitterMs);
      }
    }
  }

  // Multi-day rollover: check daily post limit in targetTimezone and advance if quota reached
  if (!options.ignoreLimits) {
    const account = dbOps.getAccountById(db, accountId);
    const limit = options.limit || account?.daily_post_limit || cfg.maxDailyPostsPerAccount || 4;

    const accountPosts = db.prepare(`
      SELECT scheduled_at FROM posts 
      WHERE account_id = ? AND status != 'failed' AND scheduled_at IS NOT NULL
    `).all(accountId);

    while (true) {
      const parts = getZonedDateParts(scheduledDate, targetTimezone);
      const dayStr = `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;

      let count = 0;
      for (const p of accountPosts) {
        const pParts = getZonedDateParts(p.scheduled_at, targetTimezone);
        const pDay = `${pParts.year}-${String(pParts.month).padStart(2, '0')}-${String(pParts.day).padStart(2, '0')}`;
        if (pDay === dayStr) {
          count++;
        }
      }

      if (count < limit) {
        break;
      }

      const nextJitterMs = (options.minJitterMinutes === 0 && options.maxJitterMinutes === 0)
        ? 0
        : randomJitter(
            options.minJitterMinutes ?? 3,
            options.maxJitterMinutes ?? 7
          );

      const nextDay = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + 1, 12, 0, 0));
      const nextMorningParts = {
        year: nextDay.getUTCFullYear(),
        month: nextDay.getUTCMonth() + 1,
        day: nextDay.getUTCDate(),
        hour: windowStart,
        minute: 0,
        second: 0
      };
      scheduledDate = dateFromZonedParts(nextMorningParts, targetTimezone);
      if (nextJitterMs > 0) {
        scheduledDate = new Date(scheduledDate.getTime() + nextJitterMs);
      }
    }
  }

  if (!options.ignoreWindows) {
    const platform = dbOps.getAccountById(db, accountId)?.platform || 'youtube';
    const windows = getPlatformOptimalWindows(platform, targetTimezone, db);
    const snapped = snapToWindows(scheduledDate, windows, targetTimezone, jitterMs);
    if (snapped.getTime() !== scheduledDate.getTime()) {
      scheduledDate = snapped;
      if (!options.ignoreLimits) {
        const account = dbOps.getAccountById(db, accountId);
        const limit = options.limit || account?.daily_post_limit || cfg.maxDailyPostsPerAccount || 4;
        const days = db.prepare(`
          SELECT scheduled_at FROM posts
          WHERE account_id = ? AND status != 'failed' AND scheduled_at IS NOT NULL
        `).all(accountId).map(p => zonedDayKey(p.scheduled_at, targetTimezone));
        for (let i = 0; i < 14; i++) {
          const key = zonedDayKey(scheduledDate, targetTimezone);
          if (days.filter(d => d === key).length < limit) break;
          scheduledDate = snapToWindows(
            dateFromZonedParts({ ...getZonedDateParts(scheduledDate, targetTimezone), hour: 23, minute: 59, second: 59 }, targetTimezone),
            windows, targetTimezone, jitterMs
          );
        }
      }
    }
  }

  return scheduledDate.toISOString();
}

function zonedDayKey(date, timeZone) {
  const p = getZonedDateParts(date, timeZone);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/**
 * Moves a date forward to the start (plus jitter) of the next window when it is outside all of them.
 * A date inside a window is returned unchanged. Never moves earlier.
 */
function snapToWindows(date, windows, timeZone, jitterMs = 0) {
  if (!windows || !windows.length) return date;
  const sorted = [...windows].sort((a, b) => a.startHour - b.startHour);
  const isWeekend = wd => wd === 'Sat' || wd === 'Sun';
  const parts = getZonedDateParts(date, timeZone);
  const mins = parts.hour * 60 + parts.minute;
  const todays = sorted.filter(w => !w.weekendOnly || isWeekend(parts.weekday));
  if (todays.some(w => mins >= w.startHour * 60 && mins < w.endHour * 60)) return date;

  const at = (ymd, hour) => new Date(dateFromZonedParts({ ...ymd, hour, minute: 0, second: 0 }, timeZone).getTime() + jitterMs);
  const later = todays.find(w => w.startHour * 60 > mins);
  if (later) return at(parts, later.startHour);

  for (let i = 1; i <= 8; i++) {
    const d = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + i, 12, 0, 0));
    const ymd = { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
    const wd = getZonedDateParts(dateFromZonedParts({ ...ymd, hour: 12 }, timeZone), timeZone).weekday;
    const w = sorted.find(x => !x.weekendOnly || isWeekend(wd));
    if (w) return at(ymd, w.startHour);
  }
  return date;
}

/**
 * Formats platform-specific title, description, and tags from clip copy.
 */
export function formatCopyForPlatform(platform, copy, clip) {
  copy = copy || {};
  if (platform === 'youtube') {
    const rawTitle = copy.youtube_title || clip.topic || clip.clip_name;
    const title = rawTitle.includes('#shorts') ? rawTitle : `${rawTitle.slice(0, 90)} #shorts`;
    const description = [
      copy.youtube_description || '',
      '',
      copy.hashtags || '#shorts #gaming #clips',
      `Streamer: ${clip.streamer}`
    ].filter(Boolean).join('\n');

    return {
      title,
      description,
      hashtags: copy.hashtags || ''
    };
  }

  if (platform === 'instagram') {
    const caption = [
      copy.instagram_caption || copy.tiktok_caption || clip.topic || '',
      '',
      copy.hashtags || '#reels #gaming'
    ].filter(Boolean).join('\n');

    return {
      title: (copy.instagram_caption || clip.topic || 'New Reel').slice(0, 80),
      description: caption,
      hashtags: copy.hashtags || ''
    };
  }

  return {
    title: clip.topic || clip.clip_name,
    description: copy.hashtags || '',
    hashtags: copy.hashtags || ''
  };
}

/**
 * Automatically schedules a clip across all eligible active accounts.
 */
export function scheduleClipForAccounts(db, clip, options = {}) {
  const accounts = dbOps.getAccounts(db);
  const scheduledPosts = [];

  // Per-campaign accounts: a clip of a campaign that names accounts goes only to those accounts; any other clip
  // never goes to an account an active campaign has claimed as dedicated. No named accounts = today's behaviour.
  const matched = dbOps.getCampaignsForClip(db, clip);
  const named = matched.map(c => dbOps.campaignAccountIds(c)).filter(Boolean);
  const allowedIds = named.length ? new Set(named.flat()) : null;
  const claimed = new Set();
  for (const c of db.prepare("SELECT * FROM campaigns WHERE is_active = 1 AND dedicated = 1 AND account_ids IS NOT NULL").all()) {
    for (const id of dbOps.campaignAccountIds(c) || []) claimed.add(id);
  }

  for (const account of accounts) {
    if (allowedIds ? !allowedIds.has(account.id) : claimed.has(account.id)) continue;

    // Check streamer filter if configured on the account
    if (account.streamer_filter && clip.streamer) {
      const allowed = account.streamer_filter
        .split(',')
        .map(s => s.trim().toLowerCase())
        .filter(Boolean);
      if (allowed.length > 0 && !allowed.includes(clip.streamer.toLowerCase())) {
        continue; // Account does not accept clips from this streamer
      }
    }

    // Check if account has already scheduled this clip
    const existing = db.prepare(`
      SELECT id FROM posts WHERE clip_id = ? AND account_id = ?
    `).get(clip.id, account.id);

    if (existing) continue;

    const scheduledAt = calculateNextPostTime(db, account.id, options);
    const copyObj = typeof clip.copy_json === 'string' ? JSON.parse(clip.copy_json) : clip.copy_json;
    const formatted = formatCopyForPlatform(account.platform, copyObj, clip);

    const postRecord = {
      id: `post_${crypto.randomUUID().slice(0, 10)}`,
      clip_id: clip.id,
      account_id: account.id,
      platform: account.platform,
      status: 'scheduled',
      title: formatted.title,
      description: formatted.description,
      hashtags: formatted.hashtags,
      scheduled_at: scheduledAt,
      retries: 0
    };

    dbOps.schedulePost(db, postRecord);
    scheduledPosts.push(postRecord);
  }

  return scheduledPosts;
}

export const PUBLISH_TIMEOUT_MS = 20 * 60 * 1000;
export const MAYBE_PUBLISHED_PREFIX = 'May have been published: check the platform before retrying. ';
export const NON_RESCHEDULABLE_STATUSES = ['published', 'uploading', 'deleted'];

/**
 * Picks the posts a manual reschedule may move. Never published, uploading or deleted posts.
 */
export const INTERRUPTED_PREFIX = 'Interrupted during upload';

export function isMaybePublished(post) {
  const m = post?.error_message || '';
  return post?.status === 'failed' && (m.startsWith(MAYBE_PUBLISHED_PREFIX) || m.startsWith(INTERRUPTED_PREFIX));
}

const LIVE_URL_HOSTS = {
  youtube: ['youtube.com', 'www.youtube.com', 'youtu.be'],
  instagram: ['instagram.com', 'www.instagram.com'],
  tiktok: ['tiktok.com', 'www.tiktok.com']
};

/**
 * Owner's answer for a post that may already be live. Never submits bounties or cleans up files.
 * Throws an Error with .code 'INVALID' (route: 400), 'NOT_FOUND' (404) or 'NOT_MAYBE_PUBLISHED' (409).
 */
export function resolveMaybePublished(db, postId, outcome, liveUrl) {
  const fail = (code, msg) => Object.assign(new Error(msg), { code });
  if (!postId || typeof postId !== 'string') throw fail('INVALID', 'Missing postId');
  if (outcome !== 'live' && outcome !== 'not_posted') throw fail('INVALID', 'outcome must be live or not_posted');
  const post = db.prepare('SELECT * FROM posts WHERE id = ?').get(postId);
  if (!post) throw fail('NOT_FOUND', 'Post not found');
  if (!isMaybePublished(post)) throw fail('NOT_MAYBE_PUBLISHED', 'This post does not need a platform check');
  const nowIso = new Date().toISOString();
  if (outcome === 'live') {
    let u;
    try { u = new URL(String(liveUrl || '').trim()); } catch { throw fail('INVALID', 'Enter the full link to the live post'); }
    const hosts = Object.hasOwn(LIVE_URL_HOSTS, post.platform) ? LIVE_URL_HOSTS[post.platform] : null;
    // No user:pass@ in a stored link, and only the platform's own hosts.
    if (u.protocol !== 'https:' || u.username || u.password || !hosts || !hosts.includes(u.hostname.toLowerCase())) {
      throw fail('INVALID', "The link must be an https link on the post's own platform");
    }
    db.prepare(`UPDATE posts SET status = 'published', live_url = ?, published_at = ?, error_message = NULL, updated_at = ? WHERE id = ?`).run(u.href, nowIso, nowIso, postId);
    return { status: 'published', live_url: u.href };
  }
  db.prepare(`UPDATE posts SET status = 'scheduled', scheduled_at = ?, error_message = NULL, updated_at = ? WHERE id = ?`).run(nowIso, nowIso, postId);
  return { status: 'scheduled', scheduled_at: nowIso };
}

export function selectReschedulablePosts(posts, platform = null, { allowMaybePublished = false } = {}) {
  return (posts || []).filter(p =>
    !NON_RESCHEDULABLE_STATUSES.includes(p.status) &&
    (!platform || p.platform === platform) &&
    (allowMaybePublished || !isMaybePublished(p))
  );
}

const NOT_MAYBE_SQL = `AND NOT (status = 'failed' AND (COALESCE(error_message,'') LIKE ? OR COALESCE(error_message,'') LIKE ?))`;
const NOT_MAYBE_ARGS = [MAYBE_PUBLISHED_PREFIX + '%', INTERRUPTED_PREFIX + '%'];

let isTicking = false;
const activeUploadingPosts = new Set();

/**
 * Returns whether the queue is currently in an active upload tick.
 */
export function isQueueTicking() {
  return isTicking;
}

/**
 * Returns set of post IDs currently being uploaded.
 */
export function getActiveUploadingPosts() {
  return new Set(activeUploadingPosts);
}

/**
 * True when a quota_reset_at value is exactly a Pacific midnight, which is how the YouTube API quota
 * reset is stored. The channel upload limit is stored as now + 24h, which is never exactly midnight PT.
 */
export function isApiQuotaReset(resetAt) {
  const d = new Date(resetAt);
  if (Number.isNaN(d.getTime()) || d.getUTCMilliseconds() !== 0) return false;
  const p = getZonedDateParts(d, 'America/Los_Angeles');
  return p.hour === 0 && p.minute === 0 && p.second === 0;
}

/**
 * Ticks the scheduler queue: finds due posts and runs the publisher.
 */
export async function tickQueue(db, publishers = {}, onPostPublished = null, options = {}) {
  const opts = typeof options === 'boolean' ? { forced: options } : (options || {});
  if (!opts.forced && (opts.paused || opts.automationEnabled === false)) {
    return { attempted: 0, succeeded: 0, failed: 0, paused: true };
  }
  if (isTicking) {
    return { attempted: 0, succeeded: 0, failed: 0, locked: true };
  }
  isTicking = true;
  try {
    const fallbackOn = cfg.youtubeBrowserFallback === true && !!publishers['youtube-browser'];
    // With the browser fallback on, also load posts of accounts in an API-quota wait; they are filtered below.
    const nowIso = new Date().toISOString();
    const duePosts = dbOps.getDuePosts(db, nowIso, !!opts.forced || fallbackOn);
    const results = { attempted: 0, succeeded: 0, failed: 0 };
    const failedQuotaAccounts = new Set();

    for (const post of duePosts) {
      if (activeUploadingPosts.has(post.id)) continue;
      if (post.platform === 'youtube' && failedQuotaAccounts.has(post.account_id)) {
        continue;
      }

      const inQuotaWait = !!post.quota_reset_at && post.quota_reset_at > nowIso;
      // API quota (not the channel upload limit) + fallback on: publish through the browser instead.
      const useBrowser = post.platform === 'youtube' && fallbackOn && inQuotaWait && isApiQuotaReset(post.quota_reset_at);
      // Accounts in a wait are skipped unless forced or sent through the browser fallback.
      if (inQuotaWait && !opts.forced && !useBrowser) continue;

      // Atomic lock in DB: verify status is still 'scheduled' and update to 'uploading'
      const claimResult = db.prepare(`
        UPDATE posts 
        SET status = 'uploading', updated_at = ? 
        WHERE id = ? AND status = 'scheduled'
      `).run(new Date().toISOString(), post.id);

      if (claimResult.changes === 0) {
        // Another worker or tick already claimed this post
        continue;
      }

      activeUploadingPosts.add(post.id);
      results.attempted++;
      const publisher = useBrowser ? publishers['youtube-browser'] : publishers[post.platform];

      if (!publisher) {
        console.warn(`No publisher adapter registered for platform: ${post.platform}`);
        dbOps.updatePostStatus(db, post.id, {
          status: 'failed',
          error_message: `No publisher registered for ${post.platform}`
        });
        results.failed++;
        activeUploadingPosts.delete(post.id);
        continue;
      }

      try {
        // Execute upload via platform publisher
        let timer;
        const timeoutMs = Number(opts.publishTimeoutMs) > 0 ? Number(opts.publishTimeoutMs) : PUBLISH_TIMEOUT_MS;
        const timeout = new Promise((_, reject) => {
          timer = setTimeout(() => {
            const tErr = new Error(`Publish timed out after ${Math.round(timeoutMs / 1000)}s`);
            tErr.maybePublished = true;
            reject(tErr);
          }, timeoutMs);
        });
        let publishResult;
        try {
          publishResult = await Promise.race([Promise.resolve().then(() => publisher.publish(post)), timeout]);
        } finally {
          clearTimeout(timer);
        }

        // From here on the platform may already have accepted the video: never retry.
        try {
        if (publishResult && publishResult.ok && publishResult.live_url) {
          dbOps.updatePostStatus(db, post.id, {
            status: 'published',
            live_url: publishResult.live_url,
            platform_media_id: publishResult.media_id || null,
            published_at: new Date().toISOString(),
            error_message: null
          });

          results.succeeded++;

          // Trigger published hooks (bounties, stats, etc.)
          if (typeof onPostPublished === 'function') {
            try {
              await onPostPublished({ ...post, live_url: publishResult.live_url, platform_media_id: publishResult.media_id || null });
            } catch (hookErr) {
              console.error(`Post-publish callback error on ${post.id}:`, hookErr.message);
            }
          }
        } else {
          throw new Error(publishResult?.error || 'Publisher returned false without error message');
        }
        } catch (postErr) {
          if (publishResult && publishResult.ok === false && publishResult.error) {
            throw postErr; // publisher explicitly reported failure: normal retry path
          }
          postErr.maybePublished = true;
          throw postErr;
        }
      } catch (err) {
        if (err.maybePublished) {
          try {
            dbOps.updatePostStatus(db, post.id, {
              status: 'failed',
              error_message: MAYBE_PUBLISHED_PREFIX + (err.message || '')
            });
          } catch (dbErr) {
            console.error(`[Scheduler] Could not record maybe-published state for ${post.id}:`, dbErr.message);
          }
          results.failed++;
          continue;
        }
        const errMsg = err.message || '';
        const isUploadLimit = post.platform === 'youtube' && (
          err.reason === 'uploadLimitExceeded' ||
          errMsg.includes('uploadLimitExceeded') ||
          errMsg.includes('daily upload limit reached') ||
          errMsg.includes('Daily upload limit reached') ||
          errMsg.includes('Daily Upload Limit Reached') ||
          errMsg.includes('exceeded the number of videos')
        );
        const isQuotaExceeded = post.platform === 'youtube' && (
          err.reason === 'quotaExceeded' ||
          errMsg.includes('quotaExceeded') ||
          errMsg.includes('daily quota units exceeded') ||
          errMsg.includes('quota units exceeded')
        );

        if (isUploadLimit || isQuotaExceeded) {
          const formattedMsg = isUploadLimit
            ? 'YouTube channel daily upload limit reached (resets in 24h). Enable Advanced Features in YouTube Studio to increase upload capacity.'
            : 'YouTube API 10,000 daily quota units exceeded (resets midnight PT). Next uploads will resume after reset.';

          failedQuotaAccounts.add(post.account_id);

          let resetAt;
          if (isUploadLimit) {
            resetAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
          } else {
            resetAt = getNextPacificMidnight().toISOString();
          }

          try {
            dbOps.updateAccount(db, post.account_id, { quota_reset_at: resetAt });
          } catch (accErr) {
            console.warn(`[Scheduler] Failed to update account quota_reset_at:`, accErr.message);
          }

          // API quota with the fallback on: go out on the next tick through the browser, no waiting.
          // Only when this attempt used the API (never loop a browser attempt back to itself).
          const goBrowserNext = isQuotaExceeded && !isUploadLimit && fallbackOn && !useBrowser;
          dbOps.updatePostStatus(db, post.id, {
            status: 'scheduled',
            error_message: goBrowserNext
              ? 'YouTube API quota exceeded: sending through the browser fallback on the next run.'
              : formattedMsg,
            scheduled_at: goBrowserNext ? new Date().toISOString() : resetAt
          });

          results.failed++;
          continue;
        }

        const nextRetries = (post.retries || 0) + 1;
        const isFinalFailure = nextRetries >= 3;

        dbOps.updatePostStatus(db, post.id, {
          status: isFinalFailure ? 'failed' : 'scheduled',
          retries: nextRetries,
          error_message: err.message,
          // Delay 15 mins before retrying if not final
          scheduled_at: isFinalFailure 
            ? post.scheduled_at 
            : new Date(Date.now() + 15 * 60 * 1000).toISOString()
        });

        results.failed++;
      } finally {
        activeUploadingPosts.delete(post.id);
      }
    }

    return results;
  } finally {
    isTicking = false;
  }
}
