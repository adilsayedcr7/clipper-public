import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { cfg, saveSettings } from '../../src/config.mjs';

test('GET /api/network/status returns valid egress structure from running server', async () => {
  const res = await fetch('http://127.0.0.1:4848/api/network/status');
  assert.equal(res.status, 200);
  const data = await res.json();

  assert.equal(data.ok, true);
  assert.ok(data.ip && data.ip.length > 0);
  assert.ok(data.country);
  assert.ok(data.country_name);
  assert.ok(data.city);
  assert.equal(typeof data.proxy_configured, 'boolean');
});

test('POST /api/network/proxy validates proxy url protocol', async () => {
  const res = await fetch('http://127.0.0.1:4848/api/network/proxy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ proxyUrl: 'ftp://unsupported-protocol:21' })
  });

  assert.equal(res.status, 400);
  const data = await res.json();
  assert.ok(data.error.includes('Must start with http://, https://, or socks5://'));
});

test('POST /api/network/proxy fails on non-existent proxy host and preserves safety', async () => {
  const res = await fetch('http://127.0.0.1:4848/api/network/proxy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ proxyUrl: 'http://127.0.0.1:59998' })
  });

  assert.equal(res.status, 502);
  const data = await res.json();
  assert.ok(data.error.includes('Proxy connection test failed'));
});

test('POST /api/network/proxy clearing proxy returns direct status and sets proxy_configured to false', async () => {
  const res = await fetch('http://127.0.0.1:4848/api/network/proxy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ proxyUrl: '' })
  });

  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.proxy_configured, false);
  assert.ok(data.message.includes('Proxy disabled'));
});
