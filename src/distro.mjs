// Relay to Clipper Distro (port 4848) so the browser never talks to it.
// Reads are GET on fixed paths; the one write is the automation switch (a boolean, owner's request 2026-11-25). Loopback only. Nothing from the browser is forwarded, and only
// whitelisted fields come back, so no token, credential or setting can pass through.
import http from 'node:http';
import path from 'node:path';

export const DISTRO_BASE = 'http://127.0.0.1:4848';
export const ALLOWED_PATHS = ['/api/status', '/api/queue', '/api/automation', '/api/campaigns'];
const SETUP_PATHS = ['/api/status', '/api/settings/folder', '/api/tunnel/status'];
const WRITE_PATHS = ['/api/automation/toggle', '/api/scan'];
const MAX_BODY = 8 * 1024 * 1024;
const MAX_ITEMS = 500;
const MAYBE_PREFIXES = ['May have been published', 'Interrupted during upload']; // same wording Distro marks with (distributor/src/scheduler.mjs:803-809)

// One GET to Distro. Resolves to parsed JSON, or null on any failure (down, timeout, non-200, bad JSON, too big).
export function distroGet(pathname, opts) { return distroCall('GET', pathname, null, opts); }
function setupGet(pathname, opts) { return distroCall('GET', pathname, null, opts, SETUP_PATHS); }

