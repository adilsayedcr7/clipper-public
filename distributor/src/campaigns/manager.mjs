import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import sqlite3 from 'node:sqlite';
import { dbOps } from '../db.mjs';
import { encrypt, decrypt } from '../crypto.mjs';

// Live state of the Content Rewards login, set by the last real request (submission or test). null = not checked since sync.
let crAuth = { ok: null, at: null };
export function getCrAuth() { return crAuth; }
export function setCrAuth(ok) { crAuth = { ok: ok === null ? null : !!ok, at: new Date().toISOString() }; }

export class CampaignManager {
  constructor(db) {
    this.db = db;
    this.attempts = new Map(); // `${postId}|${campaignId}` -> { count, last }
    this.warnedNoCampaign = new Set();
    this.inFlight = new Set(); // `${postId}:${campaignId}` currently being dispatched
    this.done = new Set(); // accepted remotely but the row could not be saved
  }

  /**
   * Campaigns for a clip. Uses clip.streamer when set; otherwise a streamer
   * token from a campaign filter must appear as a whole word in topic/title,
   * and exactly one campaign may match (else none).
   */
  resolveCampaigns(clip, post) {
    // A clip made for a brand campaign goes to that campaign only, never by streamer, and never to streamer
    // campaigns. If the tagged campaign is gone, off or not a brand campaign, the clip goes nowhere.
    if (clip?.campaign_tag === '__none__') return []; // just posting
    if (clip?.campaign_tag) {
      const brand = dbOps.getActiveBrandCampaign(this.db, clip.campaign_tag);
      return brand ? [brand] : [];
    }
    if (clip?.streamer) return dbOps.getActiveCampaigns(this.db, clip.streamer);
    const text = `${clip?.topic || ''} ${post?.title || ''}`.toLowerCase();
    const words = text.split(/[^a-z0-9]+/).filter(Boolean);
    const phrases = new Set();
    for (let i = 0; i < words.length; i++) {
      let acc = '';
      for (let j = i; j < Math.min(i + 3, words.length); j++) {
        acc += words[j];
        phrases.add(acc);
      }
    }
    const matched = this.db.prepare("SELECT * FROM campaigns WHERE is_active = 1 AND kind != 'brand'").all().filter(c =>
      String(c.streamer_filter || '').split(',')
        .map(t => t.toLowerCase().replace(/[^a-z0-9]/g, '')).filter(Boolean)
        .some(t => phrases.has(t)));
    return matched.length === 1 ? matched : [];
  }

  /**
   * Sweep: make sure every recently published YouTube/Instagram post has a
   * 'submitted' row for each matching campaign. Content Rewards only accepts
   * clips posted < 30 min ago, so nothing is attempted after 28 minutes.
   */
  async submitDuePosts(now = Date.now()) {
    const posts = this.db.prepare(`
      SELECT * FROM posts
      WHERE status = 'published' AND live_url IS NOT NULL AND live_url != ''
        AND platform IN ('youtube', 'instagram') AND published_at IS NOT NULL
    `).all();
    const results = [];
    for (const post of posts) {
      const age = now - new Date(post.published_at).getTime();
      if (!Number.isFinite(age) || age < 0 || age > 28 * 60 * 1000) continue;
      try {
        results.push(...await this.submitPostToCampaigns(post, { now }));
      } catch (err) {
        console.warn(`[Bounties] Sweep error (${post.id}):`, err.message);
      }
    }
    return results;
  }

  /**
   * Syncs active Content Rewards cookies from local Antigravity browser partition on macOS.
   * If db is provided, encrypts and updates all contentrewards campaigns in SQLite.
   */
  static syncContentRewardsCookies(db = null) {
    try {
      const baseDir = path.join(os.homedir(), 'Library/Application Support/Antigravity/Partitions');
      if (!fs.existsSync(baseDir)) return null;

      const entries = fs.readdirSync(baseDir);
      for (const entry of entries) {
        if (!entry.startsWith('hub-browser-') || entry.includes('anonymous')) continue;
        const cookiePath = path.join(baseDir, entry, 'Cookies');
        if (!fs.existsSync(cookiePath)) continue;

        try {
          const cookieDb = new sqlite3.DatabaseSync(cookiePath);
          const rows = cookieDb.prepare("SELECT name, value FROM cookies WHERE host_key LIKE '%contentrewards%'").all();
          if (rows && rows.length > 0) {
            const cookieStr = rows.map(r => `${r.name}=${r.value}`).join('; ');
            if (cookieStr.includes('__Host-cr-access-token') || cookieStr.includes('cr-surface')) {
              if (db) {
                const enc = encrypt(cookieStr);
                db.prepare("UPDATE campaigns SET auth_token_encrypted = ? WHERE endpoint_url LIKE '%contentrewards.com%'").run(enc);
                console.log('[CampaignManager] Auto-synced fresh Content Rewards session to campaigns.');
              }
              return cookieStr;
            }
          }
        } catch (inner) {
          // Partition might be locked or unreadable
        }
      }
    } catch (e) {
      console.warn('[CampaignManager] Cookie auto-sync notice:', e.message);
    }
    return null;
  }

