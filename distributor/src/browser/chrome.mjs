import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const DEFAULT_PORT = 9222;

/**
 * Resolves the path to the Chrome/Chromium executable on the current system.
 */
export function getChromeExecutablePath() {
  if (process.env.CHROME_BIN && fs.existsSync(process.env.CHROME_BIN)) {
    return process.env.CHROME_BIN;
  }

  if (process.platform === 'darwin') {
    const macPaths = [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      `${process.env.HOME}/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`,
      '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
      '/Applications/Chromium.app/Contents/MacOS/Chromium'
    ];
    for (const p of macPaths) {
      if (fs.existsSync(p)) return p;
    }
  } else if (process.platform === 'win32') {
    const winPaths = [
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      `${process.env.LOCALAPPDATA}\\Google\\Chrome\\Application\\chrome.exe`
    ];
    for (const p of winPaths) {
      if (fs.existsSync(p)) return p;
    }
  } else {
    const linuxPaths = [
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser'
    ];
    for (const p of linuxPaths) {
      if (fs.existsSync(p)) return p;
    }
  }

  throw new Error('Google Chrome or Chromium executable not found on this system');
}

/**
 * Returns the default persistent browser profile directory.
 */
export function getProfileDir() {
  const distroRoot = path.resolve(import.meta.dirname, '../../');
  const profileDir = path.join(distroRoot, 'data', 'browser_profile');
  if (!fs.existsSync(profileDir)) {
    fs.mkdirSync(profileDir, { recursive: true });
  }
  return profileDir;
}

const activeProcesses = new Map();
const currentSessionModes = new Map(); // port -> 'headless' | 'headed'

/**
 * Checks if Chrome is currently running and accepting CDP connections on the given port.
 */
export async function isChromeRunning(port = DEFAULT_PORT) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return false;
    const data = await res.json();
    return !!data.Browser;
  } catch {
    return false;
  }
}

/**
 * Safely cleans stale Chromium locks (SingletonLock, SingletonCookie, SingletonSocket)
 * and terminates zombie/orphaned processes holding the profile lock when CDP is not responding.
 */
export async function cleanProfileLocks(userDataDir, port = DEFAULT_PORT) {
  try {
    const lockPath = path.join(userDataDir, 'SingletonLock');
    let hasLock = false;
    try {
      hasLock = fs.existsSync(lockPath) || fs.lstatSync(lockPath).isSymbolicLink();
    } catch {
      hasLock = false;
    }

    if (!hasLock) return;

    let pid = null;
    try {
      const linkTarget = fs.readlinkSync(lockPath);
      const parts = linkTarget.split('-');
      const parsedPid = parseInt(parts[parts.length - 1], 10);
      if (!isNaN(parsedPid) && parsedPid > 0) {
        pid = parsedPid;
      }
    } catch {}

    if (pid) {
      let isAlive = false;
      try {
        process.kill(pid, 0);
        isAlive = true;
      } catch (err) {
        if (err.code !== 'ESRCH') isAlive = true;
      }

      if (isAlive) {
        const cdpRunning = await isChromeRunning(port);
        if (!cdpRunning) {
          try { process.kill(pid, 'SIGTERM'); } catch {}
          await new Promise(r => setTimeout(r, 200));
          try {
            process.kill(pid, 0);
            process.kill(pid, 'SIGKILL');
          } catch {}
          await new Promise(r => setTimeout(r, 100));
        }
      }
    }

    // Safely remove singleton artifacts
    try { fs.unlinkSync(lockPath); } catch {}
    try { fs.unlinkSync(path.join(userDataDir, 'SingletonCookie')); } catch {}
    try { fs.unlinkSync(path.join(userDataDir, 'SingletonSocket')); } catch {}
  } catch {}
}

/**
 * Closes Chrome on the given port if it was spawned by this process.
 */
export async function closeChrome(port = DEFAULT_PORT) {
  // First attempt graceful CDP browser close
  try {
    const verRes = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1000) });
    if (verRes.ok) {
      const ver = await verRes.json();
      if (ver.webSocketDebuggerUrl) {
        const page = new CdpPage(ver.webSocketDebuggerUrl);
        await page.connect();
        await page.send('Browser.close').catch(() => {});
        page.close();
      }
    }
  } catch {}

  const proc = activeProcesses.get(port);
  if (proc) {
    try {
      proc.kill('SIGTERM');
    } catch {}
    activeProcesses.delete(port);
  }

  currentSessionModes.delete(port);
  await new Promise(r => setTimeout(r, 300));
}

/**
 * Launches Chrome with remote debugging enabled.
 * @param {Object} options
 * @param {number} [options.port=9222] CDP debugging port
 * @param {boolean} [options.headless=false] Run headlessly (for automated queue publishing)
 * @param {string} [options.url] Initial URL to open (e.g. https://www.instagram.com/)
 * @param {string} [options.userDataDir] Custom user profile directory
 */
