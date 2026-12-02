import { dbOps } from './db.mjs';
import { decrypt } from './crypto.mjs';
import { pinComment } from './publishers/instagram_pin.mjs';

// Campaign comment after a publish (B8). The comment never changes the post's status and never retries the upload.
// Pinning: the Instagram Graph API has comment create, reply, hide and delete, but no call to pin a comment, so a
// comment posted by API is stored as 'posted, pin manually'. TikTok and browser-posted Instagram are 'manual'.
export const COMMENT_POSTED_PIN = 'posted, pin manually';
export const COMMENT_PINNED = 'posted and pinned';
export const COMMENT_MANUAL = 'manual';
export const COMMENT_MAX_RETRIES = 2;
const GRAPH = 'https://graph.facebook.com/v19.0';

function redact(text, secret) {
  let out = String(text || '');
  if (secret) out = out.split(secret).join('[token]');
  return out.replace(/access_token=[^&\s"]+/g, 'access_token=[token]').slice(0, 300);
}

/** The comment text for a post: the first matching active campaign that has one, else null. */
export function campaignCommentFor(db, post) {
  const clip = (post.clip_id ? dbOps.getClipById(db, post.clip_id) : null) || (post.clip_name ? dbOps.getClipByName(db, post.clip_name) : null);
  for (const c of dbOps.getCampaignsForClip(db, clip)) {
    const t = String(c.comment_text || '').trim();
    if (t) return t;
  }
  return null;
}

function usesGraph(post) {
  if (post.platform !== 'instagram' || post.upload_mode === 'browser') return null;
  try {
    const raw = decrypt(post.credentials_encrypted);
    const creds = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (creds.upload_mode === 'browser' || creds.dryRun) return null;
    return creds.igUserId && creds.accessToken ? creds : null;
  } catch { return null; }
}

// One fire-and-forget pin try through Distro's Chrome. Never throws, never touches post.status.
function tryPin(db, post, text, options) {
  const permalink = post.live_url;
  if (!permalink || options.pin === false) return;
  const pin = options.pinComment || pinComment;
  Promise.resolve().then(() => pin({ permalink, commentText: text, accountHandle: post.account_handle }, options.pinOptions || {}))
    .then(r => {
      if (r && r.ok) dbOps.updatePostStatus(db, post.id, { comment_status: COMMENT_PINNED });
      else console.warn(`[Comment] Pin skipped for ${post.id}: step ${r?.step || 'unknown'}`);
    })
    .catch(err => console.warn(`[Comment] Pin failed for ${post.id}: ${redact(err?.message)}`));
}

/**
 * Posts the campaign comment for a published post, or marks it manual. Never throws; never touches post.status.
 * options.fetchImpl and options.sleep let tests stub the Graph API.
 */
export async function postCampaignComment(db, post, options = {}) {
  try {
    if (!post || !post.id) return null;
    if (post.platform !== 'instagram' && post.platform !== 'tiktok') return null;
    const fresh = db.prepare('SELECT comment_status, platform_media_id FROM posts WHERE id = ?').get(post.id);
    if (!fresh || fresh.comment_status) return fresh?.comment_status || null; // already handled
    const text = campaignCommentFor(db, post);
    if (!text) return null;

    const creds = usesGraph(post);
    const mediaId = post.platform_media_id || fresh.platform_media_id;
    if (!creds || !mediaId) {
      dbOps.updatePostStatus(db, post.id, { comment_status: COMMENT_MANUAL, comment_text: text });
      return COMMENT_MANUAL;
    }

    const fetchImpl = options.fetchImpl || fetch;
    const sleep = options.sleep || (ms => new Promise(r => setTimeout(r, ms)));
    let attempts = 0;
    for (let i = 0; i <= COMMENT_MAX_RETRIES; i++) {
      if (i > 0) await sleep(i * 10000);
      attempts++;
      try {
        const res = await fetchImpl(`${GRAPH}/${encodeURIComponent(mediaId)}/comments`, {
          method: 'POST',
          body: new URLSearchParams({ message: text, access_token: creds.accessToken })
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.id) {
          dbOps.updatePostStatus(db, post.id, { comment_status: COMMENT_POSTED_PIN, comment_text: text, comment_attempts: attempts });
          tryPin(db, post, text, options);
          return COMMENT_POSTED_PIN;
        }
        console.warn(`[Comment] Attempt ${attempts} failed for ${post.id}: ${redact(JSON.stringify(data.error || data), creds.accessToken)}`);
      } catch (err) {
        console.warn(`[Comment] Attempt ${attempts} failed for ${post.id}: ${redact(err.message, creds.accessToken)}`);
      }
    }
    dbOps.updatePostStatus(db, post.id, { comment_status: COMMENT_MANUAL, comment_text: text, comment_attempts: attempts });
    return COMMENT_MANUAL;
  } catch (err) {
    console.warn(`[Comment] Skipped for ${post?.id}: ${redact(err.message)}`);
    return null;
  }
}
