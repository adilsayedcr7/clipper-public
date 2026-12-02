import test from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase, dbOps } from '../../src/db.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { refreshSinglePostStats, analyzeAudiencePostingTimes, exportAnalyticsFeed } from '../../src/analytics.mjs';
import { validateClipAnalytics, validateOverview } from '../../../shared/analytics-schema.mjs';

test('getVideoAnalytics queries video performance metrics and computes summary', () => {
  const db = createDatabase(':memory:');

  dbOps.insertAccount(db, { id: 'acc_yt_test', platform: 'youtube', handle: '@YTTest', credentials_encrypted: 'creds' });
  dbOps.insertAccount(db, { id: 'acc_ig_test', platform: 'instagram', handle: '@IGTest', credentials_encrypted: 'creds' });

  dbOps.insertClip(db, { id: 'clip_t1', clip_name: 'clip-1', streamer: 'kai', folder_path: '/path1' });
  dbOps.insertClip(db, { id: 'clip_t2', clip_name: 'clip-2', streamer: 'speed', folder_path: '/path2' });

  // Post 1: YouTube Published with 1000 views, 100 likes, 20 comments
  dbOps.schedulePost(db, {
    id: 'post_yt_1',
    account_id: 'acc_yt_test',
    clip_id: 'clip_t1',
    platform: 'youtube',
    status: 'published',
    title: 'Kai wild clip #shorts',
    live_url: 'https://youtube.com/shorts/test1',
    published_at: '2026-11-22T10:00:00.000Z'
  });

  dbOps.recordAnalytics(db, {
    id: 'stat_1',
    post_id: 'post_yt_1',
    clip_id: 'clip_t1',
    views: 1000,
    likes: 100,
    comments: 20,
    shares: 5,
    checked_at: '2026-11-22T10:30:00.000Z'
  });

  // Post 2: Instagram Published with 500 views, 80 likes, 10 comments
  dbOps.schedulePost(db, {
    id: 'post_ig_1',
    account_id: 'acc_ig_test',
    clip_id: 'clip_t2',
    platform: 'instagram',
    status: 'published',
    title: 'Speed funny reel',
    live_url: 'https://instagram.com/reel/test2',
    published_at: '2026-11-22T11:00:00.000Z'
  });

  dbOps.recordAnalytics(db, {
    id: 'stat_2',
    post_id: 'post_ig_1',
    clip_id: 'clip_t2',
    views: 500,
    likes: 80,
    comments: 10,
    shares: 2,
    checked_at: '2026-11-22T11:30:00.000Z'
  });

  // 1. All videos
  const allRes = dbOps.getVideoAnalytics(db, { platform: 'all' });
  assert.equal(allRes.summary.total_videos, 2);
  assert.equal(allRes.summary.total_views, 1500);
  assert.equal(allRes.summary.total_likes, 180);
  assert.equal(allRes.summary.total_comments, 30);
  // (180 + 30) / 1500 * 100 = 14%
  assert.equal(allRes.summary.avg_engagement_rate, 14);

  // 2. Filter YouTube only
  const ytRes = dbOps.getVideoAnalytics(db, { platform: 'youtube' });
  assert.equal(ytRes.videos.length, 1);
  assert.equal(ytRes.videos[0].post_id, 'post_yt_1');
  assert.equal(ytRes.videos[0].views, 1000);
  assert.equal(ytRes.videos[0].engagement_rate, 12); // (100+20)/1000 * 100

  // 3. Filter Instagram only
  const igRes = dbOps.getVideoAnalytics(db, { platform: 'instagram' });
  assert.equal(igRes.videos.length, 1);
  assert.equal(igRes.videos[0].post_id, 'post_ig_1');
  assert.equal(igRes.videos[0].views, 500);
  assert.equal(igRes.videos[0].engagement_rate, 18); // (80+10)/500 * 100
});

test('refreshSinglePostStats updates stats with custom fetcher and flags deleted videos', async () => {
  const db = createDatabase(':memory:');

  dbOps.insertAccount(db, { id: 'acc_t', platform: 'youtube', handle: '@T', credentials_encrypted: 'creds' });
  dbOps.insertClip(db, { id: 'clip_t1', clip_name: 't1-clip', streamer: 'kai', folder_path: '/path1' });
  dbOps.insertClip(db, { id: 'clip_t2', clip_name: 't2-clip', streamer: 'speed', folder_path: '/path2' });

  dbOps.schedulePost(db, {
    id: 'post_active',
    account_id: 'acc_t',
    clip_id: 'clip_t1',
    platform: 'youtube',
    status: 'published',
    live_url: 'https://youtube.com/shorts/active_clip'
  });

  dbOps.schedulePost(db, {
    id: 'post_deleted',
    account_id: 'acc_t',
    clip_id: 'clip_t2',
    platform: 'youtube',
    status: 'published',
    live_url: 'https://youtube.com/shorts/deleted_clip'
  });

  // Mock fetcher
  const mockFetcher = async (url) => {
    if (url.includes('deleted_clip')) {
      const err = new Error('Video unavailable: This video has been removed by the uploader');
      err.stderr = 'ERROR: Video unavailable: This video has been removed by the uploader';
      throw err;
    }
    return { views: 250, likes: 25, comments: 5, shares: 1 };
  };

  const feedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'distro-analytics-'));
  const exportOpts = { dir: feedDir, writeClipFolders: false };
  try {
  // 1. Refresh active post
  const activeRes = await refreshSinglePostStats(db, 'post_active', mockFetcher, exportOpts);
  assert.equal(activeRes.ok, true);
  assert.equal(activeRes.stats.views, 250);

  // 2. Refresh deleted post -> auto-marked as deleted
  const deletedRes = await refreshSinglePostStats(db, 'post_deleted', mockFetcher, exportOpts);
  assert.equal(deletedRes.ok, true);
  assert.equal(deletedRes.deleted, true);

  const updatedDeletedPost = db.prepare('SELECT status, error_message FROM posts WHERE id = ?').get('post_deleted');
  assert.equal(updatedDeletedPost.status, 'deleted');
  } finally {
    fs.rmSync(feedDir, { recursive: true, force: true });
  }
});

