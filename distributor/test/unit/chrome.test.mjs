import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  getChromeExecutablePath,
  getProfileDir,
  isChromeRunning,
  launchChrome,
  closeChrome,
  connectPage,
  cleanProfileLocks
} from '../../src/browser/chrome.mjs';

test('cleanProfileLocks removes stale SingletonLock files from dead processes', async () => {
  const tempDir = path.join('/tmp', 'clipper_test_locks_' + Date.now());
  fs.mkdirSync(tempDir, { recursive: true });
  try {
    const lockPath = path.join(tempDir, 'SingletonLock');
    try {
      fs.symlinkSync('fakehost-9999999', lockPath);
      fs.writeFileSync(path.join(tempDir, 'SingletonCookie'), 'cookie');
      fs.writeFileSync(path.join(tempDir, 'SingletonSocket'), 'socket');
    } catch {}

    await cleanProfileLocks(tempDir, 9999);
    assert.equal(fs.existsSync(lockPath), false);
    assert.equal(fs.existsSync(path.join(tempDir, 'SingletonCookie')), false);
    assert.equal(fs.existsSync(path.join(tempDir, 'SingletonSocket')), false);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('getChromeExecutablePath finds a valid Chrome or Chromium executable', () => {
  const p = getChromeExecutablePath();
  assert.ok(typeof p === 'string' && p.length > 0);
  assert.ok(fs.existsSync(p));
});

test('getProfileDir returns a directory inside distributor/data', () => {
  const dir = getProfileDir();
  assert.ok(fs.existsSync(dir));
  assert.ok(dir.includes('browser_profile'));
});

test('launchChrome and CdpPage evaluate JavaScript via native CDP WebSocket', async () => {
  const testPort = 9876;
  const tempProfile = path.join('/tmp', 'clipper_test_cdp_profile_' + Date.now());

  try {
    const launch = await launchChrome({
      port: testPort,
      headless: true,
      userDataDir: tempProfile,
      url: 'about:blank'
    });

    assert.ok(launch.ok);
    const running = await isChromeRunning(testPort);
    assert.equal(running, true);

    const page = await connectPage({ port: testPort });
    const result = await page.evaluate('2 + 2');
    assert.equal(result, 4);

    const userAgent = await page.evaluate('navigator.userAgent');
    assert.ok(typeof userAgent === 'string' && userAgent.length > 0);

    await page.close();
    await closeChrome(testPort);
  } finally {
    try {
      fs.rmSync(tempProfile, { recursive: true, force: true });
    } catch {}
  }
});
