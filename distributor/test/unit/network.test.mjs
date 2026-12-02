import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import {
  isValidProxyUrl,
  countryCodeToFlag,
  formatEgressBadge,
  queryEgressStatus,
  requestViaHttpProxy
} from '../../src/network.mjs';
import { applyProxy, cfg, saveSettings } from '../../src/config.mjs';

test('isValidProxyUrl validates supported proxy protocols and formats', () => {
  // Valid URLs
  assert.equal(isValidProxyUrl('http://127.0.0.1:8080'), true);
  assert.equal(isValidProxyUrl('https://proxy.example.com:443'), true);
  assert.equal(isValidProxyUrl('socks5://user:pass@198.51.100.1:1080'), true);
  assert.equal(isValidProxyUrl('http://user:password123@us-proxy.service.net:3128'), true);

  // Invalid URLs
  assert.equal(isValidProxyUrl(''), false);
  assert.equal(isValidProxyUrl(null), false);
  assert.equal(isValidProxyUrl(undefined), false);
  assert.equal(isValidProxyUrl('ftp://127.0.0.1:21'), false);
  assert.equal(isValidProxyUrl('file:///etc/passwd'), false);
  assert.equal(isValidProxyUrl('not-a-url'), false);
  assert.equal(isValidProxyUrl('http://'), false);
});

test('countryCodeToFlag converts 2-letter ISO codes to flag emojis', () => {
  assert.equal(countryCodeToFlag('US'), '🇺🇸');
  assert.equal(countryCodeToFlag('us'), '🇺🇸');
  assert.equal(countryCodeToFlag('GB'), '🇬🇧');
  assert.equal(countryCodeToFlag('CA'), '🇨🇦');
  assert.equal(countryCodeToFlag('IN'), '🇮🇳');

  // Fallbacks
  assert.equal(countryCodeToFlag(''), '🌐');
  assert.equal(countryCodeToFlag(null), '🌐');
  assert.equal(countryCodeToFlag('USA'), '🌐');
  assert.equal(countryCodeToFlag('12'), '🌐');
});

test('formatEgressBadge correctly determines badges and locations', () => {
  // US with proxy configured
  const usProxy = formatEgressBadge({
    ip: '198.51.100.25',
    country: 'US',
    country_name: 'United States',
    city: 'New York',
    proxy_configured: true
  });
  assert.equal(usProxy.badgeText, 'US Proxy Active');
  assert.equal(usProxy.badgeClass, 'badge-proxy');
  assert.equal(usProxy.flag, '🇺🇸');
  assert.equal(usProxy.location, 'New York, United States');
  assert.equal(usProxy.isUS, true);

  // Non-US with proxy configured
  const gbProxy = formatEgressBadge({
    ip: '198.51.100.26',
    country: 'GB',
    country_name: 'United Kingdom',
    city: 'London',
    proxy_configured: true
  });
  assert.equal(gbProxy.badgeText, 'Proxy Active');
  assert.equal(gbProxy.badgeClass, 'badge-proxy');
  assert.equal(gbProxy.flag, '🇬🇧');
  assert.equal(gbProxy.isUS, false);

  // Direct US connection
  const usDirect = formatEgressBadge({
    ip: '198.51.100.27',
    country: 'US',
    country_name: 'United States',
    city: 'Miami',
    proxy_configured: false
  });
  assert.equal(usDirect.badgeText, 'Direct (US)');
  assert.equal(usDirect.badgeClass, 'badge-proxy');
  assert.equal(usDirect.isUS, true);

  // Direct non-US connection
  const direct = formatEgressBadge({
    ip: '203.0.113.1',
    country: 'IN',
    country_name: 'India',
    city: 'Mumbai',
    proxy_configured: false
  });
  assert.equal(direct.badgeText, 'Direct');
  assert.equal(direct.badgeClass, 'badge-direct');
  assert.equal(direct.isUS, false);

  // Offline / Unavailable
  const offline = formatEgressBadge({ ip: 'Unavailable' });
  assert.equal(offline.badgeText, 'Offline');
  assert.equal(offline.flag, '🌐');
});

test('applyProxy sets and clears environment variables', () => {
  const origHttps = process.env.HTTPS_PROXY;
  const origHttp = process.env.HTTP_PROXY;

  try {
    applyProxy('http://proxy.test:8080');
    assert.equal(process.env.HTTPS_PROXY, 'http://proxy.test:8080');
    assert.equal(process.env.HTTP_PROXY, 'http://proxy.test:8080');
    assert.equal(process.env.https_proxy, 'http://proxy.test:8080');
    assert.equal(process.env.http_proxy, 'http://proxy.test:8080');

    applyProxy('');
    assert.equal(process.env.HTTPS_PROXY, undefined);
    assert.equal(process.env.HTTP_PROXY, undefined);
    assert.equal(process.env.https_proxy, undefined);
    assert.equal(process.env.http_proxy, undefined);
  } finally {
    if (origHttps) process.env.HTTPS_PROXY = origHttps;
    else delete process.env.HTTPS_PROXY;
    if (origHttp) process.env.HTTP_PROXY = origHttp;
    else delete process.env.HTTP_PROXY;
  }
});

