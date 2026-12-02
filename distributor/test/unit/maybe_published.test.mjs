import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { createDatabase } from '../../src/db.mjs';
import { resolveMaybePublished, MAYBE_PUBLISHED_PREFIX, INTERRUPTED_PREFIX } from '../../src/scheduler.mjs';

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maybe_pub_'));
  const db = createDatabase(path.join(dir, 't.sqlite'));
  const now = new Date().toISOString();
  db.prepare(`INSERT INTO accounts (id, platform, handle, account_name, credentials_encrypted, status, created_at, updated_at) VALUES ('a1','youtube','@t','T','x','active',?,?)`).run(now, now);
  const add = (id, status, err, platform = 'youtube') => {
    db.prepare(`INSERT INTO clips (id, clip_name, folder_path, streamer, ingested_at) VALUES (?, ?, '/tmp/c', 's', ?)`).run('c_' + id, 'c_' + id, now);
    db.prepare(
      `INSERT INTO posts (id, clip_id, account_id, platform, status, title, scheduled_at, error_message, created_at, updated_at) VALUES (?, ?, 'a1', ?, ?, 't', ?, ?, ?, ?)`
    ).run(id, 'c_' + id, platform, status, '2020-01-01T00:00:00.000Z', err, now, now);
  };
  return { db, add, cleanup: () => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}
const get = (db, id) => db.prepare('SELECT * FROM posts WHERE id = ?').get(id);

test('live with a valid link publishes and clears the error, no bounty rows', () => {
  const { db, add, cleanup } = setup();
  try {
    add('p1', 'failed', MAYBE_PUBLISHED_PREFIX + 'timeout');
    const before = db.prepare('SELECT COUNT(*) n FROM bounty_submissions').get().n;
    resolveMaybePublished(db, 'p1', 'live', 'https://www.youtube.com/shorts/abc123');
    const p = get(db, 'p1');
    assert.equal(p.status, 'published');
    assert.equal(p.live_url, 'https://www.youtube.com/shorts/abc123');
    assert.equal(p.error_message, null);
    assert.ok(p.published_at);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM bounty_submissions').get().n, before);
  } finally { cleanup(); }
});

test('live rejects http, wrong host and lookalike host', () => {
  const { db, add, cleanup } = setup();
  try {
    add('p1', 'failed', INTERRUPTED_PREFIX + ' x');
    for (const bad of ['http://www.youtube.com/shorts/a', 'https://instagram.com/reel/a', 'https://youtube.com.evil.io/a', 'nope', '']) {
      assert.throws(() => resolveMaybePublished(db, 'p1', 'live', bad), (e) => e.code === 'INVALID', bad);
    }
    assert.equal(get(db, 'p1').status, 'failed');
  } finally { cleanup(); }
});

test('instagram host is accepted for instagram posts only', () => {
  const { db, add, cleanup } = setup();
  try {
    add('p2', 'failed', MAYBE_PUBLISHED_PREFIX, 'instagram');
    resolveMaybePublished(db, 'p2', 'live', 'https://www.instagram.com/reel/xyz/');
    assert.equal(get(db, 'p2').status, 'published');
  } finally { cleanup(); }
});

test('non maybe-published posts throw the 409 type', () => {
  const { db, add, cleanup } = setup();
  try {
    add('p3', 'failed', 'Some other error');
    add('p4', 'scheduled', null);
    for (const id of ['p3', 'p4']) {
      assert.throws(() => resolveMaybePublished(db, id, 'not_posted'), (e) => e.code === 'NOT_MAYBE_PUBLISHED');
      assert.throws(() => resolveMaybePublished(db, id, 'live', 'https://youtu.be/a'), (e) => e.code === 'NOT_MAYBE_PUBLISHED');
    }
    assert.equal(get(db, 'p3').status, 'failed');
  } finally { cleanup(); }
});

test('not_posted reschedules to now and clears the error', () => {
  const { db, add, cleanup } = setup();
  try {
    add('p5', 'failed', MAYBE_PUBLISHED_PREFIX + 'x');
    const t0 = Date.now();
    resolveMaybePublished(db, 'p5', 'not_posted');
    const p = get(db, 'p5');
    assert.equal(p.status, 'scheduled');
    assert.equal(p.error_message, null);
    assert.ok(Math.abs(new Date(p.scheduled_at).getTime() - t0) < 5000);
  } finally { cleanup(); }
});

test('bad input is INVALID, unknown post is NOT_FOUND', () => {
  const { db, cleanup } = setup();
  try {
    assert.throws(() => resolveMaybePublished(db, '', 'live', 'x'), (e) => e.code === 'INVALID');
    assert.throws(() => resolveMaybePublished(db, 'p', 'bogus'), (e) => e.code === 'INVALID');
    assert.throws(() => resolveMaybePublished(db, 'missing', 'not_posted'), (e) => e.code === 'NOT_FOUND');
  } finally { cleanup(); }
});

// New York offset helpers live in ui/app.js (browser code). Pull the two pure functions out and run them.
function loadNyHelpers() {
  const src = fs.readFileSync(new URL('../../ui/app.js', import.meta.url), 'utf8');
  const a = src.indexOf('function nyOffsetMinutes(');
  const b = src.indexOf('function getPresetDate(');
  assert.ok(a > 0 && b > a, 'helpers present in ui/app.js');
  return new Function(`${src.slice(a, b)}; return { nyOffsetMinutes, nyWallTimeToDate };`)();
}

test('New York offset is -05:00 in January and -04:00 in July', () => {
  const { nyOffsetMinutes } = loadNyHelpers();
  assert.equal(nyOffsetMinutes(new Date('2026-01-15T12:00:00Z')), -300);
  assert.equal(nyOffsetMinutes(new Date('2026-07-15T12:00:00Z')), -240);
});

test('nyWallTimeToDate maps 3 PM New York to the right instant in winter and summer', () => {
  const { nyWallTimeToDate } = loadNyHelpers();
  assert.equal(nyWallTimeToDate('2026-01-15', 15, 0).toISOString(), '2026-01-15T20:00:00.000Z');
  assert.equal(nyWallTimeToDate('2026-07-15', 15, 0).toISOString(), '2026-07-15T19:00:00.000Z');
});

test('resolve rejects userinfo and lookalike hosts for live links', async () => {
  const { resolveMaybePublished, MAYBE_PUBLISHED_PREFIX } = await import('../../src/scheduler.mjs');
  const { db, add, cleanup } = setup();
  try {
    add('p_maybe', 'failed', MAYBE_PUBLISHED_PREFIX + 'timeout');
    for (const bad of ['https://owner:pw@youtube.com/shorts/x', 'https://youtube.com@evil.com/x', 'https://youtube.com.evil.com/x', 'https://evilyoutube.com/x']) {
      assert.throws(() => resolveMaybePublished(db, 'p_maybe', 'live', bad), (e) => e.code === 'INVALID', bad);
    }
    assert.equal(get(db, 'p_maybe').status, 'failed');
  } finally { cleanup(); }
});
