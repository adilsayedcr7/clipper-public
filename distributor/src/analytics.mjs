import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { CLIPPER_OUT, DISTRO_ROOT, CLIPPER_ROOT, cfg } from './config.mjs';
import { dbOps } from './db.mjs';
import { getZonedDateParts } from './scheduler.mjs';
import { decrypt } from './crypto.mjs';
import { validateClipAnalytics, validateOverview } from '../../shared/analytics-schema.mjs';

function execCommand(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, opts, (err, stdout, stderr) => {
      if (err) return reject(Object.assign(err, { stdout, stderr }));
      resolve({ stdout, stderr });
    });
  });
}

export const HOOK_INSIGHTS_FILE = path.join(DISTRO_ROOT, 'hook-insights.json');
export const CLIPPER_PLAN_FILE = path.join(CLIPPER_OUT, 'plan.md');
export const CLIPPER_ANALYTICS_DIR = path.join(CLIPPER_ROOT, 'analytics');
export const CLIPPER_ANALYTICS_CLIPS_DIR = path.join(CLIPPER_ANALYTICS_DIR, 'clips');

/**
 * Reads public video statistics using yt-dlp (matching Clipper's stats.mjs).
 */
export async function fetchLiveStats(url) {
  if (!url || !/^https?:\/\/\S+$/.test(String(url))) {
    throw new Error('Invalid video URL');
  }

  // Profile URLs or non-video endpoints should return empty stats rather than crashing yt-dlp
  if (/(?:instagram\.com|youtube\.com|tiktok\.com)\/([^\/]+)\/?$/.test(url) &&
      !url.includes('/reel/') && !url.includes('/p/') && !url.includes('/shorts/') && !url.includes('/watch')) {
    return {
      views: 0,
      likes: 0,
      comments: 0,
      shares: 0,
      checked_at: new Date().toISOString()
    };
  }

  const { stdout } = await execCommand(
    'yt-dlp',
    ['--dump-json', '--skip-download', '--no-warnings', '--no-playlist', '--', url],
    { maxBuffer: 1 << 26, timeout: 60000 }
  );

  const j = JSON.parse(stdout);
  return {
    views: j.view_count ?? 0,
    likes: j.like_count ?? 0,
    comments: j.comment_count ?? 0,
    shares: j.repost_count ?? 0,
    checked_at: new Date().toISOString()
  };
}

/**
 * Intelligent platform stats fetcher:
 * - Uses Meta Graph API for Instagram (likes, comments, and insights views if permitted)
 * - Uses yt-dlp for YouTube
 */
