import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { syncRulesFromDistro, ruleKeyFor, startRulesSync } from '../src/rulessync.mjs';
import { loadRules, saveRules, cleanRules, findRulesForCampaign, rulesFile, RULES_DIR } from '../src/campaignrules.mjs';
import { generateCampaignHookAndCopy } from '../src/campaign.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'rulessync-'));
const TEXT = 'Clip Lauren Hamden. Use #LaurenHamden in every caption. Do not say scam. Captions up to 150 characters. See twitch.tv/laurenhamden for the stream.';
const camp = (o = {}) => ({ id: 'camp_s1', name: 'Lauren GTA', kind: 'streamer', is_active: 1, rules_text: TEXT, rules_fetched_at: '2026-11-26T10:00:00.000Z', channel_handles: ['laurenhamden'], submissions_closed: 0, ...o });
// a stub AI: counts calls, answers with rules JSON
const stubAi = () => { const s = { calls: 0, ask: async () => { s.calls++; return JSON.stringify({ campaign: 'Lauren GTA', creatorName: 'Lauren Hamden', requiredHashtags: ['#LaurenHamden'], bannedWords: ['scam'], maxCaptionLength: 150 }); } }; return s; };
const quiet = { say: () => {} };

test('ruleKeyFor: streamer by first channel handle, brand by campaign id, unsafe ids give nothing', () => {
  assert.equal(ruleKeyFor(camp()), 'laurenhamden');
  assert.equal(ruleKeyFor(camp({ channel_handles: [] })), '');
  assert.equal(ruleKeyFor(camp({ kind: 'brand', id: 'camp_cr_bb66f9eb' })), 'camp_cr_bb66f9eb');
  assert.equal(ruleKeyFor(camp({ kind: 'brand', id: 'camp-with-dash' })), '');
  assert.equal(ruleKeyFor(camp({ kind: 'brand', id: 'a'.repeat(41) })), '');
});

test('sync: a campaign with rules text and no stored set is read and saved with source, autoRead and the stored fetch time', async () => {
  const dir = tmp(), ai = stubAi();
  const r = await syncRulesFromDistro({ campaigns: [camp()], ask: ai.ask, dir, tried: new Map(), ...quiet });
  assert.deepEqual(r.updated, ['laurenhamden']);
  assert.equal(ai.calls, 1);
  const set = loadRules('laurenhamden', dir);
  assert.deepEqual(set.source, { type: 'pasted', ref: 'Distro', fetchedAt: '2026-11-26T10:00:00.000Z', kind: 'distro', campaignId: 'camp_s1' });
  assert.equal(set.autoRead, true);
  assert.equal(set.editedByOwner, false);
  assert.deepEqual(set.requiredHashtags, ['#LaurenHamden']);
  assert.deepEqual(set.bannedWords, ['scam']);
});

test('sync: a brand campaign is keyed by its id and holds no channels', async () => {
  const dir = tmp(), ai = stubAi();
  const c = camp({ kind: 'brand', id: 'camp_cr_bb66f9eb', channel_handles: [] });
  await syncRulesFromDistro({ campaigns: [c], ask: ai.ask, dir, tried: new Map(), ...quiet });
  const set = loadRules('camp_cr_bb66f9eb', dir);
  assert.equal(set.source.campaignId, 'camp_cr_bb66f9eb');
  assert.deepEqual(set.channels, [], 'twitch.tv links in the text must not make a brand set match streamer channels');
  assert.equal(findRulesForCampaign('camp_cr_bb66f9eb', dir).handle, 'camp_cr_bb66f9eb');
  assert.equal(findRulesForCampaign('CAMP_CR_BB66F9EB', dir), null, 'exact id only');
});

test('sync: unchanged fetch time makes no AI call; a newer one reads again', async () => {
  const dir = tmp(), ai = stubAi();
  const go = (c) => syncRulesFromDistro({ campaigns: [c], ask: ai.ask, dir, tried: new Map(), ...quiet });
  await go(camp());
  await go(camp());
  assert.equal(ai.calls, 1);
  const r = await go(camp({ rules_fetched_at: '2026-11-26T12:00:00.000Z' }));
  assert.equal(ai.calls, 2);
  assert.deepEqual(r.updated, ['laurenhamden']);
  assert.equal(loadRules('laurenhamden', dir).source.fetchedAt, '2026-11-26T12:00:00.000Z');
});

