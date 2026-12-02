import crypto from 'node:crypto';

export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_WRONG_ATTEMPTS = 5;
const MAX_SESSIONS = 200;

let wrongCount = 0;
let locked = false;
const sessions = new Map();

export function newRemoteCode() {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
}

export function formatRemoteCode(code) {
  if (typeof code !== 'string') return '';
  const digits = code.replace(/\s+/g, '');
  return digits.length === 6 ? `${digits.slice(0, 3)} ${digits.slice(3)}` : digits;
}

export function resetLockout() {
  wrongCount = 0;
  locked = false;
}

export function isLocked() {
  return locked;
}

export function recordWrongAttempt() {
  wrongCount += 1;
  if (wrongCount >= MAX_WRONG_ATTEMPTS && !locked) {
    locked = true;
    console.warn('[Remote] locked after 5 wrong codes');
  }
  return {
    locked,
    remaining: Math.max(0, MAX_WRONG_ATTEMPTS - wrongCount)
  };
}

export function createSession(ttlMs = SESSION_TTL_MS) {
  const now = Date.now();
  if (sessions.size > 50) {
    for (const [k, exp] of sessions) {
      if (now >= exp) sessions.delete(k);
    }
  }
  while (sessions.size >= MAX_SESSIONS) {
    const oldest = sessions.keys().next().value;
    sessions.delete(oldest);
  }
  const id = crypto.randomBytes(32).toString('hex');
  const ttl = typeof ttlMs === 'number' && Number.isFinite(ttlMs) ? ttlMs : SESSION_TTL_MS;
  sessions.set(id, now + ttl);
  return id;
}

export function isValidSession(id) {
  if (typeof id !== 'string' || !/^[0-9a-f]{64}$/.test(id)) return false;
  const exp = sessions.get(id);
  if (exp === undefined) return false;
  if (Date.now() >= exp) {
    sessions.delete(id);
    return false;
  }
  return true;
}

export function clearAllSessions() {
  sessions.clear();
}

export function codeMatches(submitted, real) {
  if (typeof submitted !== 'string' || typeof real !== 'string') return false;
  const clean = submitted.replace(/\s+/g, '');
  if (!clean || !real) return false;
  const a = Buffer.from(clean);
  const b = Buffer.from(real);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function isAllowedLocalHost(hostHeader, port) {
  if (typeof hostHeader !== 'string') return false;
  const h = hostHeader.toLowerCase();
  return h === `127.0.0.1:${port}` || h === `localhost:${port}`;
}

export function isPublicRemotePath(method, pathname) {
  return (method === 'GET' || method === 'HEAD') &&
    (pathname === '/api/media/stream' || pathname === '/api/media/cover');
}

export function remoteAuthorized(req) {
  const headers = (req && req.headers) || {};
  if (typeof headers.cookie !== 'string') return false;
  for (const part of headers.cookie.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    if (part.slice(0, i).trim() !== 'distro_session') continue;
    if (isValidSession(part.slice(i + 1).trim())) return true;
  }
  return false;
}
