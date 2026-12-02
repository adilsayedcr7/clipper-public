import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { distroGet, getDistro, setDistroAutomation, scanDistroFolder, clipState, cleanItem, statusForClip, cleanTunnelStatus, getTunnelLink } from '../src/distro.mjs';

// a local stand-in for Distro; records every request it gets
function stub(routes) {
  const seen = [];
  const srv = http.createServer((req, res) => {
    seen.push({ method: req.method, url: req.url, host: req.headers.host, origin: req.headers.origin, cookie: req.headers.cookie });
    const r = routes[req.url];
    if (typeof r === 'function') return r(req, res);
    if (!r) { res.writeHead(404).end('no'); return; }
    res.writeHead(r.code || 200, { 'Content-Type': 'application/json' }).end(typeof r.body === 'string' ? r.body : JSON.stringify(r.body));
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({ srv, seen, base: `http://127.0.0.1:${srv.address().port}` })));
}
const close = (s) => new Promise((r) => { s.srv.closeAllConnections?.(); s.srv.close(r); });

const QUEUE = {
  total: 3,
  items: [
    { clip_id: 'c1', clip_name: 'kai-2026-11-24-a', folder_path: '/Users/x/out/campaigns/kai-2026-11-24-a', title: 't', overall_status: 'published',
      credentials_encrypted: 'SECRET1', token: 'SECRET2', bounty_status: null,
      platforms: {
        youtube: { post_id: 'p1', account_handle: '@kai', status: 'published', published_at: '2026-11-24T10:00:00Z', live_url: 'https://youtu.be/abc', error_message: null, access_token: 'SECRET3', bounty: { external_id: 'SECRET4' } },
        instagram: { post_id: 'p2', status: 'published', published_at: '2026-11-24T11:00:00Z', live_url: 'javascript:alert(1)' },
      } },
    { clip_id: 'c2', clip_name: null, folder_path: '/Users/x/out/campaigns/kai-2026-11-25-b', platforms: { youtube: { status: 'scheduled', scheduled_at: '2026-11-26T09:00:00Z' }, tiktok: { status: 'scheduled', scheduled_at: '2026-11-26T08:00:00Z' } } },
    { clip_id: 'c3', clip_name: 'kai-fail', platforms: { youtube: { status: 'failed', error_message: 'May have been published: check the platform before retrying. boom' } } },
  ],
};

test('relay returns running:false when nothing listens on the port', async () => {
  const s = await stub({}); const base = s.base; await close(s); // port now free
  assert.deepEqual(await getDistro({ base, timeoutMs: 500 }), { running: false });
});

test('relay returns running:false on non-200, bad JSON and timeout', async () => {
  const s = await stub({
    '/api/status': { code: 500, body: { status: 'online' } },
    '/api/queue': { body: 'not json' },
  });
  try {
    assert.deepEqual(await getDistro({ base: s.base, timeoutMs: 500 }), { running: false });
    assert.equal(await distroGet('/api/queue', { base: s.base, timeoutMs: 500 }), null);
  } finally { await close(s); }
  const slow = await stub({ '/api/status': () => {} }); // never answers
  try {
    const t = Date.now();
    assert.deepEqual(await getDistro({ base: slow.base, timeoutMs: 300 }), { running: false });
    assert.ok(Date.now() - t < 2000);
  } finally { await close(slow); }
});

test('allowlist refuses other paths and never contacts Distro for them', async () => {
  const s = await stub({ '/api/status': { body: { status: 'online' } }, '/api/settings': { body: { secret: 1 } } });
  try {
    for (const p of ['/api/settings', '/api/queue/publish-now', '/api/status?x=1', '/api/status/../settings', '//evil', 'http://evil/api/status', '/']) {
      assert.equal(await distroGet(p, { base: s.base, timeoutMs: 500 }), null, p);
    }
    assert.equal(s.seen.length, 0);
    assert.deepEqual(await distroGet('/api/status', { base: s.base }), { status: 'online' });
    assert.equal(s.seen[0].method, 'GET');
    assert.equal(s.seen[0].host, new URL(s.base).host); // 127.0.0.1:PORT, the Host Distro accepts
    assert.equal(s.seen[0].origin, undefined);
    assert.equal(s.seen[0].cookie, undefined);
  } finally { await close(s); }
});

