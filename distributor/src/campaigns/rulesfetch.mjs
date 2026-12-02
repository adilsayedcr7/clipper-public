// Reads one Content Rewards campaign page and the rules it links to, through Distro's own Chrome. Read-only:
// it opens its own tabs, never clicks anything, never touches the owner's other tabs and closes only its own.
// Everything read from a page is DATA: it is searched and stored, never run, and a link from it is fetched only if it is a public http(s) address.
import dns from 'node:dns/promises';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
import zlib from 'node:zlib';
import { CdpPage, isChromeRunning, launchChrome, getProfileDir } from '../browser/chrome.mjs';
import { CR_PAGE, decodeRscScripts, sliceObject } from './joined.mjs';

export const LIMITS = { totalChars: 60000, pageMs: 20000, maxPages: 8, maxBytes: 3e6, maxUrls: 8 };

// Everything that depends on the page layout lives here.
export const RULES_PAGE = {
  campaignUrl: (uuid) => `https://contentrewards.com/c/campaigns/${uuid}`,
  closedPattern: /submissions\s+closed/i,
  rulesWords: /rule|requirement|guideline|brief|guide/i,   // link text or words just before a URL that mark it as the rules
  rulesHosts: [/^docs\.google\.com$/i, /(^|\.)notion\.(so|site|com)$/i],
  notRulesHosts: [/(^|\.)contentrewards\.com$/i, /(^|\.)(twitch\.tv|kick\.com|youtube\.com|youtu\.be|instagram\.com|tiktok\.com|x\.com|twitter\.com|facebook\.com|discord\.gg|discord\.com)$/i],
  notRulesExt: /\.(png|jpe?g|gif|webp|svg|ico|mp4|css|js|woff2?)(\?|$)/i,
  channelRes: [
    { re: /(?:^|\/\/)(?:www\.|m\.)?twitch\.tv\/([A-Za-z0-9_]{2,40})(?=[\/?#\s"'<>)\].,;:!]|$)/gi, skip: ['videos', 'directory', 'downloads', 'p', 'search', 'settings', 'subscriptions', 'turbo', 'jobs', 'store', 'friends', 'inventory', 'wallet', 'drops', 'moderator', 'popout', 'embed', 'u'] },
    { re: /(?:^|\/\/)(?:www\.)?kick\.com\/([A-Za-z0-9_-]{2,40})(?=[\/?#\s"'<>)\].,;:!]|$)/gi, skip: ['categories', 'browse', 'search', 'terms', 'privacy', 'dmca', 'following', 'dashboard', 'video', 'videos', 'clips'] },
    { re: /(?:^|\/\/)(?:www\.|m\.)?youtube\.com\/@([A-Za-z0-9_.-]{2,40})(?=[\/?#\s"'<>)\].,;:!]|$)/gi, skip: [] }
  ],
  notionScroller: '.notion-scroller.vertical'
};

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ---------- pure helpers (tested) ----------

/** Every http(s) URL in a text, trailing punctuation removed, de-duplicated. */
export function extractUrls(text) {
  const out = [];
  for (const m of String(text || '').matchAll(/https?:\/\/[^\s"'<>\\^`{}|]+/gi)) {
    const u = m[0].replace(/[.,;:!?)\]]+$/, '');
    if (!out.includes(u)) out.push(u);
  }
  return out;
}

function hostOf(u) { try { return new URL(u).hostname.toLowerCase(); } catch { return ''; } }
const matchesAny = (host, res) => res.some(r => r.test(host));

/**
 * Rules links from a page: anchors whose text says rules/requirements, URLs written in the text right after such a word,
 * and any Google Doc or Notion link. Own-site, social and image links never count. At most 8, de-duplicated.
 */
export function extractRulesUrls({ text = '', anchors = [] } = {}) {
  const found = [];
  const add = (u) => {
    let url;
    try { url = new URL(u); } catch { return; }
    if (!/^https?:$/.test(url.protocol)) return;
    const host = url.hostname.toLowerCase();
    if (matchesAny(host, RULES_PAGE.notRulesHosts) || RULES_PAGE.notRulesExt.test(url.pathname)) return;
    url.hash = '';
    const clean = url.href;
    if (!found.includes(clean)) found.push(clean);
  };
  for (const a of anchors) {
    if (!a?.href) continue;
    if (RULES_PAGE.rulesWords.test(String(a.text || '')) || matchesAny(hostOf(a.href), RULES_PAGE.rulesHosts)) add(a.href);
  }
  const t = String(text);
  for (const m of t.matchAll(/https?:\/\/[^\s"'<>\\^`{}|]+/gi)) {
    const u = m[0].replace(/[.,;:!?)\]]+$/, '');
    const before = t.slice(Math.max(0, m.index - 80), m.index);
    if (RULES_PAGE.rulesWords.test(before) || matchesAny(hostOf(u), RULES_PAGE.rulesHosts)) add(u);
  }
  return found.slice(0, LIMITS.maxUrls);
}

/** Lower-case channel handles from twitch.tv, kick.com and youtube.com/@ links found in text or anchor hrefs. */
export function extractChannelHandles(text, anchors = []) {
  const hay = [String(text || ''), ...anchors.map(a => String(a?.href || ''))].join('\n');
  const out = [];
  for (const { re, skip } of RULES_PAGE.channelRes) {
    re.lastIndex = 0;
    for (const m of hay.matchAll(re)) {
      const h = m[1].toLowerCase();
      if (!skip.includes(h) && !out.includes(h)) out.push(h);
    }
  }
  return out;
}

export const detectClosed = (text) => RULES_PAGE.closedPattern.test(String(text || ''));

/** Joins texts under the total cap. Returns { text, truncated }. */
export function capText(text, max = LIMITS.totalChars) {
  const s = String(text || '');
  return s.length > max ? { text: s.slice(0, max), truncated: true } : { text: s, truncated: false };
}

// ---------- public-address check (same rules as Clipper's campaignrules.mjs) ----------
function ipv4Private(ip) {
  const p = String(ip).split('.').map(Number);
  if (p.length !== 4 || p.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b, c] = p;
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 0 && c === 0) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
}
function ipv6Bytes(ip) {
  let s = String(ip).toLowerCase().split('%')[0];
  const dotted = s.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) { const p = dotted[2].split('.').map(Number); s = `${dotted[1]}${((p[0] << 8) | p[1]).toString(16)}:${((p[2] << 8) | p[3]).toString(16)}`; }
  const [l, r] = s.split('::');
  const L = l ? l.split(':') : [], R = r ? r.split(':') : [];
  const groups = r === undefined ? L : [...L, ...Array(Math.max(0, 8 - L.length - R.length)).fill('0'), ...R];
  const out = [];
  for (const g of groups) { const n = parseInt(g || '0', 16); out.push((n >> 8) & 255, n & 255); }
  return out.length === 16 ? out : null;
}
export function privateAddress(ip) {
  if (net.isIPv6(ip)) {
    const b = ipv6Bytes(ip);
    if (!b) return true;
    const v4 = i => ipv4Private(`${b[i]}.${b[i + 1]}.${b[i + 2]}.${b[i + 3]}`);
    const zero = (f, t) => b.slice(f, t).every(x => x === 0);
    if (zero(0, 12)) return true;
    if (zero(0, 10) && b[10] === 255 && b[11] === 255) return v4(12);
    if (b[0] === 0 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b) { if (zero(4, 12)) return v4(12); if (b[4] === 0 && b[5] === 1) return true; }
    if (b[0] === 0x20 && b[1] === 0x02) return v4(2);
    if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0 && b[3] === 0) return true;
    if (b[0] === 0xfe && (b[1] & 0xc0) === 0x80) return true;
    if (b[0] === 0xfe && (b[1] & 0xc0) === 0xc0) return true;
    if ((b[0] & 0xfe) === 0xfc) return true;
    return b[0] === 0xff;
  }
  return ipv4Private(ip);
}

/** Throws unless the URL is http(s) and every address its host resolves to is public. Returns the URL object. */
export async function checkPublicUrl(u, lookup = dns.lookup) {
  let url;
  try { url = new URL(u); } catch { throw new Error('not a web link'); }
  if (!/^https?:$/.test(url.protocol)) throw new Error('only http(s) links are read');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addrs = net.isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => { throw new Error('site not found'); });
  if (!addrs.length || addrs.some(a => privateAddress(a.address))) throw new Error('only public web pages are read');
  return url;
}

// One GET, pinned to the checked address, 3 MB cap after decompression, abort signal. Returns { status, headers, body }.
function getOnce(url, { lookup, signal }) {
  return new Promise((resolve, reject) => {
    const pinned = (hostname, opts, cb) => {
      if (typeof opts === 'function') { cb = opts; opts = {}; }
      Promise.resolve().then(() => lookup(hostname, { all: true })).then(res => {
        const addrs = (Array.isArray(res) ? res : [res]).filter(a => a && a.address);
        if (!addrs.length || addrs.some(a => privateAddress(a.address))) throw new Error('only public web pages are read');
        const list = addrs.map(a => ({ address: a.address, family: a.family || net.isIP(a.address) }));
        if (opts && opts.all) cb(null, list); else cb(null, list[0].address, list[0].family);
      }).catch(e => cb(e));
    };
    const mod = url.protocol === 'https:' ? https : http;
    const req = mod.request({
      protocol: url.protocol, hostname: url.hostname.replace(/^\[|\]$/g, ''), port: url.port || undefined, path: url.pathname + url.search,
      method: 'GET', agent: false, lookup: pinned,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; DistroRulesReader)', Accept: 'text/html,text/plain', 'Accept-Encoding': 'gzip, deflate, br' }
    }, res => {
      const { statusCode: status = 0, headers } = res;
      if (status < 200 || status >= 300) { res.destroy(); return resolve({ status, headers }); }
      const enc = String(headers['content-encoding'] || '').toLowerCase().trim();
      let stream = res;
      if (enc === 'gzip' || enc === 'x-gzip') stream = res.pipe(zlib.createGunzip());
      else if (enc === 'deflate') stream = res.pipe(zlib.createInflate());
      else if (enc === 'br') stream = res.pipe(zlib.createBrotliDecompress());
      else if (enc && enc !== 'identity') { req.destroy(); return reject(new Error('unreadable encoding')); }
      const chunks = []; let total = 0;
      stream.on('data', c => { total += c.length; if (total > LIMITS.maxBytes) { req.destroy(); stream.destroy(); reject(new Error('page too large')); } else chunks.push(c); });
      stream.on('end', () => resolve({ status, headers, body: Buffer.concat(chunks) }));
      stream.on('error', reject);
    });
    const onAbort = () => { req.destroy(); reject(new Error('page did not answer in time')); };
    if (signal.aborted) return onAbort();
    signal.addEventListener('abort', onAbort, { once: true });
    req.on('error', reject);
    req.end();
  });
}

function htmlToText(html) {
  const decode = s => s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  return decode(String(html).replace(/<(script|style|noscript|svg|head)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article)\s*>|<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' '))
    .replace(/[ \t ]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{2,}/g, '\n').trim();
}

/** Plain GET of a public page as text (3 redirects, each re-checked; 20 s total). Throws on any problem. */
export async function plainFetchText(link, { lookup = dns.lookup, timeoutMs = LIMITS.pageMs, get = getOnce } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    let url = await checkPublicUrl(link, lookup);
    for (let hop = 0; hop < 4; hop++) {
      const res = await get(url, { lookup, signal: ctl.signal });
      const loc = res.headers?.location;
      if (res.status >= 300 && res.status < 400 && loc) { url = await checkPublicUrl(new URL(loc, url).href, lookup); continue; }
      if (res.status < 200 || res.status >= 300) throw new Error(`page answered ${res.status}`);
      const type = String(res.headers['content-type'] || '');
      if (!/text|html|xml/i.test(type)) throw new Error('not a text page');
      const body = Buffer.from(res.body).toString('utf8');
      return /html/i.test(type) || /^\s*</.test(body) ? htmlToText(body) : body;
    }
    throw new Error('too many redirects');
  } finally { clearTimeout(timer); }
}

// ---------- Chrome: own tabs only ----------
const defaults = () => ({ isChromeRunning, launchChrome, getProfileDir, CdpPage, fetch: globalThis.fetch, lookup: dns.lookup, plainFetchText });

async function ensureChrome(d, port) {
  if (!(await d.isChromeRunning(port))) await d.launchChrome({ port, headless: true, userDataDir: d.getProfileDir(), url: 'about:blank' });
}

/** Opens a NEW tab on `url`, runs fn(page), closes only that tab. */
export async function withOwnTab(d, port, url, fn) {
  let tab = null, page = null;
  try {
    const res = await d.fetch(`http://127.0.0.1:${port}/json/new?${url}`, { method: 'PUT' });
    tab = await res.json();
    if (!tab?.webSocketDebuggerUrl) throw new Error('Chrome did not open a new tab');
    page = new d.CdpPage(tab.webSocketDebuggerUrl);
    await page.connect();
    return await fn(page);
  } finally {
    try { await page?.close(); } catch { /* ignore */ }
    if (tab?.id) { try { await d.fetch(`http://127.0.0.1:${port}/json/close/${tab.id}`); } catch { /* ignore */ } }
  }
}

const withTimeout = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`${what} took longer than ${Math.round(ms / 1000)} s`)), ms))]);

