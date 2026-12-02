import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createDatabase, dbOps, updateClipFolderPath } from '../../src/db.mjs';
import { inspectClipFolder, scanOutDirectory, ingestClip } from '../../src/watcher.mjs';

test('watcher ingests valid clips and rejects incomplete ones', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'distro-watch-test-'));
  const db = createDatabase(':memory:');

  // 1. Create a complete clip
  const completeDir = path.join(tempDir, 'kai-valid-clip');
  fs.mkdirSync(completeDir);
  fs.writeFileSync(path.join(completeDir, 'meta.json'), JSON.stringify({
    channel: 'kaicenat',
    topic: 'GTA 6 Live',
    copy: { youtube_title: 'GTA 6 Moment', game: 'gta' },
    spike: { score: 3.5 },
    look: { template: 'tiktok_hook', templateText: 'WAIT FOR IT' },
    insta: { duration: 45.0 }
  }));
  // Mock non-empty video file (> 1000 bytes)
  fs.writeFileSync(path.join(completeDir, 'reel-9x16.mp4'), Buffer.alloc(2048));

  // 2. Create an incomplete clip with part-* file
  const renderingDir = path.join(tempDir, 'speed-rendering-clip');
  fs.mkdirSync(renderingDir);
  fs.writeFileSync(path.join(renderingDir, 'meta.json'), JSON.stringify({ channel: 'ishowspeed' }));
  fs.writeFileSync(path.join(renderingDir, 'reel-9x16.mp4'), Buffer.alloc(2048));
  fs.writeFileSync(path.join(renderingDir, 'part-render-01.mp4'), Buffer.alloc(100));

  // Test inspection
  assert.ok(inspectClipFolder(completeDir));
  assert.equal(inspectClipFolder(renderingDir), null);

  // Test scanning
  let callbackFired = false;
  const result = scanOutDirectory(db, tempDir, (clip) => {
    callbackFired = true;
    assert.equal(clip.clip_name, 'kai-valid-clip');
    assert.equal(clip.streamer, 'kaicenat');
  });

  assert.equal(result.scanned, 2);
  assert.equal(result.newIngested, 1);
  assert.equal(callbackFired, true);

  // Verify DB record
  const saved = dbOps.getClipByName(db, 'kai-valid-clip');
  assert.ok(saved);
  assert.equal(saved.hook_template, 'tiktok_hook');

  // Second scan should not duplicate
  const secondResult = scanOutDirectory(db, tempDir);
  assert.equal(secondResult.newIngested, 0);

  // Clean up tempDir
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('folder configuration and custom folder scanning', async () => {
  const { cfg, getClipperOutDir, saveSettings, CLIPPER_OUT } = await import('../../src/config.mjs');
  
  // Default is CLIPPER_OUT
  assert.equal(typeof getClipperOutDir(), 'string');

  const customDir = fs.mkdtempSync(path.join(os.tmpdir(), 'custom-out-'));
  const originalDir = cfg.clipperOutDir;

  try {
    saveSettings({ clipperOutDir: customDir });
    assert.equal(getClipperOutDir(), path.resolve(customDir));

    const db = createDatabase(':memory:');
    const clipDir = path.join(customDir, 'custom-test-clip');
    fs.mkdirSync(clipDir);
    fs.writeFileSync(path.join(clipDir, 'meta.json'), JSON.stringify({ channel: 'test_creator' }));
    fs.writeFileSync(path.join(clipDir, 'reel-9x16.mp4'), Buffer.alloc(2048));

    const scanResult = scanOutDirectory(db, getClipperOutDir());
    assert.equal(scanResult.scanned, 1);
    assert.equal(scanResult.newIngested, 1);
    assert.equal(scanResult.clips[0].clip_name, 'custom-test-clip');
  } finally {
    saveSettings({ clipperOutDir: originalDir || CLIPPER_OUT });
    fs.rmSync(customDir, { recursive: true, force: true });
  }
});

