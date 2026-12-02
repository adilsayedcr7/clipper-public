import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';

/**
 * Validates whether a proxy URL has an accepted protocol and valid host syntax.
 * Accepted protocols: http://, https://, socks5://
 */
export function isValidProxyUrl(url) {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!/^(https?|socks5):\/\//i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return Boolean(parsed.hostname && parsed.protocol);
  } catch {
    return false;
  }
}

/**
 * Converts a 2-letter country code (e.g. 'US', 'GB') to an emoji flag (🇺🇸, 🇬🇧).
 */
export function countryCodeToFlag(code) {
  if (!code || typeof code !== 'string') return '🌐';
  const clean = code.trim().toUpperCase();
  if (clean.length !== 2) return '🌐';
  const first = 0x1F1E6 + (clean.charCodeAt(0) - 65);
  const second = 0x1F1E6 + (clean.charCodeAt(1) - 65);
  if (first < 0x1F1E6 || first > 0x1F1FF || second < 0x1F1E6 || second > 0x1F1FF) return '🌐';
  return String.fromCodePoint(first, second);
}

/**
 * Formats egress status into UI presentation details.
 */
export function formatEgressBadge(status) {
  if (!status || !status.ip || status.ip === 'Unavailable') {
    return {
      ip: 'Unavailable',
      flag: '🌐',
      location: 'Unknown',
      country: 'Unknown',
      badgeText: 'Offline',
      badgeClass: 'badge-direct',
      isUS: false,
      proxyConfigured: Boolean(status?.proxy_configured)
    };
  }

  const isUS = (status.country || '').toUpperCase() === 'US';
  const flag = countryCodeToFlag(status.country);
  const location = status.city && status.city !== 'Unknown'
    ? `${status.city}, ${status.country_name || status.country}`
    : (status.country_name || status.country || 'Unknown');

  let badgeText = 'Direct';
  let badgeClass = 'badge-direct';

  if (status.proxy_configured) {
    if (isUS) {
      badgeText = 'US Proxy Active';
      badgeClass = 'badge-proxy';
    } else {
      badgeText = 'Proxy Active';
      badgeClass = 'badge-proxy';
    }
  } else if (isUS) {
    badgeText = 'Direct (US)';
    badgeClass = 'badge-proxy';
  }

  return {
    ip: status.ip,
    flag,
    location,
    country: status.country,
    country_name: status.country_name,
    city: status.city,
    badgeText,
    badgeClass,
    isUS,
    proxyConfigured: Boolean(status.proxy_configured)
  };
}

/**
 * Perform an HTTP/HTTPS GET request tunneled through an HTTP CONNECT proxy using Node built-ins.
 */