test('sync: an owner-edited set is never overwritten, it only gets a newer-rules note', async () => {
  const dir = tmp(), ai = stubAi();
  await syncRulesFromDistro({ campaigns: [camp()], ask: ai.ask, dir, tried: new Map(), ...quiet });
  const mine = loadRules('laurenhamden', dir);
  saveRules({ ...mine, bannedWords: ['mine only'], editedByOwner: true, autoRead: false }, dir);
  const before = ai.calls;
  const r = await syncRulesFromDistro({ campaigns: [camp({ rules_fetched_at: '2026-11-27T10:00:00.000Z' })], ask: ai.ask, dir, tried: new Map(), ...quiet });
  assert.equal(ai.calls, before);
  assert.deepEqual(r.noted, ['laurenhamden']);
  const after = loadRules('laurenhamden', dir);
  assert.deepEqual(after.bannedWords, ['mine only']);
  assert.equal(after.newerRulesAt, '2026-11-27T10:00:00.000Z');
  assert.equal(after.editedByOwner, true);
  // the same fetch again: no second write
  const again = await syncRulesFromDistro({ campaigns: [camp({ rules_fetched_at: '2026-11-27T10:00:00.000Z' })], ask: ai.ask, dir, tried: new Map(), ...quiet });
  assert.deepEqual(again.noted, []);
});

test('sync: a set saved before this feature (no distro source, no flags) is the owner\'s and is left alone', async () => {
  const dir = tmp(), ai = stubAi();
  saveRules(cleanRules({ creatorName: 'Hand made', bannedWords: ['old'], source: { type: 'pasted', ref: 'pasted', fetchedAt: '2026-01-01T00:00:00Z' } }, 'laurenhamden'), dir);
  const r = await syncRulesFromDistro({ campaigns: [camp()], ask: ai.ask, dir, tried: new Map(), ...quiet });
  assert.equal(ai.calls, 0);
  assert.deepEqual(r.updated, []);
  assert.deepEqual(loadRules('laurenhamden', dir).bannedWords, ['old']);
});

test('sync: another campaign\'s auto-read set under the same key is not taken over', async () => {
  const dir = tmp(), ai = stubAi();
  await syncRulesFromDistro({ campaigns: [camp()], ask: ai.ask, dir, tried: new Map(), ...quiet });
  const r = await syncRulesFromDistro({ campaigns: [camp({ id: 'camp_other', rules_fetched_at: '2027-01-01T00:00:00.000Z' })], ask: ai.ask, dir, tried: new Map(), ...quiet });
  assert.equal(ai.calls, 1);
  assert.deepEqual(r.updated, []);
  assert.equal(loadRules('laurenhamden', dir).source.campaignId, 'camp_s1');
});

test('sync: AI failure keeps the old set byte for byte, and the same fetch is not tried again', async () => {
  const dir = tmp(), ai = stubAi();
  await syncRulesFromDistro({ campaigns: [camp()], ask: ai.ask, dir, tried: new Map(), ...quiet });
  const file = rulesFile('laurenhamden', dir);
  const bytes = fs.readFileSync(file);
  let calls = 0;
  const bad = async () => { calls++; throw new Error('AI down'); };
  const tried = new Map();
  const newer = camp({ rules_fetched_at: '2026-11-28T10:00:00.000Z' });
  const lines = [];
  const r = await syncRulesFromDistro({ campaigns: [newer], ask: bad, dir, tried, say: (l) => lines.push(l) });
  assert.deepEqual(r.failed, ['laurenhamden']);
  assert.equal(calls, 1);
  assert.deepEqual(fs.readFileSync(file), bytes);
  await syncRulesFromDistro({ campaigns: [newer], ask: bad, dir, tried, ...quiet });
  assert.equal(calls, 1, 'one AI read per fetch');
  assert.deepEqual(fs.readFileSync(file), bytes);
  assert.ok(lines.every((l) => !l.includes('Clip Lauren Hamden')), 'the text is never logged');
});

test('sync: an unusable AI reply (no JSON) leaves no set behind', async () => {
  const dir = tmp();
  const r = await syncRulesFromDistro({ campaigns: [camp()], ask: async () => 'sorry', dir, tried: new Map(), ...quiet });
  assert.deepEqual(r.failed, ['laurenhamden']);
  assert.equal(loadRules('laurenhamden', dir), null);
});

