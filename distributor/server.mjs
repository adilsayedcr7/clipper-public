import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { cfg, REMOTE_PORT, DISTRO_ROOT, CLIPPER_OUT, THUMBS_DIR, getClipperOutDir, saveSettings } from './src/config.mjs';
import { createDatabase, dbOps, estimateEarnings } from './src/db.mjs';
import { scanOutDirectory, startWatcher } from './src/watcher.mjs';
import { scheduleClipForAccounts, tickQueue, getAITimingInsights, getPlatformOptimalWindows, autoOptimizeQueue, getActiveUploadingPosts, rescheduleBatchClips, selectReschedulablePosts, isMaybePublished, resolveMaybePublished } from './src/scheduler.mjs';
import { YouTubePublisher } from './src/publishers/youtube.mjs';
import { YouTubeBrowserPublisher } from './src/publishers/youtube_browser.mjs';
import { postCampaignComment } from './src/comments.mjs';
import { InstagramPublisher, exchangeForPermanentPageToken } from './src/publishers/instagram.mjs';
import { InstagramBrowserPublisher } from './src/publishers/instagram_browser.mjs';
import { TikTokPublisher } from './src/publishers/tiktok.mjs';
import { isChromeRunning, launchChrome, closeChrome, getProfileDir } from './src/browser/chrome.mjs';
import { CampaignManager, getCrAuth, setCrAuth } from './src/campaigns/manager.mjs';
import { fetchJoinedCampaigns, diffJoined, toJoinedRow, configuredCampaignId } from './src/campaigns/joined.mjs';
import { readCampaign, applyCampaignRead, refreshConfigured, rulesApiFields } from './src/campaigns/rulessync.mjs';
import { checkYoutubeStates } from './src/youtube_state.mjs';
import { generateHookInsights, refreshAllPublishedStats, refreshSinglePostStats, analyzeAudiencePostingTimes, exportAnalyticsFeed } from './src/analytics.mjs';
import { encrypt, decrypt } from './src/crypto.mjs';
import { openNativeFolderPicker } from './src/dialog.mjs';
import { getTunnelStatus, startTunnel, stopTunnel, getRemoteCode, rotateRemoteCode } from './src/tunnel.mjs';
import { isAllowedLocalHost, isPublicRemotePath, remoteAuthorized, codeMatches, createSession, recordWrongAttempt, isLocked, resetLockout } from './src/remote.mjs';
import { cleanupPublishedClips } from './src/cleanup.mjs';
import { isValidProxyUrl, queryEgressStatus } from './src/network.mjs';

const db = createDatabase();

// Reset any posts left in 'uploading' status on previous shutdown
try {
  const resetCount = db.prepare(`UPDATE posts SET status = 'failed', error_message = 'Interrupted during upload: check the platform before retrying' WHERE status = 'uploading'`).run();
  if (resetCount.changes > 0) {
    console.log(`[Startup] Marked ${resetCount.changes} interrupted 'uploading' posts as 'failed' (check the platform before retrying)`);
  }
} catch (err) {
  console.warn('[Startup] Failed to reset uploading posts:', err.message);
}

// Initial export of performance analytics to Clipper root (analytics/ folder)
try {
  const initialOverview = exportAnalyticsFeed(db);
  console.log(`[Startup] Exported analytics feed (${initialOverview?.summary?.total_tracked_clips || 0} clips tracked)`);
} catch (err) {
  console.warn('[Startup] Failed to export analytics feed:', err.message);
}

const campaignManager = new CampaignManager(db);
const pendingReads = new Map(); // campaign id (uuid) -> { read, at }: rules just read in the sync dialog, saved when the campaign is added
let rulesReadBusy = false;      // one Chrome page-read job at a time
// A Chrome read that hangs (a page call waiting on a closed tab) must not hold the lock forever (2026-11-26: a sync hung and blocked every later sync).
const readLimit = (promise, ms, what) => Promise.race([promise, new Promise((_, rej) => setTimeout(() => rej(new Error(`${what} took longer than ${Math.round(ms / 1000)} s`)), ms).unref())]);

const igGraph = new InstagramPublisher();
const igBrowser = new InstagramBrowserPublisher();

const publishers = {
  youtube: new YouTubePublisher(),
  instagram: {
    async publish(post) {
      let uploadMode = 'graph';
      try {
        const raw = decrypt(post.credentials_encrypted);
        const creds = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (creds.upload_mode === 'browser' || post.upload_mode === 'browser') {
          uploadMode = 'browser';
        }
      } catch {}

      if (uploadMode === 'browser') {
        console.log(`[Publisher] Routing Instagram upload via Browser Automation (Zero Token)...`);
        return igBrowser.publish(post);
      }
      return igGraph.publish(post);
    }
  },
  'youtube-browser': new YouTubeBrowserPublisher({ headless: cfg.youtubeBrowserHeadless }),
  'instagram-browser': igBrowser,
  tiktok: new TikTokPublisher()
};

// Hook triggered whenever a post completes publishing
async function onPostPublished(post) {
  console.log(`[Publisher] Post published successfully: ${post.title} -> ${String(post.live_url).split('?')[0]}`);

  // 1. Submit to active reward campaigns if auto-submit is enabled
  if (cfg.bountyAutoSubmit !== false) {
    try {
      const submissions = await campaignManager.submitPostToCampaigns(post);
      console.log(`[Bounties] Submitted to ${submissions.length} campaigns for ${String(post.live_url).split('?')[0]}`);
    } catch (err) {
      console.error(`[Bounties] Submission error:`, err.message);
    }
  }

  // 1b. Campaign comment (Instagram Graph or manual). Runs on its own: a comment problem never touches the post or the queue.
  postCampaignComment(db, post).catch(err => console.warn('[Comment] Error:', err.message));

  // 2. Refresh insights
  try {
    generateHookInsights(db);
  } catch (err) {
    console.warn('[Analytics] Hook insight refresh error:', err.message);
  }

  // 3. Auto-delete clips 24 hours after posted to both YouTube & Instagram
  try {
    cleanupPublishedClips(db);
  } catch (err) {
    console.warn('[Cleanup] Error during post publish cleanup check:', err.message);
  }
}

// Background scheduler tick (runs every 30 seconds)
setInterval(async () => {
  // Bounty sweep runs even when automation is paused (30 min submit window)
  if (cfg.bountyAutoSubmit !== false) {
    try {
      await campaignManager.submitDuePosts();
    } catch (err) {
      console.warn('[Bounties] Sweep error:', err.message);
    }
  }

  if (cfg.automationEnabled === false) return;
  try {
    await tickQueue(db, publishers, onPostPublished);
  } catch (err) {
    console.error('[Scheduler] Queue tick error:', err.message);
  }
}, 30000);

// YouTube "still processing" / "removed" check: gated inside to one run per 6 hours, so this tick is cheap
setInterval(async () => {
  try {
    const r = await checkYoutubeStates(db);
    if (!r.gated && (r.checked || r.errors)) console.log(`[YouTube] State check: ${r.checked} checked in ${r.calls} call(s), ${r.removed} removed, ${r.processing} processing, ${r.errors} error(s)`);
  } catch (err) {
    console.warn('[YouTube] State check error:', err.message);
  }
}, 30 * 60 * 1000);

// Periodic cleanup of clips published > 24h on both YouTube & Instagram (runs every 15 min)
setInterval(() => {
  try {
    cleanupPublishedClips(db);
  } catch (err) {
    console.error('[Cleanup] Periodic cleanup error:', err.message);
  }
}, 15 * 60 * 1000);

// Background watcher for Clipper out directory
let activeWatcher = null;
function restartWatcher(targetDir) {
  if (activeWatcher && typeof activeWatcher.stop === 'function') {
    try { activeWatcher.stop(); } catch {}
  }
  // Automatically purge scheduled posts that do not belong to active folder
  try {
    const purged = dbOps.purgeScheduledPostsNotInFolder(db, targetDir);
    if (purged > 0) {
      console.log(`[Watcher] Purged ${purged} scheduled posts not belonging to ${targetDir}`);
    }
  } catch (err) {
    console.error('[Watcher] Failed to purge old scheduled posts:', err.message);
  }

  if (cfg.autoIngest !== false) {
    activeWatcher = startWatcher(db, targetDir, (clip) => {
      console.log(`[Watcher] New clip ingested: ${clip.clip_name} (${clip.streamer})`);
      if (cfg.automationEnabled !== false) {
        scheduleClipForAccounts(db, clip);
      } else {
        console.log(`[Watcher] Automation paused; skipping auto-scheduling for ${clip.clip_name}`);
      }
    }, 5000);
  }
}
restartWatcher(getClipperOutDir());

