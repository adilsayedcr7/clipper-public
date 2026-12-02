import test from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase, dbOps } from '../../src/db.mjs';
import {
  extractUrls, extractRulesUrls, extractChannelHandles, detectClosed, capText, privateAddress,
  checkPublicUrl, fetchRulesText, fetchCampaignPage, plainFetchText, LIMITS
} from '../../src/campaigns/rulesfetch.mjs';
import { applyCampaignRead, rulesApiFields, refreshConfigured } from '../../src/campaigns/rulessync.mjs';

const UUID = 'aaaaaaaa-0000-4000-8000-0000000000f1';
const DESC = `Fake Streamer clipping pool. RULES HERE: https://docs.google.com/document/d/FAKEDOC123/edit?usp=sharing.
Follow https://twitch.tv/FakeStreamer and see https://example.com/pictures/logo.png and https://contentrewards.com/c/campaigns/${UUID}.
More: https://kick.com/fake_kick and https://www.youtube.com/@FakeTube/videos`;

const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];

function addCampaign(db, over = {}) {
  dbOps.insertCampaign(db, {
    id: 'camp_f1', name: 'Fake Pool', platform_type: 'webhook', endpoint_url: 'https://contentrewards.com/api/submission/submissions',
    payload_template: JSON.stringify({ campaignId: UUID, url: '$CLIP_URL' }), streamer_filter: 'fakestreamer', is_active: 1, ...over
  });
}

test('extracts URLs from description text and keeps rules links only', () => {
  assert.equal(extractUrls(DESC).length, 6);
  const urls = extractRulesUrls({ text: DESC });
  assert.deepEqual(urls, ['https://docs.google.com/document/d/FAKEDOC123/edit?usp=sharing']);
});

test('rules links: anchor text that says rules, Notion links, not social or own-site links', () => {
  const urls = extractRulesUrls({
    text: '',
    anchors: [
      { href: 'https://reachclipping.com/Fake', text: 'RULES AND REQUIREMENTS' },
      { href: 'https://fake.notion.site/Rules-0123456789abcdef0123456789abcdef', text: 'open' },
      { href: 'https://twitch.tv/fakestreamer', text: 'rules' },
      { href: 'https://contentrewards.com/terms', text: 'Rules' },
      { href: 'https://example.com/other', text: 'Home' }
    ]
  });
  assert.deepEqual(urls, ['https://reachclipping.com/Fake', 'https://fake.notion.site/Rules-0123456789abcdef0123456789abcdef']);
});

test('rules links are capped at 8', () => {
  const text = Array.from({ length: 20 }, (_, i) => `rules https://docs.google.com/document/d/D${i}/edit`).join('\n');
  assert.equal(extractRulesUrls({ text }).length, 8);
});

test('channel handles: twitch, kick, youtube @, lower-case, no reserved paths', () => {
  const anchors = [{ href: 'https://www.twitch.tv/laurenhamdenn', text: '' }, { href: 'https://www.twitch.tv/directory', text: '' }];
  assert.deepEqual(extractChannelHandles(DESC, anchors), ['fakestreamer', 'laurenhamdenn', 'fake_kick', 'faketube']);
  assert.deepEqual(extractChannelHandles('nothing here'), []);
});

test('closed detection', () => {
  assert.equal(detectClosed('Join now\nSubmissions closed\nBudget'), true);
  assert.equal(detectClosed('SUBMISSIONS   CLOSED'), true);
  assert.equal(detectClosed('Submissions open until Friday'), false);
});

test('private and non-http addresses are refused', async () => {
  assert.equal(privateAddress('127.0.0.1'), true);
  assert.equal(privateAddress('10.1.2.3'), true);
  assert.equal(privateAddress('::ffff:192.168.1.1'), true);
  assert.equal(privateAddress('93.184.216.34'), false);
  await assert.rejects(checkPublicUrl('file:///etc/passwd'), /http/);
  await assert.rejects(checkPublicUrl('http://127.0.0.1:4848/api/campaigns'), /public/);
  await assert.rejects(checkPublicUrl('https://fake.example/x', async () => [{ address: '192.168.0.9' }]), /public/);
  assert.ok(await checkPublicUrl('https://fake.example/x', publicLookup));
});