  /**
   * Resolves authentication token/cookies for a campaign.
   */
  resolveAuthToken(campaign) {
    if (campaign.auth_token_encrypted) {
      try {
        const token = decrypt(campaign.auth_token_encrypted);
        if (token) return token;
      } catch (e) {
        console.warn(`[CampaignManager] Decryption failed for campaign ${campaign.id}:`, e.message);
      }
    }

    if (campaign.endpoint_url?.includes('contentrewards.com')) {
      // 1. Sibling campaign fallback
      const sibling = this.db.prepare("SELECT auth_token_encrypted FROM campaigns WHERE endpoint_url LIKE '%contentrewards.com%' AND auth_token_encrypted IS NOT NULL LIMIT 1").get();
      if (sibling?.auth_token_encrypted) {
        try {
          const token = decrypt(sibling.auth_token_encrypted);
          if (token) return token;
        } catch {}
      }

      // 2. Local browser partition session auto-sync
      const synced = CampaignManager.syncContentRewardsCookies(this.db);
      if (synced) return synced;
    }

    return null;
  }

  /**
   * Submit a published post to all eligible active campaigns.
   */
  async submitPostToCampaigns(post, { now = Date.now() } = {}) {
    if (!post || !post.live_url) {
      throw new Error('Cannot submit to campaigns: post has no live_url');
    }

    const clip = (post.clip_id ? dbOps.getClipById(this.db, post.clip_id) : null) || (post.clip_name ? dbOps.getClipByName(this.db, post.clip_name) : null);
    const campaigns = this.resolveCampaigns(clip, post);
    const results = [];

    if (campaigns.length === 0 && !this.warnedNoCampaign.has(post.id)) {
      this.warnedNoCampaign.add(post.id);
      console.warn(`[Bounties] No campaign matches the streamer of post ${post.id}`);
    }

    for (const campaign of campaigns) {
      // A campaign never receives a post that was published before the campaign was added.
      if (campaign.created_at && post.published_at) {
        const pub = new Date(post.published_at).getTime();
        const added = new Date(campaign.created_at).getTime();
        if (Number.isFinite(pub) && Number.isFinite(added) && pub < added) continue;
      }

      // Check if already submitted or currently tracking
      const existing = this.db.prepare(`
        SELECT id, submission_status FROM bounty_submissions WHERE post_id = ? AND campaign_id = ?
      `).get(post.id, campaign.id);

      if (existing && existing.submission_status === 'submitted') continue;

      // Pace: at most once per 2 minutes and 6 times per (post, campaign)
      const key = `${post.id}|${campaign.id}`;
      const prev = this.attempts.get(key);
      if (prev && (prev.count >= 6 || now - prev.last < 2 * 60 * 1000)) continue;
      const pairKey = `${post.id}:${campaign.id}`;
      if (this.inFlight.has(pairKey) || this.done.has(pairKey)) continue;
      this.attempts.set(key, { count: (prev?.count || 0) + 1, last: now });
      this.inFlight.add(pairKey);

      let accepted = false;
      try {
        const submissionResult = await this.dispatchSubmission(campaign, post, clip);
        if (submissionResult.ok) { accepted = true; this.done.add(pairKey); }
        const subId = existing ? existing.id : `sub_${crypto.randomUUID().slice(0, 10)}`;

        if (existing) {
          this.db.prepare(`
            UPDATE bounty_submissions
            SET submission_status = ?, external_submission_id = ?, response_payload = ?, submitted_at = ?
            WHERE id = ?
          `).run(
            submissionResult.ok ? 'submitted' : 'rejected',
            submissionResult.externalId || null,
            JSON.stringify(submissionResult.response || {}),
            new Date().toISOString(),
            subId
          );
        } else {
          dbOps.insertBountySubmission(this.db, {
            id: subId,
            post_id: post.id,
            campaign_id: campaign.id,
            clip_id: post.clip_id,
            live_url: post.live_url,
            submission_status: submissionResult.ok ? 'submitted' : 'rejected',
            external_submission_id: submissionResult.externalId || null,
            response_payload: JSON.stringify(submissionResult.response || {}),
            reward_amount: submissionResult.rewardAmount || 0.0
          });
        }

        console.log(`[Bounties] ${campaign.name}: ${submissionResult.ok ? 'submitted' : 'rejected'} (${post.id})`);
        results.push({ campaign: campaign.name, ok: submissionResult.ok, subId });
      } catch (err) {
        if (accepted) {
          console.log(`[Bounties] ${campaign.name}: submitted but not saved (${post.id})`);
          results.push({ campaign: campaign.name, ok: true, saved: false });
          continue;
        }
        console.log(`[Bounties] ${campaign.name}: failed (${post.id})`);
        const subId = existing ? existing.id : `sub_${crypto.randomUUID().slice(0, 10)}`;
        if (!existing) {
          try {
            dbOps.insertBountySubmission(this.db, {
              id: subId,
              post_id: post.id,
              campaign_id: campaign.id,
              clip_id: post.clip_id,
              live_url: post.live_url,
              submission_status: 'failed',
              external_submission_id: null,
              response_payload: JSON.stringify({ error: err.message }),
              reward_amount: 0.0
            });
          } catch { /* row will be retried by the sweep */ }
        }
        results.push({ campaign: campaign.name, ok: false, error: err.message, subId });
      } finally {
        this.inFlight.delete(pairKey);
      }
    }

    return results;
  }