// Helper: read JSON body from request
async function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      if (!body) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch (err) {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

// Path traversal guard
const inside = (base, ...parts) => {
  const p = path.resolve(base, ...parts);
  if (p !== base && !p.startsWith(base + path.sep)) {
    throw new Error('Path outside permitted directory');
  }
  return p;
};

const PORT = cfg.port || 4848;
const HOST = cfg.host || '127.0.0.1';
const ALLOWED_ORIGINS = new Set([
  `http://127.0.0.1:${PORT}`,
  `http://localhost:${PORT}`
]);

function sendJson(res, statusCode, data, origin = null) {
  const headers = { 'Content-Type': 'application/json' };
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  res.writeHead(statusCode, headers);
  res.end(JSON.stringify(data));
}

function sendError(res, statusCode, message, code = 'ERROR', origin = null) {
  sendJson(res, statusCode, { error: message, code }, origin);
}

// HTTP Server
const REMOTE_LOGIN_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Distro</title>
<style>
  :root {
    color-scheme: dark;
    --bg: #0d0e10;
    --panel: #131518;
    --raised: #1c1f23;
    --line-strong: rgb(237 236 231 / 0.16);
    --text: #edece7;
    --dim: #a9aaa4;
    --faint: #8b8d88;
    --spike: #ffb224;
    --bad: #ff8577;
    --on-accent: #121314;
    --white: #fff;
    --sans: system-ui, -apple-system, BlinkMacSystemFont, sans-serif;
    --mono: ui-monospace, monospace;
    --fs: 14px;
    --fs-md: 16px;
    --fs-lg: 20px;
    --s2: 8px;
    --s3: 12px;
    --s4: 16px;
    --s5: 24px;
    --r: 8px;
    --ease: cubic-bezier(0.23, 1, 0.32, 1);
  }
  *, *::before, *::after { box-sizing: border-box; }
  [hidden] { display: none !important; }
  html, body { height: 100%; margin: 0; }
  body {
    min-height: 100dvh;
    display: grid;
    place-items: center;
    padding: var(--s4);
    background: var(--bg);
    color: var(--text);
    font-family: var(--sans);
    font-size: var(--fs);
    line-height: 1.5;
    -webkit-font-smoothing: antialiased;
  }
  .card {
    width: 100%;
    max-width: 380px;
    background: var(--panel);
    border: 1px solid var(--line-strong);
    border-radius: var(--r);
    padding: var(--s5);
  }
  .title {
    margin: 0 0 var(--s2);
    font-size: var(--fs-lg);
    font-weight: 600;
    line-height: 1.3;
    color: var(--text);
  }
  .prompt {
    margin: 0 0 var(--s5);
    color: var(--dim);
    font-size: var(--fs);
    line-height: 1.5;
  }
  .field-label {
    display: block;
    margin: 0 0 var(--s2);
    color: var(--dim);
    font-size: var(--fs);
  }
  .code-input {
    display: block;
    width: 100%;
    min-height: 48px;
    padding: var(--s3);
    border: 1px solid var(--line-strong);
    border-radius: var(--r);
    background: var(--bg);
    color: var(--text);
    font-family: var(--mono);
    font-size: var(--fs-lg);
    font-variant-numeric: tabular-nums;
    letter-spacing: 0.18em;
    text-align: center;
    transition: border-color 120ms var(--ease), background 120ms var(--ease);
  }
  .code-input::placeholder {
    color: var(--faint);
    letter-spacing: 0.18em;
  }
  .code-input:focus-visible {
    outline: 2px solid var(--spike);
    outline-offset: 2px;
  }
  .code-input:disabled {
    background: var(--raised);
    color: var(--dim);
    opacity: 0.65;
    cursor: not-allowed;
  }
  .alert {
    margin-top: var(--s3);
    padding: var(--s3);
    border-radius: var(--r);
    border: 1px solid rgb(255 133 119 / 0.35);
    background: var(--bg);
    color: var(--bad);
    font-size: var(--fs);
    line-height: 1.4;
    overflow-wrap: anywhere;
  }
  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    min-height: 44px;
    margin-top: var(--s4);
    padding: 0 var(--s4);
    border: 0;
    border-radius: var(--r);
    background: var(--text);
    color: var(--on-accent);
    font-family: inherit;
    font-size: var(--fs);
    font-weight: 500;
    cursor: pointer;
    transition: background 120ms var(--ease), transform 160ms var(--ease), opacity 120ms var(--ease);
  }
  @media (hover: hover) and (pointer: fine) {
    .btn:hover:not(:disabled) { background: var(--white); }
  }
  .btn:active:not(:disabled) { transform: scale(0.97); }
  .btn:focus-visible {
    outline: 2px solid var(--spike);
    outline-offset: 2px;
  }
  .btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }
  @media (max-width: 380px) {
    .card { padding: var(--s4); }
  }
  @media (prefers-reduced-motion: reduce) {
    .code-input, .btn { transition: none; }
    .btn:active:not(:disabled) { transform: none; }
  }
</style>
</head>
<body>
  <main class="card">
    <h1 class="title">Distro</h1>
    <p class="prompt">Enter the 6-digit phone code shown on your Mac.</p>
    <form id="login-form" method="POST" action="/remote-login">
      <label class="field-label" for="code">Phone code</label>
      <input
        id="code"
        class="code-input"
        type="text"
        name="code"
        inputmode="numeric"
        autocomplete="one-time-code"
        placeholder="123 456"
        maxlength="12"
        autofocus
        required
      >
      <div id="err" class="alert" role="alert" hidden></div>
      <button id="submit-btn" class="btn" type="submit">Open Distro</button>
    </form>
  </main>
  <script>
    (function () {
      var form = document.getElementById('login-form');
      var input = document.getElementById('code');
      var btn = document.getElementById('submit-btn');
      var err = document.getElementById('err');
      var locked = false;

      function showErr(msg) {
        err.textContent = msg;
        err.hidden = false;
      }

      input.addEventListener('input', function () {
        if (!locked && !err.hidden) {
          err.hidden = true;
          err.textContent = '';
        }
      });

      form.addEventListener('submit', function (e) {
        e.preventDefault();
        if (locked) return;
        var code = input.value;
        btn.disabled = true;
        btn.textContent = 'Opening...';
        err.hidden = true;
        err.textContent = '';

        fetch('/remote-login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: code })
        })
          .then(function (res) {
            if (res.ok || res.redirected) {
              window.location.href = '/';
              return null;
            }
            return res.text().then(function (text) {
              return { status: res.status, text: text.trim() };
            });
          })
          .then(function (fail) {
            if (!fail) return;
            var msg = fail.text || 'Could not sign in. Try again.';
            showErr(msg);
            if (fail.status === 403 || msg.toLowerCase().indexOf('code locked') !== -1) {
              locked = true;
              input.disabled = true;
              btn.disabled = true;
              btn.textContent = 'Open Distro';
              return;
            }
            btn.disabled = false;
            btn.textContent = 'Open Distro';
            input.value = '';
            input.focus();
          })
          .catch(function () {
            showErr('Could not reach Distro. Check your connection and try again.');
            btn.disabled = false;
            btn.textContent = 'Open Distro';
          });
      });
    })();
  </script>
