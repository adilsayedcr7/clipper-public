import fs from 'node:fs';
import path from 'node:path';
import { BasePublisher } from './base.mjs';
import { decrypt } from '../crypto.mjs';

/**
 * Parses and formats YouTube API error responses into clear actionable messages.
 */
export function parseYouTubeApiError(status, errBody, stage = 'upload initialization') {
  let isUploadLimit = false;
  let isQuotaExceeded = false;
  let rawMessage = '';

  if (typeof errBody === 'string') {
    if (errBody.includes('uploadLimitExceeded')) {
      isUploadLimit = true;
    }
    if (errBody.includes('quotaExceeded')) {
      isQuotaExceeded = true;
    }

    try {
      const json = JSON.parse(errBody);
      if (json && json.error) {
        rawMessage = json.error.message || '';
        const errors = Array.isArray(json.error.errors) ? json.error.errors : [];
        for (const errItem of errors) {
          if (errItem.reason === 'uploadLimitExceeded') isUploadLimit = true;
          if (errItem.reason === 'quotaExceeded') isQuotaExceeded = true;
        }
      }
    } catch {
      // plain text response fallback
    }
  }

  if (isUploadLimit) {
    const err = new Error('YouTube channel daily upload limit reached (resets in 24h). Enable Advanced Features in YouTube Studio to increase upload capacity.');
    err.reason = 'uploadLimitExceeded';
    err.status = status;
    return err;
  }

  if (isQuotaExceeded) {
    const err = new Error('YouTube API 10,000 daily quota units exceeded (resets midnight PT). Next uploads will resume after reset.');
    err.reason = 'quotaExceeded';
    err.status = status;
    return err;
  }

  const detail = rawMessage ? `${rawMessage} (${errBody})` : errBody;
  const err = new Error(`YouTube ${stage} failed (${status}): ${detail}`);
  err.status = status;
  return err;
}

export class YouTubePublisher extends BasePublisher {
  constructor(options = {}) {
    super('youtube');
    this.options = options;
  }

  /**
   * Refreshes OAuth2 access token if needed.
   */
  async getAccessToken(credentials) {
    if (credentials.accessToken && credentials.expiresAt && Date.now() < credentials.expiresAt - 60000) {
      return credentials.accessToken;
    }

    if (!credentials.refreshToken || !credentials.clientId || !credentials.clientSecret) {
      throw new Error('Incomplete YouTube OAuth credentials: missing refreshToken or client secrets');
    }

    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: credentials.clientId,
        client_secret: credentials.clientSecret,
        refresh_token: credentials.refreshToken,
        grant_type: 'refresh_token'
      })
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`YouTube OAuth token refresh failed (${res.status}): ${errText}`);
    }

    const data = await res.json();
    credentials.accessToken = data.access_token;
    credentials.expiresAt = Date.now() + (data.expires_in * 1000);
    return data.access_token;
  }

  /**
   * Upload video via YouTube Resumable Upload protocol.
   */
  async publish(post) {
    const credsRaw = decrypt(post.credentials_encrypted);
    const creds = typeof credsRaw === 'string' ? JSON.parse(credsRaw) : credsRaw;

    // Support dry run / test mock
    if (creds.dryRun || this.options.dryRun) {
      const mockId = `yt_mock_${Math.random().toString(36).slice(2, 9)}`;
      return {
        ok: true,
        media_id: mockId,
        live_url: `https://youtube.com/shorts/${mockId}`
      };
    }

    const videoPath = path.join(post.folder_path, 'reel-9x16.mp4');
    if (!fs.existsSync(videoPath)) {
      throw new Error(`Video file not found at ${videoPath}`);
    }

    const fileSize = fs.statSync(videoPath).size;
    const token = await this.getAccessToken(creds);

    const metadata = {
      snippet: {
        title: post.title.slice(0, 100),
        description: post.description || '',
        categoryId: '20', // Gaming category
        tags: post.hashtags ? post.hashtags.split(/\s+/).map(t => t.replace('#', '')) : []
      },
      status: {
        privacyStatus: creds.privacyStatus || 'public',
        selfDeclaredMadeForKids: false
      }
    };

    // 1. Initialize Resumable Upload
    const initRes = await fetch(
      'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Length': String(fileSize),
          'X-Upload-Content-Type': 'video/mp4'
        },
        body: JSON.stringify(metadata)
      }
    );

    if (!initRes.ok) {
      const errBody = await initRes.text();
      throw parseYouTubeApiError(initRes.status, errBody, 'upload initialization');
    }

    const uploadUrl = initRes.headers.get('location');
    if (!uploadUrl) {
      throw new Error('YouTube did not return a resumable upload location header');
    }

    // 2. Stream video file body
    const videoStream = fs.createReadStream(videoPath);
    const uploadRes = await fetch(uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Length': String(fileSize),
        'Content-Type': 'video/mp4'
      },
      body: videoStream,
      duplex: 'half'
    });

    if (!uploadRes.ok) {
      const errBody = await uploadRes.text();
      throw parseYouTubeApiError(uploadRes.status, errBody, 'video upload stream');
    }

    const responseData = await uploadRes.json();
    const videoId = responseData.id;

    if (!videoId) {
      throw new Error('YouTube upload completed but response was missing video ID');
    }

    // 3. Set custom thumbnail if thumb.jpg exists in the clip folder
    const thumbCandidates = ['thumb.jpg', 'thumb.png', 'thumbnail.jpg'];
    let thumbPath = null;
    for (const cand of thumbCandidates) {
      const p = path.join(post.folder_path, cand);
      if (fs.existsSync(p)) {
        thumbPath = p;
        break;
      }
    }

    if (thumbPath) {
      try {
        const thumbStat = fs.statSync(thumbPath);
        const thumbStream = fs.createReadStream(thumbPath);
        const thumbMime = thumbPath.endsWith('.png') ? 'image/png' : 'image/jpeg';
        const thumbRes = await fetch(
          `https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${videoId}&uploadType=media`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': thumbMime,
              'Content-Length': String(thumbStat.size)
            },
            body: thumbStream,
            duplex: 'half'
          }
        );
        if (thumbRes.ok) {
          console.log(`[YouTubePublisher] Custom thumbnail set successfully for video ${videoId}`);
        } else {
          const thumbErr = await thumbRes.text();
          console.warn(`[YouTubePublisher] Setting custom thumbnail returned ${thumbRes.status}: ${thumbErr}`);
        }
      } catch (err) {
        console.warn(`[YouTubePublisher] Error setting custom thumbnail: ${err.message}`);
      }
    }

    return {
      ok: true,
      media_id: videoId,
      live_url: `https://youtube.com/shorts/${videoId}`
    };
  }
}
