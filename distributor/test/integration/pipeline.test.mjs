import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createDatabase, dbOps } from '../../src/db.mjs';
import { inspectClipFolder, scanOutDirectory } from '../../src/watcher.mjs';
import { scheduleClipForAccounts, tickQueue } from '../../src/scheduler.mjs';
import { CampaignManager } from '../../src/campaigns/manager.mjs';
import { generateHookInsights } from '../../src/analytics.mjs';
import { encrypt } from '../../src/crypto.mjs';

test('complete pipeline: ingest -> schedule -> publish -> bounty -> hook insights', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'distro-e2e-test-'));
  const db = createDatabase(':memory:');
  const campaignManager = new CampaignManager(db);

  // 1. Setup Accounts
  dbOps.insertAccount(db, {
    id: 'acc_yt_01',
    platform: 'youtube',
    handle: '@KaiShorts',
    credentials_encrypted: encrypt({ dryRun: true }),
    daily_post_limit: 4
  });

  dbOps.insertAccount(db, {
    id: 'acc_ig_01',
    platform: 'instagram',
    handle: '@kai_reels',
    credentials_encrypted: encrypt({ dryRun: true }),
    daily_post_limit: 4
  });

  // 2. Setup Bounty Campaign
  dbOps.insertCampaign(db, {
    id: 'camp_whop_kai',
    name: 'Whop Kai Cenat Bounty',
    platform_type: 'whop',
    endpoint_url: 'mock://api.whop.com/v2/bounties',
    creator_handle: 'TopClipper',
    streamer_filter: 'kaicenat'
  });

  // 3. Create simulated Clipper render in tempDir
  const clipDir = path.join(tempDir, 'kaicenat-gta6-moment');
  fs.mkdirSync(clipDir);
  fs.writeFileSync(path.join(clipDir, 'meta.json'), JSON.stringify({
    channel: 'kaicenat',
    topic: 'GTA 6 Big Reveal',
    copy: {
      youtube_title: 'Unbelievable GTA 6 scene',
      instagram_caption: 'Did you see this coming?',
      hashtags: '#gta6 #gaming'
    },
    spike: { score: 4.2 },
    look: { template: 'tiktok_hook', templateText: 'WAIT FOR THE COP' },
    insta: { duration: 38.5 }
  }));
  fs.writeFileSync(path.join(clipDir, 'reel-9x16.mp4'), Buffer.alloc(4096));

  // 4. Ingest clip
  let ingestedClip = null;
  const scanResult = scanOutDirectory(db, tempDir, (clip) => {
    ingestedClip = clip;
  });

  assert.equal(scanResult.newIngested, 1);
  assert.ok(ingestedClip);

  // 5. Schedule clip across accounts
  const scheduled = scheduleClipForAccounts(db, ingestedClip, {
    minIntervalMinutes: 0,
    minJitterMinutes: 0,
    maxJitterMinutes: 0
  });

  assert.equal(scheduled.length, 2); // 1 for YouTube, 1 for Instagram

  // Force scheduled times to the past so they trigger on tick
  db.prepare(`UPDATE posts SET scheduled_at = datetime('now', '-1 minute')`).run();

  // 6. Mock Publishers
  const mockPublishers = {
    youtube: {
      async publish(post) {
        return { ok: true, live_url: 'https://youtube.com/shorts/mock_yt_vid', media_id: 'vid1' };
      }
    },
    instagram: {
      async publish(post) {
        return { ok: true, live_url: 'https://www.instagram.com/reel/mock_ig_vid/', media_id: 'vid2' };
      }
    }
  };

  // 7. Tick queue and execute bounty submission on publish
  const bountySubmissions = [];
  const tickResult = await tickQueue(db, mockPublishers, async (publishedPost) => {
    const subs = await campaignManager.submitPostToCampaigns(publishedPost);
    bountySubmissions.push(...subs);
  });

  assert.equal(tickResult.attempted, 2);
  assert.equal(tickResult.succeeded, 2);
  assert.equal(bountySubmissions.length, 2); // Both published posts submitted to Kai Cenat bounty!

  // Verify bounty submission status in DB
  const bountyRecords = db.prepare('SELECT * FROM bounty_submissions').all();
  assert.equal(bountyRecords.length, 2);
  assert.equal(bountyRecords[0].submission_status, 'submitted');

  // 8. Record mock analytics
  dbOps.recordAnalytics(db, {
    id: 'stat_1',
    post_id: scheduled[0].id,
    clip_id: ingestedClip.id,
    views: 45000,
    likes: 3800
  });

  dbOps.recordAnalytics(db, {
    id: 'stat_2',
    post_id: scheduled[1].id,
    clip_id: ingestedClip.id,
    views: 62000,
    likes: 5100
  });

  // 9. Generate hook insights
  const insights = generateHookInsights(db);
  assert.equal(insights.top_template, 'tiktok_hook');
  assert.ok(insights.recommendations.length > 0);
  assert.match(insights.recommendations[0], /tiktok_hook/);

  // Clean up temp dir
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('campaign manager dispatches mock bounty and handles streamer filtering', async () => {
  const db = createDatabase(':memory:');
  const campaignManager = new CampaignManager(db);

  // Kai Cenat campaign
  dbOps.insertCampaign(db, {
    id: 'camp_kai',
    name: 'Kai Bounty',
    platform_type: 'discord',
    endpoint_url: 'mock://discord.com/api/webhooks/123/xyz',
    streamer_filter: 'kaicenat'
  });

  // Speed campaign
  dbOps.insertCampaign(db, {
    id: 'camp_speed',
    name: 'Speed Bounty',
    platform_type: 'discord',
    endpoint_url: 'mock://discord.com/api/webhooks/456/abc',
    streamer_filter: 'ishowspeed'
  });

  dbOps.insertClip(db, {
    id: 'clip_k1',
    clip_name: 'kai-clip-unique',
    folder_path: '/dummy',
    streamer: 'kaicenat'
  });

  dbOps.insertAccount(db, {
    id: 'acc_test_bounty',
    platform: 'youtube',
    handle: '@KaiTester',
    credentials_encrypted: 'creds',
    daily_post_limit: 5
  });

  dbOps.schedulePost(db, {
    id: 'post_1',
    clip_id: 'clip_k1',
    account_id: 'acc_test_bounty',
    platform: 'youtube',
    status: 'published',
    title: 'Kai GTA 6 Scene',
    scheduled_at: new Date().toISOString()
  });

  const post = {
    id: 'post_1',
    clip_id: 'clip_k1',
    clip_name: 'kai-clip-unique',
    live_url: 'https://youtube.com/shorts/test_live',
    title: 'Kai GTA 6 Scene',
    platform: 'youtube'
  };

  const results = await campaignManager.submitPostToCampaigns(post);
  // Only the Kai campaign should be submitted, not Speed
  assert.equal(results.length, 1);
  assert.equal(results[0].campaign, 'Kai Bounty');
  assert.equal(results[0].ok, true);

  const submissions = db.prepare('SELECT * FROM bounty_submissions WHERE post_id = ?').all(post.id);
  assert.equal(submissions.length, 1);
  assert.equal(submissions[0].campaign_id, 'camp_kai');

  // Test Lacy campaign matching with alias and casing
  dbOps.insertCampaign(db, {
    id: 'camp_lacy',
    name: 'Lacy Bounty',
    platform_type: 'webhook',
    endpoint_url: 'mock://contentrewards.com/api/submissions',
    streamer_filter: 'lacy,lacylive'
  });

  dbOps.insertClip(db, {
    id: 'clip_lacy',
    clip_name: 'lacy-clip-1',
    folder_path: '/dummy2',
    streamer: 'Lacy Live'
  });

  dbOps.schedulePost(db, {
    id: 'post_lacy',
    clip_id: 'clip_lacy',
    account_id: 'acc_test_bounty',
    platform: 'youtube',
    status: 'published',
    title: 'Lacy Crazy Jump',
    scheduled_at: new Date().toISOString()
  });

  const lacyPost = {
    id: 'post_lacy',
    clip_id: 'clip_lacy',
    live_url: 'https://youtube.com/shorts/lacy_live',
    title: 'Lacy Crazy Jump',
    platform: 'youtube'
  };

  const lacyResults = await campaignManager.submitPostToCampaigns(lacyPost);
  assert.equal(lacyResults.length, 1);
  assert.equal(lacyResults[0].campaign, 'Lacy Bounty');

  // Test retryPendingSubmissions
  dbOps.schedulePost(db, {
    id: 'post_lacy_retry',
    clip_id: 'clip_lacy',
    account_id: 'acc_test_bounty',
    platform: 'youtube',
    status: 'published',
    title: 'Lacy Crazy Jump 2',
    scheduled_at: new Date().toISOString(),
    published_at: new Date(Date.now() - 5 * 60 * 1000).toISOString()
  });

  dbOps.insertBountySubmission(db, {
    id: 'sub_failed_1',
    post_id: 'post_lacy_retry',
    campaign_id: 'camp_lacy',
    clip_id: 'clip_lacy',
    live_url: 'https://youtube.com/shorts/lacy_live_2',
    submission_status: 'failed',
    external_submission_id: null,
    response_payload: JSON.stringify({ error: 'Network timeout' }),
    reward_amount: 0.0
  });

  await campaignManager.retryPendingSubmissions();

  const retried = db.prepare('SELECT * FROM bounty_submissions WHERE id = ?').get('sub_failed_1');
  assert.equal(retried.submission_status, 'submitted');
  assert.ok(retried.external_submission_id.startsWith('MOCK_SUB_'));

  // Test resolveAuthToken with sibling campaign fallback
  dbOps.insertCampaign(db, {
    id: 'camp_sibling_with_token',
    name: 'Sibling CR Campaign',
    platform_type: 'webhook',
    endpoint_url: 'https://contentrewards.com/api/submission/submissions',
    auth_token_encrypted: 'mock_encrypted_token'
  });
  dbOps.insertCampaign(db, {
    id: 'camp_no_token',
    name: 'No Token CR Campaign',
    platform_type: 'webhook',
    endpoint_url: 'https://contentrewards.com/api/submission/submissions',
    auth_token_encrypted: null
  });
  // Verify ON CONFLICT update works without throwing unique constraint error
  dbOps.insertCampaign(db, {
    id: 'camp_no_token',
    name: 'Updated CR Campaign Name',
    platform_type: 'webhook',
    endpoint_url: 'https://contentrewards.com/api/submission/submissions',
    auth_token_encrypted: null
  });
  const updatedCamp = db.prepare('SELECT * FROM campaigns WHERE id = ?').get('camp_no_token');
  assert.equal(updatedCamp.name, 'Updated CR Campaign Name');
});