export async function fetchPostLiveStats(db, post, fallbackFetcher = fetchLiveStats) {
  if (post.platform === 'instagram') {
    let account = null;
    if (post.account_id) {
      account = db.prepare('SELECT * FROM accounts WHERE id = ?').get(post.account_id);
    }
    if (!account) {
      account = db.prepare("SELECT * FROM accounts WHERE platform = 'instagram'").get();
    }

    if (!account?.credentials_encrypted) {
      throw new Error('No connected Instagram account found with credentials');
    }

    const credsRaw = decrypt(account.credentials_encrypted);
    const creds = typeof credsRaw === 'string' ? JSON.parse(credsRaw) : credsRaw;
    const { accessToken } = creds;

    if (!accessToken) {
      throw new Error('Instagram credentials missing accessToken');
    }

    let mediaId = post.platform_media_id;
    if (!mediaId && post.live_url) {
      try {
        const pageId = creds.pageId || '1463907946804278';
        const listRes = await fetch(`https://graph.facebook.com/v21.0/${pageId}?fields=instagram_business_account{media{id,permalink}}&access_token=${accessToken}`);
        if (listRes.ok) {
          const listData = await listRes.json();
          const mediaList = listData.instagram_business_account?.media?.data || [];
          const matched = mediaList.find(m => m.permalink && post.live_url.includes(m.permalink.replace(/\/$/, '')));
          if (matched?.id) {
            mediaId = matched.id;
            dbOps.updatePostStatus(db, post.id, { platform_media_id: mediaId });
          }
        }
      } catch (lookupErr) {
        console.warn(`[Analytics] Media ID lookup failed for post ${post.id}:`, lookupErr.message);
      }
    }

    if (!mediaId) {
      throw new Error('Instagram post missing platform_media_id');
    }

    // 1. Fetch media basic metadata (likes, comments, permalink)
    const mediaRes = await fetch(`https://graph.facebook.com/v21.0/${mediaId}?fields=id,like_count,comments_count,permalink,media_type&access_token=${accessToken}`);
    if (mediaRes.ok) {
      const mediaData = await mediaRes.json();
      const likes = mediaData.like_count ?? 0;
      const comments = mediaData.comments_count ?? 0;
      const permalink = mediaData.permalink;

      if (permalink && post.live_url !== permalink) {
        try {
          dbOps.updatePostStatus(db, post.id, { live_url: permalink });
        } catch (_) {}
      }

      let views = 0;
      let reach = 0;
      let saved = 0;
      let shares = 0;
      let total_interactions = 0;
      let needsInsightsPermission = false;

      // Retain any previous views recorded (e.g. from manual edit or prior fetch)
      const prev = db.prepare('SELECT views, shares, raw_stats_json FROM analytics WHERE post_id = ? ORDER BY checked_at DESC LIMIT 1').get(post.id);
      if (prev) {
        views = prev.views ?? 0;
        shares = prev.shares ?? 0;
        if (prev.raw_stats_json) {
          try {
            const parsed = typeof prev.raw_stats_json === 'string' ? JSON.parse(prev.raw_stats_json) : prev.raw_stats_json;
            reach = parsed.reach ?? 0;
            saved = parsed.saved ?? 0;
            total_interactions = parsed.total_interactions ?? 0;
          } catch {}
        }
      }

      try {
        const insightsRes = await fetch(`https://graph.facebook.com/v21.0/${mediaId}/insights?metric=views,reach,saved,shares,total_interactions&access_token=${accessToken}`);
        if (insightsRes.ok) {
          const insightsData = await insightsRes.json();
          const metrics = Array.isArray(insightsData.data) ? insightsData.data : [];
          const viewsMetric = metrics.find(m => m.name === 'views') || metrics.find(m => m.name === 'total_views') || metrics.find(m => m.name === 'plays');
          const reachMetric = metrics.find(m => m.name === 'reach');
          const savedMetric = metrics.find(m => m.name === 'saved');
          const sharesMetric = metrics.find(m => m.name === 'shares');
          const totalInteractionsMetric = metrics.find(m => m.name === 'total_interactions');

          if (viewsMetric?.values?.[0]?.value !== undefined) views = viewsMetric.values[0].value;
          if (reachMetric?.values?.[0]?.value !== undefined) reach = reachMetric.values[0].value;
          if (savedMetric?.values?.[0]?.value !== undefined) saved = savedMetric.values[0].value;
          if (sharesMetric?.values?.[0]?.value !== undefined) shares = sharesMetric.values[0].value;
          if (totalInteractionsMetric?.values?.[0]?.value !== undefined) total_interactions = totalInteractionsMetric.values[0].value;
        } else {
          const errData = await insightsRes.json().catch(() => ({}));
          if (errData?.error?.code === 10) {
            needsInsightsPermission = true;
          }
        }
      } catch (_) {
        // Ignore network hiccups on insights
      }

      return {
        views,
        likes,
        comments,
        shares,
        reach,
        saved,
        total_interactions,
        checked_at: new Date().toISOString(),
        needsInsightsPermission
      };
    } else {
      const errData = await mediaRes.json().catch(() => ({}));
      const errCode = errData?.error?.code;
      const errSubcode = errData?.error?.error_subcode;
      const errMsg = (errData?.error?.message || '').toLowerCase();

      // Check if video was deleted / removed on Instagram
      if (
        mediaRes.status === 404 ||
        errCode === 100 ||
        errSubcode === 33 ||
        errMsg.includes('does not exist') ||
        errMsg.includes('unsupported get request')
      ) {
        dbOps.updatePostStatus(db, post.id, {
          status: 'deleted',
          error_message: 'Video was removed/deleted on platform'
        });
        return {
          views: 0,
          likes: 0,
          comments: 0,
          shares: 0,
          checked_at: new Date().toISOString(),
          deleted: true,
          isDeleted: true
        };
      }

      // Check if Access Token expired or permissions revoked (OAuthException Code 190)
      if (
        errCode === 190 ||
        errSubcode === 463 ||
        errSubcode === 467 ||
        errMsg.includes('session has expired') ||
        errMsg.includes('error validating access token') ||
        errMsg.includes('before impersonating a user') ||
        errMsg.includes('permission(s) must be granted')
      ) {
        if (account?.id) {
          try {
            db.prepare("UPDATE accounts SET status = 'token_expired' WHERE id = ?").run(account.id);
          } catch (_) {}
        }
        const tokenErr = new Error('Instagram session or access token has expired. Please update your Access Token in the Accounts tab.');
        tokenErr.isTokenExpired = true;
        tokenErr.code = 190;
        throw tokenErr;
      }

      throw new Error(`Instagram Graph API error: ${errData?.error?.message || mediaRes.statusText}`);
    }
  }

  // YouTube / Fallback
  if (!post.live_url) {
    throw new Error('Post does not have a live URL');
  }
  return await fallbackFetcher(post.live_url);
}

/**
 * Polls stats for all recently published posts (within the last 14 days).
 */
