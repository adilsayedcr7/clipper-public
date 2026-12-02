import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDatabase,
  dbOps,
  calculateOverallStatus,
  calculateClipScheduledAt,
  getClipQueue
} from '../../src/db.mjs';

test('database creation and basic CRUD operations', () => {
  const db = createDatabase(':memory:');

  // 1. Insert account
  dbOps.insertAccount(db, {
    id: 'acc_yt_01',
    platform: 'youtube',
    handle: '@KaiClipsDaily',
    account_name: 'Kai Cenat Shorts',
    credentials_encrypted: 'encrypted_creds_payload',
    daily_post_limit: 4
  });

  const accounts = dbOps.getAccounts(db, 'youtube');
  assert.equal(accounts.length, 1);
  assert.equal(accounts[0].handle, '@KaiClipsDaily');

  // 2. Insert clip
  dbOps.insertClip(db, {
    id: 'clip_01',
    clip_name: 'kaicenat-2026-11-20T20-14-56',
    folder_path: '/path/to/clip',
    streamer: 'kaicenat',
    topic: 'GTA 6 First Look',
    game: 'gta',
    duration_sec: 52.2,
    spike_score: 3.0,
    hook_template: 'tiktok_hook',
    hook_text: 'Wait for the ending',
    copy_json: { youtube_title: 'GTA 6 Gameplay' }
  });

  const clip = dbOps.getClipByName(db, 'kaicenat-2026-11-20T20-14-56');
  assert.ok(clip);
  assert.equal(clip.streamer, 'kaicenat');
  assert.equal(clip.hook_template, 'tiktok_hook');

  // 3. Schedule a post
  const futureTime = new Date(Date.now() + 3600000).toISOString();
  dbOps.schedulePost(db, {
    id: 'post_01',
    clip_id: 'clip_01',
    account_id: 'acc_yt_01',
    platform: 'youtube',
    status: 'scheduled',
    title: 'GTA 6 Gameplay #shorts',
    scheduled_at: futureTime
  });

  // Query due posts (should be 0 right now)
  let due = dbOps.getDuePosts(db);
  assert.equal(due.length, 0);

  // Query due posts when simulated time is in the future
  due = dbOps.getDuePosts(db, new Date(Date.now() + 7200000).toISOString());
  assert.equal(due.length, 1);
  assert.equal(due[0].title, 'GTA 6 Gameplay #shorts');

  // 4. Update post status to published
  dbOps.updatePostStatus(db, 'post_01', {
    status: 'published',
    live_url: 'https://youtube.com/shorts/test1234',
    published_at: new Date().toISOString()
  });

  // 5. Insert bounty submission
  dbOps.insertCampaign(db, {
    id: 'camp_whop',
    name: 'Whop Kai Cenat Bounty',
    platform_type: 'whop',
    endpoint_url: 'https://api.whop.com/v2/bounties'
  });

  dbOps.insertBountySubmission(db, {
    id: 'sub_01',
    post_id: 'post_01',
    campaign_id: 'camp_whop',
    clip_id: 'clip_01',
    live_url: 'https://youtube.com/shorts/test1234',
    submission_status: 'submitted',
    external_submission_id: 'WHOP-999'
  });

  // 6. Record analytics & calculate rankings
  dbOps.recordAnalytics(db, {
    id: 'stat_01',
    post_id: 'post_01',
    clip_id: 'clip_01',
    views: 15400,
    likes: 1200
  });

  const rankings = dbOps.getHookRankings(db, 'kaicenat');
  assert.equal(rankings.length, 1);
  assert.equal(rankings[0].hook_template, 'tiktok_hook');
  assert.equal(rankings[0].avg_views, 15400);
});

