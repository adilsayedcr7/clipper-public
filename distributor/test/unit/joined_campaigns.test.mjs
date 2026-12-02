import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createDatabase, dbOps } from '../../src/db.mjs';
import { CampaignManager } from '../../src/campaigns/manager.mjs';
import {
  decodeRscScripts, parseJoinedFromPayload, readJoinedFromPage, fetchJoinedCampaigns,
  diffJoined, configuredCampaignId, suggestStreamer, toJoinedRow, CR_PAGE
} from '../../src/campaigns/joined.mjs';

const html = fs.readFileSync(new URL('./fixtures/cr_campaigns_page.html', import.meta.url), 'utf8');
const scriptTexts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
const labels = [...html.matchAll(/aria-label="([^"]+)"/g)].map(m => m[1]);

// A fake tab: answers the two in-page scripts from the fixture.
function fakePage({ href = 'https://contentrewards.com/c/campaigns', cardLabels = labels } = {}) {
  return {
    async evaluate(script) {
      if (script.includes('location.href')) return { href, labels: cardLabels };
      return scriptTexts;
    }
  };
}

test('extracts joined campaigns from a saved page: id, title, organisation, platforms; skips not joined', () => {
  const joined = parseJoinedFromPayload(decodeRscScripts(scriptTexts));
  assert.deepEqual(joined.map(c => c.name), ['$1,000 Fake Streamer Pool Campaign', 'Generic Gaming Clips vs Rivals']);
  assert.equal(joined[0].campaign_id, 'aaaaaaaa-0000-4000-8000-000000000001');
  assert.equal(joined[0].organization, 'Fake Org One');
  assert.deepEqual(joined[0].platforms, ['tiktok', 'instagram']);
  assert.deepEqual(joined[1].platforms, ['youtube']);
});

test('nested platform list is found and a "$$" prefix is unescaped', () => {
  const payload = '{"createdAt":"x","id":"aaaaaaaa-0000-4000-8000-000000000009","name":"$$500 Fake Pool","organization":{"name":"Org"},"pool":{"budget":1,"payoutModel":[{"platform":"tiktok"},{"platform":"x"}]},"joined":true}';
  const [c] = parseJoinedFromPayload(payload);
  assert.equal(c.name, '$500 Fake Pool');
  assert.deepEqual(c.platforms, ['tiktok', 'x']);
});

test('readJoinedFromPage returns the joined cards shown on the page', async () => {
  const r = await readJoinedFromPage(fakePage(), { timeoutMs: 200, pollMs: 10 });
  assert.equal(r.reason, undefined);
  assert.equal(r.joined.length, 2);
});

test('a login redirect gives [] and a sign-in reason', async () => {
  const r = await readJoinedFromPage(fakePage({ href: 'https://contentrewards.com/login?next=/c/campaigns', cardLabels: [] }), { timeoutMs: 200, pollMs: 10 });
  assert.deepEqual(r.joined, []);
  assert.match(r.reason, /Not signed in/);
});

test('a tab still on about:blank while loading is not a login redirect', async () => {
  let n = 0;
  const page = { async evaluate(s) {
    if (!s.includes('location.href')) return scriptTexts;
    return n++ < 2 ? { href: 'about:blank', labels: [] } : { href: CR_PAGE.url, labels };
  } };
  const r = await readJoinedFromPage(page, { timeoutMs: 500, pollMs: 10 });
  assert.equal(r.reason, undefined);
  assert.equal(r.joined.length, 2);
});

test('no cards in time gives [] and a layout reason', async () => {
  const r = await readJoinedFromPage(fakePage({ cardLabels: [] }), { timeoutMs: 60, pollMs: 10 });
  assert.deepEqual(r.joined, []);
  assert.match(r.reason, /layout/);
});

test('cards present but payload unreadable gives [] and a reason', async () => {
  const page = { async evaluate(s) { return s.includes('location.href') ? { href: CR_PAGE.url, labels } : []; } };
  const r = await readJoinedFromPage(page, { timeoutMs: 100, pollMs: 10 });
  assert.deepEqual(r.joined, []);
  assert.ok(r.reason);
});

test('fetchJoinedCampaigns opens its own tab and closes only that tab', async () => {
  const calls = [];
  class FakePage {
    constructor(ws) { this.ws = ws; }
    async connect() { calls.push('connect'); }
    async close() { calls.push('ws-close'); }
    evaluate(s) { return fakePage().evaluate(s); }
  }
  const deps = {
    isChromeRunning: async () => true,
    launchChrome: async () => { throw new Error('must not launch'); },
    getProfileDir: () => '/nowhere',
    CdpPage: FakePage,
    fetch: async (url, opts) => { calls.push(`${opts?.method || 'GET'} ${url}`); return { json: async () => ({ id: 'TAB1', webSocketDebuggerUrl: 'ws://x' }) }; }
  };
  const r = await fetchJoinedCampaigns({ deps, timeoutMs: 200 });
  assert.equal(r.joined.length, 2);
  assert.ok(calls.some(c => c.startsWith('PUT http://127.0.0.1:9222/json/new?')));
  assert.ok(calls.includes('GET http://127.0.0.1:9222/json/close/TAB1'));
  assert.equal(calls.filter(c => c.includes('/json/close/')).length, 1);
});