test('exportAnalyticsFeed writes the feed into the given dir atomically', () => {
  const db = createDatabase(':memory:');
  const feedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'distro-analytics-'));
  try {
    dbOps.insertAccount(db, { id: 'acc_x', platform: 'youtube', handle: '@X', credentials_encrypted: 'creds' });
    dbOps.insertClip(db, { id: 'clip_x', clip_name: 'x-clip', streamer: 'kai', folder_path: '/nonexistent-x' });
    dbOps.schedulePost(db, { id: 'post_x', account_id: 'acc_x', clip_id: 'clip_x', platform: 'youtube', status: 'published', live_url: 'https://youtube.com/shorts/x' });
    exportAnalyticsFeed(db, { dir: feedDir, writeClipFolders: false });
    const overview = JSON.parse(fs.readFileSync(path.join(feedDir, 'overview.json'), 'utf8'));
    assert.equal(overview.summary.total_tracked_clips, 1);
    assert.ok(fs.existsSync(path.join(feedDir, 'clips', 'x-clip.json')));
    const all = [feedDir, path.join(feedDir, 'clips')].flatMap(d => fs.readdirSync(d));
    assert.equal(all.filter(f => f.includes('.tmp-')).length, 0);
  } finally {
    fs.rmSync(feedDir, { recursive: true, force: true });
  }
});

test('analyzeAudiencePostingTimes calculates hourly metrics and identifies top empirical hours', () => {
  const db = createDatabase(':memory:');

  dbOps.insertAccount(db, { id: 'acc_top', platform: 'youtube', handle: '@Top', credentials_encrypted: 'creds' });
  dbOps.insertClip(db, { id: 'clip_e1', clip_name: 'empirical-1', streamer: 'kai', folder_path: '/path1' });
  dbOps.insertClip(db, { id: 'clip_e2', clip_name: 'empirical-2', streamer: 'kai', folder_path: '/path2' });

  // Post 1: 15:00 ET (20:00 UTC)
  dbOps.schedulePost(db, {
    id: 'post_e1',
    account_id: 'acc_top',
    clip_id: 'clip_e1',
    platform: 'youtube',
    status: 'published',
    published_at: '2026-11-20T20:00:00.000Z'
  });
  dbOps.recordAnalytics(db, {
    id: 'st_e1',
    post_id: 'post_e1',
    clip_id: 'clip_e1',
    views: 923,
    likes: 90,
    comments: 10,
    checked_at: '2026-11-20T21:00:00.000Z'
  });

  // Post 2: 18:00 ET (23:00 UTC)
  dbOps.schedulePost(db, {
    id: 'post_e2',
    account_id: 'acc_top',
    clip_id: 'clip_e2',
    platform: 'youtube',
    status: 'published',
    published_at: '2026-11-20T23:00:00.000Z'
  });
  dbOps.recordAnalytics(db, {
    id: 'st_e2',
    post_id: 'post_e2',
    clip_id: 'clip_e2',
    views: 1850,
    likes: 210,
    comments: 40,
    checked_at: '2026-11-21T00:00:00.000Z'
  });

  const res = analyzeAudiencePostingTimes(db, 'America/New_York');
  assert.equal(res.hasEmpiricalData, true);
  assert.equal(res.totalTrackedPosts, 2);
  assert.equal(res.bestEmpiricalHours[0].hour, 18);
  assert.equal(res.bestEmpiricalHours[0].avgViews, 1850);
  assert.equal(res.bestEmpiricalHours[1].hour, 15);
  assert.equal(res.bestEmpiricalHours[1].avgViews, 923);
  assert.ok(res.recommendations.length > 0);
});

