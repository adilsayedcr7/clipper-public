import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createDatabase, dbOps } from '../../src/db.mjs';
import { scanOutDirectory, ingestClip, inspectClipFolder, computeFileSha256 } from '../../src/watcher.mjs';

function makeClipFiles(dir, { meta, videoBytes }) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta));
  fs.writeFileSync(path.join(dir, 'reel-9x16.mp4'), videoBytes);
}

test('Test 1: re-rendered scheduled clip updates existing clip and pending posts without duplicating or touching uploading/published posts', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'distro-rerender-1-'));
  const db = createDatabase(':memory:');

  try {
    const clipDir = path.join(tempDir, 'kai-rerender-clip');
    const v1Bytes = Buffer.alloc(2048, 0x11);
    const v1Hash = computeFileSha256Write(clipDir, v1Bytes, {
      channel: 'kaicenat',
      topic: 'Old Topic',
      copy: {
        youtube_title: 'Old YT Title',
        youtube_description: 'Old YT Desc',
        instagram_caption: 'Old IG Caption',
        hashtags: '#old #gaming'
      },
      look: { template: 'tiktok_hook', templateText: 'OLD HOOK TEXT', captionStyle: 'pop' },
      insta: { duration: 30 }
    });

    const firstScan = scanOutDirectory(db, tempDir);
    assert.equal(firstScan.newIngested, 1);

    const clipBefore = dbOps.getClipByName(db, 'kai-rerender-clip');
    assert.ok(clipBefore);
    assert.equal(clipBefore.video_hash, v1Hash);
    assert.equal(clipBefore.hook_template, 'tiktok_hook');
    assert.equal(clipBefore.hook_text, 'OLD HOOK TEXT');
    assert.equal(clipBefore.rerendered_at, null);

    // Insert accounts and posts: one scheduled (youtube), one uploading (instagram)
    dbOps.insertAccount(db, {
      id: 'acc_yt_1',
      platform: 'youtube',
      handle: '@kai_yt',
      credentials_encrypted: 'enc',
      status: 'active'
    });
    dbOps.insertAccount(db, {
      id: 'acc_ig_1',
      platform: 'instagram',
      handle: '@kai_ig',
      credentials_encrypted: 'enc',
      status: 'active'
    });

    dbOps.schedulePost(db, {
      id: 'post_sched_yt',
      clip_id: clipBefore.id,
      account_id: 'acc_yt_1',
      platform: 'youtube',
      status: 'scheduled',
      title: 'Old YT Title #shorts',
      description: 'Old YT Desc\n#old #gaming\nStreamer: kaicenat',
      hashtags: '#old #gaming',
      scheduled_at: new Date(Date.now() + 3600_000).toISOString()
    });

    dbOps.schedulePost(db, {
      id: 'post_uploading_ig',
      clip_id: clipBefore.id,
      account_id: 'acc_ig_1',
      platform: 'instagram',
      status: 'uploading',
      title: 'Frozen Uploading Title',
      description: 'Frozen Uploading Desc',
      hashtags: '#old #gaming',
      scheduled_at: new Date(Date.now() + 3600_000).toISOString()
    });

    // Re-render video bytes & meta.json with bumped mtimes
    const v2Bytes = Buffer.alloc(2400, 0x22);
    const futureTime = new Date(Date.now() + 5000);
    fs.writeFileSync(path.join(clipDir, 'reel-9x16.mp4'), v2Bytes);
    fs.writeFileSync(path.join(clipDir, 'meta.json'), JSON.stringify({
      channel: 'kaicenat',
      topic: 'New Topic',
      copy: {
        youtube_title: 'New Viral YT Title',
        youtube_description: 'New YT Desc',
        instagram_caption: 'New IG Caption',
        hashtags: '#new #viral'
      },
      look: { template: 'x_dark', templateText: 'NEW HOOK TEXT', captionStyle: 'word' },
      insta: { duration: 42 }
    }));
    fs.utimesSync(path.join(clipDir, 'reel-9x16.mp4'), futureTime, futureTime);
    fs.utimesSync(path.join(clipDir, 'meta.json'), futureTime, futureTime);

    const v2Hash = computeFileSha256(path.join(clipDir, 'reel-9x16.mp4'));
    assert.notEqual(v2Hash, v1Hash);

    const secondScan = scanOutDirectory(db, tempDir);
    assert.equal(secondScan.newIngested, 0);

    const allClips = db.prepare('SELECT * FROM clips').all();
    assert.equal(allClips.length, 1);

    const clipAfter = allClips[0];
    assert.equal(clipAfter.id, clipBefore.id);
    assert.equal(clipAfter.video_hash, v2Hash);
    assert.equal(clipAfter.hook_template, 'x_dark');
    assert.equal(clipAfter.hook_text, 'NEW HOOK TEXT');
    assert.equal(clipAfter.caption_style, 'word');
    assert.equal(JSON.parse(clipAfter.copy_json).youtube_title, 'New Viral YT Title');
    assert.equal(clipAfter.rerendered_at, null);

    // Scheduled post copy must be updated
    const ytPost = dbOps.getPostById(db, 'post_sched_yt');
    assert.equal(ytPost.status, 'scheduled');
    assert.equal(ytPost.title, 'New Viral YT Title #shorts');
    assert.ok(ytPost.description.includes('New YT Desc'));
    assert.equal(ytPost.hashtags, '#new #viral');

    // Uploading post must NOT be touched
    const igPost = dbOps.getPostById(db, 'post_uploading_ig');
    assert.equal(igPost.status, 'uploading');
    assert.equal(igPost.title, 'Frozen Uploading Title');
    assert.equal(igPost.description, 'Frozen Uploading Desc');
    assert.equal(igPost.hashtags, '#old #gaming');
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('Test 2: re-rendered clip with a published post sets rerendered_at and flags rerendered_after_posting in queue', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'distro-rerender-2-'));
  const db = createDatabase(':memory:');

  try {
    const clipDir = path.join(tempDir, 'kai-published-clip');
    makeClipFiles(clipDir, {
      meta: {
        channel: 'kaicenat',
        topic: 'Published Moment',
        copy: { youtube_title: 'Published Title', hashtags: '#kai' },
        look: { template: 'tiktok_hook', templateText: 'ORIGINAL HOOK' }
      },
      videoBytes: Buffer.alloc(2048, 0x33)
    });

    const firstScan = scanOutDirectory(db, tempDir);
    assert.equal(firstScan.newIngested, 1);
    const clip = dbOps.getClipByName(db, 'kai-published-clip');

    dbOps.insertAccount(db, {
      id: 'acc_yt_pub',
      platform: 'youtube',
      handle: '@kai_pub',
      credentials_encrypted: 'enc',
      status: 'active'
    });
    dbOps.schedulePost(db, {
      id: 'post_pub_1',
      clip_id: clip.id,
      account_id: 'acc_yt_pub',
      platform: 'youtube',
      status: 'published',
      title: 'Published Title #shorts',
      description: 'Original Published Desc',
      hashtags: '#kai',
      scheduled_at: new Date().toISOString(),
      published_at: new Date().toISOString(),
      live_url: 'https://youtube.com/shorts/abc123'
    });

    // Re-render video bytes
    const futureTime = new Date(Date.now() + 5000);
    fs.writeFileSync(path.join(clipDir, 'reel-9x16.mp4'), Buffer.alloc(2560, 0x44));
    fs.utimesSync(path.join(clipDir, 'reel-9x16.mp4'), futureTime, futureTime);

    const inspected = inspectClipFolder(clipDir);
    const res = ingestClip(db, inspected);
    assert.equal(res.isNew, false);
    assert.equal(res.updated, true);
    assert.ok(res.clip.rerendered_at);

    // Published post stays published and its copy is untouched
    const pubPost = dbOps.getPostById(db, 'post_pub_1');
    assert.equal(pubPost.status, 'published');
    assert.equal(pubPost.title, 'Published Title #shorts');
    assert.equal(pubPost.description, 'Original Published Desc');

    // Queue flags rerendered_after_posting: true
    const queue = dbOps.getClipQueue(db, tempDir);
    assert.equal(queue.total, 1);
    assert.equal(queue.items[0].clip_id, clip.id);
    assert.ok(queue.items[0].rerendered_at);
    assert.equal(queue.items[0].rerendered_after_posting, true);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('Test 3: unchanged clip re-scan and pre-migration legacy backfill do not set rerendered_at or rerendered_after_posting', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'distro-rerender-3-'));
  const db = createDatabase(':memory:');

  try {
    // 3a. Normal unchanged clip re-scan
    const clipDir = path.join(tempDir, 'unchanged-clip');
    makeClipFiles(clipDir, {
      meta: { channel: 'streamer1', topic: 'Steady Clip', copy: { youtube_title: 'Steady' } },
      videoBytes: Buffer.alloc(2048, 0x55)
    });
    scanOutDirectory(db, tempDir);
    const initial = dbOps.getClipByName(db, 'unchanged-clip');
    assert.ok(initial.video_hash);
    assert.equal(initial.rerendered_at, null);

    // Re-scan untouched
    const rescan = scanOutDirectory(db, tempDir);
    assert.equal(rescan.newIngested, 0);
    const afterRescan = dbOps.getClipByName(db, 'unchanged-clip');
    assert.equal(afterRescan.rerendered_at, null);

    // 3b. Pre-migration legacy row (video_hash: null) with an already-published post
    const legacyDir = path.join(tempDir, 'legacy-clip');
    makeClipFiles(legacyDir, {
      meta: { channel: 'streamer2', topic: 'Legacy Clip', copy: { youtube_title: 'Legacy' } },
      videoBytes: Buffer.alloc(2048, 0x66)
    });
    dbOps.insertClip(db, {
      id: 'clip_legacy_1',
      clip_name: 'legacy-clip',
      folder_path: legacyDir,
      streamer: 'streamer2',
      topic: 'Legacy Clip',
      copy_json: { youtube_title: 'Legacy' },
      video_hash: null
    });
    dbOps.insertAccount(db, {
      id: 'acc_legacy',
      platform: 'youtube',
      handle: '@legacy',
      credentials_encrypted: 'enc',
      status: 'active'
    });
    dbOps.schedulePost(db, {
      id: 'post_legacy_pub',
      clip_id: 'clip_legacy_1',
      account_id: 'acc_legacy',
      platform: 'youtube',
      status: 'published',
      title: 'Legacy #shorts',
      scheduled_at: new Date().toISOString(),
      live_url: 'https://youtube.com/shorts/legacy1'
    });

    const legacyScan = scanOutDirectory(db, tempDir);
    assert.equal(legacyScan.newIngested, 0);

    const backfilled = dbOps.getClipById(db, 'clip_legacy_1');
    assert.equal(backfilled.video_hash, computeFileSha256(path.join(legacyDir, 'reel-9x16.mp4')));
    assert.equal(backfilled.rerendered_at, null);

    const queue = dbOps.getClipQueue(db, tempDir);
    const legacyQueueItem = queue.items.find(i => i.clip_id === 'clip_legacy_1');
    assert.ok(legacyQueueItem);
    assert.equal(legacyQueueItem.rerendered_at, null);
    assert.equal(legacyQueueItem.rerendered_after_posting, false);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

function computeFileSha256Write(dir, videoBytes, meta) {
  makeClipFiles(dir, { meta, videoBytes });
  return computeFileSha256(path.join(dir, 'reel-9x16.mp4'));
}
