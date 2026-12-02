// Reads the owner's Content Rewards "Your campaigns" page through Distro's own Chrome session
// and lists the joined campaigns. Read-only: opens one new tab, never clicks, closes only that tab.
import { CdpPage, isChromeRunning, launchChrome, getProfileDir } from '../browser/chrome.mjs';

// Everything that depends on the page layout lives here. If Content Rewards changes its page, fix this block only.
export const CR_PAGE = {
  url: 'https://contentrewards.com/c/campaigns',
  pathPrefix: '/c/campaigns',          // the page we expect to still be on after loading (else: login redirect)
  loginPathHints: ['login', 'sign-in', 'signin', 'sign_in', 'auth'],
  cardSelector: 'button[aria-label^="Preview "]', // one per campaign card; aria-label = "Preview <full title>"
  cardLabelPrefix: 'Preview ',
  rscScriptMarker: 'self.__next_f.push',          // Next.js server-rendered payload chunks (hold the campaign objects)
  joinedKey: '"joined":true',                     // marks a campaign the owner has joined
  objectStartKeys: ['{"banner"', '{"createdAt"'], // a campaign object starts with one of these keys
  platformsKey: 'payoutModel',                    // array of { platform } somewhere inside the campaign object
  orgPath: ['organization', 'name']               // campaign.organization.name
};

export const CR_ENDPOINT = 'https://contentrewards.com/api/submission/submissions';

const sleep = ms => new Promise(r => setTimeout(r, ms));

// Light in-page check, polled until the cards show up. Returns plain data only.
const STATE_SCRIPT = `(() => ({
  href: location.href,
  labels: [...document.querySelectorAll(${JSON.stringify(CR_PAGE.cardSelector)})].map(b => b.getAttribute('aria-label') || '')
}))()`;

// Once the cards are there: the text of every script tag that carries the Next.js payload.
const SCRIPTS_SCRIPT = `(() => [...document.scripts].map(s => s.textContent || '')
  .filter(t => t.includes(${JSON.stringify(CR_PAGE.rscScriptMarker)})))()`;

/** Decode the Next.js payload chunks (self.__next_f.push([1,"..."])) into one string. */
export function decodeRscScripts(scriptTexts) {
  let out = '';
  for (const text of scriptTexts || []) {
    const re = /self\.__next_f\.push\((\[[\s\S]*?\])\)\s*(?:;|<\/script>|$)/g;
    let m;
    while ((m = re.exec(text))) {
      try {
        const arr = JSON.parse(m[1]);
        if (typeof arr?.[1] === 'string') out += arr[1];
      } catch { /* a chunk that is not plain JSON is skipped */ }
    }
  }
  return out;
}

// Balanced-brace slice of the JSON object that starts at `start` (string aware).
export function sliceObject(text, start) {
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return text.slice(start, i + 1);
  }
  return null;
}

const pick = (obj, pathArr) => pathArr.reduce((o, k) => (o == null ? o : o[k]), obj);

// First value stored under `key` at any depth.
function deepFind(obj, key, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 6) return undefined;
  if (Array.isArray(obj[key])) return obj[key];
  for (const v of Object.values(obj)) {
    const hit = deepFind(v, key, depth + 1);
    if (hit) return hit;
  }
  return undefined;
}

// The page payload writes a text that starts with "$" as "$$".
const unescapeRsc = s => String(s ?? '').replace(/^\$\$/, '$').trim();

/** Joined campaigns found in the decoded payload: [{ campaign_id, name, organization, platforms }]. */
export function parseJoinedFromPayload(payload) {
  const found = new Map();
  let from = 0;
  for (;;) {
    const at = payload.indexOf(CR_PAGE.joinedKey, from);
    if (at < 0) break;
    from = at + CR_PAGE.joinedKey.length;
    const start = Math.max(...CR_PAGE.objectStartKeys.map(k => payload.lastIndexOf(k, at)));
    if (start < 0) continue;
    const raw = sliceObject(payload, start);
    if (!raw) continue;
    let obj;
    try { obj = JSON.parse(raw); } catch { continue; }
    if (obj?.joined !== true || !obj.id || !obj.name) continue;
    const platforms = (deepFind(obj, CR_PAGE.platformsKey) || []).map(p => p?.platform).filter(Boolean);
    found.set(obj.id, {
      campaign_id: String(obj.id),
      name: unescapeRsc(obj.name),
      organization: unescapeRsc(pick(obj, CR_PAGE.orgPath)),
      platforms: [...new Set(platforms)]
    });
  }
  return [...found.values()];
}

/**
 * Reads the page in an open tab. `page` needs evaluate(). Returns { joined, reason? }.
 */