test('exportAnalyticsFeed keeps clip copy from the DB when the clip folder is gone', () => {
  const db = createDatabase(':memory:');
  const feedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'distro-analytics-'));
  try {
    dbOps.insertAccount(db, { id: 'acc_db', platform: 'instagram', handle: '@DB', credentials_encrypted: 'creds' });
    dbOps.insertClip(db, {
      id: 'clip_db',
      clip_name: 'db-clip',
      streamer: 'kai',
      folder_path: path.join(feedDir, 'deleted-clip-folder'),
      copy_json: JSON.stringify({
        archetype: 'A',
        overlay_hook: 'Kai Cenat cannot believe this',
        youtube_title: 'T',
        instagram_caption: 'C #KAICENAT',
        hashtags: '#KAICENAT'
      })
    });
    dbOps.schedulePost(db, { id: 'post_db', account_id: 'acc_db', clip_id: 'clip_db', platform: 'instagram', status: 'published', live_url: 'https://instagram.com/reel/db' });
    dbOps.recordAnalytics(db, { id: 'stat_db', post_id: 'post_db', clip_id: 'clip_db', views: 300, likes: 20, comments: 2, shares: 1, checked_at: '2026-11-23T10:00:00.000Z' });

    exportAnalyticsFeed(db, { dir: feedDir, writeClipFolders: false });
    const clip = JSON.parse(fs.readFileSync(path.join(feedDir, 'clips', 'db-clip.json'), 'utf8'));
    assert.equal(clip.hook.archetype_code, 'A');
    assert.ok(clip.hook.text.length > 0);
    assert.equal(clip.hook.text, 'Kai Cenat cannot believe this');
    assert.equal(clip.copy.youtube_title, 'T');
    assert.ok(clip.copy.instagram_caption.includes('#KAICENAT'));
    assert.ok(clip.copy.hashtags.includes('#KAICENAT'));
  } finally {
    fs.rmSync(feedDir, { recursive: true, force: true });
  }
});

test('exportAnalyticsFeed writes schema-valid overview and clips, and validateClipAnalytics rejects invalid payloads', () => {
  const db = createDatabase(':memory:');
  const feedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'distro-analytics-schema-'));
  try {
    dbOps.insertAccount(db, { id: 'acc_s', platform: 'youtube', handle: '@Schema', credentials_encrypted: 'creds' });
    dbOps.insertClip(db, { id: 'clip_valid', clip_name: 'valid-clip-1', streamer: 'kai', folder_path: '/nonexistent-valid' });
    dbOps.insertClip(db, { id: 'clip_bad_name', clip_name: '../evil', streamer: 'kai', folder_path: '/nonexistent-bad' });
    dbOps.schedulePost(db, { id: 'post_valid', account_id: 'acc_s', clip_id: 'clip_valid', platform: 'youtube', status: 'published', live_url: 'https://youtube.com/shorts/v' });
    dbOps.schedulePost(db, { id: 'post_bad_name', account_id: 'acc_s', clip_id: 'clip_bad_name', platform: 'youtube', status: 'published', live_url: 'https://youtube.com/shorts/b' });
    dbOps.recordAnalytics(db, { id: 'st_valid', post_id: 'post_valid', clip_id: 'clip_valid', views: 500, likes: 25, comments: 3, shares: 1, checked_at: '2026-11-23T10:00:00.000Z' });
    dbOps.recordAnalytics(db, { id: 'st_bad_name', post_id: 'post_bad_name', clip_id: 'clip_bad_name', views: 999, likes: 10, checked_at: '2026-11-23T10:00:00.000Z' });

    exportAnalyticsFeed(db, { dir: feedDir, writeClipFolders: false });

    const overview = JSON.parse(fs.readFileSync(path.join(feedDir, 'overview.json'), 'utf8'));
    const ovCheck = validateOverview(overview);
    assert.equal(ovCheck.ok, true);
    assert.deepEqual(ovCheck.errors, []);
    assert.equal(overview.summary.total_tracked_clips, 1);
    assert.equal(overview.summary.total_views, 500);

    const clip = JSON.parse(fs.readFileSync(path.join(feedDir, 'clips', 'valid-clip-1.json'), 'utf8'));
    const clipCheck = validateClipAnalytics(clip);
    assert.equal(clipCheck.ok, true);
    assert.deepEqual(clipCheck.errors, []);

    assert.equal(fs.existsSync(path.join(feedDir, 'evil.json')), false);

    assert.equal(validateClipAnalytics({ clip_name: '', totals: { views: 10 } }).ok, false);
    assert.equal(validateClipAnalytics({ clip_name: 'unknown', totals: { views: 10 } }).ok, false);
    assert.equal(validateClipAnalytics({ clip_name: '../evil', totals: { views: 10 } }).ok, false);
    assert.equal(validateClipAnalytics({ clip_name: 'good-clip', totals: { views: -1 } }).ok, false);
    assert.equal(validateClipAnalytics({ clip_name: 'good-clip', platforms: { youtube: { views: -5 } } }).ok, false);
    assert.equal(validateClipAnalytics({ clip_name: 'good-clip', totals: { views: 1.5 } }).ok, false);
  } finally {
    fs.rmSync(feedDir, { recursive: true, force: true });
  }
});
