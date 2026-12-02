import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  newRemoteCode,
  formatRemoteCode,
  codeMatches,
  createSession,
  isValidSession,
  clearAllSessions,
  resetLockout,
  isLocked,
  recordWrongAttempt,
  isAllowedLocalHost,
  isPublicRemotePath,
  remoteAuthorized
} from '../../src/remote.mjs';
import { getRemoteCode, getTunnelStatus, stopTunnel } from '../../src/tunnel.mjs';

beforeEach(() => {
  resetLockout();
  clearAllSessions();
});

test('newRemoteCode returns 6 numeric digits and varies across calls', () => {
  const codes = Array.from({ length: 5 }, () => newRemoteCode());
  for (const c of codes) {
    assert.match(c, /^\d{6}$/);
  }
  assert.ok(new Set(codes).size > 1);
  assert.equal(formatRemoteCode('012345'), '012 345');
});

test('isAllowedLocalHost', () => {
  assert.equal(isAllowedLocalHost('127.0.0.1:4848', 4848), true);
  assert.equal(isAllowedLocalHost('localhost:4848', 4848), true);
  assert.equal(isAllowedLocalHost('LocalHost:4848', 4848), true);
  assert.equal(isAllowedLocalHost('evil.com', 4848), false);
  assert.equal(isAllowedLocalHost('evil.com:4848', 4848), false);
  assert.equal(isAllowedLocalHost('127.0.0.1:4849', 4848), false);
  assert.equal(isAllowedLocalHost(undefined, 4848), false);
});

test('isPublicRemotePath', () => {
  assert.equal(isPublicRemotePath('GET', '/api/media/stream'), true);
  assert.equal(isPublicRemotePath('HEAD', '/api/media/cover'), true);
  assert.equal(isPublicRemotePath('POST', '/api/media/stream'), false);
  assert.equal(isPublicRemotePath('GET', '/api/accounts'), false);
  assert.equal(isPublicRemotePath('GET', '/api/media/stream/../x'), false);
});

test('codeMatches handles exact, spaced, mismatched, and invalid inputs', () => {
  assert.equal(codeMatches('123456', '123456'), true);
  assert.equal(codeMatches('123 456', '123456'), true);
  assert.equal(codeMatches(' 12 34 56 ', '123456'), true);
  assert.equal(codeMatches('000000', '123456'), false);
  assert.equal(codeMatches('12345', '123456'), false);
  assert.equal(codeMatches('', '123456'), false);
  assert.equal(codeMatches('   ', '123456'), false);
  assert.equal(codeMatches(null, '123456'), false);
  assert.equal(codeMatches(123456, '123456'), false);
  assert.equal(codeMatches('123456', null), false);
});

test('remoteAuthorized uses distro_session cookie only and rejects raw codes/expired/cleared sessions', () => {
  const code = newRemoteCode();
  const id = createSession();
  assert.match(id, /^[0-9a-f]{64}$/);
  assert.notEqual(id, code);
  assert.equal(isValidSession(id), true);

  assert.equal(remoteAuthorized({ headers: { cookie: `a=1; distro_session=${id}; b=2` } }), true);
  assert.equal(remoteAuthorized({ headers: { cookie: `distro_remote=${code}` } }), false);
  assert.equal(remoteAuthorized({ headers: { cookie: `distro_session=${code}` } }), false);
  assert.equal(remoteAuthorized({ headers: { authorization: `Bearer ${id}` } }), false);
  assert.equal(remoteAuthorized({ headers: { authorization: `Bearer ${code}` } }), false);
  assert.equal(remoteAuthorized({ headers: { cookie: `distro_session=${'a'.repeat(64)}` } }), false);
  assert.equal(remoteAuthorized({ headers: {} }), false);

  const expiredId = createSession(-1);
  assert.equal(isValidSession(expiredId), false);
  assert.equal(remoteAuthorized({ headers: { cookie: `distro_session=${expiredId}` } }), false);

  clearAllSessions();
  assert.equal(isValidSession(id), false);
  assert.equal(remoteAuthorized({ headers: { cookie: `distro_session=${id}` } }), false);
});

test('lockout locks after 5 wrong attempts and resetLockout clears it', () => {
  assert.equal(isLocked(), false);
  for (let i = 1; i <= 4; i++) {
    const r = recordWrongAttempt();
    assert.equal(r.locked, false);
    assert.equal(r.remaining, 5 - i);
    assert.equal(isLocked(), false);
  }
  const fifth = recordWrongAttempt();
  assert.equal(fifth.locked, true);
  assert.equal(fifth.remaining, 0);
  assert.equal(isLocked(), true);

  resetLockout();
  assert.equal(isLocked(), false);
  assert.equal(recordWrongAttempt().remaining, 4);
});

test('tunnel code is null when no tunnel, not in status, and stopTunnel clears sessions & lockout', () => {
  const id = createSession();
  for (let i = 0; i < 5; i++) recordWrongAttempt();
  assert.equal(isLocked(), true);
  assert.equal(isValidSession(id), true);

  stopTunnel();
  assert.equal(getRemoteCode(), null);
  assert.equal('remoteCode' in getTunnelStatus(), false);
  assert.equal(isLocked(), false);
  assert.equal(isValidSession(id), false);
  // Spawn-time generation and close-time clearing need a real ssh process: not tested here.
});