test('saveSettings updates proxyUrl and syncs process.env', () => {
  const origProxy = cfg.proxyUrl;
  try {
    saveSettings({ proxyUrl: 'http://unit-test-proxy:8888' });
    assert.equal(cfg.proxyUrl, 'http://unit-test-proxy:8888');
    assert.equal(process.env.HTTPS_PROXY, 'http://unit-test-proxy:8888');

    saveSettings({ proxyUrl: '' });
    assert.equal(cfg.proxyUrl, '');
    assert.equal(process.env.HTTPS_PROXY, undefined);
  } finally {
    saveSettings({ proxyUrl: origProxy || '' });
  }
});

test('queryEgressStatus handles primary success and fallbacks with mock fetch', async () => {
  // 1. Primary ipapi.co succeeds
  const mockFetchSuccess = async (url) => {
    if (url.includes('ipapi.co')) {
      return {
        ok: true,
        json: async () => ({
          ip: '198.51.100.10',
          country_code: 'US',
          country_name: 'United States',
          city: 'Chicago'
        })
      };
    }
    throw new Error('Not reached');
  };

  const res1 = await queryEgressStatus({
    fetchFn: mockFetchSuccess,
    proxyConfigured: true
  });
  assert.equal(res1.ok, true);
  assert.equal(res1.ip, '198.51.100.10');
  assert.equal(res1.country, 'US');
  assert.equal(res1.city, 'Chicago');
  assert.equal(res1.proxy_configured, true);

  // 2. ipapi.co rate-limited -> fall back to ipwho.is
  const mockFetchFallback = async (url) => {
    if (url.includes('ipapi.co')) {
      return {
        ok: true,
        json: async () => ({ error: true, reason: 'RateLimited' })
      };
    }
    if (url.includes('ipwho.is')) {
      return {
        ok: true,
        json: async () => ({
          ip: '198.51.100.20',
          country_code: 'US',
          country: 'United States',
          city: 'Dallas',
          success: true
        })
      };
    }
    throw new Error('Not reached');
  };

  const res2 = await queryEgressStatus({
    fetchFn: mockFetchFallback,
    proxyConfigured: false
  });
  assert.equal(res2.ok, true);
  assert.equal(res2.ip, '198.51.100.20');
  assert.equal(res2.country, 'US');
  assert.equal(res2.city, 'Dallas');

  // 3. ipapi.co & ipwho.is fail -> fall back to ipify.org
  const mockFetchIpify = async (url) => {
    if (url.includes('ipapi.co') || url.includes('ipwho.is')) {
      return { ok: false };
    }
    if (url.includes('ipify.org')) {
      return {
        ok: true,
        json: async () => ({ ip: '198.51.100.30' })
      };
    }
    throw new Error('Unknown url');
  };

  const res3 = await queryEgressStatus({
    fetchFn: mockFetchIpify,
    proxyConfigured: false
  });
  assert.equal(res3.ok, true);
  assert.equal(res3.ip, '198.51.100.30');
  assert.equal(res3.country, 'Unknown');
});

test('requestViaHttpProxy connects and tunnels through local mock HTTP proxy', async () => {
  // Spin up a mock HTTP forward proxy
  const proxyServer = http.createServer((req, clientRes) => {
    try {
      const targetUrl = new URL(req.url);
      const proxyReq = http.request(targetUrl, (targetRes) => {
        clientRes.writeHead(targetRes.statusCode, targetRes.headers);
        targetRes.pipe(clientRes);
      });
      proxyReq.on('error', () => clientRes.end());
      req.pipe(proxyReq);
    } catch {
      clientRes.writeHead(400).end();
    }
  });

  // Spin up a mock target HTTP server
  const targetServer = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ip: '198.51.100.99', country: 'US' }));
  });

  await new Promise(r => proxyServer.listen(0, '127.0.0.1', r));
  await new Promise(r => targetServer.listen(0, '127.0.0.1', r));

  const proxyPort = proxyServer.address().port;
  const targetPort = targetServer.address().port;
  const proxyUrl = `http://127.0.0.1:${proxyPort}`;
  const targetUrl = `http://127.0.0.1:${targetPort}/test`;

  try {
    const res = await requestViaHttpProxy(targetUrl, proxyUrl, { timeoutMs: 3000 });
    assert.equal(res.statusCode, 200);
    const parsed = JSON.parse(res.data);
    assert.equal(parsed.ip, '198.51.100.99');
  } finally {
    proxyServer.close();
    targetServer.close();
  }
});
