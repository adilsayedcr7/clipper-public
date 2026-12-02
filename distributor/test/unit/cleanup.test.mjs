import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createDatabase, dbOps } from '../../src/db.mjs';
import { cleanupPublishedClips } from '../../src/cleanup.mjs';

test('cleanupPublishedClips strictly deletes clips published >= 24h on both platforms and preserves analytics', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipper-cleanup-test-'));
  const thumbsDir = path.join(tmpDir, 'data', 'thumbs');
  fs.mkdirSync(thumbsDir, { recursive: true });

  const db = createDatabase(':memory:');

  // Create accounts
  dbOps.insertAccount(db, { id: 'acc_yt', platform: 'youtube', handle: '@KaiShorts', credentials_encrypted: 'x' });
  dbOps.insertAccount(db, { id: 'acc_ig', platform: 'instagram', handle: '@KaiReels', credentials_encrypted: 'x' });

  // Clip 1: Published on BOTH YouTube and Instagram 25 hours ago -> SHOULD BE DELETED
  const clip1Dir = path.join(tmpDir, 'clip-both-25h');
  fs.mkdirSync(clip1Dir, { recursive: true });
  fs.writeFileSync(path.join(clip1Dir, 'source.mp4'), 'video_data');
  fs.writeFileSync(path.join(clip1Dir, 'thumb.jpg'), 'thumb_data');

  dbOps.insertClip(db, {
    id: 'clip_1',
    clip_name: 'clip-both-25h',
    folder_path: clip1Dir,
    streamer: 'kaicenat',
    topic: 'Funny Moment'
  });

  const twentyFiveHoursAgo = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
  dbOps.schedulePost(db, {
    id: 'post_yt_1',
    clip_id: 'clip_1',
    account_id: 'acc_yt',
    platform: 'youtube',
    status: 'published',
    published_at: twentyFiveHoursAgo,
    live_url: 'https://youtube.com/shorts/1'
  });
  dbOps.schedulePost(db, {
    id: 'post_ig_1',
    clip_id: 'clip_1',
    account_id: 'acc_ig',
    platform: 'instagram',
    status: 'published',
    published_at: twentyFiveHoursAgo,
    live_url: 'https://instagram.com/reel/1'
  });

  // Clip 2: Published on YouTube 25 hours ago, but Instagram is SCHEDULED/PENDING -> MUST NOT BE DELETED
  const clip2Dir = path.join(tmpDir, 'clip-yt-only-25h');
  fs.mkdirSync(clip2Dir, { recursive: true });
  fs.writeFileSync(path.join(clip2Dir, 'source.mp4'), 'video_data');

  dbOps.insertClip(db, {
    id: 'clip_2',
    clip_name: 'clip-yt-only-25h',
    folder_path: clip2Dir,
    streamer: 'kaicenat',
    topic: 'Ongoing Clip'
  });
  dbOps.schedulePost(db, {
    id: 'post_yt_2',
    clip_id: 'clip_2',
    account_id: 'acc_yt',
    platform: 'youtube',
    status: 'published',
    published_at: twentyFiveHoursAgo,
    live_url: 'https://youtube.com/shorts/2'
  });
  dbOps.schedulePost(db, {
    id: 'post_ig_2',
    clip_id: 'clip_2',
    account_id: 'acc_ig',
    platform: 'instagram',
    status: 'scheduled',
    scheduled_at: new Date(Date.now() + 3600000).toISOString()
  });

  // Clip 3: Published on BOTH platforms 2 hours ago (<24h) -> MUST NOT BE DELETED
  const clip3Dir = path.join(tmpDir, 'clip-both-2h');
  fs.mkdirSync(clip3Dir, { recursive: true });
  fs.writeFileSync(path.join(clip3Dir, 'source.mp4'), 'video_data');

  dbOps.insertClip(db, {
    id: 'clip_3',
    clip_name: 'clip-both-2h',
    folder_path: clip3Dir,
    streamer: 'kaicenat',
    topic: 'Recent Clip'
  });
  const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
  dbOps.schedulePost(db, {
    id: 'post_yt_3',
    clip_id: 'clip_3',
    account_id: 'acc_yt',
    platform: 'youtube',
    status: 'published',
    published_at: twoHoursAgo,
    live_url: 'https://youtube.com/shorts/3'
  });
  dbOps.schedulePost(db, {
    id: 'post_ig_3',
    clip_id: 'clip_3',
    account_id: 'acc_ig',
    platform: 'instagram',
    status: 'published',
    published_at: twoHoursAgo,
    live_url: 'https://instagram.com/reel/3'
  });

  // Run cleanup
  const result = cleanupPublishedClips(db, { maxAgeHours: 24, thumbsDir, targetDir: tmpDir });

  assert.equal(result.deletedCount, 1);
  assert.equal(result[0].clip_name, 'clip-both-25h');

  // Verify disk status:
  assert.equal(fs.existsSync(clip1Dir), false, 'Clip 1 folder should be deleted from disk');
  assert.equal(fs.existsSync(clip2Dir), true, 'Clip 2 folder should be kept because Instagram is not published');
  assert.equal(fs.existsSync(clip3Dir), true, 'Clip 3 folder should be kept because it is < 24h old');

  // Verify cached thumb was preserved in thumbsDir:
  assert.equal(fs.existsSync(path.join(thumbsDir, 'clip_1.jpg')), true, 'Cached thumb by ID must exist');
  assert.equal(fs.existsSync(path.join(thumbsDir, 'clip-both-25h.jpg')), true, 'Cached thumb by clip_name must exist');

  // Verify getClipQueue: deleted clip must NOT appear in queue when watching tmpDir
  const queue = dbOps.getClipQueue(db, tmpDir, { checkDisk: true });
  const inQueueIds = queue.items.map(item => item.clip_id);
  assert.equal(inQueueIds.includes('clip_1'), false, 'Deleted clip must be excluded from Queue');
  assert.equal(inQueueIds.includes('clip_2'), true, 'Clip 2 must still be in Queue');
  assert.equal(inQueueIds.includes('clip_3'), true, 'Clip 3 must still be in Queue');

  // Verify getVideoAnalytics: clip_1 is STILL present in database for Analytics!
  const analytics = dbOps.getVideoAnalytics(db, { status: 'published' });
  const analyticPostIds = analytics.videos.map(r => r.post_id);
  assert.equal(analyticPostIds.includes('post_yt_1'), true, 'Analytics records must be preserved');
  assert.equal(analyticPostIds.includes('post_ig_1'), true, 'Analytics records must be preserved');

  // Cleanup tmpDir
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('cleanupPublishedClips keeps a clip while another post for it is still pending', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipper-cleanup-test-'));
  const thumbsDir = path.join(tmpDir, 'data', 'thumbs');
  fs.mkdirSync(thumbsDir, { recursive: true });
  const db = createDatabase(':memory:');
  dbOps.insertAccount(db, { id: 'acc_yt', platform: 'youtube', handle: '@KaiShorts', credentials_encrypted: 'x' });
  dbOps.insertAccount(db, { id: 'acc_ig', platform: 'instagram', handle: '@KaiReels', credentials_encrypted: 'x' });
  dbOps.insertAccount(db, { id: 'acc_tt', platform: 'tiktok', handle: '@KaiTok', credentials_encrypted: 'x' });
  const dir = path.join(tmpDir, 'clip-pending-tiktok');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'reel-9x16.mp4'), 'video_data');
  dbOps.insertClip(db, { id: 'clip_p', clip_name: 'clip-pending-tiktok', folder_path: dir, streamer: 'kaicenat', topic: 'x' });
  const old = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
  dbOps.schedulePost(db, { id: 'p_yt', clip_id: 'clip_p', account_id: 'acc_yt', platform: 'youtube', status: 'published', published_at: old, live_url: 'https://youtube.com/shorts/p' });
  dbOps.schedulePost(db, { id: 'p_ig', clip_id: 'clip_p', account_id: 'acc_ig', platform: 'instagram', status: 'published', published_at: old, live_url: 'https://instagram.com/reel/p' });
  dbOps.schedulePost(db, { id: 'p_tt', clip_id: 'clip_p', account_id: 'acc_tt', platform: 'tiktok', status: 'scheduled', scheduled_at: new Date(Date.now() + 3600000).toISOString() });

  const result = cleanupPublishedClips(db, { maxAgeHours: 24, thumbsDir, targetDir: tmpDir });

  assert.equal(result.deletedCount, 0);
  assert.equal(fs.existsSync(dir), true, 'Folder must stay while the TikTok post is pending');
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
