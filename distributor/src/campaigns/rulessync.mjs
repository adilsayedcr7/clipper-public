// Keeps a campaign's rules, channel handles and closed state in step with its Content Rewards page, and shapes them for the API.
import { configuredCampaignId } from './joined.mjs';
import { fetchCampaignPage, fetchRulesText, LIMITS } from './rulesfetch.mjs';

const parseList = (s) => { try { const v = JSON.parse(s || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };

/**
 * Reads one campaign's page and rules. Returns { page, rules } where page has .reason when it could not be read.
 * `deps` replaces the Chrome and network pieces in tests (passed to both readers).
 */
export async function readCampaign(uuid, { deps = {}, port } = {}) {
  const opts = { deps, ...(port ? { port } : {}) };
  const page = await (deps.fetchCampaignPage || fetchCampaignPage)(uuid, opts); // tests may pass a fake page reader
  if (page.reason) return { page, rules: null };
  const linked = page.rulesUrls?.length ? await fetchRulesText(page.rulesUrls, opts) : { text: '', sources: [], errors: [] };
  // The brief on the campaign page is itself rules (BenDaDonnn lists what qualifies there, with no rules link), so it always leads.
  const brief = String(page.descriptionText || '').trim();
  const text = [brief && `--- Campaign page (brief and description) ---\n${brief}`, linked.text].filter(Boolean).join('\n\n').slice(0, 60000);
  const rules = { ...linked, text, sources: [...(brief ? ['campaign page'] : []), ...(linked.sources || [])] };
  return { page, rules };
}

/**
 * Saves a read onto a configured campaign. Rules text is only replaced when new text was found.
 * A campaign seen closed is switched OFF once (closed_seen_at recorded). Nothing here ever switches a campaign back on.
 * Returns { switchedOff: boolean }.
 */
export function applyCampaignRead(db, campaignId, { page, rules }, now = new Date().toISOString()) {
  if (!page || page.reason) return { switchedOff: false };
  const row = db.prepare('SELECT is_active, closed_seen_at, rules_text FROM campaigns WHERE id = ?').get(campaignId);
  if (!row) return { switchedOff: false };
  const haveText = !!(rules && rules.text && rules.text.trim());
  db.prepare(`UPDATE campaigns SET
      rules_text = ?, rules_urls = ?, rules_fetched_at = ?, channel_handles = ?, submissions_closed = ?
    WHERE id = ?`).run(
    haveText ? rules.text.slice(0, LIMITS.totalChars) : row.rules_text,
    JSON.stringify(page.rulesUrls || []),
    now,
    JSON.stringify(page.channelHandles || []),
    page.submissionsClosed ? 1 : 0,
    campaignId
  );
  let switchedOff = false;
  if (page.submissionsClosed) {
    if (row.is_active) { db.prepare('UPDATE campaigns SET is_active = 0 WHERE id = ?').run(campaignId); switchedOff = true; }
    if (!row.closed_seen_at) db.prepare('UPDATE campaigns SET closed_seen_at = ? WHERE id = ?').run(now, campaignId);
  }
  return { switchedOff };
}

/** The rules-related fields of GET /api/campaigns for one row. Field names are a contract with Clipper. */
export function rulesApiFields(row) {
  return {
    rules_text: row.rules_text ? String(row.rules_text).slice(0, LIMITS.totalChars) : '',
    rules_fetched_at: row.rules_fetched_at || null,
    channel_handles: parseList(row.channel_handles).map(String),
    submissions_closed: row.submissions_closed ? 1 : 0,
    closed_seen_at: row.closed_seen_at || null
  };
}

/** Sync over configured Content Rewards rows that appear in the joined list. Sequential (one Chrome). Returns [{ id, name, closed, switchedOff, reason? }]. */
export async function refreshConfigured(db, rows, joinedIds, { read = readCampaign, now } = {}) {
  const out = [];
  for (const r of rows) {
    const uuid = configuredCampaignId(r);
    if (!uuid || !joinedIds.has(uuid)) continue;
    let res;
    try { res = await read(uuid); } catch (e) { out.push({ id: r.id, name: r.name, reason: String(e.message || e).slice(0, 160) }); continue; }
    if (res.page?.reason) { out.push({ id: r.id, name: r.name, reason: res.page.reason }); continue; }
    const { switchedOff } = applyCampaignRead(db, r.id, res, now);
    out.push({ id: r.id, name: r.name, closed: !!res.page.submissionsClosed, switchedOff });
  }
  return out;
}