test('relay only talks to loopback', async () => {
  assert.equal(await distroGet('/api/status', { base: 'http://example.com:4848', timeoutMs: 300 }), null);
  assert.equal(await distroGet('/api/status', { base: 'https://127.0.0.1:4848', timeoutMs: 300 }), null);
});

test('credential-like fields from Distro never reach the screen', async () => {
  const s = await stub({
    '/api/status': { body: { status: 'online', queued_posts: 4, published_posts: 9, active_accounts: 2, public_base_url: 'https://t.example', token: 'SECRET5', credentials_encrypted: 'SECRET6' } },
    '/api/queue': { body: QUEUE },
    '/api/automation': { body: { enabled: false, token: 'SECRET7' } },
  });
  try {
    const out = await getDistro({ base: s.base, timeoutMs: 1000 });
    assert.equal(out.running, true);
    assert.equal(out.automation, 'paused');
    assert.equal(out.queued, 4);
    assert.doesNotMatch(JSON.stringify(out), /SECRET|credentials|token|public_base_url|folder_path|\/Users\/x/);
    assert.equal(out.items[0].posts.find((p) => p.platform === 'instagram').live_url, null); // not an https link
    assert.deepEqual(s.seen.map((r) => r.url).sort(), ['/api/automation', '/api/campaigns', '/api/queue', '/api/status']);
    assert.ok(s.seen.every((r) => r.method === 'GET'));
  } finally { await close(s); }
});

test('clip status maps a Clipper clip to its Distro posts', () => {
  const items = QUEUE.items.map(cleanItem);
  const live = statusForClip(items, 'kai-2026-11-24-a');
  assert.equal(live.state, 'live');
  assert.equal(live.posts.find((p) => p.platform === 'youtube').live_url, 'https://youtu.be/abc');
  const sched = statusForClip(items, 'kai-2026-11-25-b'); // matched through the folder name when clip_name is missing
  assert.equal(sched.state, 'scheduled');
  assert.equal(sched.scheduled_at, '2026-11-26T08:00:00Z'); // earliest
  assert.equal(statusForClip(items, 'kai-fail').state, 'check');
  assert.equal(statusForClip(items, 'not-in-distro'), null);
  assert.equal(statusForClip([], 'x'), null);
});

test('clip state order: check, uploading, failed, partial, live, scheduled, paused', () => {
  const s = (...st) => clipState(st.map((status) => ({ status })));
  assert.equal(s('published', 'check'), 'check');
  assert.equal(s('scheduled', 'uploading'), 'uploading');
  assert.equal(s('published', 'failed'), 'failed');
  assert.equal(s('published', 'scheduled'), 'partial');
  assert.equal(s('published', 'published'), 'live');
  assert.equal(s('scheduled', 'staged'), 'scheduled');
  assert.equal(s('paused', 'paused'), 'paused');
  assert.equal(s(), 'in_distro');
});

test('automation switch sends only a boolean to the toggle path and reports the new state', async () => {
  let got = null;
  const s = await stub({ '/api/automation/toggle': (req, res) => {
    let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { got = { method: req.method, body: JSON.parse(b) }; res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: true, enabled: got.body.enabled })); });
  } });
  try {
    assert.equal(await setDistroAutomation(false, { base: s.base }), 'paused');
    assert.deepEqual(got, { method: 'POST', body: { enabled: false } });
    assert.equal(await setDistroAutomation(true, { base: s.base }), 'on');
    assert.equal(await setDistroAutomation('yes', { base: s.base }), null, 'non-boolean never reaches Distro');
    assert.equal(s.seen.length, 2);
    assert.equal(await distroGet('/api/automation/toggle', { base: s.base }), null, 'the write path is not readable as a GET');
    assert.equal(s.seen.length, 2);
  } finally { await close(s); }
});

test('automation switch gives null when Distro is down', async () => {
  assert.equal(await setDistroAutomation(true, { base: 'http://127.0.0.1:1', timeoutMs: 300 }), null);
});