export async function readJoinedFromPage(page, { timeoutMs = 20000, pollMs = 500 } = {}) {
  const start = Date.now();
  let state = null;
  while (Date.now() - start < timeoutMs) {
    try { state = await page.evaluate(STATE_SCRIPT); } catch { state = null; }
    if (state) {
      let path = '';
      // Only a real http(s) address counts; about:blank or an error page while the tab is still loading does not.
      try { const u = new URL(state.href); if (/^https?:$/.test(u.protocol)) path = u.pathname.toLowerCase(); } catch { /* not a URL yet */ }
      const onLogin = path && (!path.startsWith(CR_PAGE.pathPrefix) || CR_PAGE.loginPathHints.some(h => path.includes(h)));
      if (onLogin) {
        return { joined: [], reason: 'Not signed in to Content Rewards in Distro\'s Chrome. Sign in there and try again.' };
      }
      if (state.labels?.length) break;
    }
    await sleep(pollMs);
  }
  if (!state?.labels?.length) {
    return { joined: [], reason: 'Could not find campaign cards on the Content Rewards page (no cards loaded in 20 s, or the page layout changed).' };
  }
  const scripts = await page.evaluate(SCRIPTS_SCRIPT);
  const all = parseJoinedFromPayload(decodeRscScripts(scripts));
  // Only campaigns that are really shown as a card on the page.
  const shown = new Set(state.labels.map(l => normTitle(l.replace(CR_PAGE.cardLabelPrefix, ''))));
  const joined = all.filter(c => shown.has(normTitle(c.name)));
  if (!joined.length) {
    return { joined: [], reason: 'The page has campaign cards but none could be read as joined (the page layout may have changed).' };
  }
  return { joined };
}

/** Opens a tab, reads it, closes only that tab. `deps` lets tests replace Chrome. */
export async function fetchJoinedCampaigns({ port = 9222, deps = {}, timeoutMs = 20000 } = {}) {
  const d = { isChromeRunning, launchChrome, getProfileDir, CdpPage, fetch: globalThis.fetch, ...deps };
  if (!(await d.isChromeRunning(port))) {
    await d.launchChrome({ port, headless: true, userDataDir: d.getProfileDir(), url: 'about:blank' });
  }
  let tab = null, page = null;
  try {
    const res = await d.fetch(`http://127.0.0.1:${port}/json/new?${CR_PAGE.url}`, { method: 'PUT' });
    tab = await res.json();
    if (!tab?.webSocketDebuggerUrl) throw new Error('Chrome did not open a new tab');
    page = new d.CdpPage(tab.webSocketDebuggerUrl);
    await page.connect();
    return await readJoinedFromPage(page, { timeoutMs });
  } finally {
    try { await page?.close(); } catch { /* ignore */ }
    if (tab?.id) {
      try { await d.fetch(`http://127.0.0.1:${port}/json/close/${tab.id}`); } catch { /* ignore */ }
    }
  }
}

// ---- Diffing and suggestions (pure) ----

export function normTitle(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/** The Content Rewards campaign id a configured row submits to (it sits in payload_template). */
export function configuredCampaignId(row) {
  const m = String(row?.payload_template || '').match(UUID_RE);
  return m ? m[0].toLowerCase() : null;
}

/** Joined campaigns not yet configured: by campaign id first, then by normalised title. */
export function diffJoined(joined, configuredRows) {
  const ids = new Set(configuredRows.map(configuredCampaignId).filter(Boolean));
  const titles = new Set(configuredRows.map(r => normTitle(r.name)));
  return joined.filter(c => !ids.has(String(c.campaign_id).toLowerCase()) && !titles.has(normTitle(c.name)));
}

const STOP = new Set(['gta', 'vi', '6', 'vs', 'x', 'pool', 'campaign', 'clipping', 'clip', 'clips', 'marathon', 'bounty',
  'challenge', 'contest', 'the', 'a', 'and', 'for', 'new', 'ai', 'official', 'viral', 'content', 'creator', 'program']);

/**
 * A streamer filter taken from the title only when it clearly names one:
 * the words before the first campaign word, after dropping money amounts and a leading separator.
 * Returns '' when nothing clear (the owner must type one).
 */
export function suggestStreamer(title) {
  const cleaned = String(title || '').replace(/[$€£]\s?[\d.,]+\s?[kKmM]?\b/g, ' ').replace(/\s+[-|:]\s+/g, ' - ');
  const words = cleaned.split(/\s+/).map(w => w.replace(/^[^a-z0-9]+|[^a-z0-9]+$/gi, '')).filter(Boolean);
  const name = [];
  for (const w of words) {
    if (STOP.has(w.toLowerCase())) break;
    name.push(w);
  }
  if (!name.length || name.length > 3) return '';
  if (name.some(w => !/^[a-z0-9]+$/i.test(w) || /^\d+$/.test(w))) return '';
  return name.join('').toLowerCase();
}

/**
 * The row sent to the UI: a ready-to-save campaign in the same shape as an existing Content Rewards campaign.
 * `info` (from the campaign's own page) gives the streamer filter from its channel links, the rules-found flag and the closed flag.
 */
export function toJoinedRow(c, { creatorHandle = null, info = null } = {}) {
  const handles = (info?.channelHandles || []).slice(0, 3);
  const streamer = handles.length ? handles.join(',') : suggestStreamer(c.name);
  return {
    campaign_id: c.campaign_id,
    name: c.name,
    organization: c.organization,
    platforms: c.platforms,
    streamer_filter: streamer,
    no_streamer: !streamer,
    note: streamer ? '' : 'no streamer: check the campaign rules',
    filter_from: handles.length ? 'channel links' : (streamer ? 'title' : ''),
    rules_found: !!info?.rulesChars,
    rules_chars: info?.rulesChars || 0,
    submissions_closed: !!info?.submissionsClosed,
    add: {
      id: `camp_cr_${String(c.campaign_id).replace(/[^a-z0-9]/gi, '').slice(0, 8).toLowerCase()}`,
      name: c.name,
      platform_type: 'webhook',
      endpoint_url: CR_ENDPOINT,
      payload_template: JSON.stringify({ campaignId: c.campaign_id, url: '$CLIP_URL' }),
      creator_handle: creatorHandle
    }
  };
}
