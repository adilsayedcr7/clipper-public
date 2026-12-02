import fs from 'node:fs';
import path from 'node:path';
import { cfg, getClipperOutDir, THUMBS_DIR } from './config.mjs';

/**
 * Clean up clips from the campaign/out folder 24 hours after they have been
 * published on BOTH YouTube and Instagram.
 *
 * 1. Preserves the video's thumbnail in THUMBS_DIR so it still displays in Analytics.
 * 2. Deletes the clip directory from disk to reclaim disk space.
 * 3. Preserves all SQLite database records (clips, posts, analytics) for Analytics history.
 *
 * @param {import('better-sqlite3').Database} db
 * @param {object} [options]
 * @param {number} [options.retentionHours=24]
 * @param {string} [options.targetDir]
 * @returns {Array<{clip_id: string, clip_name: string, deleted_path: string}>}
 */
export function cleanupPublishedClips(db, options = {}) {
  const retentionHours = options.retentionHours ?? options.maxAgeHours ?? cfg.autoDeleteAfterHours ?? 24;
  const retentionMs = retentionHours * 60 * 60 * 1000;
  const now = options.now ? new Date(options.now).getTime() : Date.now();
  const currentOut = options.targetDir ? path.resolve(options.targetDir) : getClipperOutDir();
  const thumbsDir = options.thumbsDir ? path.resolve(options.thumbsDir) : THUMBS_DIR;

  const clips = db.prepare(`SELECT * FROM clips`).all();
  const deletedClips = [];

  for (const clip of clips) {
    if (!clip.folder_path) continue;
    const resolvedPath = path.resolve(clip.folder_path);

    // Verify folder exists on disk
    if (!fs.existsSync(resolvedPath)) continue;

    // Safety: ensure resolvedPath is strictly inside currentOut or CLIPPER_ROOT/out
    const isInsideAllowed = resolvedPath === currentOut || resolvedPath.startsWith(currentOut + path.sep);
    if (!isInsideAllowed) continue;

    // Find all posts for this clip
    const posts = db.prepare(`SELECT platform, status, published_at FROM posts WHERE clip_id = ?`).all(clip.id);
    // Keep the folder while any post (TikTok, a second account, a retry) still needs the reel.
    if (posts.some(p => ['scheduled', 'uploading', 'staged', 'paused', 'failed'].includes(p.status))) continue;
    const yt = posts.find(p => p.platform === 'youtube');
    const ig = posts.find(p => p.platform === 'instagram');

    // Must be posted on BOTH YouTube and Instagram
    if (!yt || !ig) continue;
    if (yt.status !== 'published' || ig.status !== 'published') continue;
    if (!yt.published_at || !ig.published_at) continue;

    const ytPubTime = new Date(yt.published_at).getTime();
    const igPubTime = new Date(ig.published_at).getTime();
    if (isNaN(ytPubTime) || isNaN(igPubTime)) continue;

    const latestPubTime = Math.max(ytPubTime, igPubTime);
    const elapsedMs = now - latestPubTime;

    if (elapsedMs >= retentionMs) {
      // 1. Preserve thumbnail in thumbsDir for Analytics display
      try {
        fs.mkdirSync(thumbsDir, { recursive: true });
        const localThumb = path.join(resolvedPath, 'thumb.jpg');
        if (fs.existsSync(localThumb)) {
          const destThumb = path.join(thumbsDir, `${clip.id}.jpg`);
          fs.copyFileSync(localThumb, destThumb);
          // Also save by clip_name for fallback lookup
          if (clip.clip_name) {
            fs.copyFileSync(localThumb, path.join(thumbsDir, `${clip.clip_name}.jpg`));
          }
        }
      } catch (err) {
        console.warn(`[Cleanup] Failed to cache thumbnail for ${clip.clip_name}:`, err.message);
      }

      // 2. Remove folder from disk
      try {
        fs.rmSync(resolvedPath, { recursive: true, force: true });
        console.log(`[Cleanup] Auto-deleted published clip folder (24h after YT & IG): ${clip.clip_name}`);
        deletedClips.push({
          clip_id: clip.id,
          clip_name: clip.clip_name,
          deleted_path: resolvedPath
        });
      } catch (err) {
        console.error(`[Cleanup] Error deleting folder ${resolvedPath}:`, err.message);
      }
    }
  }

  deletedClips.deletedCount = deletedClips.length;
  return deletedClips;
}