export async function refreshAllPublishedStats(db, statsFetcher = fetchLiveStats, concurrency = 4, exportOpts = {}) {
  const publishedPosts = db.prepare(`
    SELECT p.id, p.clip_id, p.platform, p.account_id, p.platform_media_id, p.live_url 
    FROM posts p
    WHERE p.status = 'published' AND (p.live_url IS NOT NULL OR p.platform_media_id IS NOT NULL)
      AND p.published_at >= datetime('now', '-14 days')
  `).all();

  const results = { updated: 0, deleted: 0, failed: 0 };

  async function processPost(post) {
    try {
      const stats = statsFetcher === fetchLiveStats
        ? await fetchPostLiveStats(db, post, fetchLiveStats)
        : await statsFetcher(post.live_url || '');

      if (stats.deleted || stats.isDeleted) {
        results.deleted++;
        return;
      }

      const statId = `stat_${crypto.randomUUID().slice(0, 10)}`;

      dbOps.recordAnalytics(db, {
        id: statId,
        post_id: post.id,
        clip_id: post.clip_id,
        views: stats.views,
        likes: stats.likes,
        comments: stats.comments,
        shares: stats.shares,
        raw_stats_json: stats,
        checked_at: stats.checked_at || new Date().toISOString()
      });

      results.updated++;
    } catch (err) {
      const errMsg = (err?.stderr || err?.message || String(err)).toLowerCase();
      if (
        errMsg.includes('video unavailable') ||
        errMsg.includes('removed by the uploader') ||
        errMsg.includes('this video has been removed') ||
        errMsg.includes('does not exist') ||
        errMsg.includes('unsupported get request') ||
        errMsg.includes('empty media response') ||
        errMsg.includes('404')
      ) {
        dbOps.updatePostStatus(db, post.id, {
          status: 'deleted',
          error_message: 'Video was removed/deleted on platform'
        });
        results.deleted++;
      } else if (err.isTokenExpired || err.code === 190) {
        results.tokenExpired = true;
        results.failed++;
      } else {
        results.failed++;
      }
    }
  }

  // Process posts in parallel chunks for high speed
  for (let i = 0; i < publishedPosts.length; i += concurrency) {
    const chunk = publishedPosts.slice(i, i + concurrency);
    await Promise.all(chunk.map(p => processPost(p)));
  }

  try {
    exportAnalyticsFeed(db, exportOpts);
  } catch (expErr) {
    console.warn('[Analytics] Failed to export feed after refreshAll:', expErr.message);
  }

  return results;
}

/**
 * Fetches and updates stats for a single post.
 */
export async function refreshSinglePostStats(db, postId, statsFetcher = fetchLiveStats, exportOpts = {}) {
  const post = db.prepare('SELECT * FROM posts WHERE id = ?').get(postId);
  if (!post || (!post.live_url && !post.platform_media_id)) {
    throw new Error('Post not found or does not have a live URL or media ID');
  }

  try {
    let stats;
    if (post.platform === 'instagram') {
      // Instagram posts are STRICTLY queried via Meta Graph API; NEVER call yt-dlp or fallback scraper
      stats = await fetchPostLiveStats(db, post);
    } else {
      stats = statsFetcher === fetchLiveStats
        ? await fetchPostLiveStats(db, post, fetchLiveStats)
        : await statsFetcher(post.live_url || '');
    }

    if (stats.deleted || stats.isDeleted) {
      try { exportAnalyticsFeed(db, exportOpts); } catch (_) {}
      return { ok: true, deleted: true, message: 'Video was removed/deleted on platform' };
    }

    const statId = `stat_${crypto.randomUUID().slice(0, 10)}`;

    dbOps.recordAnalytics(db, {
      id: statId,
      post_id: post.id,
      clip_id: post.clip_id,
      views: stats.views,
      likes: stats.likes,
      comments: stats.comments,
      shares: stats.shares,
      raw_stats_json: stats,
      checked_at: stats.checked_at || new Date().toISOString()
    });

    try {
      exportAnalyticsFeed(db, exportOpts);
    } catch (expErr) {
      console.warn('[Analytics] Failed to export feed after single refresh:', expErr.message);
    }

    return { ok: true, stats, needsInsightsPermission: !!stats.needsInsightsPermission };
  } catch (err) {
    const errMsg = (err?.stderr || err?.message || String(err)).toLowerCase();
    if (
      errMsg.includes('video unavailable') ||
      errMsg.includes('removed by the uploader') ||
      errMsg.includes('this video has been removed') ||
      errMsg.includes('does not exist') ||
      errMsg.includes('unsupported get request') ||
      errMsg.includes('empty media response') ||
      errMsg.includes('404')
    ) {
      dbOps.updatePostStatus(db, post.id, {
        status: 'deleted',
        error_message: 'Video was removed/deleted on platform'
      });
      try { exportAnalyticsFeed(db, exportOpts); } catch (_) {}
      return { ok: true, deleted: true, error: 'Video removed on platform' };
    }
    if (err.isTokenExpired || err.code === 190) {
      return {
        ok: false,
        tokenExpired: true,
        message: 'Instagram Access Token has expired. Please update your token in the Accounts tab.'
      };
    }
    throw err;
  }
}

/**
 * Analyzes hook template performance and writes feedback for Clipper.
 */
