// Looks at published YouTube posts (last 14 days) through the YouTube Data API and records what YouTube says:
// 'processing' (still being processed) or 'removed' (gone, rejected or failed). Read-only toward YouTube
// (videos.list). The post's status stays 'published', so nothing retries, re-uploads, touches the clip folder
// or the 24 h cleanup because of it.
import { decrypt } from './crypto.mjs';
import { YouTubePublisher } from './publishers/youtube.mjs';

export const YT_RECHECK_MS = 6 * 60 * 60 * 1000; // at most one run every 6 hours
export const YT_LOOKBACK_MS = 14 * 24 * 60 * 60 * 1000;
export const YT_BATCH = 50; // videos.list takes up to 50 ids per call (1 quota unit per call)
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

export function chunk(list, size = YT_BATCH) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/** The 11-character video id of a post: platform_media_id first, then the live link. Null if none (mocks, odd ids). */
export function extractVideoId(post) {
  const direct = String(post?.platform_media_id || '');
  if (VIDEO_ID.test(direct)) return direct;
  try {
    const u = new URL(String(post?.live_url || ''));
    const m = u.pathname.match(/^\/(?:shorts|embed|live)\/([A-Za-z0-9_-]{11})(?:\/|$)/);
    const id = m ? m[1] : (u.hostname === 'youtu.be' ? u.pathname.slice(1, 12) : u.searchParams.get('v'));
    return id && VIDEO_ID.test(id) ? id : null;
  } catch {
    return null;
  }
}

/** One videos.list item to our state: 'removed', 'processing' or null (fine). */
export function mapYoutubeVideoState(item) {
  if (!item) return 'removed'; // a 200 reply that does not list the id: deleted or taken down
  const upload = item.status?.uploadStatus;
  if (['rejected', 'deleted', 'failed'].includes(upload)) return 'removed';
  if (item.processingDetails?.processingStatus === 'failed') return 'removed';
  if (upload === 'uploaded' || item.processingDetails?.processingStatus === 'processing') return 'processing';
  return null;
}

/** Map for one videos.list reply and the ids asked for. Only call with a successful (200) reply. */
export function mapVideosListReply(reply, ids) {
  const byId = new Map((reply?.items || []).map(i => [i.id, i]));
  const out = {};
  for (const id of ids) out[id] = mapYoutubeVideoState(byId.get(id));
  return out;
}

function accountToken(db, accountId, tokenFor) {
  const acc = db.prepare('SELECT * FROM accounts WHERE id = ?').get(accountId);
  if (!acc?.credentials_encrypted) return null;
  const raw = decrypt(acc.credentials_encrypted);
  const creds = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!creds || creds.dryRun) return null;
  const hasApi = creds.accessToken || (creds.refreshToken && creds.clientId && creds.clientSecret);
  if (!hasApi) return null; // posted through the browser: no API token to ask with
  return tokenFor(creds);
}

/**
 * One pass. Gated by the newest yt_state_checked_at in the database (survives restarts) unless force is set.
 * Nothing but yt_state and yt_state_checked_at is ever written. A failed call (token, quota, network, 5xx)
 * leaves the state as it was.
 */
export async function checkYoutubeStates(db, opts = {}) {
  const now = opts.now ?? Date.now();
  const fetchImpl = opts.fetchImpl || fetch;
  const tokenFor = opts.tokenFor || ((creds) => new YouTubePublisher().getAccessToken(creds));
  const summary = { gated: false, calls: 0, checked: 0, removed: 0, processing: 0, cleared: 0, errors: 0 };

  if (!opts.force) {
    const last = db.prepare('SELECT MAX(yt_state_checked_at) AS t FROM posts').get()?.t;
    if (last && now - new Date(last).getTime() < YT_RECHECK_MS) {
      summary.gated = true;
      return summary;
    }
  }

  const cutoff = new Date(now - YT_LOOKBACK_MS).toISOString();
  const posts = db.prepare(`
    SELECT id, account_id, platform_media_id, live_url, yt_state FROM posts
    WHERE platform = 'youtube' AND status = 'published' AND published_at >= ?
  `).all(cutoff);

  const byAccount = new Map();
  for (const p of posts) {
    const id = extractVideoId(p);
    if (!id) continue;
    if (!byAccount.has(p.account_id)) byAccount.set(p.account_id, []);
    byAccount.get(p.account_id).push({ post: p, id });
  }

  const stamp = db.prepare('UPDATE posts SET yt_state_checked_at = ? WHERE id = ?');
  const setState = db.prepare('UPDATE posts SET yt_state = ?, yt_state_checked_at = ? WHERE id = ?');
  const nowIso = new Date(now).toISOString();

  for (const [accountId, entries] of byAccount) {
    let token;
    try {
      token = await accountToken(db, accountId, tokenFor);
    } catch {
      token = null;
      summary.errors++;
    }
    if (!token) {
      for (const e of entries) stamp.run(nowIso, e.post.id); // counted as looked at, so the 6 h gate holds
      continue;
    }
    for (const group of chunk(entries)) {
      const ids = [...new Set(group.map(e => e.id))];
      for (const e of group) stamp.run(nowIso, e.post.id);
      summary.calls++;
      let reply;
      try {
        const url = `https://www.googleapis.com/youtube/v3/videos?part=status,processingDetails&id=${encodeURIComponent(ids.join(','))}`;
        const res = await fetchImpl(url, { headers: { Authorization: `Bearer ${token}` } });
        if (!res.ok) { summary.errors++; continue; }
        reply = await res.json();
      } catch {
        summary.errors++;
        continue;
      }
      const states = mapVideosListReply(reply, ids);
      for (const e of group) {
        const next = states[e.id] ?? null;
        summary.checked++;
        if (next === 'removed') summary.removed++;
        else if (next === 'processing') summary.processing++;
        else if (e.post.yt_state) summary.cleared++;
        setState.run(next, nowIso, e.post.id);
      }
    }
  }
  return summary;
}