export function requestViaHttpProxy(targetUrl, proxyUrl, { timeoutMs = 8000 } = {}) {
  return new Promise((resolve, reject) => {
    const target = new URL(targetUrl);
    const proxy = new URL(proxyUrl);
    const isHttpsTarget = target.protocol === 'https:';
    const targetPort = target.port || (isHttpsTarget ? 443 : 80);

    const timer = setTimeout(() => {
      reject(new Error(`Proxy request timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    function cleanup() {
      clearTimeout(timer);
    }

    const proxyHeaders = {};
    if (proxy.username) {
      const creds = `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password || '')}`;
      proxyHeaders['Proxy-Authorization'] = 'Basic ' + Buffer.from(creds).toString('base64');
    }

    if (isHttpsTarget) {
      const connectReq = http.request({
        host: proxy.hostname,
        port: proxy.port || 80,
        method: 'CONNECT',
        path: `${target.hostname}:${targetPort}`,
        headers: {
          Host: `${target.hostname}:${targetPort}`,
          ...proxyHeaders
        }
      });

      connectReq.on('connect', (res, socket, head) => {
        if (res.statusCode !== 200) {
          cleanup();
          socket.destroy();
          return reject(new Error(`Proxy CONNECT rejected: ${res.statusCode} ${res.statusMessage || ''}`));
        }

        const tlsSocket = tls.connect({
          socket,
          servername: target.hostname
        }, () => {
          const req = https.request(target, {
            createConnection: () => tlsSocket,
            headers: {
              'User-Agent': 'Clipper-Distro/1.0',
              'Accept': 'application/json'
            }
          }, (res) => {
            let data = '';
            res.on('data', chunk => { data += chunk; });
            res.on('end', () => {
              cleanup();
              resolve({ statusCode: res.statusCode, data });
            });
          });

          req.on('error', (err) => {
            cleanup();
            reject(err);
          });
          req.end();
        });

        tlsSocket.on('error', (err) => {
          cleanup();
          reject(err);
        });
      });

      connectReq.on('error', (err) => {
        cleanup();
        reject(err);
      });

      connectReq.end();
    } else {
      const req = http.request({
        host: proxy.hostname,
        port: proxy.port || 80,
        path: target.href,
        headers: {
          Host: target.host,
          'User-Agent': 'Clipper-Distro/1.0',
          'Accept': 'application/json',
          ...proxyHeaders
        }
      }, (res) => {
        let data = '';
        res.on('data', chunk => { data += chunk; });
        res.on('end', () => {
          cleanup();
          resolve({ statusCode: res.statusCode, data });
        });
      });

      req.on('error', (err) => {
        cleanup();
        reject(err);
      });

      req.end();
    }
  });
}

/**
 * Queries current network egress IP, country, and city.
 * Attempts ipapi.co -> ipwho.is -> api.ipify.org with fallbacks.
 */
export async function queryEgressStatus({
  timeoutMs = 5000,
  proxyUrl = null,
  proxyConfigured = false,
  fetchFn = fetch
} = {}) {
  const endpoints = [
    {
      url: 'https://ipapi.co/json',
      parse: (data) => {
        if (!data || data.error || !data.ip) return null;
        return {
          ip: data.ip,
          country: data.country_code || data.country || 'Unknown',
          country_name: data.country_name || 'Unknown',
          city: data.city || 'Unknown'
        };
      }
    },
    {
      url: 'https://ipwho.is/',
      parse: (data) => {
        if (!data || data.success === false || !data.ip) return null;
        return {
          ip: data.ip,
          country: data.country_code || 'Unknown',
          country_name: data.country || 'Unknown',
          city: data.city || 'Unknown'
        };
      }
    },
    {
      url: 'https://api.ipify.org?format=json',
      parse: (data) => {
        if (!data || !data.ip) return null;
        return {
          ip: data.ip,
          country: 'Unknown',
          country_name: 'Unknown',
          city: 'Unknown'
        };
      }
    }
  ];

  let lastError = null;

  for (const ep of endpoints) {
    try {
      let rawJson = null;

      if (proxyUrl && /^https?:\/\//i.test(proxyUrl)) {
        const res = await requestViaHttpProxy(ep.url, proxyUrl, { timeoutMs });
        if (res.statusCode >= 200 && res.statusCode < 300) {
          rawJson = JSON.parse(res.data);
        }
      } else {
        const res = await fetchFn(ep.url, {
          signal: AbortSignal.timeout(timeoutMs),
          headers: { 'User-Agent': 'Clipper-Distro/1.0', 'Accept': 'application/json' }
        });
        if (res.ok) {
          rawJson = await res.json();
        }
      }

      if (rawJson) {
        const parsed = ep.parse(rawJson);
        if (parsed) {
          return {
            ok: true,
            ip: parsed.ip,
            country: parsed.country,
            country_name: parsed.country_name,
            city: parsed.city,
            proxy_configured: Boolean(proxyConfigured)
          };
        }
      }
    } catch (err) {
      lastError = err;
    }
  }

  throw new Error(lastError ? `Network lookup failed: ${lastError.message}` : 'Network lookup failed across all providers');
}