// True when the Chrome on this port has no window (its user agent says HeadlessChrome).
async function isHeadless(port) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(2000) });
    return /HeadlessChrome/.test((await r.json())['User-Agent'] || '');
  } catch { return false; }
}

export async function launchChrome(options = {}) {
  const port = options.port || DEFAULT_PORT;
  const headless = !!options.headless;
  const userDataDir = options.userDataDir || getProfileDir();
  const url = options.url || 'https://www.instagram.com/';

  const running = await isChromeRunning(port);
  if (running) {
    // Ask Chrome itself when this process did not start it (a test run or an earlier Distro left it running headless).
    const currentMode = currentSessionModes.get(port) ?? (await isHeadless(port) ? 'headless' : 'headed');
    // If the user requested a visible browser window, but Chrome was running headlessly, switch to headed
    if (!headless && currentMode === 'headless') {
      await closeChrome(port);
    } else {
      return { ok: true, port, reused: true };
    }
  }

  // Clear any dangling locks or orphaned processes on the target profile
  await cleanProfileLocks(userDataDir, port);

  const chromePath = getChromeExecutablePath();
  const args = [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${userDataDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-blink-features=AutomationControlled',
    '--window-size=1280,960'
  ];

  if (headless) {
    args.push('--headless=new', '--disable-gpu');
  }

  if (url) {
    args.push('--', url);
  }

  let errorOutput = '';
  const proc = spawn(chromePath, args, {
    detached: !headless,
    stdio: ['ignore', 'pipe', 'pipe']
  });

  proc.stderr?.on('data', (d) => {
    errorOutput += d.toString();
    if (errorOutput.length > 2000) errorOutput = errorOutput.slice(-2000);
  });

  activeProcesses.set(port, proc);
  currentSessionModes.set(port, headless ? 'headless' : 'headed');

  proc.on('exit', () => {
    activeProcesses.delete(port);
    currentSessionModes.delete(port);
  });

  if (!headless) {
    proc.unref();
  }

  // Poll until CDP is available (up to 15s)
  const startTime = Date.now();
  while (Date.now() - startTime < 15000) {
    if (proc.exitCode !== null) {
      throw new Error(`Chrome exited immediately with code ${proc.exitCode}: ${errorOutput.trim() || 'unknown error'}`);
    }
    await new Promise(r => setTimeout(r, 400));
    if (await isChromeRunning(port)) {
      return { ok: true, port, pid: proc.pid, reused: false };
    }
  }

  throw new Error(`Timed out waiting for Chrome to start on port ${port}.${errorOutput ? ' Chrome stderr: ' + errorOutput.trim() : ''}`);
}

/**
 * Lightweight CDP Page session controller using native WebSocket.
 */
export class CdpPage {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
    this.eventListeners = new Map();
  }

  async connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.wsUrl);
      this.ws.onopen = () => resolve();
      this.ws.onerror = (err) => reject(new Error(`WebSocket error connecting to CDP: ${err.message || err}`));
      this.ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.id && this.pending.has(msg.id)) {
            const { resolve, reject } = this.pending.get(msg.id);
            this.pending.delete(msg.id);
            if (msg.error) {
              reject(new Error(`CDP Error ${msg.error.code}: ${msg.error.message}`));
            } else {
              resolve(msg.result);
            }
          } else if (msg.method) {
            const listeners = this.eventListeners.get(msg.method) || [];
            for (const fn of listeners) fn(msg.params);
          }
        } catch {}
      };
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  on(eventName, listener) {
    if (!this.eventListeners.has(eventName)) {
      this.eventListeners.set(eventName, []);
    }
    this.eventListeners.get(eventName).push(listener);
  }

  async navigate(url, timeoutMs = 30000) {
    await this.send('Page.enable');
    const loadPromise = new Promise((resolve) => {
      const onLoad = () => {
        resolve();
      };
      this.on('Page.loadEventFired', onLoad);
      setTimeout(resolve, timeoutMs); // Fallback timeout
    });

    await this.send('Page.navigate', { url });
    await loadPromise;
    // Brief settle time
    await new Promise(r => setTimeout(r, 1000));
  }

  async evaluate(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true
    });
    if (res?.exceptionDetails) {
      throw new Error(`Evaluation exception: ${JSON.stringify(res.exceptionDetails)}`);
    }
    return res?.result?.value;
  }

  async waitForFunction(fnString, timeoutMs = 20000, pollIntervalMs = 500) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      try {
        const val = await this.evaluate(`(${fnString})()`);
        if (val) return val;
      } catch {}
      await new Promise(r => setTimeout(r, pollIntervalMs));
    }
    throw new Error(`Timeout waiting for condition: ${fnString}`);
  }

  async waitForSelector(selector, timeoutMs = 20000) {
    return this.waitForFunction(`() => !!document.querySelector(${JSON.stringify(selector)})`, timeoutMs);
  }

  async click(selector) {
    await this.waitForSelector(selector);
    const clicked = await this.evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return false;
      el.scrollIntoView({ block: 'center', inline: 'center' });
      el.click();
      return true;
    })()`);
    if (!clicked) throw new Error(`Could not click selector: ${selector}`);
  }

  /**
   * Directly sets files on an input[type="file"] via CDP DOM domain,
   * with deep shadow DOM traversal support for Polymer/WebComponents (YouTube Studio).
   */
  async setFileInput(selector, filePaths) {
    const files = Array.isArray(filePaths) ? filePaths : [filePaths];
    for (const f of files) {
      if (!fs.existsSync(f)) throw new Error(`File does not exist: ${f}`);
    }

    await this.send('DOM.enable');
    const doc = await this.send('DOM.getDocument', { depth: -1, pierce: true });
    let nodeId = null;

    const node = await this.send('DOM.querySelector', {
      nodeId: doc.root.nodeId,
      selector
    }).catch(() => null);

    if (node && node.nodeId) {
      nodeId = node.nodeId;
    } else {
      // Fallback: pierce shadow roots via Runtime.evaluate + DOM.requestNode
      const obj = await this.send('Runtime.evaluate', {
        expression: `(() => {
          function queryDeep(sel, root = document) {
            const direct = root.querySelector(sel);
            if (direct) return direct;
            for (const el of root.querySelectorAll('*')) {
              if (el.shadowRoot) {
                const found = queryDeep(sel, el.shadowRoot);
                if (found) return found;
              }
            }
            return null;
          }
          return queryDeep(${JSON.stringify(selector)});
        })()`
      });
      if (obj?.result?.objectId) {
        const req = await this.send('DOM.requestNode', { objectId: obj.result.objectId });
        if (req?.nodeId) nodeId = req.nodeId;
      }
    }

    if (!nodeId) {
      throw new Error(`Could not find DOM element for file input: ${selector}`);
    }

    await this.send('DOM.setFileInputFiles', {
      files,
      nodeId
    });
  }

  /**
   * Deep query selector that pierces open shadow roots.
   */
  async queryDeep(selector) {
    return this.evaluate(`(() => {
      function queryDeep(sel, root = document) {
        const direct = root.querySelector(sel);
        if (direct) return direct;
        for (const el of root.querySelectorAll('*')) {
          if (el.shadowRoot) {
            const found = queryDeep(sel, el.shadowRoot);
            if (found) return found;
          }
        }
        return null;
      }
      const el = queryDeep(${JSON.stringify(selector)});
      if (!el) return null;
      return { tagName: el.tagName, id: el.id, className: el.className, text: el.innerText || el.textContent };
    })()`);
  }

  /**
   * Clicks an element piercing open shadow roots.
   */
  async clickDeep(selector) {
    const clicked = await this.evaluate(`(() => {
      function queryDeep(sel, root = document) {
        const direct = root.querySelector(sel);
        if (direct) return direct;
        for (const el of root.querySelectorAll('*')) {
          if (el.shadowRoot) {
            const found = queryDeep(sel, el.shadowRoot);
            if (found) return found;
          }
        }
        return null;
      }
      const el = queryDeep(${JSON.stringify(selector)});
      if (!el) return false;
      el.scrollIntoView({ block: 'center', inline: 'center' });
      el.click();
      return true;
    })()`);
    if (!clicked) throw new Error(`Could not click deep selector: ${selector}`);
  }

  async close() {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.close();
    }
  }
}

/**
 * Connects to a Chrome tab or opens a new tab via CDP.
 */
export async function connectPage(options = {}) {
  const port = options.port || DEFAULT_PORT;
  const targetUrl = options.targetUrl || null;

  const running = await isChromeRunning(port);
  if (!running) {
    await launchChrome(options);
  }

  const listRes = await fetch(`http://127.0.0.1:${port}/json/list`);
  const pages = await listRes.json();
  let targetPage = pages.find(p => p.type === 'page' && (!targetUrl || (p.url && p.url.includes(targetUrl))));

  if (!targetPage) {
    // Open new tab with properly formatted URL
    let openUrl = targetUrl || 'about:blank';
    if (openUrl !== 'about:blank' && !openUrl.startsWith('http://') && !openUrl.startsWith('https://')) {
      openUrl = 'https://' + openUrl;
    }
    const newRes = await fetch(`http://127.0.0.1:${port}/json/new?${openUrl}`, { method: 'PUT' });
    targetPage = await newRes.json();
  }

  if (!targetPage || !targetPage.webSocketDebuggerUrl) {
    throw new Error('No inspectable page found in Chrome');
  }

  const cdpPage = new CdpPage(targetPage.webSocketDebuggerUrl);
  await cdpPage.connect();
  return cdpPage;
}
