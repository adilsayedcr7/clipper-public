import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { distroGet, readSetupState } from '../src/distro.mjs';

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
const step = (res, id) => res.steps.find((s) => s.id === id);

test('setup checklist when Distro is down', async () => {
  const s = await stub({}); const base = s.base; await close(s);
  const res = await readSetupState({
    clipperCampaignOut: '/tmp/clipper-campaigns',
    phoneAccess: false,
    accessCodeSet: false,
    base,
    timeoutMs: 400,
  });
  assert.equal(res.distroRunning, false);
  assert.equal(res.accounts.connected, 0);
  assert.equal(res.accounts.ok, false);
  assert.equal(step(res, 'accounts').status, 'todo');

  assert.equal(res.outputFolder.matches, null);
  assert.equal(res.outputFolder.distroFolder, null);
  assert.equal(res.outputFolder.ok, false);
  assert.equal(res.outputFolder.next, 'Start Distro to verify its output folder matches Clipper.');
  assert.equal(step(res, 'outputFolder').status, 'warn');

  assert.equal(res.phoneAccess.on, false);
  assert.equal(step(res, 'phoneAccess').status, 'todo');

  assert.equal(res.tunnel.running, false);
  assert.equal(res.tunnel.publicUrl, null);
  assert.equal(res.tunnel.ok, false);
  assert.equal(step(res, 'tunnel').status, 'todo');
  assert.deepEqual(res.steps.map((x) => x.id), ['accounts', 'outputFolder', 'phoneAccess', 'tunnel']);
});

test('setup checklist all done when Distro online, matched folder, phone on, tunnel active, and never leaks secrets', async () => {
  const s = await stub({
    '/api/status': { body: { status: 'online', active_accounts: 2, token: 'SECRET_TOK' } },
    '/api/settings/folder': { body: { currentPath: '/tmp/clipper-campaigns/', token: 'SECRET_TOK' } },
    '/api/tunnel/status': { body: { ok: true, active: true, publicUrl: 'https://demo.serveo.net', remoteCode: 'SECRET_CODE', token: 'SECRET_TOK' } },
  });
  try {
    const res = await readSetupState({
      clipperCampaignOut: '/tmp/clipper-campaigns',
      phoneAccess: true,
      accessCodeSet: true,
      base: s.base,
      timeoutMs: 500,
    });
    assert.equal(res.distroRunning, true);
    assert.equal(res.accounts.connected, 2);
    assert.equal(res.accounts.ok, true);
    assert.equal(res.outputFolder.matches, true);
    assert.equal(res.outputFolder.ok, true);
    assert.equal(res.phoneAccess.on, true);
    assert.equal(res.phoneAccess.configured, true);
    assert.equal(res.phoneAccess.ok, true);
    assert.equal(res.tunnel.running, true);
    assert.equal(res.tunnel.publicUrl, 'https://demo.serveo.net/');
    assert.equal(res.tunnel.ok, true);
    assert.equal(res.steps.length, 4);
    assert.ok(res.steps.every((x) => x.status === 'done'));

    const serialized = JSON.stringify(res);
    assert.doesNotMatch(serialized, /SECRET_CODE|SECRET_TOK|remoteCode/);

    assert.deepEqual(s.seen.map((r) => r.url).sort(), ['/api/settings/folder', '/api/status', '/api/tunnel/status']);
    assert.ok(s.seen.every((r) => r.method === 'GET' && r.host === new URL(s.base).host && r.origin === undefined && r.cookie === undefined));
  } finally { await close(s); }
});

test('setup checklist warns on output folder mismatch with Clipper source-of-truth hint', async () => {
  const s = await stub({
    '/api/status': { body: { status: 'online', active_accounts: 1 } },
    '/api/settings/folder': { body: { currentPath: '/tmp/other-distro-dir' } },
    '/api/tunnel/status': { body: { ok: true, running: true, publicUrl: 'http://insecure.example' } },
  });
  try {
    const res = await readSetupState({
      clipperCampaignOut: '/tmp/clipper-campaigns',
      phoneAccess: true,
      base: s.base,
      timeoutMs: 500,
    });
    assert.equal(res.outputFolder.matches, false);
    assert.equal(res.outputFolder.ok, false);
    assert.equal(step(res, 'outputFolder').status, 'warn');
    assert.match(res.outputFolder.next, /source of truth/i);
    assert.match(step(res, 'outputFolder').next, /source of truth/i);
    assert.equal(res.tunnel.running, true);
    assert.equal(res.tunnel.publicUrl, null, 'non-https tunnel URL is dropped');
  } finally { await close(s); }
});

test('setup checklist rejects non-loopback base and keeps distroGet allowlist locked', async () => {
  for (const base of ['http://example.com:4848', 'https://127.0.0.1:4848', 'http://192.168.1.50:4848']) {
    const res = await readSetupState({ clipperCampaignOut: '/tmp/clipper-campaigns', phoneAccess: false, base, timeoutMs: 300 });
    assert.equal(res.distroRunning, false, base);
    assert.equal(res.accounts.connected, 0, base);
    assert.equal(res.outputFolder.matches, null, base);
    assert.equal(res.tunnel.running, false, base);
  }

  const s = await stub({
    '/api/settings': { body: { secret: 1 } },
    '/api/settings/folder': { body: { currentPath: '/tmp/x' } },
    '/api/tunnel/status': { body: { remoteCode: 'SECRET_CODE' } },
  });
  try {
    for (const p of ['/api/settings', '/api/settings/folder', '/api/tunnel/status']) {
      assert.equal(await distroGet(p, { base: s.base, timeoutMs: 300 }), null, p);
    }
    assert.equal(s.seen.length, 0);
  } finally { await close(s); }
});