// Light read of a loaded page: text, anchors and (for the campaign page) the Next.js payload scripts. Plain data out.
const PAGE_READ = `(() => ({
  href: location.href,
  ready: document.readyState,
  text: (document.body ? document.body.innerText : '').slice(0, 300000),
  anchors: [...document.querySelectorAll('a[href]')].slice(0, 400).map(a => ({ href: a.href, text: (a.innerText || a.getAttribute('aria-label') || '').slice(0, 200) })),
  scripts: [...document.scripts].map(s => s.textContent || '').filter(t => t.includes(${JSON.stringify(CR_PAGE.rscScriptMarker)}))
}))()`;

function stringsOf(v, out = [], depth = 0) {
  if (depth > 12 || out.length > 5000) return out;
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach(x => stringsOf(x, out, depth + 1));
  else if (v && typeof v === 'object') Object.values(v).forEach(x => stringsOf(x, out, depth + 1));
  return out;
}

/** The text values of the campaign object with this id inside the decoded Next.js payload ('' when not found). */
export function campaignObjectText(payload, uuid) {
  const at = payload.indexOf(`"id":"${uuid}"`);
  if (at < 0) return '';
  const start = Math.max(...CR_PAGE.objectStartKeys.map(k => payload.lastIndexOf(k, at)));
  if (start < 0) return '';
  const raw = sliceObject(payload, start);
  if (!raw || start + raw.length < at) return '';
  try { return stringsOf(JSON.parse(raw)).join('\n'); } catch { return ''; }
}