test('relay campaigns: only id, name, kind and is_active of active campaigns, nothing else', async () => {
  const s = await stub({
    '/api/status': { body: { status: 'online' } },
    '/api/campaigns': { body: { campaigns: [
      { id: 'camp_cr_abc12345', name: 'GTA VI Lucia', kind: 'brand', is_active: 1, endpoint_url: 'https://x/secret', payload_template: '{"campaignId":"SECRET5"}', has_auth: 1, auth_token_encrypted: 'SECRET6', creator_handle: '@me', streamer_filter: 'k' },
      { id: 'c_kai', name: 'Kai', kind: 'streamer', is_active: 1 },
      { id: 'c_off', name: 'Off', kind: 'brand', is_active: 0 },
      { id: 'bad id!', name: 'Bad', kind: 'brand', is_active: 1 },
      { id: 'c_old', name: 'No kind yet', is_active: 1 },
    ] } },
  });
  try {
    const r = await getDistro({ base: s.base, timeoutMs: 500 });
    assert.deepEqual(r.campaigns, [
      { id: 'camp_cr_abc12345', name: 'GTA VI Lucia', kind: 'brand', is_active: 1, rules_text: '', rules_fetched_at: null, channel_handles: ['k'], submissions_closed: 0 },
      { id: 'c_kai', name: 'Kai', kind: 'streamer', is_active: 1, rules_text: '', rules_fetched_at: null, channel_handles: [], submissions_closed: 0 },
      { id: 'c_old', name: 'No kind yet', kind: 'streamer', is_active: 1, rules_text: '', rules_fetched_at: null, channel_handles: [], submissions_closed: 0 },
    ]);
    assert.ok(!JSON.stringify(r).includes('SECRET'));
    assert.ok(s.seen.some((q) => q.url === '/api/campaigns' && q.method === 'GET'));
  } finally { await close(s); }
});

test('relay campaigns: rules_text (capped at 60k), rules_fetched_at, channel_handles and submissions_closed pass; nothing else does', async () => {
  const s = await stub({
    '/api/status': { body: { status: 'online' } },
    '/api/campaigns': { body: { campaigns: [
      { id: 'c1', name: 'One', kind: 'streamer', is_active: 1, rules_text: 'x'.repeat(70000), rules_fetched_at: '2026-11-26T10:00:00Z', channel_handles: ['@Kai', 'kai2', 'bad handle!', 5], submissions_closed: 1, auth_token_encrypted: 'SECRET1', payload_template: 'SECRET2', streamer_filter: 'kai', results: 'SECRET3' },
      { id: 'c2', name: 'Two', kind: 'brand', is_active: 1, rules_text: 'Rules.', rules_fetched_at: 'not a date', channel_handles: 'kai', submissions_closed: 0, endpoint_url: 'https://x/SECRET4' },
      { id: 'c3', name: 'Three', kind: 'streamer', is_active: 1, streamer_filter: ' Lauren_H, other' },
    ] } },
  });
  try {
    const r = await getDistro({ base: s.base, timeoutMs: 500 });
    assert.equal(r.campaigns[0].rules_text.length, 60000);
    assert.equal(r.campaigns[0].rules_fetched_at, '2026-11-26T10:00:00.000Z');
    assert.deepEqual(r.campaigns[0].channel_handles, ['kai', 'kai2']);
    assert.equal(r.campaigns[0].submissions_closed, 1);
    assert.deepEqual(Object.keys(r.campaigns[0]).sort(), ['channel_handles', 'id', 'is_active', 'kind', 'name', 'rules_fetched_at', 'rules_text', 'submissions_closed']);
    assert.equal(r.campaigns[1].rules_fetched_at, null);
    assert.deepEqual(r.campaigns[1].channel_handles, []);
    assert.deepEqual(r.campaigns[2].channel_handles, ['laurenh'], 'no handles from Distro: the first streamer_filter token (a-z0-9 only, like Distro)');
    assert.ok(!JSON.stringify(r).includes('SECRET'));
  } finally { await close(s); }
});

test('relay campaigns: Distro without the route gives an empty list, not an error', async () => {
  const s = await stub({ '/api/status': { body: { status: 'online' } } });
  try {
    assert.deepEqual((await getDistro({ base: s.base, timeoutMs: 500 })).campaigns, []);
  } finally { await close(s); }
});

