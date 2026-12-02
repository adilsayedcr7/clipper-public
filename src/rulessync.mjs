// Builds campaign rule sets from the rules text Clipper Distro fetched (GET /api/campaigns: rules_text, rules_fetched_at,
// channel_handles). The text goes through the same read as pasted rules (readRules: the AI prompt with the text as delimited data,
// grounding, schema validation) and is saved as an "auto-read" set for the owner to check.
// A set is overwritten only when it is provably the sync's own: source.kind 'distro', the same campaign id, and never saved by hand.
// Everything else only gets a "newer rules found" note. Logs one line per update and never the text.
import { RULES_DIR, cleanHandle, loadRules, saveRules, readRules } from './campaignrules.mjs';
import { log } from './log.mjs';

export const SYNC_EVERY_MS = 30 * 60e3;
const at = (iso) => { const t = Date.parse(iso); return Number.isFinite(t) ? t : 0; };

// The storage key (and file name) for one relayed campaign. '' when it cannot be a safe handle.
// Streamer: the first channel handle (Distro's list, or its first streamer_filter token). Brand: the campaign id.
export function ruleKeyFor(c) {
  if (!c || typeof c.id !== 'string') return '';
  if (c.kind === 'brand') return cleanHandle(c.id);
  return cleanHandle((Array.isArray(c.channel_handles) ? c.channel_handles : [])[0]);
}

// In-memory: the fetch time already tried per campaign, so a failing read is not repeated every 30 minutes (one AI read per fetch).
const attempted = new Map();

// campaigns: the relayed list. ask: the AI function. only: one campaign id. force: the owner asked (Re-read): ignore the guards for
// their own set, but still never take over a set that belongs to another campaign.
// Returns { updated: [key], noted: [key], failed: [key] }.
export async function syncRulesFromDistro({ campaigns, ask, dir = RULES_DIR, only = null, force = false, ingest = readRules, tried = attempted, say = log }) {
  const out = { updated: [], noted: [], failed: [] };
  for (const c of Array.isArray(campaigns) ? campaigns : []) {
    if (only && c.id !== only) continue;
    const fetched = at(c.rules_fetched_at);
    if (!c.rules_text || !String(c.rules_text).trim() || !fetched) continue;
    const key = ruleKeyFor(c);
    if (!key) { if (c.kind === 'brand') say(`Campaign rules: campaign ${String(c.id).slice(0, 20)} has an id that cannot be a rules key, skipped`); continue; }
    const have = loadRules(key, dir);
    const ours = have && have.source.kind === 'distro' && have.source.campaignId === c.id;
    if (have && have.source.kind === 'distro' && have.source.campaignId !== c.id) continue; // another campaign's set
    const newer = !have || fetched > at(have.source.fetchedAt);
    if (!newer && !force) continue;
    if (have && !force && !(ours && !have.editedByOwner)) { // the owner's set: only a note
      if (have.newerRulesAt !== c.rules_fetched_at) {
        try { saveRules({ ...have, newerRulesAt: c.rules_fetched_at }, dir); out.noted.push(key); say(`Campaign rules: newer rules found for ${key}, left as saved`); } catch {}
      }
      continue;
    }
    if (!force && tried.get(c.id) === c.rules_fetched_at) continue; // already tried this fetch
    tried.set(c.id, c.rules_fetched_at);
    try {
      const { rules } = await ingest({ handle: key, text: c.rules_text, ask });
      const own = new Set((c.channel_handles || []).map(cleanHandle).filter((h) => h && h !== key));
      const next = {
        ...rules,
        campaign: rules.campaign || c.name || '',
        // a brand set must not claim channels: matching by channel would hand a brand's rules to ordinary streamer clips
        channels: c.kind === 'brand' ? [] : [...new Set([...rules.channels, ...own])].slice(0, 10),
        source: { type: 'pasted', ref: 'Distro', fetchedAt: c.rules_fetched_at, kind: 'distro', campaignId: c.id },
        autoRead: true, editedByOwner: false, newerRulesAt: '',
      };
      saveRules(next, dir);
      out.updated.push(key);
      say(`Campaign rules: read ${key} from Distro rules (campaign ${c.id})`);
    } catch (e) {
      out.failed.push(key);
      say(`Campaign rules: could not read ${key} from Distro rules (${String(e?.message || e).slice(0, 120)}), old set kept`);
    }
  }
  return out;
}

// Every 30 minutes and once shortly after start, only when Distro answers. getCampaigns: () => the relayed Distro state.
export function startRulesSync({ getCampaigns, ask, dir = RULES_DIR, intervalMs = SYNC_EVERY_MS, firstMs = 10_000 }) {
  let busy = false;
  const tick = async () => {
    if (busy) return null;
    busy = true;
    try {
      const d = await getCampaigns();
      return d && d.running ? await syncRulesFromDistro({ campaigns: d.campaigns, ask, dir }) : null;
    } catch (e) { log('Campaign rules sync failed: ' + String(e?.message || e).slice(0, 120)); return null; } finally { busy = false; }
  };
  const first = setTimeout(tick, firstMs);
  const timer = setInterval(tick, intervalMs);
  first.unref(); timer.unref();
  return { tick, stop: () => { clearTimeout(first); clearInterval(timer); } };
}