/**
 * Reads https://contentrewards.com/c/campaigns/<uuid> in an own tab. Never clicks.
 * Returns { rulesUrls, channelHandles, submissionsClosed, descriptionText } or { reason } when it could not read the page.
 */
export async function fetchCampaignPage(uuid, { port = 9222, deps = {}, timeoutMs = LIMITS.pageMs, pollMs = 500, settleMs = 1500 } = {}) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(uuid))) return { reason: 'Not a Content Rewards campaign id.' };
  const d = { ...defaults(), ...deps };
  await ensureChrome(d, port);
  return withOwnTab(d, port, RULES_PAGE.campaignUrl(uuid), async (page) => {
    const start = Date.now();
    let s = null;
    while (Date.now() - start < timeoutMs) {
      try { s = await page.evaluate(PAGE_READ); } catch { s = null; }
      if (s) {
        let path = '';
        try { const u = new URL(s.href); if (/^https?:$/.test(u.protocol)) path = u.pathname.toLowerCase(); } catch { /* still loading */ }
        if (path && (!path.startsWith(CR_PAGE.pathPrefix) || CR_PAGE.loginPathHints.some(h => path.includes(h)))) {
          return { reason: 'Not signed in to Content Rewards in Distro\'s Chrome. Sign in there and try again.' };
        }
        if (s.ready === 'complete' && String(s.text).trim().length > 200) break;
      }
      await sleep(pollMs);
    }
    if (!s || String(s.text || '').trim().length <= 200) return { reason: 'The campaign page did not load in time.' };
    if (settleMs) { await sleep(settleMs); try { s = await page.evaluate(PAGE_READ) || s; } catch { /* keep the first read */ } }
    const objectText = campaignObjectText(decodeRscScripts(s.scripts || []), String(uuid).toLowerCase());
    const both = `${s.text}\n${objectText}`;
    return {
      rulesUrls: extractRulesUrls({ text: both, anchors: s.anchors || [] }),
      channelHandles: extractChannelHandles(both, s.anchors || []),
      submissionsClosed: detectClosed(s.text),
      descriptionText: capText(objectText || s.text, 20000).text
    };
  });
}

