import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { CLIPPER_OUT } from './config.mjs';
import { dbOps } from './db.mjs';
import { classifyHook } from './hooks_library.mjs';
import { scoreHook } from './hookscore.mjs';
import { formatCopyForPlatform } from './scheduler.mjs';

/**
 * Computes SHA-256 hex digest of a file synchronously using bounded memory.
 */
export function computeFileSha256(filePath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.allocUnsafe(1024 * 1024);
  try {
    let bytesRead = 0;
    while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(buf.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

/**
 * Validates whether a clip directory is complete, rendered, and safe to ingest.
 */
export function inspectClipFolder(folderPath) {
  if (!fs.existsSync(folderPath)) return null;
  const stat = fs.statSync(folderPath);
  if (!stat.isDirectory()) return null;

  const clipName = path.basename(folderPath);
  const metaPath = path.join(folderPath, 'meta.json');
  const videoPath = path.join(folderPath, 'reel-9x16.mp4');

  // Must have meta.json and the rendered reel-9x16.mp4
  if (!fs.existsSync(metaPath) || !fs.existsSync(videoPath)) {
    return null;
  }

  // Check video has non-zero size
  const videoStat = fs.statSync(videoPath);
  if (videoStat.size < 1000) {
    return null; // Too small or empty
  }

  // Ensure no temporary render parts exist in the folder (Clipper uses part-* while rendering)
  const files = fs.readdirSync(folderPath);
  if (files.some(f => f.startsWith('part-'))) {
    return null; // Still actively rendering
  }

  try {
    const metaStat = fs.statSync(metaPath);
    const rawMeta = fs.readFileSync(metaPath, 'utf8');
    const meta = JSON.parse(rawMeta);

    return {
      clip_name: clipName,
      folder_path: path.resolve(folderPath),
      video_path: path.resolve(videoPath),
      meta_path: path.resolve(metaPath),
      video_mtime_ms: videoStat.mtimeMs,
      video_size: videoStat.size,
      meta_mtime_ms: metaStat.mtimeMs,
      meta
    };
  } catch {
    return null; // Corrupted JSON
  }
}

/** meta.json campaign.id as a short safe id, else null. */
export function campaignTagFromMeta(meta) {
  if (meta?.campaign?.kind === 'none') return '__none__'; // just posting: never submitted, no campaign accounts
  const id = meta?.campaign?.id;
  return typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : null;
}

/**
 * Extracts normalized metadata, hook classification, and score from an inspected clip.
 */
export function extractClipMetadata(inspectedClip) {
  const { folder_path, meta } = inspectedClip;
  const rawHook = meta.look?.templateText || meta.look?.hook || meta.copy?.instagram_caption || meta.copy?.tiktok_caption || meta.copy?.youtube_title || '';
  const classified = classifyHook(rawHook);
  const scored = scoreHook(rawHook);
  const hook_template = (meta.look?.template && meta.look?.template !== 'none') ? meta.look.template : classified.name;
  const hook_text = meta.look?.templateText || classified.matched_text || rawHook.split('\n')[0].slice(0, 140);
  const hook_score = scored.score;

  return {
    folder_path,
    streamer: meta.channel || 'unknown',
    topic: meta.topic || null,
    game: meta.copy?.game || null,
    duration_sec: meta.insta?.duration || null,
    spike_score: meta.spike?.score ? Number(meta.spike.score) : null,
    hook_template,
    hook_text,
    hook_score,
    caption_style: meta.look?.captionStyle || null,
    transcript: meta.transcript || null,
    copy_json: meta.copy || {},
    campaign_tag: campaignTagFromMeta(meta)
  };
}

/**
 * Ingests a validated clip into the database, or updates an existing record on re-render.
 */
export function ingestClip(db, inspectedClip) {
  const {
    clip_name,
    folder_path,
    video_path,
    video_mtime_ms = null,
    video_size = null,
    meta_mtime_ms = null,
    meta
  } = inspectedClip;
  const existing = dbOps.getClipByName(db, clip_name);
  const tag = campaignTagFromMeta(meta);

  if (existing) {
    // Pre-migration legacy rows: backfill file fingerprint without flagging a re-render.
    if (existing.video_hash == null) {
      const video_hash = video_path && fs.existsSync(video_path) ? computeFileSha256(video_path) : null;
      const backfill = {
        video_hash,
        video_mtime_ms,
        video_size,
        meta_mtime_ms
      };
      if (existing.folder_path !== folder_path) backfill.folder_path = folder_path;
      if ((existing.campaign_tag || null) !== tag) backfill.campaign_tag = tag;
      dbOps.updateClipMetadata(db, existing.id, backfill);
      const updatedClip = dbOps.getClipById(db, existing.id);
      return { clip: updatedClip, isNew: false };
    }

    const videoStatsChanged = video_mtime_ms !== existing.video_mtime_ms || video_size !== existing.video_size;
    const metaChanged = meta_mtime_ms !== existing.meta_mtime_ms;
    const folderChanged = existing.folder_path !== folder_path;
    const tagChanged = (existing.campaign_tag || null) !== tag;

    if (videoStatsChanged || metaChanged || folderChanged || tagChanged) {
      let newHash = existing.video_hash;
      let videoChanged = false;
      if (videoStatsChanged && video_path && fs.existsSync(video_path)) {
        newHash = computeFileSha256(video_path);
        videoChanged = newHash !== existing.video_hash;
      }

      if (videoChanged || metaChanged || folderChanged || tagChanged) {
        const posts = dbOps.getPostsByClipId(db, existing.id);
        const hasPublished = posts.some(p => p.status === 'published' || !!p.live_url);
        const rerendered_at = existing.rerendered_at || (hasPublished && videoChanged ? new Date().toISOString() : null);

        const extracted = extractClipMetadata(inspectedClip);
        dbOps.updateClipMetadata(db, existing.id, {
          ...extracted,
          video_hash: newHash,
          video_mtime_ms,
          video_size,
          meta_mtime_ms,
          rerendered_at
        });

        const updatedClip = dbOps.getClipById(db, existing.id);

        if (metaChanged) {
          for (const post of posts) {
            if (post.status === 'scheduled' || post.status === 'staged' || post.status === 'paused') {
              const formatted = formatCopyForPlatform(post.platform, meta.copy || {}, updatedClip);
              dbOps.updatePendingPostCopy(db, post.id, formatted);
            }
          }
        }

        return { clip: updatedClip, isNew: false, updated: true };
      }

      // Only video mtime changed with identical content bytes; update mtime so polling stays hash-free.
      if (videoStatsChanged) {
        dbOps.updateClipMetadata(db, existing.id, { video_mtime_ms, video_size });
        return { clip: dbOps.getClipById(db, existing.id), isNew: false };
      }
    }

    return { clip: existing, isNew: false };
  }

  const extracted = extractClipMetadata(inspectedClip);
  const video_hash = video_path && fs.existsSync(video_path) ? computeFileSha256(video_path) : null;
  const clipRecord = {
    id: `clip_${crypto.randomUUID().slice(0, 10)}`,
    clip_name,
    ...extracted,
    ingested_at: new Date().toISOString(),
    video_hash,
    video_mtime_ms,
    video_size,
    meta_mtime_ms,
    rerendered_at: null
  };

  dbOps.insertClip(db, clipRecord);
  return { clip: clipRecord, isNew: true };
}

/**
 * Scans an out/ directory for new clips and ingests them.
 */
export function scanOutDirectory(db, outDir = CLIPPER_OUT, onClipIngested = null) {
  if (!fs.existsSync(outDir)) {
    return { scanned: 0, newIngested: 0, clips: [] };
  }

  const entries = fs.readdirSync(outDir, { withFileTypes: true });
  let scanned = 0;
  let newIngested = 0;
  const results = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    scanned++;
    const folderPath = path.join(outDir, entry.name);
    const inspected = inspectClipFolder(folderPath);
    if (!inspected) continue;

    const { clip, isNew } = ingestClip(db, inspected);
    results.push(clip);
    if (isNew) {
      newIngested++;
      if (typeof onClipIngested === 'function') {
        try {
          onClipIngested(clip, inspected.meta);
        } catch (err) {
          console.error(`Error in onClipIngested for ${clip.clip_name}:`, err.message);
        }
      }
    }
  }

  return { scanned, newIngested, clips: results };
}

/**
 * Starts a polling watcher on the out directory.
 */
export function startWatcher(db, outDir = CLIPPER_OUT, onClipIngested = null, pollIntervalMs = 5000) {
  let isScanning = false;
  const tick = () => {
    if (isScanning) return;
    isScanning = true;
    try {
      scanOutDirectory(db, outDir, onClipIngested);
    } catch (err) {
      console.error('Watcher scan error:', err.message);
    } finally {
      isScanning = false;
    }
  };

  // Immediate initial run
  tick();
  const intervalId = setInterval(tick, pollIntervalMs);

  return {
    stop() {
      clearInterval(intervalId);
    }
  };
}
