import { CdpPage, isChromeRunning } from '../browser/chrome.mjs';

// Pins our own campaign comment through Distro's Chrome (the Graph API cannot pin). English-only.
// If Instagram changes its page, edit ONLY this constant. A layout change shows up as ok:false with a step name
// ('find comment', 'menu' or 'pin' or 'verify') in the log and the post stays 'posted, pin manually'.
export const PIN_SELECTORS = {
  row: 'ul li, div[role="dialog"] ul > div',                    // a comment row
  authorLink: handle => `a[href="/${handle}/"], a[href^="/${handle}/?"]`, // author link inside a row; also our nav profile link
  menuIcon: 'svg[aria-label="Comment Options"], svg[aria-label="More options"]', // the three dots on a row
  menuButton: 'button, div[role="button"]',
  menuItemText: 'Pin comment',                                  // exact text of the menu item
  confirmContains: 'Pin',                                       // a dialog button whose text includes this
  pinnedText: 'Pinned',                                         // label shown on the pinned comment
  loggedOut: 'input[name="username"]'
};

const LOAD_WAIT_SECONDS = 30;
const norm = s => String(s || '').replace(/\s+/g, ' ').trim();
const S = JSON.stringify(PIN_SELECTORS.row);

const loggedState = (handle) => `(() => { // loginState
  if (document.querySelector(${JSON.stringify(PIN_SELECTORS.loggedOut)})) return 'out';
  return document.querySelector(${JSON.stringify(PIN_SELECTORS.authorLink(handle))}) ? 'ok' : 'other';
})()`;

// Finds the smallest row written by us whose text starts with the comment; marks it for the later steps.
const findScript = (handle, prefix) => `(() => { // findComment
  const n = s => String(s || '').replace(/\\s+/g, ' ').trim();
  const rows = Array.from(document.querySelectorAll(${S})).filter(r =>
    r.querySelector(${JSON.stringify(PIN_SELECTORS.authorLink(handle))}) && n(r.innerText).includes(${JSON.stringify(prefix)}));
  rows.sort((a, b) => a.innerText.length - b.innerText.length);
  document.querySelectorAll('[data-clipper-pin]').forEach(e => e.removeAttribute('data-clipper-pin'));
  if (!rows[0]) return false;
  rows[0].setAttribute('data-clipper-pin', '1');
  rows[0].scrollIntoView({ block: 'center' });
  return true;
})()`;

// Opens only the row's own options menu.
const openMenuScript = () => `(() => { // openMenu
  const row = document.querySelector('[data-clipper-pin]');
  if (!row) return false;
  row.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  const icon = row.querySelector(${JSON.stringify(PIN_SELECTORS.menuIcon)});
  const btn = icon && icon.closest(${JSON.stringify(PIN_SELECTORS.menuButton)});
  if (!btn) return false;
  btn.click();
  return true;
})()`;

// Clicks only the exact "Pin comment" item inside a dialog/menu.
const clickPinScript = () => `(() => { // clickPin
  for (const root of document.querySelectorAll('[role="dialog"], [role="menu"]')) {
    const el = Array.from(root.querySelectorAll(${JSON.stringify(PIN_SELECTORS.menuButton)}))
      .find(e => (e.innerText || '').trim() === ${JSON.stringify(PIN_SELECTORS.menuItemText)});
    if (el) { el.click(); return true; }
  }
  return false;
})()`;

// Clicks a confirm only if its text includes "Pin" (never Delete, Report, Restrict, Cancel).
const confirmScript = () => `(() => { // confirmPin
  for (const root of document.querySelectorAll('[role="dialog"]')) {
    const el = Array.from(root.querySelectorAll(${JSON.stringify(PIN_SELECTORS.menuButton)}))
      .find(e => (e.innerText || '').includes(${JSON.stringify(PIN_SELECTORS.confirmContains)}) && !/delete|report|restrict/i.test(e.innerText));
    if (el) { el.click(); return true; }
  }
  return false;
})()`;

const verifyScript = () => `(() => { // verifyPinned
  const row = document.querySelector('[data-clipper-pin]');
  return !!row && (row.innerText || '').includes(${JSON.stringify(PIN_SELECTORS.pinnedText)});
})()`;

async function defaultOpenTab(port, url) {
  const res = await fetch(`http://127.0.0.1:${port}/json/new?${url}`, { method: 'PUT' });
  const tab = await res.json();
  if (!tab?.webSocketDebuggerUrl) throw new Error('no inspectable tab');
  const page = new CdpPage(tab.webSocketDebuggerUrl);
  await page.connect();
  return { page, close: async () => { await page.close().catch(() => {}); await fetch(`http://127.0.0.1:${port}/json/close/${tab.id}`).catch(() => {}); } };
}

/**
 * Pins our own comment on a reel. Opens a NEW tab, closes only that tab. Never launches Chrome.
 * options: port, attempts (poll count, default 30), sleep, chrome { isChromeRunning, openTab }.
 * Returns { ok: true } or { ok: false, step, reason }.
 */
export async function pinComment({ permalink, mediaUrl, commentText, accountHandle } = {}, options = {}) {
  const url = permalink || mediaUrl;
  const handle = String(accountHandle || '').replace(/^@/, '');
  const prefix = norm(commentText).slice(0, 40);
  if (!/^https:\/\/(www\.)?instagram\.com\//.test(String(url || '')) || !handle || !/^[\w.]+$/.test(handle) || !prefix) {
    return { ok: false, step: 'open', reason: 'missing or invalid permalink, handle or comment text' };
  }
  const port = options.port || 9222;
  const sleep = options.sleep || (ms => new Promise(r => setTimeout(r, ms)));
  const chrome = options.chrome || { isChromeRunning, openTab: defaultOpenTab };
  const polls = options.attempts || LOAD_WAIT_SECONDS;
  let tab = null;
  try {
    if (!(await chrome.isChromeRunning(port))) return { ok: false, step: 'open', reason: 'Distro Chrome is not running' };
    tab = await chrome.openTab(port, url);
    const page = tab.page;
    const poll = async (script) => {
      for (let i = 0; i < polls; i++) {
        if ((await page.evaluate(script)) === true) return true;
        await sleep(1000);
      }
      return false;
    };
    // Same-account check: our profile link must be on the page. Unsure means skip.
    let state = 'other';
    for (let i = 0; i < polls && state !== 'ok'; i++) {
      state = await page.evaluate(loggedState(handle));
      if (state === 'out') return { ok: false, step: 'account', reason: 'Instagram is signed out in Distro Chrome' };
      if (state !== 'ok') await sleep(1000);
    }
    if (state !== 'ok') return { ok: false, step: 'account', reason: 'Distro Chrome is not signed in to this account' };

    if (!(await poll(findScript(handle, prefix)))) return { ok: false, step: 'find comment', reason: 'own comment not found' };
    if (!(await poll(openMenuScript()))) return { ok: false, step: 'menu', reason: 'comment options menu not found' };
    if (!(await poll(clickPinScript()))) return { ok: false, step: 'pin', reason: `"${PIN_SELECTORS.menuItemText}" item not found` };
    await sleep(500);
    await page.evaluate(confirmScript()); // optional dialog
    if (!(await poll(verifyScript()))) return { ok: false, step: 'verify', reason: 'Pinned label did not appear' };
    return { ok: true };
  } catch (err) {
    return { ok: false, step: 'open', reason: String(err?.message || err).slice(0, 200) };
  } finally {
    if (tab) await tab.close().catch(() => {});
  }
}
