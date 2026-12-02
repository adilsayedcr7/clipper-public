import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CONFIG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src/config.mjs');

function loadConfigWith(file) {
  return spawnSync(process.execPath, ['-e', `import(${JSON.stringify(CONFIG)}).then(m => console.log(m.cfg.clipperOutDir))`], {
    env: { ...process.env, NODE_TEST_CONTEXT: '', DISTRO_SETTINGS_FILE: file },
    encoding: 'utf8'
  });
}

test('an unreadable settings file is never overwritten with defaults', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'distro-cfg-'));
  const file = path.join(dir, 'settings.json');
  const corrupt = '{"masterKey": "keep-me", "clipperOutDir": ';
  fs.writeFileSync(file, corrupt);
  try {
    const r = loadConfigWith(file);
    assert.notEqual(r.status, 0, 'loading must fail loudly');
    assert.match(r.stderr, /Not overwriting it/);
    assert.equal(fs.readFileSync(file, 'utf8'), corrupt, 'the file must be left exactly as it was');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a valid settings file loads and keeps its values', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'distro-cfg-'));
  const file = path.join(dir, 'settings.json');
  fs.writeFileSync(file, JSON.stringify({ masterKey: 'k', clipperOutDir: '/tmp/x-campaigns' }));
  try {
    const r = loadConfigWith(file);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), '/tmp/x-campaigns');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('under the test runner the real settings.json is not used', async () => {
  const { SETTINGS_FILE, DISTRO_ROOT } = await import('../../src/config.mjs');
  assert.notEqual(SETTINGS_FILE, path.join(DISTRO_ROOT, 'settings.json'));
});