</body>
</html>`;

function tunnelOrigin() {
  try {
    const u = getTunnelStatus().publicUrl;
    return u ? new URL(u).origin : null;
  } catch {
    return null;
  }
}

function readSmallBody(req, maxBytes = 4096) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > maxBytes) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const handler = async (req, res) => {
  const origin = req.headers.origin;
  const remote = req.socket.localPort === REMOTE_PORT;

  if (!remote && !isAllowedLocalHost(req.headers.host, PORT)) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    return res.end('forbidden: host not allowed');
  }

  // Origin check: reject cross-origin requests from foreign websites
  if (origin && !ALLOWED_ORIGINS.has(origin) && !(remote && origin === tunnelOrigin())) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    return res.end('forbidden: cross-origin access denied');
  }

  if (remote) {
    const rPath = (req.url || '').split('?')[0];
    if (req.method === 'POST' && rPath === '/remote-login') {
      if (isLocked() || !getRemoteCode()) {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        return res.end('code locked: start a new code from the Mac');
      }
      let submitted = '';
      try {
        const raw = await readSmallBody(req, 4096);
        if ((req.headers['content-type'] || '').includes('application/json')) {
          const parsed = JSON.parse(raw);
          submitted = parsed && parsed.code != null ? String(parsed.code) : '';
        } else {
          submitted = new URLSearchParams(raw).get('code') || '';
        }
      } catch {
        submitted = '';
      }
      if (isLocked() || !getRemoteCode()) {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        return res.end('code locked: start a new code from the Mac');
      }
      const real = getRemoteCode();
      if (real && codeMatches(submitted, real)) {
        resetLockout();
        const sessionId = createSession();
        res.writeHead(303, {
          'Set-Cookie': `distro_session=${sessionId}; HttpOnly; Secure; SameSite=Strict; Path=/`,
          'Location': '/'
        });
        return res.end();
      }
      const result = recordWrongAttempt();
      res.writeHead(401, { 'Content-Type': 'text/plain' });
      return res.end(
        result.locked
          ? 'code locked: start a new code from the Mac'
          : `Wrong code. ${result.remaining} tries left before the code is locked.`
      );
    }
    if (!isPublicRemotePath(req.method, rPath) && !remoteAuthorized(req)) {
      if (req.method === 'GET' && String(req.headers.accept || '').includes('text/html')) {
        res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(REMOTE_LOGIN_HTML);
      }
      res.writeHead(401, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'pass code required', code: 'REMOTE_AUTH' }));
    }
  }

  let url;
  try {
    url = new URL(req.url || '/', 'http://localhost');
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain' });
    return res.end('bad request');
  }
  const pathname = url.pathname;
  const method = req.method;

  // Allowlisted shared design tokens file (never expose general static access to shared/)
  if (method === 'GET' && pathname === '/shared/tokens.css') {
    const tokensFile = path.resolve(DISTRO_ROOT, '..', 'shared', 'tokens.css');
    if (fs.existsSync(tokensFile) && fs.statSync(tokensFile).isFile()) {
      res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'no-store' });
      return fs.createReadStream(tokensFile).pipe(res);
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    return res.end('not found');
  }

  // Static UI files (served strictly from distributor/ui/)
  const uiDir = path.join(DISTRO_ROOT, 'ui');
  if (method === 'GET' && (pathname === '/' || pathname.startsWith('/ui/') || pathname.endsWith('.html') || pathname.endsWith('.css') || pathname.endsWith('.js'))) {
    let relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/ui\//, '').replace(/^\//, '');
    try {
      const filePath = inside(uiDir, relPath);
      if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        const ext = path.extname(filePath);
        const mimeTypes = {
          '.html': 'text/html; charset=utf-8',
          '.css': 'text/css; charset=utf-8',
          '.js': 'application/javascript; charset=utf-8',
          '.json': 'application/json',
          '.woff2': 'font/woff2'
        };
        res.writeHead(200, { 'Content-Type': mimeTypes[ext] || 'text/plain' });
        return fs.createReadStream(filePath).pipe(res);
      }
    } catch {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      return res.end('forbidden');
    }
  }

  // REST API Routes
  try {
    // GET /api/status
    if (method === 'GET' && pathname === '/api/status') {
      const accountsCount = db.prepare("SELECT COUNT(*) as c FROM accounts WHERE status = 'active'").get().c;
      const queueCount = db.prepare("SELECT COUNT(*) as c FROM posts WHERE status = 'scheduled'").get().c;
      const publishedCount = db.prepare("SELECT COUNT(*) as c FROM posts WHERE status = 'published'").get().c;
      return sendJson(res, 200, {
        status: 'online',
        active_accounts: accountsCount,
        queued_posts: queueCount,
        published_posts: publishedCount,
        posting_window: { start: cfg.postingWindowStart, end: cfg.postingWindowEnd },
        public_base_url: cfg.publicBaseUrl || null,
        timestamp: new Date().toISOString()
      });
    }

    // Tunnel Management Endpoints
    if (method === 'GET' && pathname === '/api/tunnel/status') {
      return sendJson(res, 200, {
        ok: true,
        ...getTunnelStatus(),
        ...(remote ? {} : { remoteCode: getRemoteCode() })
      }, origin);
    }

    if (method === 'POST' && pathname === '/api/tunnel/start') {
      if (remote) return sendError(res, 403, 'Tunnel control is local-only', 'FORBIDDEN', origin);
      try {
        const publicUrl = await startTunnel(REMOTE_PORT);
        return sendJson(res, 200, { ok: true, publicUrl, status: getTunnelStatus() }, origin);
      } catch (err) {
        return sendError(res, 500, `Failed to start tunnel: ${err.message}`, 'TUNNEL_ERROR', origin);
      }
    }

    if (method === 'POST' && pathname === '/api/tunnel/stop') {
      if (remote) return sendError(res, 403, 'Tunnel control is local-only', 'FORBIDDEN', origin);
      stopTunnel();
      return sendJson(res, 200, { ok: true, status: getTunnelStatus() }, origin);
    }

    if (method === 'POST' && pathname === '/api/tunnel/rotate') {
      if (remote) return sendError(res, 403, 'Tunnel control is local-only', 'FORBIDDEN', origin);
      const code = rotateRemoteCode();
      if (!code) return sendError(res, 409, 'Phone link is off', 'TUNNEL_OFF', origin);
      return sendJson(res, 200, { ok: true, remoteCode: code, status: getTunnelStatus() }, origin);
    }

    // Network Egress & US Proxy Endpoints
    if (method === 'GET' && pathname === '/api/network/status') {
      try {
        const status = await queryEgressStatus({
          timeoutMs: 5000,
          proxyConfigured: Boolean(cfg.proxyUrl)
        });
        return sendJson(res, 200, status, origin);
      } catch (err) {
        return sendJson(res, 200, {
          ok: false,
          ip: 'Unavailable',
          country: 'Unknown',
          country_name: 'Unknown',
          city: 'Unknown',
          proxy_configured: Boolean(cfg.proxyUrl),
          error: err.message
        }, origin);
      }
    }

    if (method === 'POST' && pathname === '/api/network/proxy') {
      const body = await readJson(req);
      const rawProxyUrl = typeof body?.proxyUrl === 'string' ? body.proxyUrl.trim() : '';

      if (!rawProxyUrl) {
        saveSettings({ proxyUrl: '' });
        let directStatus;
        try {
          directStatus = await queryEgressStatus({ timeoutMs: 5000, proxyConfigured: false });
        } catch {
          directStatus = { ip: 'Unknown', country: 'Unknown', country_name: 'Unknown', city: 'Unknown' };
        }
        return sendJson(res, 200, {
          ok: true,
          ip: directStatus.ip,
          country: directStatus.country,
          country_name: directStatus.country_name,
          city: directStatus.city,
          proxy_configured: false,
          message: 'Proxy disabled (direct connection active)'
        }, origin);
      }

      if (!isValidProxyUrl(rawProxyUrl)) {
        return sendError(res, 400, 'Invalid proxy URL format. Must start with http://, https://, or socks5://', 'INVALID_PROXY_URL', origin);
      }

      let testStatus;
      try {
        testStatus = await queryEgressStatus({
          timeoutMs: 8000,
          proxyUrl: rawProxyUrl,
          proxyConfigured: true
        });
      } catch (err) {
        return sendError(res, 502, `Proxy connection test failed: ${err.message}`, 'PROXY_TEST_FAILED', origin);
      }

      saveSettings({ proxyUrl: rawProxyUrl });

      return sendJson(res, 200, {
        ok: true,
        ip: testStatus.ip,
        country: testStatus.country,
        country_name: testStatus.country_name,
        city: testStatus.city,
        proxy_configured: true,
        message: 'Proxy configured successfully'
      }, origin);
    }

    // Browser Session / Zero-Token Uploader Endpoints
    if (method === 'GET' && pathname === '/api/browser/status') {
      try {
        const running = await isChromeRunning();
        return sendJson(res, 200, {
          ok: true,
          running,
          port: 9222,
          profile_dir: getProfileDir()
        }, origin);
      } catch (err) {
        return sendJson(res, 200, { ok: false, error: err.message }, origin);
      }
    }

    if (method === 'POST' && pathname === '/api/browser/launch') {
      try {
        const body = await readJson(req).catch(() => ({}));
        if (body.url && !/^https?:\/\//i.test(String(body.url))) {
          return sendError(res, 400, 'url must start with http:// or https://', 'BAD_URL', origin);
        }
        const targetUrl = body.url || 'https://www.instagram.com/';
        const result = await launchChrome({
          port: 9222,
          headless: false,
          url: targetUrl
        });
        return sendJson(res, 200, {
          ok: true,
          ...result,
          message: 'Chrome launched with persistent session profile. Log into Instagram and save credentials.'
        }, origin);
      } catch (err) {
        return sendError(res, 500, `Failed to launch Chrome session: ${err.message}`, 'BROWSER_LAUNCH_FAILED', origin);
      }
    }

    if (method === 'POST' && pathname === '/api/browser/close') {
      try {
        await closeChrome(9222);
        return sendJson(res, 200, { ok: true, message: 'Chrome session closed.' }, origin);
      } catch (err) {
        return sendError(res, 500, `Failed to close Chrome session: ${err.message}`, 'BROWSER_CLOSE_FAILED', origin);
      }
    }

    // Scheduler & Calendar Endpoints
    if (method === 'GET' && pathname === '/api/scheduler/calendar') {
      const start = url.searchParams.get('start') || null;
      const end = url.searchParams.get('end') || null;
      const platform = url.searchParams.get('platform') || null;
      const accountId = url.searchParams.get('account_id') || null;

      const currentOut = getClipperOutDir();
      const resolvedTarget = path.resolve(currentOut);
      const rawPosts = dbOps.getCalendarPosts(db, start, end, platform, accountId);
      const activePosts = rawPosts.filter(p => {
        if (!p.folder_path) return false;
        const pth = path.resolve(p.folder_path);
        return pth === resolvedTarget || pth.startsWith(resolvedTarget + path.sep);
      });
      const posts = activePosts.map(p => ({
        ...p,
        ai_timing: getAITimingInsights(p.platform, p.scheduled_at || p.published_at)
      }));

      const accounts = dbOps.getAccounts(db);

      return sendJson(res, 200, {
        ok: true,
        posts,
        accounts,
        optimal_windows: {
          youtube: getPlatformOptimalWindows('youtube', undefined, db),
          instagram: getPlatformOptimalWindows('instagram', undefined, db)
        },
        tunnel: remote ? getTunnelStatus() : { ...getTunnelStatus(), remoteCode: getRemoteCode() },
        automation_enabled: cfg.automationEnabled !== false
      }, origin);
    }

    if (method === 'POST' && pathname === '/api/scheduler/reschedule') {
      const body = await readJson(req);
      if ((!body.postId && !body.clipId) || !body.scheduledAt) {
        return sendError(res, 400, 'Missing postId/clipId or scheduledAt', 'INVALID_PARAM', origin);
      }
      const newIso = new Date(body.scheduledAt).toISOString();
      if (body.clipId) {
        const posts = db.prepare(`SELECT * FROM posts WHERE clip_id = ?`).all(body.clipId);
        if (posts.length === 0) {
          return sendError(res, 404, 'No posts found for clip', 'NOT_FOUND', origin);
        }
        const listToUpdate = selectReschedulablePosts(posts, body.platform || null);
        if (listToUpdate.length === 0) {
          return sendError(res, 409, 'Nothing to reschedule: posts are already published, uploading or deleted', 'CONFLICT', origin);
        }
        for (const p of listToUpdate) {
          dbOps.updatePostStatus(db, p.id, {
            scheduled_at: newIso,
            status: 'scheduled',
            error_message: null
          });
        }
        return sendJson(res, 200, { ok: true, count: listToUpdate.length, scheduled_at: newIso }, origin);
      }
      const post = dbOps.getPostById(db, body.postId);
      if (!post) {
        return sendError(res, 404, 'Post not found', 'NOT_FOUND', origin);
      }
      if (selectReschedulablePosts([post], null, { allowMaybePublished: true }).length === 0) {
        return sendError(res, 409, `Cannot reschedule a post that is ${post.status}`, 'CONFLICT', origin);
      }
      dbOps.updatePostStatus(db, body.postId, {
        scheduled_at: newIso,
        status: 'scheduled',
        error_message: null
      });
      const updated = dbOps.getPostById(db, body.postId);
      const withTiming = {
        ...updated,
        ai_timing: getAITimingInsights(updated.platform, updated.scheduled_at)
      };
      return sendJson(res, 200, { ok: true, post: withTiming }, origin);
    }

    if (method === 'POST' && pathname === '/api/scheduler/optimize') {
      const result = autoOptimizeQueue(db);
      return sendJson(res, 200, { ok: true, ...result }, origin);
    }

    // GET or HEAD /api/media/stream - Secure stream for Meta / social platforms crawlers
    if ((method === 'GET' || method === 'HEAD') && pathname === '/api/media/stream') {
      const clipName = url.searchParams.get('clip');
      const expires = Number(url.searchParams.get('expires'));
      const sig = url.searchParams.get('sig');

      if (!clipName || !expires || !sig) {
        res.writeHead(400, { 'Content-Type': 'text/plain' });
        return res.end('Missing required stream parameters: clip, expires, sig');
      }

      if (Date.now() > expires) {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        return res.end('Stream token expired');
      }

      const expectedSig = crypto.createHmac('sha256', cfg.masterKey).update(`${clipName}:${expires}`).digest('hex');
      try {
        if (!crypto.timingSafeEqual(Buffer.from(sig, 'hex'), Buffer.from(expectedSig, 'hex'))) {
          res.writeHead(403, { 'Content-Type': 'text/plain' });
          return res.end('Invalid signature');
        }
      } catch {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        return res.end('Invalid signature');
      }

      const clip = dbOps.getClipByName(db, clipName);
      if (!clip) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        return res.end('Clip not found');
      }

      const currentOut = getClipperOutDir();
      let videoFile = inside(currentOut, path.basename(clip.folder_path), 'reel-9x16.mp4');
      if (!fs.existsSync(videoFile) && fs.existsSync(path.join(clip.folder_path, 'reel-9x16.mp4'))) {
        videoFile = path.join(clip.folder_path, 'reel-9x16.mp4');
      }
      if (!fs.existsSync(videoFile)) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        return res.end('Video file missing');
      }

      const stat = fs.statSync(videoFile);
      const range = req.headers.range;

      if (range) {
        const parts = range.replace(/bytes=/, '').split('-');
        const start = parseInt(parts[0], 10);
        const end = parts[1] ? parseInt(parts[1], 10) : stat.size - 1;
        if (start >= stat.size || end >= stat.size) {
          res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
          return res.end();
        }
        res.writeHead(206, {
          'Content-Range': `bytes ${start}-${end}/${stat.size}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': (end - start) + 1,
          'Content-Type': 'video/mp4'
        });
        if (method === 'HEAD') return res.end();
        return fs.createReadStream(videoFile, { start, end }).pipe(res);
      } else {
        res.writeHead(200, {
          'Content-Length': stat.size,
          'Accept-Ranges': 'bytes',
          'Content-Type': 'video/mp4'
        });
        if (method === 'HEAD') return res.end();
        return fs.createReadStream(videoFile).pipe(res);
      }
    }

    // GET or HEAD /api/media/cover - Secure cover thumbnail stream for Instagram Reels cover_url
    if ((method === 'GET' || method === 'HEAD') && pathname === '/api/media/cover') {
      const clipName = url.searchParams.get('clip');
      const expires = Number(url.searchParams.get('expires'));
      const sig = url.searchParams.get('sig');

      if (!clipName || !expires || !sig) {
        res.writeHead(400, { 'Content-Type': 'text/plain' });
        return res.end('Missing required cover parameters: clip, expires, sig');
      }

      if (Date.now() > expires) {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        return res.end('Cover token expired');
      }

      const expectedSig = crypto.createHmac('sha256', cfg.masterKey).update(`thumb:${clipName}:${expires}`).digest('hex');
      try {
        if (!crypto.timingSafeEqual(Buffer.from(sig, 'hex'), Buffer.from(expectedSig, 'hex'))) {
          res.writeHead(403, { 'Content-Type': 'text/plain' });
          return res.end('Invalid signature');
        }
      } catch {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        return res.end('Invalid signature');
      }

      const clip = dbOps.getClipByName(db, clipName);
      if (!clip) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        return res.end('Clip not found');
      }

      const thumbCandidates = ['thumb.jpg', 'thumb.png', 'thumbnail.jpg'];
      let thumbFile = null;
      if (clip.folder_path) {
        for (const cand of thumbCandidates) {
          const p = path.join(clip.folder_path, cand);
          if (fs.existsSync(p)) {
            thumbFile = p;
            break;
          }
        }
      }
      if (!thumbFile && fs.existsSync(path.join(THUMBS_DIR, `${clip.id}.jpg`))) {
        thumbFile = path.join(THUMBS_DIR, `${clip.id}.jpg`);
      }
      if (!thumbFile) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        return res.end('Thumbnail file missing');
      }

      const stat = fs.statSync(thumbFile);
      const mime = thumbFile.endsWith('.png') ? 'image/png' : 'image/jpeg';
      res.writeHead(200, {
        'Content-Length': stat.size,
        'Content-Type': mime,
        'Cache-Control': 'public, max-age=86400'
      });
      if (method === 'HEAD') return res.end();
      return fs.createReadStream(thumbFile).pipe(res);
    }

    // GET/HEAD /api/thumb or /thumb/:clip - Clip thumbnail preview
    if ((method === 'GET' || method === 'HEAD') && (pathname === '/api/thumb' || pathname.startsWith('/thumb/'))) {
      const clipName = url.searchParams.get('clip') || pathname.replace(/^\/thumb\//, '');
      const clipId = url.searchParams.get('clip_id');

      let thumbPath = null;
      if (clipId) {
        const clip = dbOps.getClipById(db, clipId);
        if (clip && clip.folder_path) {
          const candidate = path.join(clip.folder_path, 'thumb.jpg');
          if (fs.existsSync(candidate)) thumbPath = candidate;
        }
      }

      if (!thumbPath && clipName) {
        const cleanName = path.basename(clipName);
        const clip = dbOps.getClipByName(db, cleanName);
        if (clip && clip.folder_path) {
          const candidate = path.join(clip.folder_path, 'thumb.jpg');
          if (fs.existsSync(candidate)) thumbPath = candidate;
        }
        if (!thumbPath) {
          const currentOut = getClipperOutDir();
          const candidate = inside(currentOut, cleanName, 'thumb.jpg');
          if (fs.existsSync(candidate)) thumbPath = candidate;
        }
      }

      if (!thumbPath || !fs.existsSync(thumbPath)) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        return res.end('Thumbnail not found');
      }

      res.writeHead(200, {
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'public, max-age=86400'
      });
      if (method === 'HEAD') return res.end();
      return fs.createReadStream(thumbPath).pipe(res);
    }

    // GET/HEAD /api/clip/video - Stream clip video for local preview with Range support
    if ((method === 'GET' || method === 'HEAD') && pathname === '/api/clip/video') {
      const clipName = url.searchParams.get('clip');
      const clipId = url.searchParams.get('clip_id');

      let videoPath = null;
      if (clipId) {
        const clip = dbOps.getClipById(db, clipId);
        if (clip && clip.folder_path) {
          for (const cand of ['reel-9x16.mp4', 'reel.mp4', 'source.mp4']) {
            const p = path.join(clip.folder_path, cand);
            if (fs.existsSync(p)) { videoPath = p; break; }
          }
        }
      }

      if (!videoPath && clipName) {
        const cleanName = path.basename(clipName);
        const clip = dbOps.getClipByName(db, cleanName);
        if (clip && clip.folder_path) {
          for (const cand of ['reel-9x16.mp4', 'reel.mp4', 'source.mp4']) {
            const p = path.join(clip.folder_path, cand);
            if (fs.existsSync(p)) { videoPath = p; break; }
          }
        }
        if (!videoPath) {
          const currentOut = getClipperOutDir();
          for (const cand of ['reel-9x16.mp4', 'reel.mp4', 'source.mp4']) {
            try {
              const p = inside(currentOut, cleanName, cand);
              if (fs.existsSync(p)) { videoPath = p; break; }
            } catch {}
          }
        }
      }

      if (!videoPath || !fs.existsSync(videoPath)) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        return res.end('Video not found');
      }

      const stat = fs.statSync(videoPath);
      const range = req.headers.range;

      if (range) {
        const parts = range.replace(/bytes=/, '').split('-');
        const start = parseInt(parts[0], 10);
        const end = parts[1] ? parseInt(parts[1], 10) : stat.size - 1;
        if (start >= stat.size || end >= stat.size) {
          res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
          return res.end();
        }
        res.writeHead(206, {
          'Content-Range': `bytes ${start}-${end}/${stat.size}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': (end - start) + 1,
          'Content-Type': 'video/mp4'
        });
        return fs.createReadStream(videoPath, { start, end }).pipe(res);
      } else {
        res.writeHead(200, {
          'Content-Length': stat.size,
          'Accept-Ranges': 'bytes',
          'Content-Type': 'video/mp4'
        });
        if (method === 'HEAD') return res.end();
        return fs.createReadStream(videoPath).pipe(res);
      }
    }

    // POST /api/clip/reveal - Reveal clip folder in Finder / Explorer
    if (method === 'POST' && pathname === '/api/clip/reveal') {
      const body = await readJson(req);
      const clipId = body.clip_id;
      const clipName = body.clip_name;

      let folderPath = null;
      if (clipId) {
        const clip = dbOps.getClipById(db, clipId);
        if (clip && clip.folder_path && fs.existsSync(clip.folder_path)) {
          folderPath = clip.folder_path;
        }
      }
      if (!folderPath && clipName) {
        const cleanName = path.basename(clipName);
        const clip = dbOps.getClipByName(db, cleanName);
        if (clip && clip.folder_path && fs.existsSync(clip.folder_path)) {
          folderPath = clip.folder_path;
        }
        if (!folderPath) {
          const currentOut = getClipperOutDir();
          try {
            const candidate = inside(currentOut, cleanName);
            if (fs.existsSync(candidate)) folderPath = candidate;
          } catch {}
        }
      }

      if (!folderPath) {
        return sendError(res, 404, 'Clip folder not found');
      }

      try {
        const { execFile } = await import('node:child_process');
        if (process.platform === 'darwin') {
          const target = fs.existsSync(path.join(folderPath, 'reel-9x16.mp4'))
            ? path.join(folderPath, 'reel-9x16.mp4')
            : folderPath;
          execFile('open', ['-R', target]);
        } else if (process.platform === 'win32') {
          execFile('explorer.exe', ['/select,', path.normalize(folderPath)]);
        } else {
          execFile('xdg-open', [folderPath]);
        }
        return sendJson(res, 200, { ok: true, path: folderPath });
      } catch (err) {
        return sendError(res, 500, `Failed to open folder: ${err.message}`);
      }
    }

    // GET /api/queue
    if (method === 'GET' && pathname === '/api/queue') {
      const status = url.searchParams.get('status');
      const limit = url.searchParams.get('limit') ? parseInt(url.searchParams.get('limit'), 10) : undefined;
      const offset = url.searchParams.get('offset') ? parseInt(url.searchParams.get('offset'), 10) : undefined;
      const currentOut = getClipperOutDir();
      const result = dbOps.getClipQueue(db, currentOut, { status, limit, offset });
      return sendJson(res, 200, result);
    }

    // POST /api/queue/publish-now
    if (method === 'POST' && pathname === '/api/queue/publish-now') {
      const body = await readJson(req);
      if (!body.post_id && !body.clip_id) return sendError(res, 400, 'post_id or clip_id is required');

      const nowIso = new Date().toISOString();

      if (body.clip_id) {
        const posts = db.prepare(`
          SELECT p.*, a.handle as account_handle, a.credentials_encrypted, c.folder_path, c.clip_name
          FROM posts p
          JOIN accounts a ON p.account_id = a.id
          JOIN clips c ON p.clip_id = c.id
          WHERE p.clip_id = ?
        `).all(body.clip_id);

        if (posts.length === 0) {
          const clip = dbOps.getClipById(db, body.clip_id);
          if (!clip) return sendError(res, 404, 'Clip not found');
          return sendError(res, 404, 'No posts found for clip');
        }

        const activeUploads = getActiveUploadingPosts();
        const pending = posts.filter(p => !activeUploads.has(p.id) && p.status !== 'uploading' && p.status !== 'published' && p.status !== 'deleted' && !isMaybePublished(p));
        if (pending.length === 0) {
          return sendError(res, 409, 'All posts for this clip are already published or uploading');
        }

        for (const post of pending) {
          db.prepare(`UPDATE posts SET status = 'scheduled', error_message = NULL, scheduled_at = ? WHERE id = ?`).run(nowIso, post.id);
        }
        tickQueue(db, publishers, onPostPublished, { forced: true }).catch(err => {
          console.error('[Manual Publish] Error:', err.message);
        });
        return sendJson(res, 202, { ok: true, clip_id: body.clip_id, count: pending.length, message: 'Publishing initiated' });
      }

      const post = db.prepare(`
        SELECT p.*, a.handle as account_handle, a.credentials_encrypted, c.folder_path, c.clip_name
        FROM posts p
        JOIN accounts a ON p.account_id = a.id
        JOIN clips c ON p.clip_id = c.id
        WHERE p.id = ?
      `).get(body.post_id);

      if (!post) return sendError(res, 404, 'Post not found');
      const activeUploads = getActiveUploadingPosts();
      if (activeUploads.has(post.id) || post.status === 'uploading' || post.status === 'published' || post.status === 'deleted') {
        return sendError(res, 409, `Post is already ${activeUploads.has(post.id) ? 'uploading' : post.status}`);
      }

      // Immediately queue for next tick (forced run allows manual publishing even when automation is paused)
      db.prepare(`UPDATE posts SET status = 'scheduled', error_message = NULL, scheduled_at = ? WHERE id = ?`).run(nowIso, post.id);
      tickQueue(db, publishers, onPostPublished, { forced: true }).catch(err => {
        console.error('[Manual Publish] Error:', err.message);
      });
      return sendJson(res, 202, { ok: true, post_id: post.id, message: 'Publishing initiated' });
    }

    // POST /api/queue/pause-clip
    if (method === 'POST' && pathname === '/api/queue/pause-clip') {
      const body = await readJson(req);
      const clipIds = body.clip_ids || (body.clip_id ? [body.clip_id] : []);
      if (!clipIds.length) {
        return sendError(res, 400, 'clip_id or clip_ids is required', 'MISSING_PARAM', origin);
      }
      const count = dbOps.pauseClips(db, clipIds);
      return sendJson(res, 200, { ok: true, paused: count, clip_ids: clipIds }, origin);
    }

    // POST /api/queue/resume-clip
    if (method === 'POST' && pathname === '/api/queue/resume-clip') {
      const body = await readJson(req);
      const clipIds = body.clip_ids || (body.clip_id ? [body.clip_id] : []);
      if (!clipIds.length) {
        return sendError(res, 400, 'clip_id or clip_ids is required', 'MISSING_PARAM', origin);
      }
      const count = dbOps.resumeClips(db, clipIds);
      return sendJson(res, 200, { ok: true, resumed: count, clip_ids: clipIds }, origin);
    }

    // POST /api/scheduler/reschedule-batch
    if (method === 'POST' && pathname === '/api/scheduler/reschedule-batch') {
      const body = await readJson(req);
      const clipIds = body.clip_ids || (body.clip_id ? [body.clip_id] : []);
      if (!clipIds.length) {
        return sendError(res, 400, 'clip_ids is required', 'MISSING_PARAM', origin);
      }
      const result = rescheduleBatchClips(db, clipIds, {
        mode: body.mode || 'prime',
        startTime: body.startTime,
        intervalMinutes: body.intervalMinutes,
        timezone: body.timezone || cfg.targetTimezone
      });
      return sendJson(res, 200, result, origin);
    }

    // GET /api/accounts
    if (method === 'GET' && pathname === '/api/accounts') {
      const accounts = dbOps.getAccounts(db);
      // Strip credentials before returning and expose upload_mode & permanent status
      const safeAccounts = accounts.map(({ credentials_encrypted, ...rest }) => {
        let upload_mode = 'graph';
        let permanent = false;
        try {
          const raw = decrypt(credentials_encrypted);
          const creds = typeof raw === 'string' ? JSON.parse(raw) : raw;
          if (creds.upload_mode) upload_mode = creds.upload_mode;
          if (creds.permanent) permanent = true;
        } catch {}
        return { ...rest, upload_mode, permanent };
      });
      return sendJson(res, 200, { accounts: safeAccounts });
    }

    // POST /api/accounts/oauth/youtube - Generate Google OAuth consent URL
    if (method === 'POST' && pathname === '/api/accounts/oauth/youtube') {
      const body = await readJson(req);
      if (!body.clientId || !body.clientSecret) {
        return sendError(res, 400, 'clientId and clientSecret are required');
      }

      // Store client secret temporarily in state parameter (encrypted)
      const statePayload = encrypt({ clientId: body.clientId, clientSecret: body.clientSecret });
      const redirectUri = `http://127.0.0.1:${cfg.port || 4848}/oauth2callback`;
      const scope = encodeURIComponent(
        'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly'
      );
      const authUrl = `https://accounts.google.com/o/oauth2/v2/auth?client_id=${encodeURIComponent(body.clientId)}&redirect_uri=${encodeURIComponent(redirectUri)}&response_type=code&scope=${scope}&access_type=offline&prompt=consent&state=${encodeURIComponent(statePayload)}`;

      return sendJson(res, 200, { authUrl });
    }

    // GET /oauth2callback - Google OAuth redirect handler
    if (method === 'GET' && pathname === '/oauth2callback') {
      const code = url.searchParams.get('code');
      const state = url.searchParams.get('state');

      if (!code || !state) {
        res.writeHead(400, { 'Content-Type': 'text/html' });
        return res.end('<h3>OAuth Error: Missing authorization code or state.</h3><a href="/?tab=accounts">Back</a>');
      }

      try {
        const { clientId, clientSecret } = decrypt(state);
        const redirectUri = `http://127.0.0.1:${cfg.port || 4848}/oauth2callback`;

        // Exchange code for tokens
        const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            code,
            client_id: clientId,
            client_secret: clientSecret,
            redirect_uri: redirectUri,
            grant_type: 'authorization_code'
          })
        });

        const tokenData = await tokenRes.json();
        if (!tokenRes.ok || !tokenData.refresh_token) {
          throw new Error(`Token exchange failed: ${JSON.stringify(tokenData)}`);
        }

        // Fetch channel info
        const channelRes = await fetch('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true', {
          headers: { Authorization: `Bearer ${tokenData.access_token}` }
        });
        const channelData = await channelRes.json();
        const item = channelData.items?.[0];
        const channelTitle = item?.snippet?.title || 'YouTube Channel';
        const channelHandle = item?.snippet?.customUrl || `@${channelTitle.replace(/\s+/g, '')}`;

        const accountId = `acc_yt_${crypto.randomUUID().slice(0, 6)}`;
        dbOps.insertAccount(db, {
          id: accountId,
          platform: 'youtube',
          handle: channelHandle,
          account_name: channelTitle,
          credentials_encrypted: encrypt({
            clientId,
            clientSecret,
            refreshToken: tokenData.refresh_token,
            accessToken: tokenData.access_token,
            expiresAt: Date.now() + (tokenData.expires_in * 1000)
          }),
          daily_post_limit: 4,
          status: 'active'
        });

        // Auto-schedule recent clips for the new account
        const recentClips = dbOps.listClips(db, 10);
        for (const c of recentClips) {
          scheduleClipForAccounts(db, c);
        }

        res.writeHead(302, { Location: '/?tab=accounts&connected=youtube' });
        return res.end();
      } catch (err) {
        console.error('OAuth Callback Error:', err);
        res.writeHead(500, { 'Content-Type': 'text/html' });
        return res.end(`<h3>Connection Failed: ${escape(err.message)}</h3><a href="/?tab=accounts">Back</a>`);
      }
    }

    // POST /api/accounts
    if (method === 'POST' && pathname === '/api/accounts') {
      const body = await readJson(req);
      if (!body.platform || !body.handle || !body.credentials) {
        return sendError(res, 400, 'platform, handle, and credentials are required');
      }

      const accountId = body.id || `acc_${body.platform}_${crypto.randomUUID().slice(0, 6)}`;
      dbOps.insertAccount(db, {
        id: accountId,
        platform: body.platform,
        handle: body.handle,
        account_name: body.account_name || body.handle,
        credentials_encrypted: encrypt(body.credentials),
        daily_post_limit: body.daily_post_limit || 4,
        streamer_filter: body.streamer_filter || null,
        status: 'active'
      });

      // Auto-schedule recent clips for the newly connected account
      const recentClips = dbOps.listClips(db, 10);
      for (const c of recentClips) {
        scheduleClipForAccounts(db, c);
      }

      return sendJson(res, 201, { ok: true, id: accountId });
    }

    // POST /api/accounts/update
    if (method === 'POST' && pathname === '/api/accounts/update') {
      const body = await readJson(req);
      if (!body.id) return sendError(res, 400, 'Account id is required');

      const updates = {};
      if (body.daily_post_limit != null) updates.daily_post_limit = Math.max(1, Number(body.daily_post_limit));
      if (body.streamer_filter !== undefined) updates.streamer_filter = body.streamer_filter ? String(body.streamer_filter).trim() : null;
      if (body.account_name) updates.account_name = String(body.account_name).trim();

      dbOps.updateAccount(db, body.id, updates);

      if (body.upload_mode !== undefined) {
        const acc = dbOps.getAccountById(db, body.id);
        if (acc && acc.credentials_encrypted) {
          try {
            const raw = decrypt(acc.credentials_encrypted);
            const creds = typeof raw === 'string' ? JSON.parse(raw) : raw;
            creds.upload_mode = body.upload_mode === 'browser' ? 'browser' : 'graph';
            db.prepare(`UPDATE accounts SET credentials_encrypted = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(encrypt(creds), body.id);
          } catch (err) {
            console.warn('[Account Update] Failed to update upload_mode:', err.message);
          }
        }
      }

      const updated = dbOps.getAccountById(db, body.id);
      if (updated) delete updated.credentials_encrypted;
      return sendJson(res, 200, { ok: true, account: updated });
    }

    // POST /api/accounts/update-token
    if (method === 'POST' && pathname === '/api/accounts/update-token') {
      const body = await readJson(req);
      if (!body.accessToken) {
        return sendError(res, 400, 'accessToken is required', 'INVALID_PARAM', origin);
      }

      const account = body.accountId
        ? dbOps.getAccountById(db, body.accountId)
        : db.prepare("SELECT * FROM accounts WHERE platform = 'instagram'").get();

      if (!account) {
        return sendError(res, 404, 'Instagram account not found', 'NOT_FOUND', origin);
      }

      const raw = decrypt(account.credentials_encrypted);
      const creds = typeof raw === 'string' ? JSON.parse(raw) : raw;

      const appId = body.appId || creds.appId || '1425866092950674';
      const appSecret = body.appSecret || creds.appSecret;
      const pageId = body.pageId || creds.pageId || '1463907946804278';

      // Attempt automatic exchange for permanent page token
      const exchangeResult = await exchangeForPermanentPageToken({
        token: body.accessToken.trim(),
        appId,
        appSecret,
        pageId
      });

      const updatedCreds = {
        ...creds,
        accessToken: exchangeResult.token,
        permanent: exchangeResult.permanent || false,
        updatedAt: new Date().toISOString()
      };

      if (exchangeResult.pageId) updatedCreds.pageId = exchangeResult.pageId;
      if (exchangeResult.igUserId) updatedCreds.igUserId = exchangeResult.igUserId;

      db.prepare(`UPDATE accounts SET credentials_encrypted = ?, status = 'active', updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
        .run(encrypt(updatedCreds), account.id);

      return sendJson(res, 200, {
        ok: true,
        permanent: exchangeResult.permanent,
        message: exchangeResult.permanent
          ? 'Permanent Page Access Token successfully generated and saved! It will never expire.'
          : 'Access Token updated successfully.'
      }, origin);
    }

    // DELETE /api/accounts or POST /api/accounts/delete
    if ((method === 'DELETE' && pathname === '/api/accounts') || (method === 'POST' && pathname === '/api/accounts/delete')) {
      const id = url.searchParams.get('id') || (await readJson(req)).id;
      if (!id) return sendError(res, 400, 'Account id is required');

      db.prepare('DELETE FROM accounts WHERE id = ?').run(id);
      return sendJson(res, 200, { ok: true });
    }

    // DELETE /api/campaigns or POST /api/campaigns/delete
    if ((method === 'DELETE' && pathname === '/api/campaigns') || (method === 'POST' && pathname === '/api/campaigns/delete')) {
      const id = url.searchParams.get('id') || (await readJson(req)).id;
      if (!id) return sendError(res, 400, 'Campaign id is required');

      db.prepare('DELETE FROM campaigns WHERE id = ?').run(id);
      return sendJson(res, 200, { ok: true });
    }

    // GET /api/campaigns
    if (method === 'GET' && pathname === '/api/campaigns') {
      const campaigns = db.prepare(`
        SELECT id, name, platform_type, endpoint_url, creator_handle, streamer_filter, payload_template, min_views_required, payout_per_view, is_active, created_at, kind,
               rules_text, rules_fetched_at, channel_handles, submissions_closed, closed_seen_at,
               account_ids, dedicated, comment_text,
               (auth_token_encrypted IS NOT NULL) AS has_auth
        FROM campaigns
      `).all();
      const results = dbOps.getCampaignResults(db);
      for (const c of campaigns) {
        const r = results[c.id] || { submitted: 0, views: 0 };
        c.submitted_count = r.submitted;
        c.total_views = r.views;
        c.est_earnings = estimateEarnings(r.views, c.payout_per_view);
        c.account_ids = dbOps.campaignAccountIds(c) || [];
        Object.assign(c, rulesApiFields(c)); // rules_text (capped), rules_fetched_at, channel_handles, submissions_closed (0/1), closed_seen_at
      }
      const hasCr = campaigns.some(c => c.endpoint_url?.includes('contentrewards.com') && c.has_auth);
      const cr = getCrAuth();
      const crLoginExpired = hasCr && cr.ok === false; // last real request was refused (401)
      const crSessionActive = hasCr && !crLoginExpired;
      return sendJson(res, 200, { campaigns, crSessionActive, crLoginExpired, crCheckedAt: cr.at });
    }

    // GET /api/campaigns/submissions?id=... - what was submitted to one campaign (read-only)
    if (method === 'GET' && pathname === '/api/campaigns/submissions') {
      const id = url.searchParams.get('id') || '';
      if (!id) return sendError(res, 400, 'id is required');
      const camp = db.prepare('SELECT id, name, payout_per_view, is_active FROM campaigns WHERE id = ?').get(id);
      if (!camp) return sendError(res, 404, 'Campaign not found');
      const submissions = dbOps.getCampaignSubmissions(db, id);
      return sendJson(res, 200, { ok: true, campaign: camp, submissions });
    }

    // GET /api/campaigns/joined - joined Content Rewards campaigns not yet configured (read-only; adding uses POST /api/campaigns)
    if (method === 'GET' && pathname === '/api/campaigns/joined') {
      const rows = db.prepare('SELECT id, name, endpoint_url, creator_handle, payload_template FROM campaigns').all();
      if (rulesReadBusy) return sendJson(res, 200, { joined: [], configured: rows.length, reason: 'Another read is still running. Try again in a minute.' });
      rulesReadBusy = true;
      try {
      let result;
      try {
        result = await readLimit(fetchJoinedCampaigns(), 60000, 'Reading your campaigns page');
      } catch (e) {
        return sendJson(res, 200, { joined: [], configured: rows.length, reason: `Could not read the Content Rewards page: ${e.message}` });
      }
      const crRows = rows.filter(r => r.endpoint_url?.includes('contentrewards.com'));
      const creatorHandle = crRows.find(r => r.creator_handle)?.creator_handle || null;
      const freshRaw = diffJoined(result.joined, rows);
      // Read each new campaign's own page and rules (one at a time, one Chrome). The read is kept in memory so adding saves it without a second read.
      const infos = new Map();
      if (!result.reason) {
        for (const c of freshRaw.slice(0, 10)) {
          try {
            const read = await readLimit(readCampaign(c.campaign_id), 90000, 'Reading a campaign page');
            if (read.page?.reason) continue;
            const info = { channelHandles: read.page.channelHandles, submissionsClosed: read.page.submissionsClosed, rulesChars: read.rules?.text?.length || 0, read };
            infos.set(c.campaign_id, info);
            pendingReads.set(String(c.campaign_id).toLowerCase(), { read, at: Date.now() });
          } catch (e) { /* a page that cannot be read leaves the row without rules */ }
        }
      }
      const fresh = freshRaw.map(c => toJoinedRow(c, { creatorHandle, info: infos.get(c.campaign_id) }));
      // Configured campaigns: refresh rules and the closed state; a closed one is switched off (never back on).
      const refreshed = result.reason ? [] : await readLimit(refreshConfigured(db, rows, new Set(result.joined.map(c => String(c.campaign_id).toLowerCase()))), 240000, 'Refreshing campaign rules').catch(() => []);
      const body = { joined: fresh, configured: rows.length, total_joined: result.joined.length, refreshed };
      if (result.reason) body.reason = result.reason;
      return sendJson(res, 200, body);
      } finally { rulesReadBusy = false; }
    }

    // POST /api/campaigns/refresh-rules { id } - re-read one campaign's page and rules
    if (method === 'POST' && pathname === '/api/campaigns/refresh-rules') {
      const body = await readJson(req).catch(() => ({}));
      const row = body?.id ? db.prepare('SELECT id, name, payload_template FROM campaigns WHERE id = ?').get(String(body.id)) : null;
      if (!row) return sendError(res, 404, 'Campaign not found');
      const uuid = configuredCampaignId(row);
      if (!uuid) return sendError(res, 400, 'This campaign is not a Content Rewards campaign');
      if (rulesReadBusy) return sendJson(res, 200, { ok: false, reason: 'Another read is still running. Try again in a minute.' });
      rulesReadBusy = true;
      try {
        const read = await readLimit(readCampaign(uuid), 90000, 'Reading the campaign page');
        if (read.page?.reason) return sendJson(res, 200, { ok: false, reason: read.page.reason });
        const { switchedOff } = applyCampaignRead(db, row.id, read);
        return sendJson(res, 200, { ok: true, rules_chars: read.rules?.text?.length || 0, sources: read.rules?.sources?.length || 0, submissions_closed: read.page.submissionsClosed ? 1 : 0, switched_off: switchedOff });
      } catch (e) {
        return sendJson(res, 200, { ok: false, reason: `Could not read the campaign page: ${String(e.message || e).slice(0, 160)}` });
      } finally { rulesReadBusy = false; }
    }

    // POST /api/campaigns/sync-session - Synchronize Content Rewards session cookies from browser
    if (method === 'POST' && pathname === '/api/campaigns/sync-session') {
      const cookie = CampaignManager.syncContentRewardsCookies(db);
      if (cookie) setCrAuth(null); // a fresh login is not proven until a real request succeeds
      return sendJson(res, 200, { ok: !!cookie, synced: !!cookie });
    }

    // POST /api/campaigns/test-connection - Verify Content Rewards API connectivity
    if (method === 'POST' && pathname === '/api/campaigns/test-connection') {
      const camp = db.prepare("SELECT * FROM campaigns WHERE endpoint_url LIKE '%contentrewards.com%' LIMIT 1").get();
      if (!camp) return sendError(res, 404, 'No Content Rewards campaigns found');
      const token = campaignManager.resolveAuthToken(camp);
      if (!token) return sendError(res, 401, 'No session cookie or auth token found');
      try {
        const resp = await fetch('https://contentrewards.com/api/submission/submissions', {
          headers: {
            'Origin': 'https://contentrewards.com',
            'Referer': 'https://contentrewards.com/',
            'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            'Cookie': token
          }
        });
        const data = await resp.json().catch(() => ({}));
        if (resp.ok || resp.status === 401) setCrAuth(resp.ok);
        return sendJson(res, 200, { ok: resp.ok, status: resp.status, submissionsCount: data?.data?.length || 0 });
      } catch (e) {
        return sendError(res, 500, `Connection test failed: ${e.message}`);
      }
    }

    // POST /api/bounties/retry - Manually trigger retry for pending/failed submissions
    if (method === 'POST' && pathname === '/api/bounties/retry') {
      const body = await readJson(req).catch(() => ({}));
      if (body?.post_id) {
        const results = await campaignManager.retrySubmission(body.post_id);
        return sendJson(res, 200, { ok: true, results });
      }
      await campaignManager.retryPendingSubmissions();
      return sendJson(res, 200, { ok: true });
    }

    // POST /api/campaigns
    if (method === 'POST' && pathname === '/api/campaigns') {
      const body = await readJson(req);
      if (!body.name || !body.endpoint_url || !body.platform_type) {
        return sendError(res, 400, 'name, platform_type, and endpoint_url are required');
      }

      const campId = body.id || `camp_${crypto.randomUUID().slice(0, 6)}`;
      dbOps.insertCampaign(db, {
        id: campId,
        name: body.name,
        platform_type: body.platform_type,
        endpoint_url: body.endpoint_url,
        auth_token_encrypted: body.auth_token ? encrypt(body.auth_token) : null,
        creator_handle: body.creator_handle || null,
        streamer_filter: body.kind === 'brand' ? null : (body.streamer_filter || null), // a brand campaign never matches by streamer
        kind: body.kind === 'brand' ? 'brand' : body.kind === 'streamer' ? 'streamer' : undefined,
        payload_template: body.payload_template ? (typeof body.payload_template === 'string' ? body.payload_template : JSON.stringify(body.payload_template)) : null,
        payout_per_view: body.payout_per_view || 0.0,
        is_active: body.is_active === 0 || body.is_active === false ? 0 : 1 // switched off keeps the card and its history, and stops submissions
      });

      // Accounts, dedicated flag and comment: only fields the request carries are changed.
      dbOps.setCampaignPosting(db, campId, {
        account_ids: Array.isArray(body.account_ids) ? body.account_ids : undefined,
        dedicated: body.dedicated === undefined ? undefined : !!body.dedicated,
        comment_text: typeof body.comment_text === 'string' ? body.comment_text : undefined
      });

      // A campaign added from the sync dialog keeps the rules read a moment ago (held in memory, never sent by the browser).
      const addedUuid = configuredCampaignId({ payload_template: typeof body.payload_template === 'string' ? body.payload_template : JSON.stringify(body.payload_template || '') });
      const held = addedUuid && pendingReads.get(addedUuid);
      if (held && Date.now() - held.at < 30 * 60 * 1000) {
        applyCampaignRead(db, campId, held.read);
        pendingReads.delete(addedUuid);
      }

      return sendJson(res, 201, { ok: true, id: campId });
    }

    // GET /api/settings/folder - Get current configured Clipper out directory status
    if (method === 'GET' && pathname === '/api/settings/folder') {
      const currentPath = getClipperOutDir();
      const exists = fs.existsSync(currentPath);
      let isDirectory = false;
      let clipCount = 0;
      if (exists) {
        try {
          const st = fs.statSync(currentPath);
          isDirectory = st.isDirectory();
          if (isDirectory) {
            const entries = fs.readdirSync(currentPath, { withFileTypes: true });
            clipCount = entries.filter(e => e.isDirectory() && fs.existsSync(path.join(currentPath, e.name, 'reel-9x16.mp4'))).length;
          }
        } catch {}
      }
      return sendJson(res, 200, {
        currentPath,
        defaultPath: CLIPPER_OUT,
        exists,
        isDirectory,
        clipCount
      });
    }

    // POST /api/settings/folder/check - Validate any path before saving
    if (method === 'POST' && pathname === '/api/settings/folder/check') {
      const body = await readJson(req);
      const rawPath = (body?.path || '').trim();
      if (!rawPath) return sendError(res, 400, 'Path is required');
      const resolved = path.resolve(rawPath);
      const exists = fs.existsSync(resolved);
      let isDirectory = false;
      let clipCount = 0;
      if (exists) {
        try {
          const st = fs.statSync(resolved);
          isDirectory = st.isDirectory();
          if (isDirectory) {
            const entries = fs.readdirSync(resolved, { withFileTypes: true });
            clipCount = entries.filter(e => e.isDirectory() && fs.existsSync(path.join(resolved, e.name, 'reel-9x16.mp4'))).length;
          }
        } catch {}
      }
      return sendJson(res, 200, {
        path: resolved,
        exists,
        isDirectory,
        clipCount
      });
    }

    // POST /api/settings/folder - Set and switch Clipper out directory
    if (method === 'POST' && pathname === '/api/settings/folder') {
      const body = await readJson(req);
      const rawPath = (body?.path || '').trim();
      if (!rawPath) return sendError(res, 400, 'Path is required');
      const resolved = path.resolve(rawPath);
      if (!fs.existsSync(resolved)) {
        return sendError(res, 400, `Directory does not exist: ${resolved}`);
      }
      const st = fs.statSync(resolved);
      if (!st.isDirectory()) {
        return sendError(res, 400, `Target path is not a directory: ${resolved}`);
      }

      // Persist to settings
      saveSettings({ clipperOutDir: resolved });

      // Purge any scheduled/staged posts not belonging to the new directory
      const purgedCount = dbOps.purgeScheduledPostsNotInFolder(db, resolved);
      console.log(`[Settings] Switched folder to ${resolved}. Purged ${purgedCount} scheduled posts from previous folder.`);

      // Restart watcher on the new directory
      restartWatcher(resolved);

      // Run immediate scan of the new directory
      const scanResult = scanOutDirectory(db, resolved, (clip) => {
        scheduleClipForAccounts(db, clip);
      });

      return sendJson(res, 200, {
        success: true,
        currentPath: resolved,
        purgedCount,
        scanned: scanResult.scanned,
        newIngested: scanResult.newIngested
      });
    }

    // POST /api/settings/folder/browse - Trigger native OS Finder / Explorer dialog
    if (method === 'POST' && pathname === '/api/settings/folder/browse') {
      const currentDir = getClipperOutDir();
      const result = await openNativeFolderPicker(currentDir);
      if (result.success && result.path) {
        let clipCount = 0;
        try {
          const entries = fs.readdirSync(result.path, { withFileTypes: true });
          clipCount = entries.filter(e => e.isDirectory() && fs.existsSync(path.join(result.path, e.name, 'reel-9x16.mp4'))).length;
        } catch {}
        return sendJson(res, 200, {
          success: true,
          path: result.path,
          clipCount,
          exists: true
        });
      }
      if (result.cancelled) {
        return sendJson(res, 200, { cancelled: true });
      }
      return sendError(res, 500, result.error || 'Failed to open native folder dialog');
    }

    // GET /api/automation - Get automation switch status
    if (method === 'GET' && pathname === '/api/automation') {
      return sendJson(res, 200, {
        enabled: cfg.automationEnabled !== false
      });
    }

    // POST /api/automation/toggle - Toggle automation on/off
    if (method === 'POST' && pathname === '/api/automation/toggle') {
      const body = await readJson(req).catch(() => ({}));
      let newStatus;
      if (typeof body?.enabled === 'boolean') {
        newStatus = body.enabled;
      } else {
        newStatus = !(cfg.automationEnabled !== false);
      }

      saveSettings({ automationEnabled: newStatus });
      console.log(`[Automation] Master switch toggled: ${newStatus ? 'ON (Active)' : 'OFF (Paused)'}`);

      return sendJson(res, 200, {
        ok: true,
        enabled: newStatus
      });
    }

    // GET/POST /api/settings/youtube-fallback - opt-in browser posting after the API quota runs out
    if (pathname === '/api/settings/youtube-fallback' && (method === 'GET' || method === 'POST')) {
      if (method === 'POST') {
        const body = await readJson(req).catch(() => ({}));
        if (typeof body?.enabled !== 'boolean') {
          return sendError(res, 400, 'enabled must be true or false', 'BAD_REQUEST', origin);
        }
        saveSettings({ youtubeBrowserFallback: body.enabled });
        console.log(`[Settings] YouTube browser fallback after API quota: ${body.enabled ? 'ON' : 'OFF'}`);
      }
      return sendJson(res, 200, { ok: true, enabled: cfg.youtubeBrowserFallback === true }, origin);
    }

    // POST /api/scan
    if (method === 'POST' && pathname === '/api/scan') {
      const currentOut = getClipperOutDir();
      let scheduledCount = 0;
      const scanResult = scanOutDirectory(db, currentOut, (clip) => {
        const scheduled = scheduleClipForAccounts(db, clip);
        if (Array.isArray(scheduled)) {
          scheduledCount += scheduled.length;
        }
      });
      return sendJson(res, 200, {
        scanned: scanResult.scanned,
        newIngested: scanResult.newIngested,
        scheduledCount,
        clips: scanResult.clips
      });
    }

    // GET /api/analytics/videos
    if (method === 'GET' && pathname === '/api/analytics/videos') {
      const platform = url.searchParams.get('platform') || null;
      const accountId = url.searchParams.get('account_id') || null;
      const status = url.searchParams.get('status') || null;
      const sort = url.searchParams.get('sort') || 'published_at';
      const order = url.searchParams.get('order') || 'desc';

      const data = dbOps.getVideoAnalytics(db, {
        platform,
        accountId,
        status,
        sort,
        order
      });

      const accounts = dbOps.getAccounts(db);

      return sendJson(res, 200, {
        ok: true,
        summary: data.summary,
        videos: data.videos,
        accounts
      }, origin);
    }

    // POST /api/analytics/refresh-single
    if (method === 'POST' && pathname === '/api/analytics/refresh-single') {
      const body = await readJson(req);
      if (!body.postId) {
        return sendError(res, 400, 'Missing postId', 'INVALID_PARAM', origin);
      }
      try {
        const result = await refreshSinglePostStats(db, body.postId);
        return sendJson(res, 200, { ok: true, ...result }, origin);
      } catch (err) {
        if (err.isTokenExpired || err.code === 190) {
          return sendJson(res, 200, { ok: false, tokenExpired: true, message: err.message }, origin);
        }
        return sendError(res, 500, `Failed to refresh stats: ${err.message}`, 'REFRESH_ERROR', origin);
      }
    }

    // POST /api/posts/resolve (owner's answer for a post that may already be live)
    if (method === 'POST' && pathname === '/api/posts/resolve') {
      try {
        const body = await readJson(req).catch(() => null);
        if (!body || typeof body !== 'object') return sendError(res, 400, 'Send a JSON body with postId and outcome', 'INVALID', origin);
        const out = resolveMaybePublished(db, body.postId, body.outcome, body.liveUrl);
        return sendJson(res, 200, { ok: true, ...out }, origin);
      } catch (err) {
        const status = err.code === 'NOT_MAYBE_PUBLISHED' ? 409 : (err.code === 'NOT_FOUND' ? 404 : (err.code === 'INVALID' ? 400 : 500));
        return sendError(res, status, err.message, err.code || 'RESOLVE_ERROR', origin);
      }
    }

    // POST /api/analytics/update-manual
    if (method === 'POST' && pathname === '/api/analytics/update-manual') {
      const body = await readJson(req);
      if (!body.postId) {
        return sendError(res, 400, 'Missing postId', 'INVALID_PARAM', origin);
      }
      const post = db.prepare('SELECT * FROM posts WHERE id = ?').get(body.postId);
      if (!post) {
        return sendError(res, 404, 'Post not found', 'NOT_FOUND', origin);
      }
      const statId = `stat_${crypto.randomUUID().slice(0, 10)}`;
      const views = Math.max(0, parseInt(body.views, 10) || 0);
      const likes = Math.max(0, parseInt(body.likes, 10) || 0);
      const comments = Math.max(0, parseInt(body.comments, 10) || 0);
      const shares = Math.max(0, parseInt(body.shares, 10) || 0);

      dbOps.recordAnalytics(db, {
        id: statId,
        post_id: post.id,
        clip_id: post.clip_id,
        views,
        likes,
        comments,
        shares,
        raw_stats_json: { manual: true, updated_at: new Date().toISOString() },
        checked_at: new Date().toISOString()
      });

      try {
        generateHookInsights(db);
      } catch (_) {}

      return sendJson(res, 200, { ok: true, statId, views, likes, comments, shares }, origin);
    }

    // GET /api/analytics/hooks
    if (method === 'GET' && pathname === '/api/analytics/hooks') {
      const insights = generateHookInsights(db);
      return sendJson(res, 200, insights);
    }

    // GET /api/analytics/optimal-timings
    if (method === 'GET' && pathname === '/api/analytics/optimal-timings') {
      const timeZone = url.searchParams.get('timezone') || cfg.targetTimezone || 'America/New_York';
      const timings = analyzeAudiencePostingTimes(db, timeZone);
      return sendJson(res, 200, { ok: true, ...timings }, origin);
    }

    // POST /api/analytics/refresh
    if (method === 'POST' && pathname === '/api/analytics/refresh') {
      try {
        const stats = await refreshAllPublishedStats(db);
        try { await checkYoutubeStates(db); } catch (_) {} // gated to once per 6 hours
        console.log(`[Analytics] Stats refresh completed: ${stats.updated} updated, ${stats.failed} failed`);
        try {
          generateHookInsights(db);
        } catch (_) {}
        return sendJson(res, 200, { ok: true, stats }, origin);
      } catch (err) {
        console.error('[Analytics] Refresh error:', err);
        return sendError(res, 500, `Failed to refresh stats: ${err.message}`, 'REFRESH_ERROR', origin);
      }
    }

    // POST /api/analytics/export
    if (method === 'POST' && pathname === '/api/analytics/export') {
      try {
        const overview = exportAnalyticsFeed(db);
        return sendJson(res, 200, { ok: true, overview }, origin);
      } catch (err) {
        return sendError(res, 500, 'Failed to export analytics: ' + err.message);
      }
    }

    sendError(res, 404, 'Endpoint not found');
  } catch (err) {
    console.error('API Error:', err);
    sendError(res, 500, err.message);
  }
};

const server = http.createServer(handler);
const remoteServer = http.createServer(handler);

server.listen(PORT, HOST, () => {
  console.log(`Clipper Distro running on http://${HOST}:${PORT}`);
});

// A busy tunnel port must not take down the main server.
remoteServer.on('error', (err) => console.error(`[Remote] Tunnel listener on ${REMOTE_PORT} failed: ${err.message}`));
remoteServer.listen(REMOTE_PORT, HOST, () => {
  console.log(`Clipper Distro tunnel listener on http://${HOST}:${REMOTE_PORT}`);
});

const shutdown = () => {
  remoteServer.close();
  server.close(() => process.exit(0));
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

export { server, db };
