import test from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase, dbOps } from '../../src/db.mjs';
import {
  MIN_POSTS_TO_LEARN,
  learnPostingWindows,
  getPlatformOptimalWindows,
  calculateNextPostTime,
  getZonedDateParts,
  dateFromZonedParts
} from '../../src/scheduler.mjs';

const TZ = 'America/New_York';
let seq = 0;

function setup() {
  const db = createDatabase(':memory:');
  dbOps.insertAccount(db, { id: 'acc', platform: 'youtube', handle: '@yt', credentials_encrypted: 'c', daily_post_limit: 5 });
  return db;
}

// Adds a published post at hour `hour` ET on the given y-m-d with a views row.
function addPost(db, { y = 2026, m = 10, d = 5, hour, views, extra = [] }) {
  const n = ++seq;
  dbOps.insertClip(db, { id: `c${n}`, clip_name: `clip-${n}`, folder_path: `/x/${n}`, streamer: 's' });
  const at = dateFromZonedParts({ year: y, month: m, day: d, hour, minute: 15, second: 0 }, TZ).toISOString();
  dbOps.schedulePost(db, { id: `p${n}`, account_id: 'acc', clip_id: `c${n}`, platform: 'youtube', status: 'published', scheduled_at: at, published_at: at });
  dbOps.recordAnalytics(db, { id: `a${n}`, post_id: `p${n}`, clip_id: `c${n}`, views, checked_at: '2026-11-01T00:00:00.000Z' });
  for (const [i, e] of extra.entries()) {
    dbOps.recordAnalytics(db, { id: `a${n}_${i}`, post_id: `p${n}`, clip_id: `c${n}`, views: e.views, checked_at: e.checked_at });
  }
  return `p${n}`;
}

function seedLearnable(db, dates = [[2026, 10, 5]]) {
  let i = 0;
  const pick = () => dates[i++ % dates.length];
  for (let k = 0; k < 5; k++) { const [y, m, d] = pick(); addPost(db, { y, m, d, hour: 19, views: 1000 }); }
  for (let k = 0; k < 5; k++) { const [y, m, d] = pick(); addPost(db, { y, m, d, hour: 9, views: 10 }); }
  for (let k = 0; k < 5; k++) { const [y, m, d] = pick(); addPost(db, { y, m, d, hour: 14, views: 100 }); }
  for (let k = 0; k < 5; k++) { const [y, m, d] = pick(); addPost(db, { y, m, d, hour: 15, views: 50 }); }
}

test('fewer than MIN_POSTS_TO_LEARN posts: null and fixed windows', () => {
  const db = setup();
  for (let k = 0; k < MIN_POSTS_TO_LEARN - 1; k++) addPost(db, { hour: 19, views: 500 });
  assert.equal(learnPostingWindows(db, 'youtube', TZ), null);
  const w = getPlatformOptimalWindows('youtube', TZ, db);
  assert.deepEqual(w, getPlatformOptimalWindows('youtube', TZ));
  assert.equal(w.length, 3);
});

test('learns best hours and ignores hours with fewer than 3 posts', () => {
  const db = setup();
  seedLearnable(db);
  addPost(db, { hour: 3, views: 999999 });
  addPost(db, { hour: 3, views: 999999 });
  const w = learnPostingWindows(db, 'youtube', TZ);
  assert.equal(w[0].startHour, 19);
  assert.equal(w[0].endHour, 21);
  assert.equal(w[0].tier, 'learned');
  assert.equal(w[0].weekendOnly, false);
  assert.equal(w[0].sample, 5);
  assert.equal(w[1].startHour, 14);
  assert.ok(!w.some(x => x.startHour === 3));
  assert.equal(getPlatformOptimalWindows('youtube', TZ, db)[0].startHour, 19);
});

test('uses the latest analytics row per post', () => {
  const db = setup();
  seedLearnable(db);
  // A 9:00 post whose older row is huge but latest row is tiny must not lift hour 9.
  addPost(db, { hour: 9, views: 5000, extra: [{ views: 1, checked_at: '2026-11-10T00:00:00.000Z' }] });
  const w = learnPostingWindows(db, 'youtube', TZ);
  assert.equal(w[0].startHour, 19);
  assert.equal(w[1].startHour, 14);
  // 9:00 average = (5*10 + 1) / 6, not (5*10 + 5000) / 6
  const nine = learnPostingWindows(db, 'youtube', TZ);
  assert.ok(nine.every(x => x.startHour !== 9));
});

function seedFuturePost(db, y, m, d, hour, minute) {
  const n = ++seq;
  dbOps.insertClip(db, { id: `f${n}`, clip_name: `fut-${n}`, folder_path: `/f/${n}`, streamer: 's' });
  dbOps.schedulePost(db, {
    id: `fp${n}`, account_id: 'acc', clip_id: `f${n}`, platform: 'youtube', status: 'scheduled',
    scheduled_at: dateFromZonedParts({ year: y, month: m, day: d, hour, minute, second: 0 }, TZ).toISOString()
  });
}