export function generateHookInsights(db) {
  const rows = db.prepare(`
    SELECT c.hook_template, c.streamer,
           COUNT(DISTINCT c.id) as sample_count,
           ROUND(AVG(a.views), 0) as avg_views,
           ROUND(AVG(a.likes), 0) as avg_likes,
           MAX(a.views) as peak_views
    FROM clips c
    JOIN analytics a ON a.clip_id = c.id
    WHERE c.hook_template IS NOT NULL AND c.hook_template != 'none'
    GROUP BY c.hook_template, c.streamer
    ORDER BY avg_views DESC
  `).all();

  const overall = db.prepare(`
    SELECT c.hook_template,
           COUNT(DISTINCT c.id) as sample_count,
           ROUND(AVG(a.views), 0) as avg_views,
           ROUND(AVG(a.likes), 0) as avg_likes
    FROM clips c
    JOIN analytics a ON a.clip_id = c.id
    WHERE c.hook_template IS NOT NULL AND c.hook_template != 'none'
    GROUP BY c.hook_template
    ORDER BY avg_views DESC
  `).all();

  const insights = {
    generated_at: new Date().toISOString(),
    total_samples: overall.reduce((sum, r) => sum + r.sample_count, 0),
    top_template: overall[0]?.hook_template || null,
    overall_rankings: overall,
    rankings: overall,
    streamer_rankings: rows,
    recommendations: []
  };

  if (overall.length > 0) {
    const best = overall[0];
    insights.recommendations.push(
      `Primary Hook: "${best.hook_template}" leads with ${best.avg_views.toLocaleString()} avg views across ${best.sample_count} clips.`
    );
  }

  // Write insights JSON
  fs.writeFileSync(HOOK_INSIGHTS_FILE, JSON.stringify(insights, null, 2), 'utf8');

  // Update Clipper out/plan.md with hook tuning section if out exists
  if (fs.existsSync(CLIPPER_OUT)) {
    try {
      updateClipperPlanWithHookData(insights);
    } catch (err) {
      console.warn('Could not update out/plan.md:', err.message);
    }
  }

  return insights;
}

/**
 * Appends or updates the Hook Insights section inside Clipper's out/plan.md.
 */
function updateClipperPlanWithHookData(insights) {
  let content = '';
  if (fs.existsSync(CLIPPER_PLAN_FILE)) {
    content = fs.readFileSync(CLIPPER_PLAN_FILE, 'utf8');
  }

  const hookSection = [
    '',
    '## Autonomous Hook Performance (from Clipper Distro)',
    `Updated: ${insights.generated_at}`,
    `Total clips evaluated: ${insights.total_samples}`,
    '',
    '### Template Rankings',
    ...insights.overall_rankings.map(
      r => `- **${r.hook_template}**: ${r.avg_views.toLocaleString()} avg views (${r.sample_count} clips, ${r.avg_likes.toLocaleString()} avg likes)`
    ),
    '',
    '### Recommendations for Clipper Studio',
    ...insights.recommendations.map(r => `- ${r}`),
    ''
  ].join('\n');

  if (content.includes('## Autonomous Hook Performance (from Clipper Distro)')) {
    const parts = content.split('## Autonomous Hook Performance (from Clipper Distro)');
    content = parts[0].trim() + '\n' + hookSection;
  } else {
    content = (content.trim() + '\n\n' + hookSection).trim() + '\n';
  }

  fs.writeFileSync(CLIPPER_PLAN_FILE, content, 'utf8');
}

/**
 * Analyzes video performance metrics by publication hour in the target audience timezone.
 */