test('the 60,000 character cap holds across pages, and 8 pages at most', async () => {
  assert.equal(capText('x'.repeat(70000)).text.length, 60000);
  const big = 'word '.repeat(10000); // 50,000 chars per page
  const calls = [];
  const deps = { lookup: publicLookup, plainFetchText: async (u) => { calls.push(u); return big; } };
  const r = await fetchRulesText(['https://a.example/1', 'https://a.example/2', 'https://a.example/3'], { deps });
  assert.ok(r.text.length <= LIMITS.totalChars);
  assert.equal(r.text.length, 60000);
  assert.ok(r.errors.some(e => /cap/.test(e.error)));
  const many = Array.from({ length: 12 }, (_, i) => `https://a.example/p${i}`);
  calls.length = 0;
  const small = { lookup: publicLookup, plainFetchText: async (u) => { calls.push(u); return 'rule text '.repeat(30); } };
  const r2 = await fetchRulesText(many, { deps: small });
  assert.equal(calls.length, 8);
  assert.equal(r2.sources.length, 8);
});

test('a private link is never fetched', async () => {
  let fetched = false;
  const deps = { lookup: async () => [{ address: '127.0.0.1' }], plainFetchText: async () => { fetched = true; return 'x'; } };
  const r = await fetchRulesText(['http://localhost:4848/api/campaigns'], { deps });
  assert.equal(fetched, false);
  assert.equal(r.text, '');
  assert.match(r.errors[0].error, /public/);
});

test('google doc: export first, Chrome only if the export fails', async () => {
  const seen = [];
  const deps = { lookup: publicLookup, plainFetchText: async (u) => { seen.push(u); return 'Fake rules text. '.repeat(20); } };
  const r = await fetchRulesText(['https://docs.google.com/document/d/FAKEDOC123/edit'], { deps });
  assert.equal(seen[0], 'https://docs.google.com/document/d/FAKEDOC123/export?format=txt');
  assert.equal(r.sources[0].via, 'google-export');
});

test('plainFetchText re-checks every redirect', async () => {
  let n = 0;
  const get = async () => (n++ === 0 ? { status: 302, headers: { location: 'http://10.0.0.5/secret' } } : { status: 200, headers: { 'content-type': 'text/plain' }, body: Buffer.from('x') });
  await assert.rejects(plainFetchText('https://fake.example/a', { lookup: async (h) => [{ address: h === '10.0.0.5' ? '10.0.0.5' : '93.184.216.34' }], get }), /public/);
});

// A fake Chrome: records tab opens and closes; the campaign page text comes from the fixture below.
function fakeChrome(pageRead) {
  const log = { opened: [], closed: [] };
  return {
    log,
    deps: {
      isChromeRunning: async () => true,
      fetch: async (url, opts) => {
        if (opts?.method === 'PUT') { log.opened.push(url); return { json: async () => ({ id: 'tab1', webSocketDebuggerUrl: 'ws://fake' }) }; }
        log.closed.push(url); return { json: async () => ({}) };
      },
      CdpPage: class { async connect() {} async close() {} async evaluate() { return pageRead; } }
    }
  };
}

