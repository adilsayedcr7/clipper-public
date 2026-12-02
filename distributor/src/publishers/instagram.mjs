import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { BasePublisher } from './base.mjs';
import { decrypt } from '../crypto.mjs';
import { cfg, REMOTE_PORT } from '../config.mjs';
import { ensureTunnelRunning } from '../tunnel.mjs';

export class InstagramPublisher extends BasePublisher {
  constructor(options = {}) {
    super('instagram');
    this.options = options;
  }

  /**
   * Publish an Instagram Reel using the Meta Graph API.
   */
  async publish(post) {
    const credsRaw = decrypt(post.credentials_encrypted);
    const creds = typeof credsRaw === 'string' ? JSON.parse(credsRaw) : credsRaw;

    if (creds.dryRun || this.options.dryRun) {
      const mockShortcode = Math.random().toString(36).slice(2, 11);
      return {
        ok: true,
        media_id: `ig_media_${mockShortcode}`,
        live_url: `https://www.instagram.com/reel/${mockShortcode}/`
      };
    }

    const { igUserId, accessToken, videoHostingUrl } = creds;
    if (!igUserId || !accessToken) {
      throw new Error('Incomplete Instagram credentials: missing igUserId or accessToken');
    }

    let videoUrl = post.video_url || videoHostingUrl;
    let coverUrl = null;

    if (post.clip_name) {
      try {
        const publicBase = await ensureTunnelRunning(REMOTE_PORT);
        if (publicBase) {
          const expires = Date.now() + 30 * 60 * 1000;
          const base = publicBase.replace(/\/$/, '');

          if (!videoUrl) {
            const sig = crypto.createHmac('sha256', cfg.masterKey).update(`${post.clip_name}:${expires}`).digest('hex');
            videoUrl = `${base}/api/media/stream?clip=${encodeURIComponent(post.clip_name)}&expires=${expires}&sig=${sig}`;
          }

          // Check for thumbnail in clip folder to use as Reel cover
          const thumbCandidates = ['thumb.jpg', 'thumb.png', 'thumbnail.jpg'];
          let thumbFound = false;
          if (post.folder_path) {
            for (const cand of thumbCandidates) {
              if (fs.existsSync(path.join(post.folder_path, cand))) {
                thumbFound = true;
                break;
              }
            }
          }
          if (thumbFound) {
            const coverSig = crypto.createHmac('sha256', cfg.masterKey).update(`thumb:${post.clip_name}:${expires}`).digest('hex');
            coverUrl = `${base}/api/media/cover?clip=${encodeURIComponent(post.clip_name)}&expires=${expires}&sig=${coverSig}`;
          }
        }
      } catch (err) {
        console.warn(`[InstagramPublisher] Auto-tunnel / cover prep failed: ${err.message}`);
      }
    }

    if (!videoUrl) {
      throw new Error(
        'Instagram Graph API requires a publicly accessible video container URL. ' +
        'Public tunnel could not be automatically established, and no publicBaseUrl or videoHostingUrl was configured.'
      );
    }

    const caption = [post.description || post.title, post.hashtags].filter(Boolean).join('\n\n');

    // 1. Initialize Reel Container
    const containerParams = new URLSearchParams({
      media_type: 'REELS',
      video_url: videoUrl,
      caption: caption.slice(0, 2200),
      access_token: accessToken
    });

    if (coverUrl) {
      containerParams.set('cover_url', coverUrl);
    }

    const createRes = await fetch(`https://graph.facebook.com/v19.0/${igUserId}/media`, {
      method: 'POST',
      body: containerParams
    });

    const createData = await createRes.json();
    if (!createRes.ok || !createData.id) {
      throw new Error(`Instagram container creation failed: ${JSON.stringify(createData.error || createData)}`);
    }

    const creationId = createData.id;

    // 2. Poll container status until FINISHED (up to 3 minutes)
    let isReady = false;
    const maxAttempts = 18;
    for (let i = 0; i < maxAttempts; i++) {
      await new Promise(r => setTimeout(r, 10000)); // wait 10s between checks

      const statusRes = await fetch(
        `https://graph.facebook.com/v19.0/${creationId}?fields=status_code,status&access_token=${accessToken}`
      );
      const statusData = await statusRes.json();

      if (statusData.status_code === 'FINISHED') {
        isReady = true;
        break;
      }
      if (statusData.status_code === 'ERROR') {
        throw new Error(`Instagram video processing error: ${statusData.status || 'unknown'}`);
      }
    }

    if (!isReady) {
      throw new Error('Timed out waiting for Instagram Reel video container processing to finish');
    }

    // 3. Publish Media
    const publishParams = new URLSearchParams({
      creation_id: creationId,
      access_token: accessToken
    });

    const publishRes = await fetch(`https://graph.facebook.com/v19.0/${igUserId}/media_publish`, {
      method: 'POST',
      body: publishParams
    });

    const publishData = await publishRes.json();
    if (!publishRes.ok || !publishData.id) {
      throw new Error(`Instagram media_publish failed: ${JSON.stringify(publishData.error || publishData)}`);
    }

    const mediaId = publishData.id;

    // 4. Fetch published permalink
    let permalink = null;
    try {
      const infoRes = await fetch(
        `https://graph.facebook.com/v19.0/${mediaId}?fields=permalink&access_token=${accessToken}`
      );
      const infoData = await infoRes.json();
      permalink = infoData.permalink;
    } catch {
      // Fallback if permalink fetch fails
    }

    return {
      ok: true,
      media_id: mediaId,
      live_url: permalink || `https://www.instagram.com/reel/${mediaId}/`
    };
  }
}