export function analyzeAudiencePostingTimes(db, timeZone = cfg.targetTimezone || 'America/New_York') {
  const rows = db.prepare(`
    SELECT 
      p.id as post_id,
      p.platform,
      p.published_at,
      p.scheduled_at,
      p.status,
      c.topic,
      c.streamer,
      COALESCE(latest_a.views, 0) as views,
      COALESCE(latest_a.likes, 0) as likes,
      COALESCE(latest_a.comments, 0) as comments,
      COALESCE(latest_a.shares, 0) as shares
    FROM posts p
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
    WHERE (p.status = 'published' OR latest_a.views IS NOT NULL)
      AND (p.published_at IS NOT NULL OR p.scheduled_at IS NOT NULL)
  `).all();

  const hourlyStats = Array.from({ length: 24 }, (_, h) => {
    const h12 = h % 12 === 0 ? 12 : h % 12;
    const ampm = h >= 12 ? 'PM' : 'AM';
    return {
      hour: h,
      formattedHour: `${h12}:00 ${ampm}`,
      sampleCount: 0,
      totalViews: 0,
      totalLikes: 0,
      totalComments: 0,
      totalShares: 0,
      avgViews: 0,
      avgLikes: 0,
      avgEngagementRate: 0,
      platforms: {
        youtube: { sampleCount: 0, totalViews: 0, avgViews: 0 },
        instagram: { sampleCount: 0, totalViews: 0, avgViews: 0 }
      }
    };
  });

  let totalTrackedPosts = 0;

  for (const post of rows) {
    const pubDate = post.published_at || post.scheduled_at;
    if (!pubDate) continue;

    const parts = getZonedDateParts(pubDate, timeZone);
    const hour = parts.hour;
    if (hour < 0 || hour >= 24) continue;

    totalTrackedPosts++;
    const slot = hourlyStats[hour];
    slot.sampleCount++;
    slot.totalViews += (post.views || 0);
    slot.totalLikes += (post.likes || 0);
    slot.totalComments += (post.comments || 0);
    slot.totalShares += (post.shares || 0);

    const plat = (post.platform || '').toLowerCase();
    if (slot.platforms[plat]) {
      slot.platforms[plat].sampleCount++;
      slot.platforms[plat].totalViews += (post.views || 0);
    }
  }

  for (const slot of hourlyStats) {
    if (slot.sampleCount > 0) {
      slot.avgViews = Math.round(slot.totalViews / slot.sampleCount);
      slot.avgLikes = Math.round(slot.totalLikes / slot.sampleCount);
      slot.avgEngagementRate = slot.totalViews > 0
        ? Number(((slot.totalLikes + slot.totalComments) / slot.totalViews * 100).toFixed(2))
        : 0;

      for (const p of Object.values(slot.platforms)) {
        if (p.sampleCount > 0) {
          p.avgViews = Math.round(p.totalViews / p.sampleCount);
        }
      }
    }
  }

  const activeHours = hourlyStats.filter(s => s.sampleCount > 0);
  const bestEmpiricalHours = [...activeHours]
    .sort((a, b) => b.avgViews - a.avgViews || b.avgEngagementRate - a.avgEngagementRate)
    .slice(0, 5)
    .map(s => ({
      hour: s.hour,
      formattedHour: s.formattedHour,
      avgViews: s.avgViews,
      avgLikes: s.avgLikes,
      avgEngagementRate: s.avgEngagementRate,
      sampleCount: s.sampleCount
    }));

  const recommendations = [];
  const hasEmpiricalData = totalTrackedPosts > 0;

  if (hasEmpiricalData && bestEmpiricalHours.length > 0) {
    const top = bestEmpiricalHours[0];
    const tzAbbr = timeZone === 'America/New_York' ? 'ET' : timeZone;
    recommendations.push(
      `Peak Empirical Hour: ${top.formattedHour} ${tzAbbr} leads with ${top.avgViews.toLocaleString()} avg views (${top.sampleCount} clips tracked).`
    );
    if (bestEmpiricalHours.length > 1) {
      const runnerUp = bestEmpiricalHours[1];
      recommendations.push(
        `Secondary Peak: ${runnerUp.formattedHour} ${tzAbbr} delivers ${runnerUp.avgViews.toLocaleString()} avg views (${runnerUp.avgEngagementRate}% engagement).`
      );
    }
  } else {
    recommendations.push(
      `No historical data yet. Scheduling defaults to US Eastern Prime Windows: 12:00–16:00 ET (Afternoon Surge) and 17:00–21:00 ET (Evening Prime).`
    );
  }

  return {
    targetTimezone: timeZone,
    hasEmpiricalData,
    totalTrackedPosts,
    bestEmpiricalHours,
    hourlyStats,
    recommendations
  };
}

/**
 * Generates human-readable Markdown for the Clipper analytics feed.
 */
function generateOverviewMarkdown(overview) {
  const { summary, top_clips, archetype_rankings, streamer_breakdown, recommendations_for_clipper } = overview;
  return `# Clipper Performance & Hook Analytics Feed

> **Auto-generated by Clipper Distro:** ${overview.generated_at}  
> This directory feeds performance analytics back to the Clipper engine to continuously refine hook archetypes, caption length, and moment selection.

---

## 1. Summary Performance Metrics

| Metric | Total |
|---|---|
| **Total Tracked Clips** | ${summary.total_tracked_clips} |
| **Active Live Clips** | ${summary.live_clips} |
| **Total Cross-Platform Views** | **${summary.total_views.toLocaleString()}** |
| **Total Interactions (Likes, Comments, Shares, Saves)** | ${summary.total_interactions.toLocaleString()} |
| **Overall Engagement Rate** | ${summary.overall_engagement_rate} |

---

## 2. Top Performing Clips

| Rank | Clip | Streamer | Hook & Archetype | Views | Eng. Rate | Live Links |
|---|---|---|---|---|---|---|
${top_clips.map((c, i) => `| ${i + 1} | \`${c.clip_name}\` | **${c.streamer}** | *"${c.hook}"*<br>(${c.archetype}) | **${c.views.toLocaleString()}** | ${c.engagement} | ${c.youtube ? `[YT](${c.youtube})` : ''} ${c.instagram ? `[IG](${c.instagram})` : ''} |`).join('\n')}

---

## 3. Hook Archetype Rankings (4 Golden Rules & Archetypes)

| Archetype | Name | Clips | Total Views | Avg Views / Clip | Avg Engagement |
|---|---|---|---|---|---|
${archetype_rankings.map(a => `| **Archetype ${a.archetype}** | ${a.name} | ${a.clip_count} | ${a.total_views.toLocaleString()} | **${a.avg_views.toLocaleString()}** | ${a.avg_engagement} |`).join('\n')}

---

## 4. Performance by Streamer

