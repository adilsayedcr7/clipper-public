import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DB_PATH } from './config.mjs';
import { classifyHook } from './hooks_library.mjs';
import { scoreHook } from './hookscore.mjs';

export function createDatabase(dbPath = DB_PATH) {
  const db = new DatabaseSync(dbPath);

  // Enable WAL mode and foreign keys for durability and performance
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  // Initialize tables according to DATABASE.md
  db.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY,
      platform TEXT NOT NULL,
      handle TEXT NOT NULL,
      account_name TEXT,
      credentials_encrypted TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      daily_post_limit INTEGER DEFAULT 4,
      posts_today INTEGER DEFAULT 0,
      streamer_filter TEXT,
      quota_reset_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS clips (
      id TEXT PRIMARY KEY,
      clip_name TEXT NOT NULL UNIQUE,
      folder_path TEXT NOT NULL,
      streamer TEXT NOT NULL,
      topic TEXT,
      game TEXT,
      duration_sec REAL,
      spike_score REAL,
      hook_template TEXT,
      hook_text TEXT,
      caption_style TEXT,
      transcript TEXT,
      copy_json TEXT,
      ingested_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS posts (
      id TEXT PRIMARY KEY,
      clip_id TEXT NOT NULL REFERENCES clips(id) ON DELETE CASCADE,
      account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      platform TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'staged',
      title TEXT NOT NULL,
      description TEXT,
      hashtags TEXT,
      scheduled_at TEXT NOT NULL,
      published_at TEXT,
      platform_media_id TEXT,
      live_url TEXT,
      error_message TEXT,
      retries INTEGER DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(clip_id, account_id)
    );

    CREATE TABLE IF NOT EXISTS campaigns (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      platform_type TEXT NOT NULL,
      endpoint_url TEXT NOT NULL,
      auth_token_encrypted TEXT,
      creator_handle TEXT,
      streamer_filter TEXT,
      payload_template TEXT,
      min_views_required INTEGER DEFAULT 0,
      payout_per_view REAL DEFAULT 0.0,
      is_active INTEGER DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bounty_submissions (
      id TEXT PRIMARY KEY,
      post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
      clip_id TEXT NOT NULL REFERENCES clips(id),
      live_url TEXT NOT NULL,
      submission_status TEXT NOT NULL DEFAULT 'pending',
      external_submission_id TEXT,
      response_payload TEXT,
      submitted_at TEXT,
      verified_at TEXT,
      reward_amount REAL DEFAULT 0.0,
      UNIQUE(post_id, campaign_id)
    );

    CREATE TABLE IF NOT EXISTS analytics (
      id TEXT PRIMARY KEY,
      post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      clip_id TEXT NOT NULL REFERENCES clips(id),
      views INTEGER DEFAULT 0,
      likes INTEGER DEFAULT 0,
      comments INTEGER DEFAULT 0,
      shares INTEGER DEFAULT 0,
      retention_avg_pct REAL,
      raw_stats_json TEXT,
      checked_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hook_performance (
      id TEXT PRIMARY KEY,
      hook_template TEXT NOT NULL,
      streamer TEXT NOT NULL,
      sample_count INTEGER NOT NULL DEFAULT 0,
      avg_views REAL NOT NULL DEFAULT 0.0,
      avg_likes REAL NOT NULL DEFAULT 0.0,
      top_performing_clip_id TEXT,
      recommendation_score REAL NOT NULL DEFAULT 0.0,
      updated_at TEXT NOT NULL,
      UNIQUE(hook_template, streamer)
    );

    CREATE INDEX IF NOT EXISTS idx_posts_status_scheduled_at ON posts(status, scheduled_at);
    CREATE INDEX IF NOT EXISTS idx_bounties_status ON bounty_submissions(submission_status);
    CREATE INDEX IF NOT EXISTS idx_analytics_clip_id ON analytics(clip_id);
  `);

  // Auto-migration: check if streamer_filter exists in accounts
  const accountCols = db.prepare('PRAGMA table_info(accounts)').all().map(c => c.name);
  if (!accountCols.includes('streamer_filter')) {
    db.exec('ALTER TABLE accounts ADD COLUMN streamer_filter TEXT;');
  }

  const campCols = db.prepare('PRAGMA table_info(campaigns)').all().map(c => c.name);
  if (!campCols.includes('payload_template')) {
    db.exec('ALTER TABLE campaigns ADD COLUMN payload_template TEXT;');
  }
  // 'streamer' (matched by streamer name, as always) or 'brand' (receives only clips tagged with its id).
  if (!campCols.includes('kind')) {
    db.exec("ALTER TABLE campaigns ADD COLUMN kind TEXT NOT NULL DEFAULT 'streamer';");
  }

  // Rules read from the campaign's own page (text, links, channel handles) and the closed state. Never cookies or tokens.
  for (const [col, ddl] of [
    ['rules_text', 'TEXT'], ['rules_urls', 'TEXT'], ['rules_fetched_at', 'TEXT'], ['channel_handles', 'TEXT'],
    ['submissions_closed', 'INTEGER NOT NULL DEFAULT 0'], ['closed_seen_at', 'TEXT'],
    // Per-campaign accounts (JSON array of account ids; null = any account), the dedicated flag, and the comment to post.
    ['account_ids', 'TEXT'], ['dedicated', 'INTEGER NOT NULL DEFAULT 0'], ['comment_text', 'TEXT']
  ]) {
    if (!campCols.includes(col)) db.exec(`ALTER TABLE campaigns ADD COLUMN ${col} ${ddl};`);
  }

  // YouTube's own verdict on a published post (null, 'processing' or 'removed'). The post's status stays 'published'
  // so nothing retries, re-uploads or changes the clip files because of it.
  const postCols = db.prepare('PRAGMA table_info(posts)').all().map(c => c.name);
  if (!postCols.includes('yt_state')) {
    db.exec('ALTER TABLE posts ADD COLUMN yt_state TEXT;');
  }
  if (!postCols.includes('yt_state_checked_at')) {
    db.exec('ALTER TABLE posts ADD COLUMN yt_state_checked_at TEXT;');
  }

  // Campaign comment state of a published post: null, 'posted, pin manually' or 'manual'. Never changes the post status.
  for (const [col, ddl] of [['comment_status', 'TEXT'], ['comment_text', 'TEXT'], ['comment_attempts', 'INTEGER NOT NULL DEFAULT 0']]) {
    if (!postCols.includes(col)) db.exec(`ALTER TABLE posts ADD COLUMN ${col} ${ddl};`);
  }

  const clipCols = db.prepare('PRAGMA table_info(clips)').all().map(c => c.name);
  if (!clipCols.includes('hook_score')) {
    db.exec('ALTER TABLE clips ADD COLUMN hook_score INTEGER;');
  }
  // The brand campaign this clip was made for (meta.json campaign.id), or null.
  if (!clipCols.includes('campaign_tag')) {
    db.exec('ALTER TABLE clips ADD COLUMN campaign_tag TEXT;');
  }
  for (const [col, ddl] of [
    ['video_hash', 'TEXT'],
    ['video_mtime_ms', 'REAL'],
    ['video_size', 'INTEGER'],
    ['meta_mtime_ms', 'REAL'],
    ['rerendered_at', 'TEXT']
  ]) {
    if (!clipCols.includes(col)) db.exec(`ALTER TABLE clips ADD COLUMN ${col} ${ddl};`);
  }

  backfillHookClassification(db);

  return db;
}

/**
 * Ensures all clips have classified hook templates and hook scores.
 */
export function backfillHookClassification(db) {
  try {
    const unclassified = db.prepare(`
      SELECT id, clip_name, hook_template, hook_text, copy_json
      FROM clips
      WHERE hook_template IS NULL OR hook_template = 'none' OR hook_score IS NULL
    `).all();

    if (!unclassified || unclassified.length === 0) return 0;

    const updateStmt = db.prepare(`
      UPDATE clips
      SET hook_template = ?, hook_text = ?, hook_score = ?
      WHERE id = ?
    `);

    let count = 0;
    for (const c of unclassified) {
      let copy = {};
      try { copy = JSON.parse(c.copy_json || '{}'); } catch (_) {}
      const candidate = c.hook_text || copy.instagram_caption || copy.tiktok_caption || copy.youtube_title || c.clip_name || '';
      const formula = classifyHook(candidate);
      const score = scoreHook(candidate);
      const hookName = (c.hook_template && c.hook_template !== 'none') ? c.hook_template : formula.name;
      const hookText = c.hook_text || formula.matched_text || candidate.split('\n')[0].slice(0, 140);
      updateStmt.run(hookName, hookText, score.score, c.id);
      count++;
    }
    return count;
  } catch (_) {
    return 0;
  }
}

// Default singleton instance
let defaultDbInstance = null;

export function getDb() {
  if (!defaultDbInstance) {
    defaultDbInstance = createDatabase();
  }
  return defaultDbInstance;
}

/**
 * Helper repository methods
 */
export const dbOps = {
  // Accounts
  insertAccount(db, account) {
    const stmt = db.prepare(`
      INSERT INTO accounts (id, platform, handle, account_name, credentials_encrypted, status, daily_post_limit, streamer_filter, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const now = new Date().toISOString();
    stmt.run(
      account.id,
      account.platform,
      account.handle,
      account.account_name || account.handle,
      account.credentials_encrypted || null,
      account.status || 'active',
      account.daily_post_limit || 4,
      account.streamer_filter || null,
      account.created_at || now,
      account.updated_at || now
    );
  },

  updateAccount(db, id, updates) {
    const keys = Object.keys(updates);
    if (!keys.length) return;
    const setters = keys.map(k => `${k} = ?`).join(', ');
    const values = Object.values(updates);
    values.push(new Date().toISOString());
    values.push(id);
    db.prepare(`UPDATE accounts SET ${setters}, updated_at = ? WHERE id = ?`).run(...values);
  },

  getAccounts(db, platform = null) {
    if (platform) {
      return db.prepare("SELECT * FROM accounts WHERE platform = ? AND status = 'active'").all(platform);
    }
    return db.prepare("SELECT * FROM accounts WHERE status != 'archived'").all();
  },

  getAccountById(db, id) {
    return db.prepare('SELECT * FROM accounts WHERE id = ?').get(id);
  },

  // Clips
  insertClip(db, clip) {
    const stmt = db.prepare(`
      INSERT OR IGNORE INTO clips (
        id, clip_name, folder_path, streamer, topic, game, duration_sec,
        spike_score, hook_template, hook_text, hook_score, caption_style, transcript, copy_json, ingested_at, campaign_tag,
        video_hash, video_mtime_ms, video_size, meta_mtime_ms, rerendered_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      clip.id,
      clip.clip_name,
      clip.folder_path,
      clip.streamer || null,
      clip.topic || null,
      clip.game || null,
      clip.duration_sec || null,
      clip.spike_score || null,
      clip.hook_template || 'none',
      clip.hook_text || '',
      clip.hook_score ?? null,
      clip.caption_style || null,
      clip.transcript || null,
      clip.copy_json ? (typeof clip.copy_json === 'string' ? clip.copy_json : JSON.stringify(clip.copy_json)) : null,
      clip.ingested_at || new Date().toISOString(),
      clip.campaign_tag || null,
      clip.video_hash || null,
      clip.video_mtime_ms ?? null,
      clip.video_size ?? null,
      clip.meta_mtime_ms ?? null,
      clip.rerendered_at || null
    );
  },

  updateClipMetadata(db, clipId, fields = {}) {
    const allowed = [
      'folder_path', 'streamer', 'topic', 'game', 'duration_sec',
      'spike_score', 'hook_template', 'hook_text', 'hook_score',
      'caption_style', 'transcript', 'copy_json', 'campaign_tag',
      'video_hash', 'video_mtime_ms', 'video_size', 'meta_mtime_ms',
      'rerendered_at'
    ];
    const sets = [];
    const values = [];
    for (const col of allowed) {
      if (!Object.prototype.hasOwnProperty.call(fields, col) || fields[col] === undefined) continue;
      let val = fields[col];
      if (col === 'copy_json' && val !== null && typeof val !== 'string') {
        val = JSON.stringify(val);
      }
      if (col === 'streamer' && !val) {
        val = 'unknown';
      }
      sets.push(`${col} = ?`);
      values.push(val);
    }
    if (sets.length === 0) return;
    values.push(clipId);
    db.prepare(`UPDATE clips SET ${sets.join(', ')} WHERE id = ?`).run(...values);
  },

  setClipCampaignTag(db, clipId, tag) {
    db.prepare('UPDATE clips SET campaign_tag = ? WHERE id = ?').run(tag || null, clipId);
  },

  getClipByName(db, clipName) {
    return db.prepare('SELECT * FROM clips WHERE clip_name = ?').get(clipName);
  },

  getClipById(db, clipId) {
    return db.prepare('SELECT * FROM clips WHERE id = ?').get(clipId);
  },

  listClips(db, limit = 50) {
    return db.prepare('SELECT * FROM clips ORDER BY ingested_at DESC LIMIT ?').all(limit);
  },

  updateClipFolderPath(db, clipId, newPath) {
    db.prepare('UPDATE clips SET folder_path = ? WHERE id = ?').run(newPath, clipId);
  },

  // Posts / Schedule
  schedulePost(db, post) {
    const stmt = db.prepare(`
      INSERT OR REPLACE INTO posts (
        id, clip_id, account_id, platform, status, title, description,
        hashtags, scheduled_at, published_at, live_url, retries, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const now = new Date().toISOString();
    stmt.run(
      post.id,
      post.clip_id,
      post.account_id,
      post.platform,
      post.status || 'scheduled',
      post.title || '',
      post.description || '',
      post.hashtags || '',
      post.scheduled_at || now,
      post.published_at || null,
      post.live_url || null,
      post.retries || 0,
      post.created_at || now,
      post.updated_at || now
    );
  },

  getDuePosts(db, maxTime = new Date().toISOString(), ignoreQuotaReset = false) {
    let sql = `
      SELECT p.*, a.handle as account_handle, a.credentials_encrypted, a.quota_reset_at, c.folder_path, c.clip_name
      FROM posts p
      JOIN accounts a ON p.account_id = a.id
      JOIN clips c ON p.clip_id = c.id
      WHERE p.status = 'scheduled' AND p.scheduled_at <= ? AND a.status = 'active'
    `;
    if (!ignoreQuotaReset) {
      sql += ` AND (a.quota_reset_at IS NULL OR a.quota_reset_at <= ?)`;
      return db.prepare(sql + ` ORDER BY p.scheduled_at ASC`).all(maxTime, maxTime);
    }
    return db.prepare(sql + ` ORDER BY p.scheduled_at ASC`).all(maxTime);
  },

  updatePostStatus(db, postId, updates) {
    const keys = Object.keys(updates);
    if (!keys.length) return;
    const setters = keys.map(k => `${k} = ?`).join(', ');
    const values = Object.values(updates);
    values.push(new Date().toISOString());
    values.push(postId);

    db.prepare(`UPDATE posts SET ${setters}, updated_at = ? WHERE id = ?`).run(...values);
  },

  updatePendingPostCopy(db, postId, formatted = {}) {
    const now = new Date().toISOString();
    return db.prepare(`
      UPDATE posts
      SET title = ?, description = ?, hashtags = ?, updated_at = ?
      WHERE id = ? AND status IN ('scheduled', 'staged', 'paused')
    `).run(
      formatted.title || '',
      formatted.description || '',
      formatted.hashtags || '',
      now,
      postId
    );
  },

  purgeScheduledPostsNotInFolder(db, targetFolder) {
    if (!targetFolder) return 0;
    const resolvedTarget = path.resolve(targetFolder);
    const pending = db.prepare(`
      SELECT p.id, c.folder_path
      FROM posts p
      JOIN clips c ON p.clip_id = c.id
      WHERE p.status IN ('scheduled', 'staged')
    `).all();

    const toDelete = pending.filter(p => {
      if (!p.folder_path) return true;
      const clipDir = path.resolve(p.folder_path);
      const isInside = clipDir === resolvedTarget || clipDir.startsWith(resolvedTarget + path.sep);
      return !isInside || !fs.existsSync(path.join(clipDir, 'reel-9x16.mp4'));
    });

    const deleteStmt = db.prepare('DELETE FROM posts WHERE id = ?');
    for (const post of toDelete) {
      deleteStmt.run(post.id);
    }
    return toDelete.length;
  },

  pauseClips(db, clipIds) {
    const ids = (Array.isArray(clipIds) ? clipIds : [clipIds]).filter(Boolean);
    if (!ids.length) return 0;
    const placeholders = ids.map(() => '?').join(',');
    const stmt = db.prepare(`
      UPDATE posts
      SET status = 'paused', updated_at = ?
      WHERE clip_id IN (${placeholders})
        AND status IN ('scheduled', 'staged', 'failed')
    `);
    const res = stmt.run(new Date().toISOString(), ...ids);
    return res.changes;
  },

  resumeClips(db, clipIds) {
    const ids = (Array.isArray(clipIds) ? clipIds : [clipIds]).filter(Boolean);
    if (!ids.length) return 0;
    const placeholders = ids.map(() => '?').join(',');
    const stmt = db.prepare(`
      UPDATE posts
      SET status = 'scheduled', error_message = NULL, updated_at = ?
      WHERE clip_id IN (${placeholders})
        AND status = 'paused'
    `);
    const res = stmt.run(new Date().toISOString(), ...ids);
    return res.changes;
  },

  getCalendarPosts(db, startIso = null, endIso = null, platform = null, accountId = null) {
    let sql = `
      SELECT p.*, a.handle as account_handle, a.account_name, c.topic, c.streamer, c.clip_name, c.folder_path, c.hook_template
      FROM posts p
      JOIN accounts a ON p.account_id = a.id
      JOIN clips c ON p.clip_id = c.id
      WHERE 1=1
    `;
    const params = [];
    if (startIso) {
      sql += ' AND (p.scheduled_at >= ? OR p.published_at >= ?)';
      params.push(startIso, startIso);
    }
    if (endIso) {
      sql += ' AND (p.scheduled_at <= ? OR p.published_at <= ?)';
      params.push(endIso, endIso);
    }
    if (platform && platform !== 'all') {
      sql += ' AND p.platform = ?';
      params.push(platform);
    }
    if (accountId && accountId !== 'all') {
      sql += ' AND p.account_id = ?';
      params.push(accountId);
    }
    sql += ' ORDER BY COALESCE(p.scheduled_at, p.published_at) ASC';
    return db.prepare(sql).all(...params);
  },

  getPostById(db, postId) {
    return db.prepare(`
      SELECT p.*, a.handle as account_handle, a.account_name, c.topic, c.streamer, c.clip_name, c.folder_path, c.hook_template
      FROM posts p
      JOIN accounts a ON p.account_id = a.id
      JOIN clips c ON p.clip_id = c.id
      WHERE p.id = ?
    `).get(postId);
  },

  getPostsByClipId(db, clipId) {
    return db.prepare(`
      SELECT p.*, a.handle as account_handle, a.credentials_encrypted, c.folder_path, c.clip_name
      FROM posts p
      JOIN accounts a ON p.account_id = a.id
      JOIN clips c ON p.clip_id = c.id
      WHERE p.clip_id = ?
    `).all(clipId);
  },

  getClipQueue(db, targetFolder = null, options = {}) {
    const resolvedTarget = targetFolder ? path.resolve(targetFolder) : null;

    const allClips = db.prepare(`SELECT * FROM clips ORDER BY ingested_at DESC`).all();
    const filteredClips = allClips.filter(c => {
      if (!c.folder_path) return false;
      const pth = path.resolve(c.folder_path);
      if (resolvedTarget && pth !== resolvedTarget && !pth.startsWith(resolvedTarget + path.sep)) {
        return false;
      }
      // The queue strictly shows files currently in the folder on disk when watching a real folder
      if (options.checkDisk !== false) {
        if (resolvedTarget && fs.existsSync(resolvedTarget)) {
          if (!fs.existsSync(pth)) return false;
        } else if (options.checkDisk === true && !fs.existsSync(pth)) {
          return false;
        }
      }
      return true;
    });

    const allPosts = db.prepare(`
      SELECT p.*, a.handle as account_handle
      FROM posts p
      JOIN accounts a ON p.account_id = a.id
    `).all();

    const allSubs = db.prepare(`
      SELECT b.*, c.name as campaign_name, c.platform_type
      FROM bounty_submissions b
      LEFT JOIN campaigns c ON b.campaign_id = c.id
    `).all();

    const subsByPost = new Map();
    const subsByClip = new Map();
    for (const sub of allSubs) {
      if (sub.post_id) {
        if (!subsByPost.has(sub.post_id)) subsByPost.set(sub.post_id, []);
        subsByPost.get(sub.post_id).push(sub);
      }
      if (sub.clip_id) {
        if (!subsByClip.has(sub.clip_id)) subsByClip.set(sub.clip_id, []);
        subsByClip.get(sub.clip_id).push(sub);
      }
    }

    const postsByClip = new Map();
    for (const post of allPosts) {
      if (!postsByClip.has(post.clip_id)) {
        postsByClip.set(post.clip_id, []);
      }
      postsByClip.get(post.clip_id).push(post);
    }

    const items = [];

    for (const clip of filteredClips) {
      const clipPosts = postsByClip.get(clip.id) || [];

      const platforms = {};
      for (const p of clipPosts) {
        const postSubs = subsByPost.get(p.id) || [];
        const latestSub = postSubs.sort((a, b) => new Date(b.submitted_at || 0) - new Date(a.submitted_at || 0))[0] || null;

        platforms[p.platform] = {
          post_id: p.id,
          account_handle: p.account_handle || null,
          status: p.status,
          scheduled_at: p.scheduled_at || null,
          published_at: p.published_at || null,
          live_url: p.live_url || null,
          error_message: p.error_message || null,
          yt_state: p.yt_state || null,
          comment_status: p.comment_status || null,
          comment_text: p.comment_status ? (p.comment_text || null) : null,
          bounty: latestSub ? {
            id: latestSub.id,
            status: latestSub.submission_status,
            campaign_id: latestSub.campaign_id,
            campaign_name: latestSub.campaign_name,
            external_id: latestSub.external_submission_id,
            submitted_at: latestSub.submitted_at,
            reward_amount: latestSub.reward_amount
          } : null
        };
      }

      const overall_status = calculateOverallStatus(clipPosts);
      const scheduled_at = calculateClipScheduledAt(clipPosts);

      const clipSubs = subsByClip.get(clip.id) || [];
      const submittedCount = clipSubs.filter(s => s.submission_status === 'submitted').length;
      const failedCount = clipSubs.filter(s => s.submission_status === 'failed').length;
      let bounty_status = null;
      if (submittedCount > 0) bounty_status = 'submitted';
      else if (failedCount > 0) bounty_status = 'failed';

      let title = '';
      if (clip.copy_json) {
        try {
          const copy = typeof clip.copy_json === 'string' ? JSON.parse(clip.copy_json) : clip.copy_json;
          title = copy.title || copy.youtube_title || copy.title_en || '';
        } catch {}
      }
      if (!title) {
        title = clipPosts.find(p => p.platform === 'youtube')?.title || clipPosts[0]?.title || clip.topic || clip.clip_name;
      }

      const item = {
        clip_id: clip.id,
        clip_name: clip.clip_name,
        title,
        streamer: clip.streamer,
        topic: clip.topic,
        folder_path: clip.folder_path,
        scheduled_at,
        overall_status,
        platforms,
        bounty_status,
        bounty_count: submittedCount,
        rerendered_at: clip.rerendered_at || null,
        rerendered_after_posting: Boolean(clip.rerendered_at && clipPosts.some(p => p.status === 'published' || !!p.live_url))
      };

      if (options.status && item.overall_status !== options.status) {
        continue;
      }

      items.push(item);
    }

    // Order items by scheduled_at DESC
    items.sort((a, b) => {
      if (!a.scheduled_at && !b.scheduled_at) return 0;
      if (!a.scheduled_at) return 1;
      if (!b.scheduled_at) return -1;
      return new Date(b.scheduled_at).getTime() - new Date(a.scheduled_at).getTime();
    });

    const total = items.length;
    const paginated = (options.limit && options.limit > 0)
      ? items.slice(options.offset || 0, (options.offset || 0) + options.limit)
      : items;

    return { total, items: paginated };
  },

  // Campaigns & Bounties
  insertCampaign(db, campaign) {
    // kind left out keeps the saved kind on an edit (and is 'streamer' for a new row).
    const kindValue = campaign.kind === 'brand' ? 'brand' : campaign.kind === 'streamer' ? 'streamer' : null;
    const stmt = db.prepare(`
      INSERT INTO campaigns (id, name, platform_type, endpoint_url, auth_token_encrypted, creator_handle, streamer_filter, payload_template, min_views_required, payout_per_view, is_active, created_at, kind)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, 'streamer'))
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        platform_type = excluded.platform_type,
        endpoint_url = excluded.endpoint_url,
        auth_token_encrypted = COALESCE(excluded.auth_token_encrypted, campaigns.auth_token_encrypted),
        creator_handle = excluded.creator_handle,
        streamer_filter = excluded.streamer_filter,
        payload_template = excluded.payload_template,
        min_views_required = excluded.min_views_required,
        payout_per_view = excluded.payout_per_view,
        is_active = excluded.is_active,
        kind = CASE WHEN ? IS NULL THEN campaigns.kind ELSE excluded.kind END
    `);
    stmt.run(
      campaign.id,
      campaign.name,
      campaign.platform_type,
      campaign.endpoint_url,
      campaign.auth_token_encrypted || null,
      campaign.creator_handle || null,
      campaign.streamer_filter || null,
      campaign.payload_template || null,
      campaign.min_views_required || 0,
      campaign.payout_per_view || 0.0,
      campaign.is_active ?? 1,
      campaign.created_at || new Date().toISOString(),
      kindValue,
      kindValue
    );
  },

  /** The active brand campaign whose id is this tag, or null. */
  getActiveBrandCampaign(db, tag) {
    if (!tag) return null;
    return db.prepare("SELECT * FROM campaigns WHERE id = ? AND is_active = 1 AND kind = 'brand'").get(String(tag)) || null;
  },

  getActiveCampaigns(db, streamer = null) {
    const norm = String(streamer || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!norm) return [];
    // Streamer matching never reaches a brand campaign.
    const campaigns = db.prepare("SELECT * FROM campaigns WHERE is_active = 1 AND kind != 'brand'").all();
    return campaigns.filter(c => {
      const tokens = String(c.streamer_filter || '').split(',').map(t => t.toLowerCase().replace(/[^a-z0-9]/g, '')).filter(Boolean);
      return tokens.includes(norm);
    });
  },

  /** Account ids a campaign names (JSON array), or null when it names none. */
  campaignAccountIds(campaign) {
    if (!campaign || campaign.account_ids == null || campaign.account_ids === '') return null;
    try {
      const v = typeof campaign.account_ids === 'string' ? JSON.parse(campaign.account_ids) : campaign.account_ids;
      return Array.isArray(v) && v.length ? v.map(String) : null;
    } catch { return null; }
  },

  /** Saves a campaign's accounts, dedicated flag and comment. A field left undefined keeps the stored value. */
  setCampaignPosting(db, id, { account_ids, dedicated, comment_text } = {}) {
    if (account_ids !== undefined) {
      const ids = Array.isArray(account_ids) ? [...new Set(account_ids.map(String).filter(Boolean))] : [];
      const had = db.prepare('SELECT dedicated FROM campaigns WHERE id = ?').get(id);
      db.prepare('UPDATE campaigns SET account_ids = ? WHERE id = ?').run(ids.length ? JSON.stringify(ids) : null, id);
      // Dedicated defaults to on when accounts are set; off when none.
      const ded = !ids.length ? 0 : (dedicated === undefined ? 1 : (dedicated ? 1 : 0));
      if (had) db.prepare('UPDATE campaigns SET dedicated = ? WHERE id = ?').run(ded, id);
    } else if (dedicated !== undefined) {
      db.prepare('UPDATE campaigns SET dedicated = ? WHERE id = ?').run(dedicated ? 1 : 0, id);
    }
    if (comment_text !== undefined) {
      const t = String(comment_text || '').trim().slice(0, 2200);
      db.prepare('UPDATE campaigns SET comment_text = ? WHERE id = ?').run(t || null, id);
    }
  },

  /** Active campaigns a clip belongs to: its brand campaign by tag, else streamer campaigns by streamer name. */
  getCampaignsForClip(db, clip) {
    if (!clip) return [];
    if (clip.campaign_tag === '__none__') return []; // just posting
    if (clip.campaign_tag) {
      const brand = dbOps.getActiveBrandCampaign(db, clip.campaign_tag);
      return brand ? [brand] : [];
    }
    return clip.streamer ? dbOps.getActiveCampaigns(db, clip.streamer) : [];
  },

  /**
   * Per-campaign results: clips submitted and total views of those posts (latest stats row per post, never
   * summed across refreshes). Read-only. Never returns response_payload or tokens.
   */
  getCampaignResults(db) {
    const rows = db.prepare(`
      SELECT b.campaign_id, b.post_id, b.submission_status, COALESCE(latest_a.views, 0) AS views
      FROM bounty_submissions b
      LEFT JOIN (
        SELECT a1.post_id, MAX(a1.views) AS views FROM analytics a1
        JOIN (SELECT post_id, MAX(checked_at) AS m FROM analytics GROUP BY post_id) a2
          ON a1.post_id = a2.post_id AND a1.checked_at = a2.m
        GROUP BY a1.post_id
      ) latest_a ON latest_a.post_id = b.post_id
    `).all();
    const out = {};
    for (const r of rows) {
      const o = out[r.campaign_id] || (out[r.campaign_id] = { submitted: 0, views: 0 });
      if (r.submission_status === 'submitted') {
        o.submitted += 1;
        o.views += Number(r.views) || 0;
      }
    }
    return out;
  },

  getCampaignSubmissions(db, campaignId) {
    return db.prepare(`
      SELECT b.id, b.post_id, b.submission_status AS status, b.submitted_at, b.live_url,
             p.platform, p.yt_state, c.clip_name,
             COALESCE(latest_a.views, 0) AS views
      FROM bounty_submissions b
      LEFT JOIN posts p ON p.id = b.post_id
      LEFT JOIN clips c ON c.id = b.clip_id
      LEFT JOIN (
        SELECT a1.post_id, MAX(a1.views) AS views FROM analytics a1
        JOIN (SELECT post_id, MAX(checked_at) AS m FROM analytics GROUP BY post_id) a2
          ON a1.post_id = a2.post_id AND a1.checked_at = a2.m
        GROUP BY a1.post_id
      ) latest_a ON latest_a.post_id = b.post_id
      WHERE b.campaign_id = ?
      ORDER BY COALESCE(b.submitted_at, '') DESC, b.id
    `).all(campaignId);
  },

  insertBountySubmission(db, sub) {
    const stmt = db.prepare(`
      INSERT OR IGNORE INTO bounty_submissions (
        id, post_id, campaign_id, clip_id, live_url, submission_status,
        external_submission_id, response_payload, submitted_at, reward_amount
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      sub.id,
      sub.post_id,
      sub.campaign_id,
      sub.clip_id,
      sub.live_url,
      sub.submission_status || 'submitted',
      sub.external_submission_id || null,
      sub.response_payload || null,
      sub.submitted_at || new Date().toISOString(),
      sub.reward_amount || 0.0
    );
  },

  // Analytics & Hook Performance
  recordAnalytics(db, stat) {
    const stmt = db.prepare(`
      INSERT INTO analytics (id, post_id, clip_id, views, likes, comments, shares, retention_avg_pct, raw_stats_json, checked_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      stat.id,
      stat.post_id,
      stat.clip_id,
      stat.views || 0,
      stat.likes || 0,
      stat.comments || 0,
      stat.shares || 0,
      stat.retention_avg_pct || null,
      stat.raw_stats_json ? JSON.stringify(stat.raw_stats_json) : null,
      stat.checked_at || new Date().toISOString()
    );
  },

  getHookRankings(db, streamer = null) {
    const query = streamer
      ? `SELECT c.hook_template, c.streamer, COUNT(DISTINCT c.id) as sample_count,
                AVG(a.views) as avg_views, AVG(a.likes) as avg_likes
         FROM clips c
         JOIN analytics a ON a.clip_id = c.id
         WHERE c.streamer = ?
         GROUP BY c.hook_template
         ORDER BY avg_views DESC`
      : `SELECT c.hook_template, COUNT(DISTINCT c.id) as sample_count,
                AVG(a.views) as avg_views, AVG(a.likes) as avg_likes
         FROM clips c
         JOIN analytics a ON a.clip_id = c.id
         GROUP BY c.hook_template
         ORDER BY avg_views DESC`;

    return streamer ? db.prepare(query).all(streamer) : db.prepare(query).all();
  },

  getVideoAnalytics(db, options = {}) {
    const { platform, accountId, status, sort = 'published_at', order = 'desc' } = options;

    let sql = `
      SELECT 
        p.id as post_id,
        p.platform,
        p.status,
        p.title,
        p.live_url,
        p.platform_media_id,
        p.scheduled_at,
        p.published_at,
        p.error_message,
        p.yt_state,
        a.id as account_id,
        a.handle as account_handle,
        a.account_name,
        c.id as clip_id,
        c.clip_name,
        c.streamer,
        c.topic,
        c.hook_template,
        c.folder_path,
        COALESCE(latest_a.views, 0) as views,
        COALESCE(latest_a.likes, 0) as likes,
        COALESCE(latest_a.comments, 0) as comments,
        COALESCE(latest_a.shares, 0) as shares,
        latest_a.retention_avg_pct,
        latest_a.checked_at as stats_checked_at
      FROM posts p
      JOIN accounts a ON p.account_id = a.id
      JOIN clips c ON p.clip_id = c.id
      LEFT JOIN (
        SELECT a1.*
        FROM analytics a1
        JOIN (
          SELECT post_id, MAX(checked_at) as max_checked
          FROM analytics
          GROUP BY post_id
        ) a2 ON a1.post_id = a2.post_id AND a1.checked_at = a2.max_checked
      ) latest_a ON latest_a.post_id = p.id
      WHERE (p.status IN ('published', 'deleted') OR p.live_url IS NOT NULL)
    `;

    const params = [];
    if (platform && platform !== 'all') {
      sql += ' AND p.platform = ?';
      params.push(platform);
    }
    if (accountId && accountId !== 'all') {
      sql += ' AND p.account_id = ?';
      params.push(accountId);
    }
    if (status && status !== 'all') {
      sql += ' AND p.status = ?';
      params.push(status);
    }

    const sortColMap = {
      views: 'views',
      likes: 'likes',
      comments: 'comments',
      published_at: 'p.published_at',
      engagement: '(CAST(COALESCE(latest_a.likes, 0) + COALESCE(latest_a.comments, 0) AS REAL) / MAX(COALESCE(latest_a.views, 1), 1))'
    };

    const sortCol = sortColMap[sort] || 'p.published_at';
    const sortDir = order?.toLowerCase() === 'asc' ? 'ASC' : 'DESC';
    sql += ` ORDER BY ${sortCol} ${sortDir}, p.published_at DESC`;

    const rows = db.prepare(sql).all(...params);

    let totalViews = 0;
    let totalLikes = 0;
    let totalComments = 0;
    let totalShares = 0;

    const videos = rows.map(r => {
      totalViews += r.views;
      totalLikes += r.likes;
      totalComments += r.comments;
      totalShares += r.shares;

      const engagementRate = r.views > 0
        ? Number(((r.likes + r.comments) / r.views * 100).toFixed(2))
        : 0;

      let tier = 'steady';
      let tierBadge = 'Steady';
      if (r.status === 'deleted') {
        tier = 'deleted';
        tierBadge = 'Removed';
      } else if (r.yt_state === 'removed') {
        tier = 'deleted';
        tierBadge = 'Removed by YouTube';
      } else if (r.views >= 5000 || (r.views >= 500 && engagementRate >= 12)) {
        tier = 'viral';
        tierBadge = 'Viral';
      } else if (engagementRate >= 8 || r.likes >= 100) {
        tier = 'high-engagement';
        tierBadge = 'High Engagement';
      }

      return {
        ...r,
        engagement_rate: engagementRate,
        tier,
        tier_badge: tierBadge
      };
    });

    const avgEngagementRate = videos.length > 0 && totalViews > 0
      ? Number(((totalLikes + totalComments) / totalViews * 100).toFixed(2))
      : 0;

    return {
      summary: {
        total_videos: videos.length,
        total_views: totalViews,
        total_likes: totalLikes,
        total_comments: totalComments,
        total_shares: totalShares,
        avg_engagement_rate: avgEngagementRate
      },
      videos
    };
  }
};

/**
 * Estimated earnings = views / 1000 x rate (the campaign's payout_per_view, read as the rate per 1,000 views).
 * Null when the rate is unknown (missing, zero or not a number): the card then shows views only.
 */
export function estimateEarnings(views, rate) {
  const r = Number(rate);
  const v = Number(views);
  if (!Number.isFinite(r) || r <= 0 || !Number.isFinite(v) || v < 0) return null;
  return Math.round((v / 1000) * r * 100) / 100;
}

export function updateClipFolderPath(db, clipId, newPath) {
  return dbOps.updateClipFolderPath(db, clipId, newPath);
}

export function pauseClips(db, clipIds) {
  return dbOps.pauseClips(db, clipIds);
}

export function resumeClips(db, clipIds) {
  return dbOps.resumeClips(db, clipIds);
}

export function calculateOverallStatus(posts) {
  if (!posts || posts.length === 0) return 'scheduled';
  const statuses = posts.map(p => p.status);

  if (statuses.some(s => s === 'uploading')) {
    return 'uploading';
  }
  if (statuses.every(s => s === 'published')) {
    return 'published';
  }
  if (statuses.every(s => s === 'deleted')) {
    return 'deleted';
  }
  if (statuses.every(s => s === 'paused')) {
    return 'paused';
  }
  const nonPublished = posts.filter(p => p.status !== 'published' && p.status !== 'deleted');
  if (nonPublished.length > 0 && nonPublished.every(p => p.status === 'paused')) {
    return statuses.some(s => s === 'published') ? 'partial_paused' : 'paused';
  }
  if (statuses.some(s => s === 'published') && statuses.some(s => s === 'scheduled' || s === 'staged' || s === 'failed')) {
    return 'partial';
  }
  if (statuses.every(s => s === 'scheduled')) {
    return 'scheduled';
  }
  if (statuses.some(s => s === 'failed') && !statuses.some(s => s === 'published')) {
    return 'failed';
  }
  return 'scheduled';
}

export function calculateClipScheduledAt(posts) {
  if (!posts || posts.length === 0) return null;

  const pending = posts.filter(p => p.status === 'scheduled' || p.status === 'staged' || p.status === 'uploading');
  if (pending.length > 0) {
    const times = pending
      .map(p => p.scheduled_at)
      .filter(Boolean)
      .sort((a, b) => new Date(a).getTime() - new Date(b).getTime());
    if (times.length > 0) return times[0];
  }

  const published = posts.filter(p => p.status === 'published' || p.published_at);
  if (published.length > 0) {
    const times = published
      .map(p => p.published_at || p.scheduled_at)
      .filter(Boolean)
      .sort((a, b) => new Date(b).getTime() - new Date(a).getTime());
    if (times.length > 0) return times[0];
  }

  const allTimes = posts
    .map(p => p.scheduled_at)
    .filter(Boolean)
    .sort((a, b) => new Date(a).getTime() - new Date(b).getTime());
  return allTimes[0] || null;
}

export function getClipQueue(db, targetFolder = null, options = {}) {
  return dbOps.getClipQueue(db, targetFolder, options);
}