function distroCall(method, pathname, body, { base = DISTRO_BASE, timeoutMs = 3000 } = {}, allowPaths = null) {
  return new Promise((resolve) => {
    const allowed = allowPaths || (method === 'GET' ? ALLOWED_PATHS : WRITE_PATHS);
    if (!allowed.includes(pathname)) return resolve(null);
    const payload = body ? JSON.stringify(body) : null;
    let u;
    try { u = new URL(base); } catch { return resolve(null); }
    if (u.protocol !== 'http:' || !['127.0.0.1', 'localhost', '::1', '[::1]'].includes(u.hostname)) return resolve(null);
    let done = false;
    const end = (v) => { if (!done) { done = true; resolve(v); } };
    const req = http.request({
      host: u.hostname.replace(/^\[|\]$/g, ''), port: u.port || 80, path: pathname, method,
      headers: { Host: u.host, Accept: 'application/json', ...(payload && { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }) }, // Distro accepts only 127.0.0.1:PORT or localhost:PORT as Host
      timeout: timeoutMs,
    }, (res) => {
      if (res.statusCode !== 200) { res.resume(); return end(null); }
      let size = 0;
      const chunks = [];
      res.on('data', (c) => { size += c.length; if (size > MAX_BODY) { req.destroy(); end(null); } else chunks.push(c); });
      res.on('end', () => { try { end(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { end(null); } });
      res.on('error', () => end(null));
    });
    req.on('timeout', () => { req.destroy(); end(null); });
    req.on('error', () => end(null));
    req.setTimeout(timeoutMs);
    setTimeout(() => { req.destroy(); end(null); }, timeoutMs + 500).unref(); // hard stop even if a socket hangs
    req.end(payload ?? undefined);
  });
}

// Turn Distro's automation on or off. Only a boolean is ever sent. Resolves to 'on' / 'paused', or null if Distro did not answer.
export async function setDistroAutomation(enabled, opts) {
  if (typeof enabled !== 'boolean') return null;
  const r = await distroCall('POST', '/api/automation/toggle', { enabled }, opts);
  cached = null; // the next read shows the new state
  return r && typeof r.enabled === 'boolean' ? (r.enabled ? 'on' : 'paused') : null;
}

/** Trigger an allowlisted folder scan in Distro, clear the read cache, and return integer counts only. */
export async function scanDistroFolder(opts) {
  const r = await distroCall('POST', '/api/scan', {}, opts);
  cached = null;
  if (!r || typeof r !== 'object') return null;
  const num = (v) => (Number.isFinite(v) ? v : 0);
  return { ok: true, scanned: num(r.scanned), newIngested: num(r.newIngested), scheduledCount: num(r.scheduledCount) };
}

const str = (v, max = 200) => (typeof v === 'string' ? v.slice(0, max) : null);
// only an https link without a login in it; anything else is dropped
const liveLink = (v) => {
  try { const u = new URL(String(v)); return u.protocol === 'https:' && !u.username && !u.password ? u.href.slice(0, 500) : null; } catch { return null; }
};
const isMaybe = (p) => p.status === 'failed' && MAYBE_PREFIXES.some((m) => String(p.error_message || '').startsWith(m));

// The few fields of one post the screen needs. Everything else is left behind on purpose.
function cleanPost(platform, p) {
  const maybe = isMaybe(p);
  return {
    platform: str(platform, 20),
    status: maybe ? 'check' : str(p.status, 20),
    account: str(p.account_handle, 80),
    scheduled_at: str(p.scheduled_at, 40),
    published_at: str(p.published_at, 40),
    live_url: liveLink(p.live_url),
  };
}

// One word for the whole clip, in the order the owner cares about.
export function clipState(posts) {
  const live = posts.filter((p) => p.status !== 'deleted');
  if (!live.length) return 'in_distro';
  const has = (s) => live.some((p) => p.status === s);
  if (has('check')) return 'check';
  if (has('uploading')) return 'uploading';
  if (has('failed')) return 'failed';
  const pub = has('published');
  if (live.every((p) => p.status === 'published')) return 'live';
  if (pub) return 'partial';
  if (live.every((p) => p.status === 'paused')) return 'paused';
  return 'scheduled';
}

// A Clipper clip is its folder name. Distro stores the same name (clip_name) and the folder path
// it was read from; either one matches (distributor/src/watcher.mjs:43-44, Clipper src/pipeline.mjs:277-285).
const lastPart = (p) => String(p || '').split(/[\\/]/).filter(Boolean).pop() || null;
export function distroName(item) {
  return str(item?.clip_name, 200) || lastPart(item?.folder_path);
}

export function cleanItem(item) {
  const name = distroName(item);
  if (!name) return null;
  const posts = Object.entries(item.platforms && typeof item.platforms === 'object' ? item.platforms : {})
    .map(([platform, p]) => (p && typeof p === 'object' ? cleanPost(platform, p) : null)).filter(Boolean);
  const times = posts.filter((p) => p.status === 'scheduled' || p.status === 'staged').map((p) => p.scheduled_at).filter(Boolean).sort();
  return { name, state: clipState(posts), scheduled_at: times[0] || null, posts };
}

// Look up the Distro entry for one Clipper clip name. Returns null when the clip is not in Distro.
export function statusForClip(items, clipName) {
  return (items || []).find((i) => i.name === clipName) || null;
}

// The posts Distro really published for one clip (platform, account, live link, time), newest first. Distro off or clip unknown: [].
export function publishedPosts(items, clipName) {
  const it = statusForClip(items, clipName);
  if (!it) return [];
  const t = (p) => Date.parse(p.published_at) || 0;
  return it.posts.filter((p) => p.status === 'published').sort((a, b) => t(b) - t(a));
}
// Names of every clip with at least one published post. Feeds the Next tab's posted count.
export function publishedNames(items) {
  return [...new Set((items || []).filter((i) => i.posts.some((p) => p.status === 'published')).map((i) => i.name))];
}

// Newest finished or failed posts across all clips, for the Distribute tab.
function recentPosts(items, limit = 10) {
  const rows = [];
  for (const it of items) for (const p of it.posts) if (['published', 'failed', 'check', 'uploading'].includes(p.status)) rows.push({ clip: it.name, ...p });
  const at = (r) => r.published_at || r.scheduled_at || '';
  const t = (r) => Date.parse(at(r)) || 0;
  return rows.sort((a, b) => t(b) - t(a)).slice(0, limit);
}

// Active Distro campaigns for the "For campaign" picker and the rules sync: id, name, kind, is_active, plus the rules text and its
// fetch time, the channel handles and the closed flag. Endpoint, token, payload template, creator handle and results are left behind
// on purpose. streamer_filter is not passed on: only its first valid token is used, and only when Distro gave no channel handles.
export const SAFE_CAMPAIGN_ID = /^[A-Za-z0-9_-]{1,64}$/;
export const MAX_RULES_TEXT = 60000;
const HANDLE_TOKEN = /^[a-z0-9_]{1,40}$/;
const isoTime = (v) => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : null);
function channelHandles(c) {
  const fromList = Array.isArray(c.channel_handles) ? c.channel_handles : [];
  const tokens = fromList.filter((h) => typeof h === 'string').map((h) => h.trim().replace(/^@/, '').toLowerCase()).filter((h) => HANDLE_TOKEN.test(h));
  if (tokens.length) return [...new Set(tokens)].slice(0, 10);
  // same split as Distro's own matching (distributor/src/db.mjs): comma list, anything but a-z0-9 dropped
  const first = String(typeof c.streamer_filter === 'string' ? c.streamer_filter.slice(0, 500) : '').split(',').map((t) => t.toLowerCase().replace(/[^a-z0-9]/g, '')).find(Boolean);
  return first && HANDLE_TOKEN.test(first) ? [first] : [];
}
export function cleanCampaigns(raw) {
  const list = raw && Array.isArray(raw.campaigns) ? raw.campaigns.slice(0, 200) : [];
  return list
    .filter((c) => c && typeof c === 'object' && c.is_active !== 0 && c.is_active !== false && typeof c.id === 'string' && SAFE_CAMPAIGN_ID.test(c.id))
    .map((c) => ({
      id: c.id, name: str(c.name, 120) || c.id, kind: c.kind === 'brand' ? 'brand' : 'streamer', is_active: 1,
      rules_text: str(c.rules_text, MAX_RULES_TEXT) || '',
      rules_fetched_at: isoTime(c.rules_fetched_at),
      channel_handles: channelHandles(c),
      submissions_closed: c.submissions_closed === 1 || c.submissions_closed === true ? 1 : 0,
    }));
}

// A campaign id from the browser: absent or empty gives null; anything that is not a short safe id throws.
export function cleanCampaignId(v) {
  if (v == null || v === '') return null;
  if (typeof v !== 'string' || !SAFE_CAMPAIGN_ID.test(v)) throw new Error('campaignId must be 1 to 64 letters, digits, - or _');
  return v;
}
// The meta.json campaign record for a chosen brand campaign. The name comes from Distro's list when it is up, else the id.
export async function campaignTagFor(id) {
  if (!id) return null;
  if (id === 'none') return { kind: 'none' }; // just posting: campaign look, no campaign
  let name = id;
  try { name = (await getDistro()).campaigns?.find((c) => c.id === id)?.name || id; } catch { /* Distro off: the id is enough */ }
  return { id, name, kind: 'brand' };
}

// What the screen gets. Never throws; Distro off or odd answers give { running: false }.
// The live server (no opts) shares one read per CACHE_MS and one in-flight call, so polling tabs and clip clicks
// never stack loads on Distro's single process. Tests pass opts and always read fresh.
const CACHE_MS = 10_000;
let cached = null, cachedAt = 0, inflight = null;
export function getDistro(opts) {
  if (opts) return readDistro(opts);
  if (cached && Date.now() - cachedAt < CACHE_MS) return Promise.resolve(cached);
  inflight ??= readDistro({}).then((r) => { cached = r; cachedAt = Date.now(); return r; }).finally(() => { inflight = null; });
  return inflight;
}

async function readDistro(opts) {
  // All four at once, so a hung Distro costs one timeout, not two.
  const [status, queue, auto, camps] = await Promise.all([distroGet('/api/status', opts), distroGet('/api/queue', opts), distroGet('/api/automation', opts), distroGet('/api/campaigns', opts)]);
  if (!status || typeof status !== 'object' || status.status !== 'online') return { running: false };
  const raw = queue && Array.isArray(queue.items) ? queue.items.slice(0, MAX_ITEMS) : [];
  const items = raw.map(cleanItem).filter(Boolean);
  const num = (v) => (Number.isFinite(v) ? v : 0);
  return {
    running: true,
    automation: auto && typeof auto.enabled === 'boolean' ? (auto.enabled ? 'on' : 'paused') : 'unknown',
    queued: num(status.queued_posts),
    published: num(status.published_posts),
    accounts: num(status.active_accounts),
    items,
    campaigns: cleanCampaigns(camps),
    recent: recentPosts(items),
    queueKnown: !!queue,
  };
}

/** Whitelist Distro tunnel status to { running, publicUrl, startedAt }, dropping remoteCode and any non-https URL. */
export function cleanTunnelStatus(raw) {
  if (!raw || typeof raw !== 'object') return { running: false, publicUrl: null, startedAt: null };
  const publicUrl = liveLink(raw.publicUrl);
  return {
    running: Boolean((raw.running || raw.active) && publicUrl),
    publicUrl,
    startedAt: isoTime(raw.startedAt),
  };
}

/** Read Distro's tunnel link over loopback via SETUP_PATHS and strip remoteCode before returning. */
export async function getTunnelLink(opts) {
  return cleanTunnelStatus(await setupGet('/api/tunnel/status', opts));
}

const normDir = (v) => (typeof v === 'string' && v.trim() ? path.resolve(v.trim()).slice(0, 500) : null);

/** Read-only setup checklist state combining Clipper settings with loopback Distro status. */
export async function readSetupState({ clipperCampaignOut, phoneAccess, accessCodeSet = false, base, timeoutMs } = {}) {
  const opts = { base, timeoutMs };
  const [status, folder, tunnelRaw] = await Promise.all([
    setupGet('/api/status', opts),
    setupGet('/api/settings/folder', opts),
    setupGet('/api/tunnel/status', opts),
  ]);

  const distroRunning = Boolean(status && typeof status === 'object' && status.status === 'online');
  const connected = distroRunning && Number.isFinite(status?.active_accounts) ? Math.max(0, status.active_accounts) : 0;
  const accountsOk = distroRunning && connected > 0;
  const accounts = {
    connected,
    ok: accountsOk,
    next: !distroRunning
      ? 'Start Clipper Distro on port 4848, then connect an account.'
      : accountsOk ? null : 'Open Distro Accounts and connect YouTube, Instagram, or TikTok.',
  };

  const clipperFolder = normDir(clipperCampaignOut);
  const distroFolder = distroRunning ? normDir(str(folder?.currentPath, 500)) : null;
  const matches = distroRunning ? Boolean(clipperFolder && distroFolder && clipperFolder === distroFolder) : null;
  const folderOk = matches === true;
  const outputFolder = {
    matches,
    clipperFolder,
    distroFolder,
    ok: folderOk,
    next: !distroRunning
      ? 'Start Distro to verify its output folder matches Clipper.'
      : folderOk ? null : "Clipper's campaign folder is the source of truth. Update Distro's Clipper output folder setting to match Clipper.",
  };

  const phoneOn = Boolean(phoneAccess);
  const codeConfigured = Boolean(accessCodeSet);
  const phone = {
    on: phoneOn,
    configured: codeConfigured,
    ok: phoneOn,
    next: phoneOn ? null : 'Turn on Phone access in Clipper Settings if you want remote mobile access.',
  };

  const tunnelRunning = Boolean(distroRunning && (tunnelRaw?.active || tunnelRaw?.running));
  const publicUrl = distroRunning ? liveLink(tunnelRaw?.publicUrl) : null;
  const tunnel = {
    running: tunnelRunning,
    publicUrl,
    ok: tunnelRunning,
    next: tunnelRunning
      ? null
      : !distroRunning
        ? 'Start Distro, then start the tunnel in Distro for remote mobile access.'
        : 'Start the tunnel in Distro if you want remote mobile access.',
  };

  const steps = [
    {
      id: 'accounts',
      label: 'Connected accounts',
      status: accounts.ok ? 'done' : 'todo',
      detail: !distroRunning
        ? 'Distro is not running.'
        : accounts.ok
          ? `${connected} active account${connected === 1 ? '' : 's'} connected in Distro.`
          : 'No active accounts connected in Distro.',
      next: accounts.next,
    },
    {
      id: 'outputFolder',
      label: 'Campaign output folder',
      status: outputFolder.ok ? 'done' : 'warn',
      detail: !distroRunning
        ? (clipperFolder ? `Clipper saves campaign reels to ${clipperFolder}.` : 'Clipper campaign folder is not set.')
        : outputFolder.ok
          ? `Clipper and Distro both use ${clipperFolder}.`
          : `Clipper uses ${clipperFolder || '(unset)'}, while Distro uses ${distroFolder || '(unset)'}.`,
      next: outputFolder.next,
    },
    {
      id: 'phoneAccess',
      label: 'Phone access',
      status: phone.ok ? 'done' : 'todo',
      detail: phone.ok
        ? (codeConfigured ? 'Phone access is on (access code saved).' : 'Phone access is on.')
        : (codeConfigured ? 'Phone access is off (access code saved).' : 'Phone access is off.'),
      next: phone.next,
    },
    {
      id: 'tunnel',
      label: 'Distro tunnel',
      status: tunnel.ok ? 'done' : 'todo',
      detail: tunnel.ok
        ? (publicUrl ? `Tunnel running at ${publicUrl}.` : 'Tunnel is running.')
        : (!distroRunning ? 'Tunnel status unavailable while Distro is off.' : 'Tunnel is off.'),
      next: tunnel.next,
    },
  ];

  return {
    checkedAt: new Date().toISOString(),
    distroRunning,
    accounts,
    outputFolder,
    phoneAccess: phone,
    tunnel,
    steps,
  };
}