test('calculateOverallStatus and calculateClipScheduledAt logic', () => {
  // Empty
  assert.equal(calculateOverallStatus([]), 'scheduled');
  assert.equal(calculateClipScheduledAt([]), null);

  // All published
  assert.equal(
    calculateOverallStatus([
      { status: 'published', published_at: '2026-11-21T12:00:00Z' },
      { status: 'published', published_at: '2026-11-21T14:00:00Z' }
    ]),
    'published'
  );
  assert.equal(
    calculateClipScheduledAt([
      { status: 'published', published_at: '2026-11-21T12:00:00Z' },
      { status: 'published', published_at: '2026-11-21T14:00:00Z' }
    ]),
    '2026-11-21T14:00:00Z'
  );

  // Partial (some published, some scheduled/staged)
  assert.equal(
    calculateOverallStatus([
      { status: 'published', published_at: '2026-11-21T12:00:00Z' },
      { status: 'scheduled', scheduled_at: '2026-11-21T16:00:00Z' }
    ]),
    'partial'
  );
  assert.equal(
    calculateClipScheduledAt([
      { status: 'published', published_at: '2026-11-21T12:00:00Z' },
      { status: 'scheduled', scheduled_at: '2026-11-21T16:00:00Z' }
    ]),
    '2026-11-21T16:00:00Z'
  );

  // All scheduled
  assert.equal(
    calculateOverallStatus([
      { status: 'scheduled', scheduled_at: '2026-11-21T18:00:00Z' },
      { status: 'scheduled', scheduled_at: '2026-11-21T15:00:00Z' }
    ]),
    'scheduled'
  );
  assert.equal(
    calculateClipScheduledAt([
      { status: 'scheduled', scheduled_at: '2026-11-21T18:00:00Z' },
      { status: 'scheduled', scheduled_at: '2026-11-21T15:00:00Z' }
    ]),
    '2026-11-21T15:00:00Z'
  );

  // Any uploading
  assert.equal(
    calculateOverallStatus([
      { status: 'published', published_at: '2026-11-21T12:00:00Z' },
      { status: 'uploading', scheduled_at: '2026-11-21T15:00:00Z' }
    ]),
    'uploading'
  );

  // All deleted
  assert.equal(
    calculateOverallStatus([
      { status: 'deleted' },
      { status: 'deleted' }
    ]),
    'deleted'
  );

  // Any failed and none published
  assert.equal(
    calculateOverallStatus([
      { status: 'failed', error_message: 'Quota exceeded' },
      { status: 'scheduled', scheduled_at: '2026-11-21T18:00:00Z' }
    ]),
    'failed'
  );
});

test('getClipQueue aggregates posts per clip and formats platforms', () => {
  const db = createDatabase(':memory:');

  // Insert accounts
  dbOps.insertAccount(db, {
    id: 'acc_yt',
    platform: 'youtube',
    handle: '@KaiShorts',
    credentials_encrypted: 'x'
  });
  dbOps.insertAccount(db, {
    id: 'acc_ig',
    platform: 'instagram',
    handle: '@KaiReels',
    credentials_encrypted: 'x'
  });

  // Insert clip in /target/path
  dbOps.insertClip(db, {
    id: 'clip_alpha',
    clip_name: 'kaicenat-alpha',
    folder_path: '/target/path/kaicenat-alpha',
    streamer: 'kaicenat',
    topic: 'GTA 6 Heist',
    copy_json: { youtube_title: 'Epic Heist in GTA 6 #shorts' }
  });

  // Insert clip in /other/path
  dbOps.insertClip(db, {
    id: 'clip_beta',
    clip_name: 'speed-beta',
    folder_path: '/other/path/speed-beta',
    streamer: 'ishowspeed',
    topic: 'Speed in London'
  });

  // Schedule posts for clip_alpha (both platforms)
  dbOps.schedulePost(db, {
    id: 'post_yt_01',
    clip_id: 'clip_alpha',
    account_id: 'acc_yt',
    platform: 'youtube',
    status: 'scheduled',
    title: 'Epic Heist in GTA 6 #shorts',
    scheduled_at: '2026-11-25T10:00:00Z'
  });

  dbOps.schedulePost(db, {
    id: 'post_ig_01',
    clip_id: 'clip_alpha',
    account_id: 'acc_ig',
    platform: 'instagram',
    status: 'scheduled',
    title: 'Epic Heist in GTA 6',
    scheduled_at: '2026-11-25T16:00:00Z'
  });

  // Schedule post for clip_beta
  dbOps.schedulePost(db, {
    id: 'post_yt_02',
    clip_id: 'clip_beta',
    account_id: 'acc_yt',
    platform: 'youtube',
    status: 'scheduled',
    title: 'Speed in London #shorts',
    scheduled_at: '2026-11-25T12:00:00Z'
  });

  // Query queue filtering to /target/path
  const queue = getClipQueue(db, '/target/path');
  assert.equal(queue.total, 1);
  assert.equal(queue.items.length, 1);

  const item = queue.items[0];
  assert.equal(item.clip_id, 'clip_alpha');
  assert.equal(item.clip_name, 'kaicenat-alpha');
  assert.equal(item.title, 'Epic Heist in GTA 6 #shorts');
  assert.equal(item.streamer, 'kaicenat');
  assert.equal(item.overall_status, 'scheduled');
  assert.equal(item.scheduled_at, '2026-11-25T10:00:00Z');

  assert.ok(item.platforms.youtube);
  assert.equal(item.platforms.youtube.post_id, 'post_yt_01');
  assert.equal(item.platforms.youtube.account_handle, '@KaiShorts');
  assert.equal(item.platforms.youtube.status, 'scheduled');

  assert.ok(item.platforms.instagram);
  assert.equal(item.platforms.instagram.post_id, 'post_ig_01');
  assert.equal(item.platforms.instagram.account_handle, '@KaiReels');
  assert.equal(item.platforms.instagram.status, 'scheduled');

  // Test getPostsByClipId and getClipById
  const posts = dbOps.getPostsByClipId(db, 'clip_alpha');
  assert.equal(posts.length, 2);

  const clip = dbOps.getClipById(db, 'clip_alpha');
  assert.ok(clip);
  assert.equal(clip.id, 'clip_alpha');
});