  /**
   * Retries failed submissions whose post was published within the last 25 minutes.
   */
  async retryPendingSubmissions() {
    const cutoff = new Date(Date.now() - 25 * 60 * 1000).toISOString();
    const failed = this.db.prepare(`
      SELECT b.id as sub_id, b.campaign_id, p.*
      FROM bounty_submissions b
      JOIN posts p ON b.post_id = p.id
      WHERE b.submission_status = 'failed' AND p.published_at >= ?
    `).all(cutoff);

    for (const item of failed) {
      const campaign = this.db.prepare('SELECT * FROM campaigns WHERE id = ? AND is_active = 1').get(item.campaign_id);
      if (!campaign) continue;
      const pk = `${item.id}:${campaign.id}`;
      if (this.inFlight.has(pk) || this.done.has(pk)) continue;
      const clip = dbOps.getClipById(this.db, item.clip_id);
      try {
        const res = await this.dispatchSubmission(campaign, item, clip);
        if (res.ok) {
          this.db.prepare(`
            UPDATE bounty_submissions 
            SET submission_status = 'submitted', external_submission_id = ?, response_payload = ?, submitted_at = ?
            WHERE id = ?
          `).run(res.externalId, JSON.stringify(res.response || {}), new Date().toISOString(), item.sub_id);
          console.log(`[Bounties] Retry succeeded for post ${item.id} -> ${campaign.name}`);
        }
      } catch (e) {
        console.warn(`[Bounties] Retry still failing for post ${item.id}:`, e.message);
      }
    }
  }

  /**
   * Retries submission for a specific post.
   */
  async retrySubmission(postId) {
    const post = this.db.prepare('SELECT * FROM posts WHERE id = ?').get(postId);
    if (!post || !post.live_url) {
      throw new Error(`Cannot retry submission: post ${postId} has no live_url`);
    }

    const clip = post.clip_id ? dbOps.getClipById(this.db, post.clip_id) : null;
    const campaigns = this.resolveCampaigns(clip, post);
    const results = [];

    for (const campaign of campaigns) {
      const existing = this.db.prepare('SELECT * FROM bounty_submissions WHERE post_id = ? AND campaign_id = ?').get(post.id, campaign.id);
      if (existing && existing.submission_status === 'submitted') continue;
      const pairKey = `${post.id}:${campaign.id}`;
      if (this.inFlight.has(pairKey) || this.done.has(pairKey)) continue;
      this.inFlight.add(pairKey);
      try {
        const res = await this.dispatchSubmission(campaign, post, clip);
        const subId = existing ? existing.id : `sub_${crypto.randomUUID().slice(0, 10)}`;
        if (existing) {
          this.db.prepare(`
            UPDATE bounty_submissions
            SET submission_status = ?, external_submission_id = ?, response_payload = ?, submitted_at = ?
            WHERE id = ?
          `).run(res.ok ? 'submitted' : 'rejected', res.externalId || null, JSON.stringify(res.response || {}), new Date().toISOString(), subId);
        } else {
          dbOps.insertBountySubmission(this.db, {
            id: subId,
            post_id: post.id,
            campaign_id: campaign.id,
            clip_id: post.clip_id,
            live_url: post.live_url,
            submission_status: res.ok ? 'submitted' : 'rejected',
            external_submission_id: res.externalId || null,
            response_payload: JSON.stringify(res.response || {}),
            reward_amount: res.rewardAmount || 0.0
          });
        }
        results.push({ campaign: campaign.name, ok: res.ok, subId, externalId: res.externalId });
      } catch (err) {
        console.error(`Retry submission error for post ${post.id} -> ${campaign.name}:`, err.message);
        results.push({ campaign: campaign.name, ok: false, error: err.message });
      } finally {
        this.inFlight.delete(pairKey);
      }
    }
    return results;
  }