test('getTunnelLink keeps only running, publicUrl and startedAt and drops remoteCode and other fields', async () => {
  const s = await stub({
    '/api/tunnel/status': {
      body: {
        running: true,
        active: true,
        publicUrl: 'https://demo.trycloudflare.com',
        startedAt: '2026-11-26T12:00:00Z',
        remoteCode: '991122',
        provider: 'cloudflared',
        error: null,
        token: 'SECRET_TOK',
      },
    },
  });
  try {
    const t = await getTunnelLink({ base: s.base, timeoutMs: 500 });
    assert.deepEqual(t, {
      running: true,
      publicUrl: 'https://demo.trycloudflare.com/',
      startedAt: '2026-11-26T12:00:00.000Z',
    });
    assert.deepEqual(Object.keys(t).sort(), ['publicUrl', 'running', 'startedAt']);
    assert.ok(!JSON.stringify(t).includes('991122'));
    assert.ok(!JSON.stringify(t).includes('SECRET_TOK'));
    assert.equal(await distroGet('/api/tunnel/status', { base: s.base, timeoutMs: 500 }), null, 'raw distroGet keeps /api/tunnel/status blocked');
  } finally { await close(s); }
});

test('cleanTunnelStatus drops non-https or credentialed URLs and marks running false', () => {
  assert.deepEqual(cleanTunnelStatus(null), { running: false, publicUrl: null, startedAt: null });
  assert.deepEqual(
    cleanTunnelStatus({ running: true, publicUrl: 'http://evil.example', startedAt: '2026-11-26T12:00:00Z', remoteCode: '123456' }),
    { running: false, publicUrl: null, startedAt: '2026-11-26T12:00:00.000Z' },
  );
  assert.deepEqual(
    cleanTunnelStatus({ active: true, publicUrl: 'https://user:pass@evil.example', startedAt: 'not-a-date', remoteCode: '123456' }),
    { running: false, publicUrl: null, startedAt: null },
  );
});

test('scanDistroFolder sends POST {} to /api/scan, strips paths/secrets and returns integer counts only', async () => {
  let got = null;
  const s = await stub({
    '/api/scan': (req, res) => {
      let b = '';
      req.on('data', (c) => (b += c));
      req.on('end', () => {
        got = { method: req.method, body: JSON.parse(b) };
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
          scanned: 5,
          newIngested: 2,
          scheduledCount: 4,
          clips: [{ folder_path: '/Users/secret/out/campaigns/clip1', token: 'SECRET_TOKEN' }],
          accessCode: '123456',
          remoteCode: '654321',
          folder_path: '/Users/secret/out/campaigns',
          token: 'SECRET_SCAN_TOKEN',
        }));
      });
    },
    '/api/settings': { body: { secret: 1 } },
  });
  try {
    const out = await scanDistroFolder({ base: s.base, timeoutMs: 500 });
    assert.deepEqual(got, { method: 'POST', body: {} });
    assert.deepEqual(out, { ok: true, scanned: 5, newIngested: 2, scheduledCount: 4 });
    assert.deepEqual(Object.keys(out).sort(), ['newIngested', 'ok', 'scanned', 'scheduledCount']);
    assert.doesNotMatch(JSON.stringify(out), /SECRET|clips|folder_path|accessCode|remoteCode|token|\/Users/);
    assert.equal(await distroGet('/api/scan', { base: s.base, timeoutMs: 500 }), null, 'write path /api/scan is blocked for GET');
    assert.equal(await distroGet('/api/settings', { base: s.base, timeoutMs: 500 }), null, 'unallowlisted path stays blocked');
    assert.equal(s.seen.length, 1);
  } finally { await close(s); }
});

test('scanDistroFolder returns null when Distro returns 500 or is unreachable', async () => {
  const s = await stub({ '/api/scan': { code: 500, body: { error: 'boom' } } });
  try {
    assert.equal(await scanDistroFolder({ base: s.base, timeoutMs: 500 }), null);
  } finally { await close(s); }
  assert.equal(await scanDistroFolder({ base: 'http://127.0.0.1:1', timeoutMs: 300 }), null);
});