test('fetchJoinedCampaigns starts Chrome headless when it is not running', async () => {
  let launched = null;
  const deps = {
    isChromeRunning: async () => false,
    launchChrome: async o => { launched = o; },
    getProfileDir: () => '/p',
    CdpPage: class { async connect() {} async close() {} evaluate(s) { return fakePage().evaluate(s); } },
    fetch: async () => ({ json: async () => ({ id: 'T', webSocketDebuggerUrl: 'ws://x' }) })
  };
  await fetchJoinedCampaigns({ deps, timeoutMs: 200 });
  assert.equal(launched.headless, true);
  assert.equal(launched.userDataDir, '/p');
});

test('diff: by Content Rewards campaign id first, then by normalised title', () => {
  const joined = [
    { campaign_id: 'AAAAAAAA-0000-4000-8000-000000000001', name: 'Renamed By Owner' },
    { campaign_id: 'aaaaaaaa-0000-4000-8000-000000000002', name: '$5,000  Same-Title Campaign!' },
    { campaign_id: 'aaaaaaaa-0000-4000-8000-000000000003', name: 'Brand New' }
  ];
  const configured = [
    { name: 'my own label', payload_template: '{"campaignId":"aaaaaaaa-0000-4000-8000-000000000001","url":"$CLIP_URL"}' },
    { name: '$5,000 same title campaign', payload_template: null }
  ];
  assert.equal(configuredCampaignId(configured[0]), 'aaaaaaaa-0000-4000-8000-000000000001');
  assert.deepEqual(diffJoined(joined, configured).map(c => c.name), ['Brand New']);
});

test('streamer suggestion only when the title clearly names a streamer', () => {
  assert.equal(suggestStreamer('Kai Cenat - $10,000 GTA 6 Pool Campaign'), 'kaicenat');
  assert.equal(suggestStreamer('BenDaDonnn x Puffco GTA 6'), 'bendadonnn');
  assert.equal(suggestStreamer('$12,500 LACY GTA VI Marathon Pool Campaign'), 'lacy');
  assert.equal(suggestStreamer('$5,000 Lauren Hamden GTA 6 Clipping Campaign'), 'laurenhamden');
  assert.equal(suggestStreamer('GTA VI Lucia vs Fanvue AI Lucia'), '');
  assert.equal(suggestStreamer('$1,000 Clipping Campaign'), '');
  assert.equal(suggestStreamer(''), '');
});

test('toJoinedRow copies the Content Rewards add shape and flags a missing streamer', () => {
  const row = toJoinedRow({ campaign_id: 'bb66f9eb-b90e-4dd0-8cee-9f3cd566c9a0', name: 'GTA VI Lucia vs Fanvue AI Lucia', organization: 'Bounty', platforms: ['tiktok'] }, { creatorHandle: 'H' });
  assert.equal(row.no_streamer, true);
  assert.equal(row.streamer_filter, '');
  assert.match(row.note, /no streamer: check the campaign rules/);
  assert.equal(row.add.platform_type, 'webhook');
  assert.equal(row.add.endpoint_url, 'https://contentrewards.com/api/submission/submissions');
  assert.deepEqual(JSON.parse(row.add.payload_template), { campaignId: 'bb66f9eb-b90e-4dd0-8cee-9f3cd566c9a0', url: '$CLIP_URL' });
  assert.equal(row.add.creator_handle, 'H');
  assert.equal(row.add.id, 'camp_cr_bb66f9eb');
});

test('old-post guard: a post published before the campaign was created is not submitted', async () => {
  const db = createDatabase(':memory:');
  dbOps.insertAccount(db, { id: 'acc', platform: 'youtube', handle: '@x', credentials_encrypted: 'x' });
  const created = new Date('2026-06-01T12:00:00.000Z');
  dbOps.insertCampaign(db, { id: 'c1', name: 'New', platform_type: 'webhook', endpoint_url: 'mock://x', streamer_filter: 'kaicenat', created_at: created.toISOString() });
  const add = (id, at) => {
    dbOps.insertClip(db, { id: `clip_${id}`, clip_name: `n_${id}`, folder_path: '/x', streamer: 'kaicenat', topic: 't' });
    dbOps.schedulePost(db, { id, clip_id: `clip_${id}`, account_id: 'acc', platform: 'youtube', status: 'published', title: 'T', scheduled_at: at, published_at: at, live_url: 'https://youtube.com/shorts/abc' });
  };
  add('p_before', new Date(created - 60 * 1000).toISOString());
  add('p_after', new Date(+created + 60 * 1000).toISOString());
  const m = new CampaignManager(db);
  const sent = [];
  m.dispatchSubmission = async (c, p) => { sent.push(p.id); return { ok: true, externalId: 'E' }; };
  const now = +created + 2 * 60 * 1000;
  await m.submitPostToCampaigns(db.prepare('SELECT * FROM posts WHERE id = ?').get('p_before'), { now });
  await m.submitPostToCampaigns(db.prepare('SELECT * FROM posts WHERE id = ?').get('p_after'), { now });
  assert.deepEqual(sent, ['p_after']);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM bounty_submissions WHERE post_id = ?').get('p_before').n, 0);
});