test('sync: no text, no fetch time or an unsafe brand id is skipped without an AI call', async () => {
  const dir = tmp(), ai = stubAi();
  await syncRulesFromDistro({ campaigns: [camp({ rules_text: '' }), camp({ rules_fetched_at: null }), camp({ kind: 'brand', id: 'Bad-Id' })], ask: ai.ask, dir, tried: new Map(), ...quiet });
  assert.equal(ai.calls, 0);
});

test('sync: force (Re-read) replaces an owner-edited set of the same campaign', async () => {
  const dir = tmp(), ai = stubAi();
  await syncRulesFromDistro({ campaigns: [camp()], ask: ai.ask, dir, tried: new Map(), ...quiet });
  saveRules({ ...loadRules('laurenhamden', dir), bannedWords: ['mine only'], editedByOwner: true, autoRead: false, newerRulesAt: '2026-11-27T10:00:00.000Z' }, dir);
  await syncRulesFromDistro({ campaigns: [camp({ rules_fetched_at: '2026-11-27T10:00:00.000Z' })], ask: ai.ask, dir, only: 'camp_s1', force: true, tried: new Map(), ...quiet });
  const s = loadRules('laurenhamden', dir);
  assert.deepEqual(s.bannedWords, ['scam']);
  assert.equal(s.autoRead, true);
  assert.equal(s.newerRulesAt, '');
});

test('startRulesSync: does nothing when Distro is not running, syncs when it is, and ticks never overlap', async () => {
  const dir = tmp(), ai = stubAi();
  let state = { running: false };
  const h = startRulesSync({ getCampaigns: async () => state, ask: ai.ask, dir, intervalMs: 1e9, firstMs: 1e9 });
  assert.equal(await h.tick(), null);
  assert.equal(ai.calls, 0);
  state = { running: true, campaigns: [camp({ id: 'camp_timer' })] };
  const [a, b] = await Promise.all([h.tick(), h.tick()]);
  assert.ok((a && !b) || (!a && b), 'the second tick is refused while the first runs');
  assert.equal(ai.calls, 1);
  h.stop();
});

test('brand clip: generateCampaignHookAndCopy uses the rule set keyed by the campaign id before channel matching', async () => {
  const id = 'camp_b6test_' + process.pid;
  const f = rulesFile(id);
  try {
    saveRules(cleanRules({ creatorName: 'Brand Co', requiredHashtags: ['#BrandCo'], bannedWords: [], source: { type: 'pasted', ref: 'Distro', kind: 'distro', campaignId: id } }, id));
    const ai = async () => JSON.stringify({ overlay_hook: 'Big moment', youtube_title: 'Big moment #shorts', youtube_description: 'd', instagram_caption: 'c', tiktok_caption: 'c', hashtags: '#gaming' });
    const base = { channel: 'somerandomstreamer', topic: 'GTA 6', transcript: 't', chat: 'c', ask: ai };
    const brand = await generateCampaignHookAndCopy({ ...base, campaignTag: { id, kind: 'brand' } });
    assert.equal(brand.rulesApplied, id);
    assert.ok(brand.instagram_caption.includes('#BrandCo'));
    const plain = await generateCampaignHookAndCopy(base);
    assert.notEqual(plain.rulesApplied, id, 'without the tag the brand set is not used');
    const other = await generateCampaignHookAndCopy({ ...base, campaignTag: { id: 'camp_unknown', kind: 'brand' } });
    assert.notEqual(other.rulesApplied, id);
  } finally { fs.rmSync(f, { force: true }); }
});

test('cleanRules keeps the new metadata and ignores junk in it', () => {
  const r = cleanRules({ autoRead: 'yes', editedByOwner: true, newerRulesAt: 'nope', source: { type: 'pasted', ref: 'Distro', kind: 'distro', campaignId: '../x' } }, 'a');
  assert.equal(r.autoRead, false);
  assert.equal(r.editedByOwner, true);
  assert.equal(r.newerRulesAt, '');
  assert.equal(r.source.kind, undefined);
  assert.ok(RULES_DIR.endsWith('campaign-rules'));
});