test('scan and path sync pipeline: updates folder_path on move and schedules newly scanned clips', async () => {
  const db = createDatabase(':memory:');
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'distro-scan-sync-test-'));
  const folderA = path.join(tempDir, 'folderA');
  const folderB = path.join(tempDir, 'folderB');

  try {
    fs.mkdirSync(folderA, { recursive: true });
    fs.mkdirSync(folderB, { recursive: true });

    // Setup account
    dbOps.insertAccount(db, {
      id: 'acc_scan_test',
      platform: 'youtube',
      handle: '@ScanTester',
      credentials_encrypted: encrypt({ dryRun: true }),
      daily_post_limit: 4
    });

    // Create 2 clips in folderA
    for (let i = 1; i <= 2; i++) {
      const cDir = path.join(folderA, `scan-clip-${i}`);
      fs.mkdirSync(cDir);
      fs.writeFileSync(path.join(cDir, 'meta.json'), JSON.stringify({
        channel: 'creator1',
        topic: `Topic ${i}`,
        copy: { youtube_title: `Title ${i}` }
      }));
      fs.writeFileSync(path.join(cDir, 'reel-9x16.mp4'), Buffer.alloc(2048));
    }

    // First scan on folderA
    let scheduledCount = 0;
    const scan1 = scanOutDirectory(db, folderA, (clip) => {
      const scheduled = scheduleClipForAccounts(db, clip);
      scheduledCount += scheduled.length;
    });

    assert.equal(scan1.scanned, 2);
    assert.equal(scan1.newIngested, 2);
    assert.equal(scheduledCount, 2);

    const clip1A = dbOps.getClipByName(db, 'scan-clip-1');
    assert.equal(clip1A.folder_path, path.join(folderA, 'scan-clip-1'));

    // Move scan-clip-1 from folderA to folderB
    const movedClip1Dir = path.join(folderB, 'scan-clip-1');
    fs.renameSync(path.join(folderA, 'scan-clip-1'), movedClip1Dir);

    // Also create a brand new clip in folderB
    const clip3Dir = path.join(folderB, 'scan-clip-3');
    fs.mkdirSync(clip3Dir);
    fs.writeFileSync(path.join(clip3Dir, 'meta.json'), JSON.stringify({
      channel: 'creator1',
      topic: 'Topic 3',
      copy: { youtube_title: 'Title 3' }
    }));
    fs.writeFileSync(path.join(clip3Dir, 'reel-9x16.mp4'), Buffer.alloc(2048));

    // Scan folderB
    let scheduledCount2 = 0;
    const scan2 = scanOutDirectory(db, folderB, (clip) => {
      const scheduled = scheduleClipForAccounts(db, clip);
      scheduledCount2 += scheduled.length;
    });

    assert.equal(scan2.scanned, 2);
    assert.equal(scan2.newIngested, 1); // Only clip 3 is new
    assert.equal(scheduledCount2, 1); // Only clip 3 gets newly scheduled; clip 1 was already scheduled

    // Verify clip 1's folder_path in DB was updated to folderB!
    const clip1Updated = dbOps.getClipByName(db, 'scan-clip-1');
    assert.equal(clip1Updated.folder_path, movedClip1Dir);

    // Verify posts table join gets the updated folder_path
    const postsForClip1 = db.prepare(`
      SELECT p.*, c.folder_path
      FROM posts p
      JOIN clips c ON p.clip_id = c.id
      WHERE c.clip_name = 'scan-clip-1'
    `).all();
    assert.equal(postsForClip1.length, 1);
    assert.equal(postsForClip1[0].folder_path, movedClip1Dir);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('clip-centric queue API and multi-platform publishing', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'distro-queue-test-'));
  const db = createDatabase(':memory:');

  try {
    // 1. Setup YouTube and Instagram accounts
    dbOps.insertAccount(db, {
      id: 'acc_yt',
      platform: 'youtube',
      handle: '@theclippyclippers_yt',
      credentials_encrypted: encrypt({ dryRun: true }),
      daily_post_limit: 4
    });
    dbOps.insertAccount(db, {
      id: 'acc_ig',
      platform: 'instagram',
      handle: '@theclippyclippers_ig',
      credentials_encrypted: encrypt({ dryRun: true }),
      daily_post_limit: 4
    });

    // 2. Create 3 clips in folder
    for (let i = 1; i <= 3; i++) {
      const clipDir = path.join(tempDir, `clip-test-0${i}`);
      fs.mkdirSync(clipDir);
      fs.writeFileSync(path.join(clipDir, 'meta.json'), JSON.stringify({
        channel: 'kaicenat',
        topic: `GTA 6 Highlight ${i}`,
        copy: {
          youtube_title: `GTA 6 Highlight ${i} #shorts`,
          instagram_caption: `Wild moment ${i}`,
          hashtags: '#gta6 #viral'
        }
      }));
      fs.writeFileSync(path.join(clipDir, 'reel-9x16.mp4'), Buffer.alloc(1024));
    }

    // 3. Scan and schedule
    scanOutDirectory(db, tempDir, (clip) => {
      scheduleClipForAccounts(db, clip, {
        minIntervalMinutes: 60,
        minJitterMinutes: 0,
        maxJitterMinutes: 0
      });
    });

    // 4. Verify posts table has 6 posts (3 clips * 2 platforms)
    const allPosts = db.prepare('SELECT * FROM posts').all();
    assert.equal(allPosts.length, 6);

    // 5. Query clip-centric queue
    const queue = dbOps.getClipQueue(db, tempDir);
    assert.equal(queue.total, 3);
    assert.equal(queue.items.length, 3); // EXACTLY 3 items (1 per clip), NOT 6 posts!

    for (const item of queue.items) {
      assert.ok(item.clip_id);
      assert.ok(item.clip_name);
      assert.ok(item.title);
      assert.equal(item.streamer, 'kaicenat');
      assert.equal(item.overall_status, 'scheduled');
      assert.ok(item.scheduled_at);
      assert.ok(item.platforms.youtube);
      assert.ok(item.platforms.instagram);

      assert.equal(item.platforms.youtube.account_handle, '@theclippyclippers_yt');
      assert.equal(item.platforms.youtube.status, 'scheduled');
      assert.equal(item.platforms.instagram.account_handle, '@theclippyclippers_ig');
      assert.equal(item.platforms.instagram.status, 'scheduled');
    }

    // 6. Test Multi-Platform publish-now on a clip_id
    const targetClip = queue.items[0];
    const targetPosts = dbOps.getPostsByClipId(db, targetClip.clip_id);
    assert.equal(targetPosts.length, 2);

    // Mark one post as published, one still scheduled
    dbOps.updatePostStatus(db, targetPosts[0].id, {
      status: 'published',
      live_url: 'https://youtube.com/shorts/test_live_url',
      published_at: new Date().toISOString()
    });

    // Re-check overall status: should be 'partial'
    const queuePartial = dbOps.getClipQueue(db, tempDir);
    const updatedClip = queuePartial.items.find(i => i.clip_id === targetClip.clip_id);
    assert.equal(updatedClip.overall_status, 'partial');
    assert.equal(updatedClip.platforms[targetPosts[0].platform].status, 'published');
    assert.equal(updatedClip.platforms[targetPosts[0].platform].live_url, 'https://youtube.com/shorts/test_live_url');
    assert.equal(updatedClip.platforms[targetPosts[1].platform].status, 'scheduled');

    // Publish the second post
    dbOps.updatePostStatus(db, targetPosts[1].id, {
      status: 'published',
      live_url: 'https://instagram.com/reel/test_live_url',
      published_at: new Date().toISOString()
    });

    // Re-check overall status: should be 'published'
    const queuePublished = dbOps.getClipQueue(db, tempDir);
    const publishedClip = queuePublished.items.find(i => i.clip_id === targetClip.clip_id);
    assert.equal(publishedClip.overall_status, 'published');

  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