// ---------- rules text ----------
const isNotion = (u) => matchesAny(hostOf(u), [RULES_PAGE.rulesHosts[1]]);
const googleDocId = (u) => { try { const x = new URL(u); return x.hostname.toLowerCase() === 'docs.google.com' ? (x.pathname.match(/^\/document\/(?:u\/\d+\/)?d\/(?!e\/)([A-Za-z0-9_-]+)/) || [])[1] || null : null; } catch { return null; } };

// Scrolls a Notion page in steps and keeps every new line, because blocks leave the DOM again. Returns { text, links }.
const notionScript = (budgetMs) => `(async () => {
  const sel = ${JSON.stringify(RULES_PAGE.notionScroller)};
  const seen = new Set(); const lines = []; const links = new Set();
  const grab = () => {
    const root = document.querySelector('.notion-page-content') || document.body;
    for (const l of (root.innerText || '').split('\\n')) { const t = l.trim(); if (t && !seen.has(t)) { seen.add(t); lines.push(t); } }
    for (const a of document.querySelectorAll('a[href]')) links.add(a.href);
  };
  const t0 = Date.now(); let still = 0, lastTop = -1;
  await new Promise(r => setTimeout(r, 1500));
  while (Date.now() - t0 < ${budgetMs} && still < 3) {
    grab();
    const el = document.querySelector(sel) || document.scrollingElement || document.documentElement;
    el.scrollTop = el.scrollTop + Math.max(300, Math.floor(el.clientHeight * 0.8));
    await new Promise(r => setTimeout(r, 700));
    if (el.scrollTop === lastTop) still++; else still = 0;
    lastTop = el.scrollTop;
  }
  grab();
  return { text: lines.join('\\n'), links: [...links].slice(0, 300) };
})()`;