  /**
   * Dispatches the submission payload to the campaign endpoint.
   */
  async dispatchSubmission(campaign, post, clip) {
    // Dry-run / mock support for testing
    if (campaign.endpoint_url.startsWith('mock://') || campaign.is_mock) {
      return {
        ok: true,
        externalId: `MOCK_SUB_${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
        response: { status: 'received', message: 'Mock submission accepted' }
      };
    }

    // Discord Webhook integration
    if (campaign.platform_type === 'discord' || campaign.endpoint_url.includes('discord.com/api/webhooks')) {
      const payload = {
        username: 'Clipper Distro Bounty Bot',
        embeds: [{
          title: `New Reel: ${post.title}`,
          url: post.live_url,
          color: 0xffb224, // Clipper spike gold
          fields: [
            { name: 'Platform', value: (post.platform || 'reels').toUpperCase(), inline: true },
            { name: 'Streamer', value: clip?.streamer || 'Unknown', inline: true },
            { name: 'Creator', value: campaign.creator_handle || post.account_handle || 'Clipper Creator', inline: true },
            { name: 'Campaign', value: campaign.name, inline: true }
          ],
          footer: { text: 'Clipper Distro · Autonomous Bounty Submission' },
          timestamp: new Date().toISOString()
        }]
      };

      const res = await fetch(campaign.endpoint_url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (!res.ok) {
        const text = await res.text();
        throw new Error(`Discord webhook delivery failed (${res.status}): ${text.slice(0, 200)}`);
      }

      return {
        ok: true,
        externalId: `DISCORD_${Date.now()}`,
        response: { status: 'delivered', platform: 'discord' }
      };
    }

    let authToken = this.resolveAuthToken(campaign);
    let payload = {
      clip_url: post.live_url,
      video_title: post.title,
      creator_handle: campaign.creator_handle || post.account_handle,
      streamer: clip?.streamer || 'unknown',
      submitted_at: new Date().toISOString()
    };

    if (campaign.payload_template) {
      try {
        const templStr = campaign.payload_template
          .replaceAll('$CLIP_URL', post.live_url)
          .replaceAll('$VIDEO_TITLE', post.title)
          .replaceAll('$CREATOR_HANDLE', campaign.creator_handle || post.account_handle || '')
          .replaceAll('$STREAMER', clip?.streamer || '');
        payload = JSON.parse(templStr);
      } catch (e) {
        console.warn(`[Bounties] payload_template is not valid JSON (${campaign.name})`);
      }
    }

    if (campaign.endpoint_url.includes('contentrewards.com')) {
      // Content Rewards API requires { campaignId, url }
      if (payload.postUrl && !payload.url) {
        payload.url = payload.postUrl;
        delete payload.postUrl;
      }
      if (!payload.url) {
        payload.url = post.live_url;
      }
      if (!payload.campaignId && campaign.payload_template) {
        const uuidMatch = campaign.payload_template.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
        if (uuidMatch) payload.campaignId = uuidMatch[0];
      }
    }

    const headers = { 'Content-Type': 'application/json' };
    if (campaign.endpoint_url.includes('contentrewards.com')) {
      headers.Origin = 'https://contentrewards.com';
      headers.Referer = 'https://contentrewards.com/';
      headers['User-Agent'] = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
    }

    if (authToken) {
      if (authToken.includes('=') && !authToken.startsWith('Bearer ')) {
        headers.Cookie = authToken.replace(/^cookie:\s*/i, '');
      } else {
        headers.Authorization = authToken.startsWith('Bearer ') ? authToken : `Bearer ${authToken}`;
      }
    }

    let res = await fetch(campaign.endpoint_url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(30000)
    });

    // If 401 on Content Rewards, attempt auto-sync from local browser partition and retry once
    if (res.status === 401 && campaign.endpoint_url.includes('contentrewards.com')) {
      console.warn(`[CampaignManager] 401 Unauthorized for ${campaign.name}, attempting auto-resync from browser session...`);
      const freshToken = CampaignManager.syncContentRewardsCookies(this.db);
      if (freshToken && freshToken !== authToken) {
        headers.Cookie = freshToken.replace(/^cookie:\s*/i, '');
        res = await fetch(campaign.endpoint_url, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(30000)
        });
      }
    }

    if (campaign.endpoint_url.includes('contentrewards.com')) setCrAuth(res.status !== 401);
    const responseText = await res.text();
    let responseData = {};
    try {
      responseData = JSON.parse(responseText);
    } catch {
      responseData = { text: responseText };
    }

    if (!res.ok) {
      throw new Error(`Campaign submission rejected (${res.status}): ${responseText.slice(0, 200)}`);
    }

    return {
      ok: true,
      externalId: responseData.data?.id || responseData.id || responseData.submission_id || null,
      response: responseData
    };
  }
}