| Streamer | Total Clips | Total Views | Avg Views / Clip |
|---|---|---|---|
${streamer_breakdown.map(s => `| **${s.streamer}** | ${s.clip_count} | ${s.total_views.toLocaleString()} | ${s.avg_views.toLocaleString()} |`).join('\n')}

---

## 5. Actionable Guidance for Clipper Prompts

${recommendations_for_clipper.map(r => `- ${r}`).join('\n')}
`;
}

/**
 * Documentation readme for the other Clipper chat session.
 */
function generateAnalyticsReadme() {
  return `# Clipper Analytics Feed Directory

This directory is maintained autonomously by **Clipper Distro** to feed real-world post performance back into Clipper.

## Directory Structure

- \`overview.json\`: Machine-readable aggregated metrics, hook rankings, and archetype benchmarks across all clips.
- \`overview.md\`: Formatted human-readable report with performance tables and prompt recommendations.
- \`clips/<clip_name>.json\`: Granular per-clip metrics (YouTube views/likes/comments + Instagram views/reach/saves/shares/total interactions).

## How Clipper Chat Session Should Use This

When planning what to clip next or generating campaign hooks:
1. **Hook Archetype Bias:** Check \`overview.json\` -> \`archetype_rankings\`. Heavily bias Gemini hook generation toward the archetype with the highest average views and engagement.
2. **First 125 Chars:** Maintain under-125 char caption fold to maximize tap-through on Instagram Reels.
3. **Clip Inspection:** Read \`clips/<clip_name>.json\` to inspect transcripts and audio spikes of previous viral winners.
`;
}

/** Writes a file atomically: temp file in the same folder, then rename. */
function writeFileAtomic(file, data) {
  const tmp = `${file}.tmp-${process.pid}`;
  try {
    fs.writeFileSync(tmp, data, 'utf8');
    fs.renameSync(tmp, file);
  } catch (err) {
    try { fs.rmSync(tmp, { force: true }); } catch (_) {}
    throw err;
  }
}

/**
 * Exports complete analytics feeds into Clipper's analytics directory and individual clip folders.
 */