const notionKey = (u) => { try { const x = new URL(u); return (x.pathname.match(/[0-9a-f]{32}/i) || [x.pathname])[0].toLowerCase(); } catch { return u; } };
function sameNotionWorkspace(base, u) {
  try {
    const a = new URL(base), b = new URL(u);
    if (!isNotion(u) || a.hostname.toLowerCase() !== b.hostname.toLowerCase()) return false;
    return /notion\.(so|com)$/i.test(a.hostname) ? a.pathname.split('/')[1] === b.pathname.split('/')[1] : true;
  } catch { return false; }
}

async function renderInChrome(d, port, url, timeoutMs) {
  await checkPublicUrl(url, d.lookup);
  await ensureChrome(d, port);
  return withTimeout(withOwnTab(d, port, url, async (page) => {
    if (isNotion(url)) {
      // The page may redirect (app.notion.com to the shared page): wait until it is loaded and shows content, retry once if the context was replaced.
      const t0 = Date.now();
      while (Date.now() - t0 < 8000) {
        try { if (await page.evaluate(`document.readyState === 'complete' && !!document.querySelector('.notion-page-content, .notion-scroller')`)) break; } catch { /* navigating */ }
        await sleep(400);
      }
      const budget = Math.max(3000, timeoutMs - 5000 - (Date.now() - t0));
      for (let attempt = 0; ; attempt++) {
        try { return await page.evaluate(notionScript(budget)); }
        catch (e) { if (attempt >= 1 || !/context was destroyed|Cannot find context/i.test(e.message)) throw e; await sleep(1500); }
      }
    }
    await sleep(3000);
    const r = await page.evaluate(`(() => ({ text: document.body ? document.body.innerText : '', links: [] }))()`);
    return r;
  }), timeoutMs, 'The page');
}