const opts = { minIntervalMinutes: 10, minJitterMinutes: 0, maxJitterMinutes: 0, targetTimezone: TZ };

test('calculateNextPostTime snaps to the next fixed window and leaves in-window posts alone', () => {
  // Tuesday 2030-01-15
  const db = setup();
  seedFuturePost(db, 2030, 1, 15, 10, 20);
  const snapped = getZonedDateParts(calculateNextPostTime(db, 'acc', opts), TZ);
  assert.equal(snapped.hour, 12);
  assert.equal(snapped.minute, 0);
  assert.equal(snapped.day, 15);

  const db2 = setup();
  seedFuturePost(db2, 2030, 1, 15, 17, 50);
  const same = getZonedDateParts(calculateNextPostTime(db2, 'acc', opts), TZ);
  assert.equal(same.hour, 18);
  assert.equal(same.minute, 0);

  // ignoreWindows keeps the old spacing-only time
  const raw = getZonedDateParts(calculateNextPostTime(db, 'acc', { ...opts, ignoreWindows: true }), TZ);
  assert.equal(raw.hour, 10);
  assert.equal(raw.minute, 30);
});

test('snap keeps the daily limit', () => {
  const db = setup();
  dbOps.insertAccount(db, { id: 'acc2', platform: 'youtube', handle: '@y2', credentials_encrypted: 'c', daily_post_limit: 2 });
  for (const [h, mi] of [[10, 0], [10, 20]]) {
    const n = ++seq;
    dbOps.insertClip(db, { id: `l${n}`, clip_name: `lim-${n}`, folder_path: `/l/${n}`, streamer: 's' });
    dbOps.schedulePost(db, {
      id: `lp${n}`, account_id: 'acc2', clip_id: `l${n}`, platform: 'youtube', status: 'scheduled',
      scheduled_at: dateFromZonedParts({ year: 2030, month: 1, day: 15, hour: h, minute: mi, second: 0 }, TZ).toISOString()
    });
  }
  const p = getZonedDateParts(calculateNextPostTime(db, 'acc2', opts), TZ);
  assert.equal(p.day, 16);
  assert.equal(p.hour, 12);
});

test('learned 19:00 ET window is 19:00 ET in July and January (DST)', () => {
  const db = setup();
  seedLearnable(db, [[2026, 7, 8], [2026, 1, 14]]);
  const w = learnPostingWindows(db, 'youtube', TZ);
  assert.equal(w[0].startHour, 19);

  for (const [m, d] of [[7, 16], [1, 15]]) {
    const db2 = setup();
    seedLearnable(db2, [[2026, 7, 8], [2026, 1, 14]]);
    seedFuturePost(db2, 2030, m, d, 16, 0);
    const p = getZonedDateParts(calculateNextPostTime(db2, 'acc', opts), TZ);
    assert.equal(p.month, m);
    assert.equal(p.hour, 19, `month ${m}`);
    assert.equal(p.minute, 0);
  }
});

test('learned windows stay inside the US posting day (no 3 am window)', () => {
  const db = setup();
  seedLearnable(db);
  for (let k = 0; k < 4; k++) addPost(db, { hour: 3, views: 999999 });
  const w = learnPostingWindows(db, 'youtube', TZ);
  assert.equal(w[0].startHour, 19);
  assert.ok(w.every(x => x.startHour >= 10 && x.endHour <= 22), 'all learned windows inside 10-22 ET');
});

test('second learned window never overlaps the first', () => {
  const db = setup();
  for (let k = 0; k < 5; k++) addPost(db, { hour: 19, views: 1000 });
  for (let k = 0; k < 5; k++) addPost(db, { hour: 18, views: 500 });
  for (let k = 0; k < 5; k++) addPost(db, { hour: 14, views: 100 });
  for (let k = 0; k < 5; k++) addPost(db, { hour: 15, views: 50 });
  const w = learnPostingWindows(db, 'youtube', TZ);
  assert.equal(w[0].startHour, 19);
  assert.equal(w.length, 2);
  assert.ok(w[1].startHour >= w[0].endHour || w[1].endHour <= w[0].startHour, `overlap: ${JSON.stringify(w)}`);
  assert.equal(w[1].startHour, 14);
});

test('latest analytics row wins inside the posting day', () => {
  const db = setup();
  seedLearnable(db);
  // Hour 16: an older huge row must not count, only the latest tiny one.
  for (let k = 0; k < 3; k++) addPost(db, { hour: 16, views: 999999, extra: [{ views: 1, checked_at: '2026-11-10T00:00:00.000Z' }] });
  const w = learnPostingWindows(db, 'youtube', TZ);
  assert.equal(w[0].startHour, 19);
  assert.ok(w.every(x => x.startHour !== 16));
});