/**
 * Attempts to exchange a short-lived Meta User/Page Access Token for a permanent Page Access Token.
 * 1. Exchanges userToken for a 60-day long-lived user token via fb_exchange_token.
 * 2. Queries /{pageId}?fields=access_token using the long-lived token to get a NEVER-EXPIRING Page Token.
 */
export async function exchangeForPermanentPageToken({ token, appId, appSecret, pageId }) {
  if (!token) return { token, permanent: false };
  if (!appId || !appSecret) {
    return { token, permanent: false, reason: 'Missing appId or appSecret' };
  }

  try {
    // 1. Exchange for 60-day long-lived token
    const exchangeUrl = new URL('https://graph.facebook.com/v21.0/oauth/access_token');
    exchangeUrl.searchParams.set('grant_type', 'fb_exchange_token');
    exchangeUrl.searchParams.set('client_id', appId);
    exchangeUrl.searchParams.set('client_secret', appSecret);
    exchangeUrl.searchParams.set('fb_exchange_token', token.trim());

    const exchangeRes = await fetch(exchangeUrl.toString());
    const exchangeData = await exchangeRes.json();

    if (!exchangeRes.ok || !exchangeData.access_token) {
      console.warn('[Instagram Token] Long-lived exchange returned error:', exchangeData.error?.message);
      return { token, permanent: false, error: exchangeData.error?.message };
    }

    const longLivedToken = exchangeData.access_token;

    // 2. Query page token using long-lived token
    const targetPageId = pageId || 'me';
    const pageUrl = `https://graph.facebook.com/v21.0/${targetPageId}?fields=access_token,name,instagram_business_account&access_token=${longLivedToken}`;
    const pageRes = await fetch(pageUrl);
    const pageData = await pageRes.json();

    if (pageRes.ok && pageData.access_token) {
      console.log(`[Instagram Token] Successfully acquired permanent Page Access Token for ${pageData.name || targetPageId}`);
      return {
        token: pageData.access_token,
        permanent: true,
        pageId: pageData.id || targetPageId,
        igUserId: pageData.instagram_business_account?.id
      };
    }

    // Fallback: check /me/accounts
    const accountsRes = await fetch(`https://graph.facebook.com/v21.0/me/accounts?fields=access_token,id,name,instagram_business_account&access_token=${longLivedToken}`);
    const accountsData = await accountsRes.json();
    if (accountsRes.ok && accountsData.data && accountsData.data.length > 0) {
      const matchedPage = targetPageId ? accountsData.data.find(p => p.id === targetPageId) : accountsData.data[0];
      const pageToUse = matchedPage || accountsData.data[0];
      if (pageToUse?.access_token) {
        console.log(`[Instagram Token] Acquired permanent Page Access Token from /me/accounts for ${pageToUse.name}`);
        return {
          token: pageToUse.access_token,
          permanent: true,
          pageId: pageToUse.id,
          igUserId: pageToUse.instagram_business_account?.id
        };
      }
    }

    // Return the 60-day long-lived token if page token query wasn't possible
    return { token: longLivedToken, permanent: false, longLived: true };
  } catch (err) {
    console.warn('[Instagram Token] Token exchange exception:', err.message);
    return { token, permanent: false, error: err.message };
  }
}