test('fetchCampaignPage reads the page in its own tab and closes only that tab', async () => {
  const text = `Fake Streamer Pool\n${'filler '.repeat(60)}\nSubmissions closed\nReference materials`;
  const chrome = fakeChrome({
    href: `https://contentrewards.com/c/campaigns/${UUID}`, ready: 'complete', text,
    anchors: [{ href: 'https://reachclipping.com/Fake', text: 'RULES AND REQUIREMENTS' }, { href: 'https://twitch.tv/FakeStreamer', text: 'Channel' }],
    scripts: []
  });
  const r = await fetchCampaignPage(UUID, { deps: chrome.deps, settleMs: 0, pollMs: 5, timeoutMs: 500 });
  assert.deepEqual(r.rulesUrls, ['https://reachclipping.com/Fake']);
  assert.deepEqual(r.channelHandles, ['fakestreamer']);
  assert.equal(r.submissionsClosed, true);
  assert.equal(chrome.log.opened.length, 1);
  assert.match(chrome.log.opened[0], new RegExp(`/c/campaigns/${UUID}$`));
  assert.deepEqual(chrome.log.closed, ['http://127.0.0.1:9222/json/close/tab1']);
});

test('fetchCampaignPage: a login redirect gives a reason, and a bad id is refused', async () => {
  const chrome = fakeChrome({ href: 'https://contentrewards.com/login', ready: 'complete', text: '', anchors: [], scripts: [] });
  const r = await fetchCampaignPage(UUID, { deps: chrome.deps, settleMs: 0, pollMs: 5, timeoutMs: 300 });
  assert.match(r.reason, /Not signed in/);
  assert.match((await fetchCampaignPage('../etc', { deps: chrome.deps })).reason, /Not a Content Rewards/);
});

test('a configured campaign seen closed is switched off once, and never back on', () => {
  const db = createDatabase(':memory:');
  addCampaign(db);
  const closed = { page: { rulesUrls: ['https://a.example/r'], channelHandles: ['fakestreamer'], submissionsClosed: true }, rules: { text: 'Fake rules.' } };
  const first = applyCampaignRead(db, 'camp_f1', closed, '2026-11-26T10:00:00.000Z');
  assert.equal(first.switchedOff, true);
  let row = db.prepare('SELECT * FROM campaigns WHERE id = ?').get('camp_f1');
  assert.equal(row.is_active, 0);
  assert.equal(row.closed_seen_at, '2026-11-26T10:00:00.000Z');
  assert.equal(row.rules_text, 'Fake rules.');
  // seen again: closed_seen_at keeps the first date
  applyCampaignRead(db, 'camp_f1', closed, '2026-11-27T10:00:00.000Z');
  row = db.prepare('SELECT * FROM campaigns WHERE id = ?').get('camp_f1');
  assert.equal(row.closed_seen_at, '2026-11-26T10:00:00.000Z');
  // reopened on the site: stays off, flag cleared, old rules text kept when nothing new is found
  const open = { page: { rulesUrls: [], channelHandles: [], submissionsClosed: false }, rules: { text: '' } };
  const again = applyCampaignRead(db, 'camp_f1', open, '2026-11-28T10:00:00.000Z');
  assert.equal(again.switchedOff, false);
  row = db.prepare('SELECT * FROM campaigns WHERE id = ?').get('camp_f1');
  assert.equal(row.is_active, 0);
  assert.equal(row.submissions_closed, 0);
  assert.equal(row.rules_text, 'Fake rules.');
});

test('an unreadable page changes nothing', () => {
  const db = createDatabase(':memory:');
  addCampaign(db);
  assert.equal(applyCampaignRead(db, 'camp_f1', { page: { reason: 'Not signed in' }, rules: null }).switchedOff, false);
  const row = db.prepare('SELECT * FROM campaigns WHERE id = ?').get('camp_f1');
  assert.equal(row.is_active, 1);
  assert.equal(row.rules_fetched_at, null);
});

test('saving an edit of the card keeps the rules and closed state', () => {
  const db = createDatabase(':memory:');
  addCampaign(db);
  applyCampaignRead(db, 'camp_f1', { page: { rulesUrls: [], channelHandles: ['fakestreamer'], submissionsClosed: true }, rules: { text: 'Fake rules.' } });
  addCampaign(db, { name: 'Fake Pool renamed', is_active: 0 });
  const row = db.prepare('SELECT * FROM campaigns WHERE id = ?').get('camp_f1');
  assert.equal(row.rules_text, 'Fake rules.');
  assert.equal(row.submissions_closed, 1);
});