export function exportAnalyticsFeed(db, { dir = CLIPPER_ANALYTICS_DIR, writeClipFolders = true } = {}) {
  const analyticsDir = dir;
  const clipsDir = path.join(dir, 'clips');
  fs.mkdirSync(clipsDir, { recursive: true });

  // 1. Fetch all clips that have posts in the distributor
  const clips = db.prepare(`
    SELECT DISTINCT c.*
    FROM clips c
    JOIN posts p ON p.clip_id = c.id
    ORDER BY c.clip_name ASC
  `).all();

  const clipRecords = [];
  const hookStats = {};
  const streamerStats = {};
  const archetypeStats = {
    A: { name: 'Disbelief / Shock Reaction', count: 0, views: 0, interactions: 0 },
    B: { name: 'Secret Discovery / Leaked Files', count: 0, views: 0, interactions: 0 },
    C: { name: 'Direct Climax Quote', count: 0, views: 0, interactions: 0 },
    D: { name: 'Mystery Hook', count: 0, views: 0, interactions: 0 },
    other: { name: 'Standard / Custom Hook', count: 0, views: 0, interactions: 0 }
  };

  let totalViews = 0;
  let totalLikes = 0;
  let totalComments = 0;
  let totalShares = 0;
  let totalSaves = 0;
  let totalInteractions = 0;

  for (const c of clips) {
    let meta = null;
    let metaPath = null;
    if (c.folder_path && fs.existsSync(c.folder_path)) {
      metaPath = path.join(c.folder_path, 'meta.json');
      if (fs.existsSync(metaPath)) {
        try {
          meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        } catch (_) {}
      }
    }

    const posts = db.prepare('SELECT * FROM posts WHERE clip_id = ? ORDER BY platform ASC').all(c.id);
    const platformsData = {};
    let clipViews = 0;
    let clipLikes = 0;
    let clipComments = 0;
    let clipShares = 0;
    let clipSaves = 0;
    let clipInteractions = 0;

    for (const p of posts) {
      const latestAnalytic = db.prepare('SELECT * FROM analytics WHERE post_id = ? ORDER BY checked_at DESC LIMIT 1').get(p.id);
      let raw = {};
      if (latestAnalytic?.raw_stats_json) {
        try {
          raw = typeof latestAnalytic.raw_stats_json === 'string'
            ? JSON.parse(latestAnalytic.raw_stats_json)
            : latestAnalytic.raw_stats_json;
        } catch (_) {}
      }

      const pViews = latestAnalytic?.views ?? raw.views ?? 0;
      const pLikes = latestAnalytic?.likes ?? raw.likes ?? 0;
      const pComments = latestAnalytic?.comments ?? raw.comments ?? 0;
      const pShares = latestAnalytic?.shares ?? raw.shares ?? 0;
      const pSaves = raw.saved ?? 0;
      const pReach = raw.reach ?? pViews;
      const pInteractions = raw.total_interactions ?? (pLikes + pComments + pShares + pSaves);

      clipViews += pViews;
      clipLikes += pLikes;
      clipComments += pComments;
      clipShares += pShares;
      clipSaves += pSaves;
      clipInteractions += pInteractions;

      platformsData[p.platform] = {
        post_id: p.id,
        status: p.status,
        live_url: p.live_url,
        platform_media_id: p.platform_media_id,
        scheduled_at: p.scheduled_at,
        published_at: p.published_at,
        views: pViews,
        likes: pLikes,
        comments: pComments,
        shares: pShares,
        reach: pReach,
        saved: pSaves,
        total_interactions: pInteractions,
        engagement_rate: pReach > 0 ? `${((pInteractions / pReach) * 100).toFixed(2)}%` : '0.00%',
        checked_at: latestAnalytic?.checked_at || null,
        error_message: p.error_message || null
      };
    }

    const bounties = db.prepare('SELECT * FROM bounty_submissions WHERE clip_id = ?').all(c.id).map(b => ({
      id: b.id,
      campaign_id: b.campaign_id,
      live_url: b.live_url,
      submission_status: b.submission_status,
      external_submission_id: b.external_submission_id,
      reward_amount: b.reward_amount,
      submitted_at: b.submitted_at
    }));

    // Distro keeps the clip's copy in the DB at ingest; clip folders are deleted 24 h after posting.
    let dbCopy = {};
    if (typeof c.copy_json === 'string') {
      try { dbCopy = JSON.parse(c.copy_json) || {}; } catch (_) { dbCopy = {}; }
    } else if (c.copy_json && typeof c.copy_json === 'object') {
      dbCopy = c.copy_json;
    }
    const firstPost = posts[0];

    const rawArchetype = meta?.copy?.archetype || meta?.campaignAudit?.archetype || dbCopy.archetype || 'other';
    const archetypeKey = ['A', 'B', 'C', 'D'].includes(String(rawArchetype).toUpperCase()) ? String(rawArchetype).toUpperCase() : 'other';
    const hookTemplate = c.hook_template || meta?.look?.hook?.template || meta?.look?.captionStyle || 'boxed';
    const streamer = (c.streamer || 'unknown').toLowerCase();

    let performanceTier = 'Testing / In Queue';
    if (clipViews >= 1000) performanceTier = 'Viral Outlier 🚀';
    else if (clipViews >= 150) performanceTier = 'High Performing 🔥';
    else if (clipViews > 0) performanceTier = 'Active Traction 📈';

    const clipRecord = {
      clip_name: c.clip_name,
      folder_path: c.folder_path,
      streamer: c.streamer,
      topic: c.topic,
      game: c.game,
      duration_sec: c.duration_sec,
      spike_score: c.spike_score,
      campaign: !!(meta?.campaign || c.folder_path?.includes('campaigns')),
      hook: {
        template: hookTemplate,
        text: c.hook_text || meta?.look?.staticCaption || meta?.copy?.overlay_hook || dbCopy.overlay_hook || '',
        archetype: archetypeKey !== 'other' ? `${archetypeKey} (${archetypeStats[archetypeKey].name})` : 'Standard Hook',
        archetype_code: archetypeKey
      },
      copy: {
        youtube_title: meta?.copy?.youtube_title || dbCopy.youtube_title || c.title || firstPost?.title || '',
        instagram_caption: meta?.copy?.instagram_caption || dbCopy.instagram_caption || firstPost?.description || '',
        hashtags: meta?.copy?.hashtags || dbCopy.hashtags || c.hashtags || firstPost?.hashtags || ''
      },
      transcript: c.transcript,
      platforms: platformsData,
      totals: {
        views: clipViews,
        likes: clipLikes,
        comments: clipComments,
        shares: clipShares,
        saved: clipSaves,
        interactions: clipInteractions,
        engagement_rate: clipViews > 0 ? `${((clipInteractions / clipViews) * 100).toFixed(2)}%` : '0.00%'
      },
      bounties,
      evaluation: {
        tier: performanceTier,
        is_live: Object.values(platformsData).some(p => p.status === 'published' && p.live_url),
        summary: `${clipViews.toLocaleString()} views, ${clipInteractions} interactions across ${posts.length} platforms`
      },
      updated_at: new Date().toISOString()
    };

    const clipRes = validateClipAnalytics(clipRecord);
    if (!clipRes.ok || !clipRes.data) {
      console.warn(`[analytics] Skipping invalid clip ${c.clip_name}: ${clipRes.errors.join(', ')}`);
      continue;
    }
    const validClip = clipRes.data;

    totalViews += clipViews;
    totalLikes += clipLikes;
    totalComments += clipComments;
    totalShares += clipShares;
    totalSaves += clipSaves;
    totalInteractions += clipInteractions;

    archetypeStats[archetypeKey].count++;
    archetypeStats[archetypeKey].views += clipViews;
    archetypeStats[archetypeKey].interactions += clipInteractions;

    if (!hookStats[hookTemplate]) {
      hookStats[hookTemplate] = { count: 0, views: 0, interactions: 0 };
    }
    hookStats[hookTemplate].count++;
    hookStats[hookTemplate].views += clipViews;
    hookStats[hookTemplate].interactions += clipInteractions;

    if (!streamerStats[streamer]) {
      streamerStats[streamer] = { count: 0, views: 0, interactions: 0 };
    }
    streamerStats[streamer].count++;
    streamerStats[streamer].views += clipViews;
    streamerStats[streamer].interactions += clipInteractions;

    clipRecords.push(validClip);

    writeFileAtomic(path.join(clipsDir, `${validClip.clip_name}.json`), JSON.stringify(validClip, null, 2), 'utf8');

    if (writeClipFolders && c.folder_path && fs.existsSync(c.folder_path)) {
      try {
        writeFileAtomic(path.join(c.folder_path, 'analytics.json'), JSON.stringify(validClip, null, 2), 'utf8');
      } catch (_) {}

      if (meta && metaPath) {
        try {
          meta.posts = meta.posts || {};
          for (const [plat, pData] of Object.entries(platformsData)) {
            meta.posts[plat] = {
              url: pData.live_url,
              views: pData.views,
              likes: pData.likes,
              comments: pData.comments,
              shares: pData.shares,
              saved: pData.saved,
              status: pData.status,
              updatedAt: new Date().toISOString()
            };
          }
          meta.distro_analytics = {
            total_views: clipViews,
            total_interactions: clipInteractions,
            performance_tier: performanceTier,
            last_checked: new Date().toISOString()
          };
          writeFileAtomic(metaPath, JSON.stringify(meta, null, 2), 'utf8');
        } catch (_) {}
      }
    }
  }

  clipRecords.sort((a, b) => b.totals.views - a.totals.views);

  const archetypeSummary = Object.entries(archetypeStats).map(([code, s]) => ({
    archetype: code,
    name: s.name,
    clip_count: s.count,
    total_views: s.views,
    avg_views: s.count > 0 ? Math.round(s.views / s.count) : 0,
    total_interactions: s.interactions,
    avg_engagement: s.views > 0 ? `${((s.interactions / s.views) * 100).toFixed(2)}%` : '0.00%'
  })).sort((a, b) => b.avg_views - a.avg_views);

  const overview = {
    generated_at: new Date().toISOString(),
    summary: {
      total_tracked_clips: clipRecords.length,
      live_clips: clipRecords.filter(c => c.evaluation.is_live).length,
      total_views: totalViews,
      total_likes: totalLikes,
      total_comments: totalComments,
      total_shares: totalShares,
      total_saved: totalSaves,
      total_interactions: totalInteractions,
      overall_engagement_rate: totalViews > 0 ? `${((totalInteractions / totalViews) * 100).toFixed(2)}%` : '0.00%'
    },
    top_clips: clipRecords.slice(0, 10).map(c => ({
      clip_name: c.clip_name,
      streamer: c.streamer,
      hook: c.hook.text,
      archetype: c.hook.archetype,
      views: c.totals.views,
      engagement: c.totals.engagement_rate,
      tier: c.evaluation.tier,
      youtube: c.platforms.youtube?.live_url || null,
      instagram: c.platforms.instagram?.live_url || null
    })),
    archetype_rankings: archetypeSummary,
    hook_template_rankings: Object.entries(hookStats).map(([t, s]) => ({
      template: t,
      clip_count: s.count,
      total_views: s.views,
      avg_views: s.count > 0 ? Math.round(s.views / s.count) : 0
    })).sort((a, b) => b.avg_views - a.avg_views),
    streamer_breakdown: Object.entries(streamerStats).map(([st, s]) => ({
      streamer: st,
      clip_count: s.count,
      total_views: s.views,
      avg_views: s.count > 0 ? Math.round(s.views / s.count) : 0
    })).sort((a, b) => b.total_views - a.total_views),
    recommendations_for_clipper: [
      archetypeSummary[0]?.clip_count > 0
        ? `Double down on Archetype ${archetypeSummary[0].archetype} (${archetypeSummary[0].name}) which leads with ${archetypeSummary[0].avg_views.toLocaleString()} avg views.`
        : 'Continue gathering empirical retention data across prime US slots.',
      'Prioritize high-share shock/humor moments that drive Instagram Explore distribution.',
      'Maintain under-125 char caption fold to maximize tap-through on Instagram Reels.'
    ]
  };

  const ovRes = validateOverview(overview);
  if (!ovRes.ok || !ovRes.data) {
    throw new Error(`Analytics overview validation failed: ${ovRes.errors.join('; ')}`);
  }
  if (ovRes.errors.length > 0) {
    console.warn(`[analytics] Overview warnings: ${ovRes.errors.join('; ')}`);
  }
  const validOverview = ovRes.data;

  writeFileAtomic(path.join(analyticsDir, 'overview.json'), JSON.stringify(validOverview, null, 2), 'utf8');
  writeFileAtomic(path.join(analyticsDir, 'overview.md'), generateOverviewMarkdown(validOverview), 'utf8');
  writeFileAtomic(path.join(analyticsDir, 'README.md'), generateAnalyticsReadme(), 'utf8');

  return validOverview;
}