test('purgeScheduledPostsNotInFolder removes pending posts from inactive folder while preserving published', () => {
  const db = createDatabase(':memory:');
  const tempDirA = fs.mkdtempSync(path.join(os.tmpdir(), 'folder-a-'));
  const tempDirB = fs.mkdtempSync(path.join(os.tmpdir(), 'folder-b-'));

  try {
    // Ingest clip A in folder A
    const clipADir = path.join(tempDirA, 'clip-a');
    fs.mkdirSync(clipADir);
    fs.writeFileSync(path.join(clipADir, 'meta.json'), JSON.stringify({ channel: 'streamerA' }));
    fs.writeFileSync(path.join(clipADir, 'reel-9x16.mp4'), Buffer.alloc(2048));

    // Ingest clip B in folder B
    const clipBDir = path.join(tempDirB, 'clip-b');
    fs.mkdirSync(clipBDir);
    fs.writeFileSync(path.join(clipBDir, 'meta.json'), JSON.stringify({ channel: 'streamerB' }));
    fs.writeFileSync(path.join(clipBDir, 'reel-9x16.mp4'), Buffer.alloc(2048));

    scanOutDirectory(db, tempDirA);
    scanOutDirectory(db, tempDirB);

    const clipA = dbOps.getClipByName(db, 'clip-a');
    const clipB = dbOps.getClipByName(db, 'clip-b');

    // Create an account
    dbOps.insertAccount(db, {
      id: 'acc_test_purge',
      platform: 'youtube',
      handle: '@tester',
      credentials_encrypted: 'dummy',
      status: 'active'
    });

    // Schedule post for Clip A (Folder A)
    dbOps.schedulePost(db, {
      id: 'post_a',
      clip_id: clipA.id,
      account_id: 'acc_test_purge',
      platform: 'youtube',
      status: 'scheduled',
      title: 'Post A',
      scheduled_at: new Date().toISOString()
    });

    // Schedule post for Clip B (Folder B)
    dbOps.schedulePost(db, {
      id: 'post_b',
      clip_id: clipB.id,
      account_id: 'acc_test_purge',
      platform: 'youtube',
      status: 'scheduled',
      title: 'Post B',
      scheduled_at: new Date().toISOString()
    });

    // Mark another post for Clip A as published
    dbOps.insertAccount(db, {
      id: 'acc_test_purge2',
      platform: 'instagram',
      handle: '@tester_ig',
      credentials_encrypted: 'dummy',
      status: 'active'
    });
    dbOps.schedulePost(db, {
      id: 'post_a_published',
      clip_id: clipA.id,
      account_id: 'acc_test_purge2',
      platform: 'instagram',
      status: 'published',
      title: 'Post A Published',
      scheduled_at: new Date().toISOString(),
      live_url: 'https://instagram.com/p/test'
    });

    // User switches to Folder B: Folder A scheduled posts must be purged!
    const purged = dbOps.purgeScheduledPostsNotInFolder(db, tempDirB);
    assert.equal(purged, 1); // Only post_a was purged!

    // Verify post_a is deleted
    assert.equal(dbOps.getPostById(db, 'post_a'), undefined);

    // Verify post_b (in Folder B) is still scheduled
    assert.ok(dbOps.getPostById(db, 'post_b'));

    // Verify published post for clip A is preserved
    const publishedPost = dbOps.getPostById(db, 'post_a_published');
    assert.ok(publishedPost);
    assert.equal(publishedPost.status, 'published');
  } finally {
    fs.rmSync(tempDirA, { recursive: true, force: true });
    fs.rmSync(tempDirB, { recursive: true, force: true });
  }
});

test('ingestClip updates folder_path when clip is moved, and updateClipFolderPath helper works', () => {
  const db = createDatabase(':memory:');
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clip-move-test-'));
  const origPath = path.join(tempDir, 'out', 'my-clip');
  const movedPath = path.join(tempDir, 'out', 'campaigns', 'my-clip');

  try {
    fs.mkdirSync(origPath, { recursive: true });
    fs.writeFileSync(path.join(origPath, 'meta.json'), JSON.stringify({
      channel: 'streamer_x',
      topic: 'Topic 1'
    }));
    fs.writeFileSync(path.join(origPath, 'reel-9x16.mp4'), Buffer.alloc(2048));

    // Initial inspection and ingest
    const inspectedOrig = inspectClipFolder(origPath);
    assert.ok(inspectedOrig);
    const { clip: initialClip, isNew: isNew1 } = ingestClip(db, inspectedOrig);
    assert.equal(isNew1, true);
    assert.equal(initialClip.folder_path, origPath);

    // Verify in DB
    const saved1 = dbOps.getClipByName(db, 'my-clip');
    assert.equal(saved1.folder_path, origPath);

    // Test updateClipFolderPath helper directly
    updateClipFolderPath(db, initialClip.id, '/test/direct/path');
    const helperUpdated = dbOps.getClipByName(db, 'my-clip');
    assert.equal(helperUpdated.folder_path, '/test/direct/path');

    // Move the folder on disk
    fs.mkdirSync(path.dirname(movedPath), { recursive: true });
    fs.renameSync(origPath, movedPath);

    // Ingest from new moved location
    const inspectedMoved = inspectClipFolder(movedPath);
    assert.ok(inspectedMoved);
    const { clip: movedClip, isNew: isNew2 } = ingestClip(db, inspectedMoved);
    assert.equal(isNew2, false);
    assert.equal(movedClip.folder_path, movedPath);

    // Verify DB record has the updated folder_path
    const saved2 = dbOps.getClipByName(db, 'my-clip');
    assert.equal(saved2.folder_path, movedPath);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