test('API fields: rules_text capped, handles parsed, closed as 0/1, no tokens', () => {
  const db = createDatabase(':memory:');
  addCampaign(db, { auth_token_encrypted: 'ENCRYPTED-FAKE' });
  db.prepare('UPDATE campaigns SET rules_text = ?, channel_handles = ?, submissions_closed = 1, rules_fetched_at = ? WHERE id = ?')
    .run('r'.repeat(70000), '["fakestreamer","fake2"]', '2026-11-26T10:00:00.000Z', 'camp_f1');
  const f = rulesApiFields(db.prepare('SELECT * FROM campaigns WHERE id = ?').get('camp_f1'));
  assert.deepEqual(Object.keys(f).sort(), ['channel_handles', 'closed_seen_at', 'rules_fetched_at', 'rules_text', 'submissions_closed']);
  assert.equal(f.rules_text.length, 60000);
  assert.deepEqual(f.channel_handles, ['fakestreamer', 'fake2']);
  assert.equal(f.submissions_closed, 1);
  assert.equal(f.rules_fetched_at, '2026-11-26T10:00:00.000Z');
  assert.ok(!JSON.stringify(f).includes('ENCRYPTED-FAKE'));
  const empty = rulesApiFields({});
  assert.deepEqual(empty, { rules_text: '', rules_fetched_at: null, channel_handles: [], submissions_closed: 0, closed_seen_at: null });
});

test('sync of configured campaigns refreshes only the ones still joined, and switches off a closed one', async () => {
  const db = createDatabase(':memory:');
  addCampaign(db);
  const rows = db.prepare('SELECT id, name, payload_template FROM campaigns').all();
  const read = async () => ({ page: { rulesUrls: [], channelHandles: ['fakestreamer'], submissionsClosed: true }, rules: { text: 'Fake rules.' } });
  const none = await refreshConfigured(db, rows, new Set(['not-this-one']), { read });
  assert.deepEqual(none, []);
  const out = await refreshConfigured(db, rows, new Set([UUID]), { read, now: '2026-11-26T10:00:00.000Z' });
  assert.deepEqual(out, [{ id: 'camp_f1', name: 'Fake Pool', closed: true, switchedOff: true }]);
  assert.equal(db.prepare('SELECT is_active FROM campaigns WHERE id = ?').get('camp_f1').is_active, 0);
});

test('notion.com links count as rules links; a published Google Doc (/d/e/) is read as a plain page', async () => {
  assert.deepEqual(extractRulesUrls({ text: '', anchors: [{ href: 'https://app.notion.com/p/Fake-0123456789abcdef0123456789abcdef', text: 'open' }] }),
    ['https://app.notion.com/p/Fake-0123456789abcdef0123456789abcdef']);
  const seen = [];
  const deps = { lookup: publicLookup, plainFetchText: async (u) => { seen.push(u); return 'Fake published rules. '.repeat(20); } };
  const r = await fetchRulesText(['https://docs.google.com/document/d/e/2PACX-FAKE/pub'], { deps });
  assert.equal(seen[0], 'https://docs.google.com/document/d/e/2PACX-FAKE/pub');
  assert.equal(r.sources[0].via, 'fetch');
});

test('the campaign page brief is part of the rules even with no rules link', async () => {
  const { readCampaign } = await import('../../src/campaigns/rulessync.mjs');
  const fake = { fetchCampaignPage: async () => ({ rulesUrls: [], channelHandles: ['ben'], submissionsClosed: false, descriptionText: 'What qualifies: reactions to the device. What does not: gambling.' }) };
  const { rules } = await readCampaign('u1', { deps: fake });
  assert.match(rules.text, /What does not: gambling/);
});
