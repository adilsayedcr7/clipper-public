import fs from 'node:fs';
import path from 'node:path';
import { BasePublisher } from './base.mjs';
import { decrypt } from '../crypto.mjs';

/**
 * TikTok Video Publisher implementing the TikTok Content Posting API v2.
 * Borrowed and refined from Gitroom Postiz patterns for lightweight, zero-dependency Node.
 */
export class TikTokPublisher extends BasePublisher {
  constructor(options = {}) {
    super('tiktok');
    this.options = options;
  }

  /**
   * Publishes a vertical video clip as a TikTok post.
   * @param {Object} post Database post joined with clip metadata
   */
  async publish(post) {
    if (this.options.dryRun || post.dryRun) {
      const mockId = Math.random().toString(36).slice(2, 10);
      return {
        ok: true,
        media_id: `tt_${mockId}`,
        live_url: `https://www.tiktok.com/@theclippyclippers/video/${mockId}`
      };
    }

    if (!post.credentials_encrypted) {
      throw new Error('No TikTok credentials configured for this account');
    }

    const credsRaw = decrypt(post.credentials_encrypted);
    const creds = typeof credsRaw === 'string' ? JSON.parse(credsRaw) : credsRaw;
    const { accessToken, openId } = creds;

    if (!accessToken) {
      throw new Error('TikTok accessToken is missing');
    }

    // 1. Locate video file on disk
    if (!post.folder_path || !fs.existsSync(post.folder_path)) {
      throw new Error(`Clip folder path does not exist: ${post.folder_path}`);
    }

    const videoCandidates = [
      path.join(post.folder_path, 'reel-9x16.mp4'),
      path.join(post.folder_path, 'reel.mp4'),
      path.join(post.folder_path, 'source.mp4')
    ];

    let videoPath = null;
    for (const cand of videoCandidates) {
      if (fs.existsSync(cand)) {
        videoPath = cand;
        break;
      }
    }

    if (!videoPath) {
      throw new Error(`No valid video found in ${post.folder_path}`);
    }

    const videoStat = fs.statSync(videoPath);
    const videoSize = videoStat.size;

    // 2. Prepare post caption
    let titleText = post.caption || post.title || 'Stream highlight';
    if (post.hashtags && !titleText.includes(post.hashtags)) {
      titleText += ` ${post.hashtags}`;
    }

    // 3. Initiate Video Publish on TikTok Content Posting API v2
    // If <= 64MB, single chunk upload; otherwise multi-chunk
    const maxSingleChunk = 64 * 1024 * 1024;
    const chunkSize = videoSize <= maxSingleChunk ? videoSize : 10 * 1024 * 1024;
    const totalChunkCount = Math.ceil(videoSize / chunkSize);

    const initRes = await fetch('https://open.tiktokapis.com/v2/post/publish/video/init/', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8'
      },
      body: JSON.stringify({
        post_info: {
          title: titleText.slice(0, 2200),
          privacy_level: 'PUBLIC_TO_EVERYONE',
          disable_duet: false,
          disable_comment: false,
          disable_stitch: false,
          video_cover_timestamp_ms: 1000
        },
        source_info: {
          source: 'FILE_UPLOAD',
          video_size: videoSize,
          chunk_size: chunkSize,
          total_chunk_count: totalChunkCount
        }
      })
    });

    const initData = await initRes.json();
    if (!initRes.ok || initData.error?.code !== 'ok' || !initData.data?.upload_url) {
      throw new Error(`TikTok publish init failed: ${JSON.stringify(initData.error || initData)}`);
    }

    const { publish_id, upload_url } = initData.data;

    // 4. Upload video data to upload_url
    if (totalChunkCount === 1) {
      const videoBuffer = fs.readFileSync(videoPath);
      const uploadRes = await fetch(upload_url, {
        method: 'PUT',
        headers: {
          'Content-Type': 'video/mp4',
          'Content-Length': String(videoSize),
          'Content-Range': `bytes 0-${videoSize - 1}/${videoSize}`
        },
        body: videoBuffer
      });
      if (!uploadRes.ok) {
        throw new Error(`TikTok video file PUT upload failed with HTTP ${uploadRes.status}`);
      }
    } else {
      // Chunked upload
      const fileHandle = fs.openSync(videoPath, 'r');
      try {
        for (let i = 0; i < totalChunkCount; i++) {
          const start = i * chunkSize;
          const end = Math.min(start + chunkSize, videoSize);
          const currentChunkSize = end - start;
          const chunkBuffer = Buffer.alloc(currentChunkSize);
          fs.readSync(fileHandle, chunkBuffer, 0, currentChunkSize, start);

          const chunkRes = await fetch(upload_url, {
            method: 'PUT',
            headers: {
              'Content-Type': 'video/mp4',
              'Content-Length': String(currentChunkSize),
              'Content-Range': `bytes ${start}-${end - 1}/${videoSize}`
            },
            body: chunkBuffer
          });
          if (!chunkRes.ok) {
            throw new Error(`TikTok video chunk ${i + 1}/${totalChunkCount} failed with HTTP ${chunkRes.status}`);
          }
        }
      } finally {
        fs.closeSync(fileHandle);
      }
    }

    // 5. Poll status until PUBLISH_COMPLETE (up to 4 minutes)
    let publishComplete = false;
    let publiclyAvailablePostId = null;

    for (let attempt = 0; attempt < 24; attempt++) {
      await new Promise(r => setTimeout(r, 10000));

      const statusRes = await fetch('https://open.tiktokapis.com/v2/post/publish/status/fetch/', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json; charset=UTF-8'
        },
        body: JSON.stringify({ publish_id })
      });

      const statusData = await statusRes.json();
      const status = statusData.data?.status;

      if (status === 'PUBLISH_COMPLETE') {
        publishComplete = true;
        publiclyAvailablePostId = statusData.data.publicaly_available_post_id?.[0] || publish_id;
        break;
      }

      if (status === 'FAILED') {
        throw new Error(`TikTok publishing processing failed: ${statusData.data?.fail_reason || 'unknown'}`);
      }
    }

    if (!publishComplete) {
      throw new Error('Timed out waiting for TikTok video processing to complete');
    }

    const liveUrl = `https://www.tiktok.com/@theclippyclippers/video/${publiclyAvailablePostId}`;

    return {
      ok: true,
      media_id: String(publiclyAvailablePostId),
      live_url: liveUrl
    };
  }
}