/**
 * Reads the rules pages. Google Docs: the text export first, then Chrome. Notion: Chrome with scrolling, then same-workspace
 * sub-pages one level deep. Anything else: plain fetch (Chrome if the text is empty). At most 8 pages, 60,000 characters in all,
 * 20 s per page. Returns { text, sources: [{ url, chars, via }], errors: [{ url, error }] }.
 */
export async function fetchRulesText(urls, { port = 9222, deps = {}, pageMs = LIMITS.pageMs, maxPages = LIMITS.maxPages, maxChars = LIMITS.totalChars } = {}) {
  const d = { ...defaults(), ...deps };
  const queue = (urls || []).map(u => ({ url: u, depth: 0, base: null }));
  const seen = new Set();
  const sources = [], errors = [], parts = [];
  let total = 0, pages = 0, truncated = false;
  while (queue.length && pages < maxPages && total < maxChars) {
    const item = queue.shift();
    const key = isNotion(item.url) ? `notion:${notionKey(item.url)}` : item.url.split('#')[0];
    if (seen.has(key)) continue;
    seen.add(key);
    pages++;
    let text = '', via = '', links = [];
    try {
      await checkPublicUrl(item.url, d.lookup);
      const gid = googleDocId(item.url);
      if (isNotion(item.url)) {
        const r = await renderInChrome(d, port, item.url, pageMs);
        text = r?.text || ''; links = r?.links || []; via = 'chrome-notion';
      } else if (gid) {
        try { text = await d.plainFetchText(`https://docs.google.com/document/d/${gid}/export?format=txt`, { lookup: d.lookup, timeoutMs: pageMs }); via = 'google-export'; }
        catch { text = ''; }
        if (!text.trim() || /<html|accounts\.google\.com/i.test(text.slice(0, 500))) { text = (await renderInChrome(d, port, item.url, pageMs))?.text || ''; via = 'chrome'; }
      } else {
        try { text = await d.plainFetchText(item.url, { lookup: d.lookup, timeoutMs: pageMs }); via = 'fetch'; } catch (e) { text = ''; if (/not found|public|http/.test(e.message)) throw e; }
        if (text.trim().length < 200) { text = (await renderInChrome(d, port, item.url, pageMs))?.text || text; via = 'chrome'; }
      }
    } catch (e) {
      errors.push({ url: item.url, error: String(e.message || e).slice(0, 200) });
      continue;
    }
    text = text.trim();
    if (!text) { errors.push({ url: item.url, error: 'no text found' }); continue; }
    const room = maxChars - total;
    const header = `--- ${item.url} ---\n`;
    const piece = (header + text).slice(0, room);
    if (piece.length < header.length + text.length) truncated = true;
    parts.push(piece);
    total += piece.length + 2;
    sources.push({ url: item.url, chars: Math.min(text.length, Math.max(0, piece.length - header.length)), via });
    if (item.depth === 0 && isNotion(item.url)) {
      for (const l of links) {
        if (sameNotionWorkspace(item.url, l) && !seen.has(`notion:${notionKey(l)}`) && !queue.some(q => q.url === l)) queue.push({ url: l.split('#')[0], depth: 1, base: item.url });
      }
    }
  }
  if (queue.length || truncated) errors.push({ url: '', error: truncated ? 'text cut at the character cap' : 'page cap reached' });
  return { text: capText(parts.join('\n\n'), maxChars).text, sources, errors };
}
