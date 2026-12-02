import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DISTRO_ROOT = path.resolve(__dirname, '..');
export const CLIPPER_ROOT = path.resolve(DISTRO_ROOT, '..');
export const CLIPPER_OUT = path.resolve(CLIPPER_ROOT, 'out');
export const DATA_DIR = path.resolve(DISTRO_ROOT, 'data');
export const LOGS_DIR = path.resolve(DISTRO_ROOT, 'logs');
export const THUMBS_DIR = path.resolve(DATA_DIR, 'thumbs');
// Tests run in parallel processes: under `node --test` each process gets its own temp settings file,
// so a test can never read a half-written or rewrite the real settings.json (and its masterKey).
export const SETTINGS_FILE = process.env.DISTRO_SETTINGS_FILE
  || (process.env.NODE_TEST_CONTEXT
    ? path.join(os.tmpdir(), `distro-test-settings-${process.pid}.json`)
    : path.resolve(DISTRO_ROOT, 'settings.json'));

// Write to a temp file in the same folder, then rename: readers never see a partial file.
function writeSettingsFile(data) {
  const tmp = `${SETTINGS_FILE}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, SETTINGS_FILE);
}
export const DB_PATH = path.resolve(DATA_DIR, 'distro.db');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(LOGS_DIR, { recursive: true });
fs.mkdirSync(THUMBS_DIR, { recursive: true });

function loadSettings() {
  const defaults = {
    port: 4848,
    host: '127.0.0.1',
    masterKey: crypto.randomBytes(32).toString('hex'),
    autoIngest: true,
    autoDeleteAfterHours: 24,
    minIntervalMinutes: 45,
    maxIntervalMinutes: 75,
    maxDailyPostsPerAccount: 4,
    bountyAutoSubmit: true,
    analyticsPollIntervalHours: 1,
    postingWindowStart: 10,
    postingWindowEnd: 22,
    targetTimezone: 'America/New_York',
    publicBaseUrl: '',
    clipperOutDir: CLIPPER_OUT,
    automationEnabled: false,
    proxyUrl: '',
    youtubeBrowserFallback: false,
    youtubeBrowserHeadless: false,
  };

  if (fs.existsSync(SETTINGS_FILE)) {
    try {
      const raw = fs.readFileSync(SETTINGS_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      return Object.assign(defaults, parsed);
    } catch (err) {
      // Never overwrite an unreadable settings file: defaults would replace masterKey and every
      // stored credential would stop decrypting. Stop loudly instead; the owner fixes the file.
      throw new Error(`Cannot read ${SETTINGS_FILE} (${err.message}). Not overwriting it: fix or restore the file, then restart.`);
    }
  }

  try {
    writeSettingsFile(defaults);
  } catch (err) {
    console.error(`Could not write default settings: ${err.message}`);
  }
  return defaults;
}

export function applyProxy(proxyUrl) {
  if (proxyUrl) {
    process.env.HTTPS_PROXY = proxyUrl;
    process.env.HTTP_PROXY = proxyUrl;
    process.env.https_proxy = proxyUrl;
    process.env.http_proxy = proxyUrl;
  } else {
    delete process.env.HTTPS_PROXY;
    delete process.env.HTTP_PROXY;
    delete process.env.https_proxy;
    delete process.env.http_proxy;
  }
}

export const cfg = loadSettings();
if (cfg.proxyUrl) {
  applyProxy(cfg.proxyUrl);
}

export const REMOTE_PORT = Number(cfg.remotePort) || 4849;

export function getClipperOutDir() {
  return cfg.clipperOutDir ? path.resolve(cfg.clipperOutDir) : CLIPPER_OUT;
}

export function saveSettings(updates = {}) {
  Object.assign(cfg, updates);
  if (updates.proxyUrl !== undefined) {
    applyProxy(cfg.proxyUrl);
  }
  writeSettingsFile(cfg);
  return cfg;
}
