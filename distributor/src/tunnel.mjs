import { spawn } from 'node:child_process';
import { cfg, saveSettings } from './config.mjs';
import { newRemoteCode, resetLockout, clearAllSessions } from './remote.mjs';

let tunnelProcess = null;
let currentStatus = {
  running: false,
  publicUrl: null,
  provider: null,
  error: null,
  startedAt: null
};

let startPromise = null;
let remoteCode = null;

/** Pass code for the current tunnel (kept out of getTunnelStatus). */
export function getRemoteCode() {
  return remoteCode;
}

/**
 * Get current tunnel status
 */
export function getTunnelStatus() {
  if (tunnelProcess && !currentStatus.running) {
    currentStatus.running = true;
  }
  return { ...currentStatus };
}

/**
 * Start zero-install reverse SSH tunnel.
 * Defaults to Serveo which works out-of-the-box on macOS & Windows.
 */
export function startTunnel(port = 4848, options = {}) {
  if (tunnelProcess && currentStatus.publicUrl) {
    return Promise.resolve(currentStatus.publicUrl);
  }

  if (startPromise) {
    return startPromise;
  }

  startPromise = new Promise((resolve, reject) => {
    stopTunnel();

    const provider = options.provider || 'serveo';
    let sshArgs = [];

    if (provider === 'serveo') {
      sshArgs = [
        '-o', 'StrictHostKeyChecking=no',
        '-o', 'UserKnownHostsFile=/dev/null',
        '-o', 'ServerAliveInterval=30',
        '-R', `80:127.0.0.1:${port}`,
        'serveo.net'
      ];
    } else if (provider === 'pinggy') {
      sshArgs = [
        '-p', '443',
        '-o', 'StrictHostKeyChecking=no',
        '-o', 'UserKnownHostsFile=/dev/null',
        '-o', 'ServerAliveInterval=30',
        '-R', `0:127.0.0.1:${port}`,
        'free@a.pinggy.io'
      ];
    }

    remoteCode = newRemoteCode();
    resetLockout();
    clearAllSessions();
    try {
      tunnelProcess = spawn('ssh', sshArgs, {
        stdio: ['ignore', 'pipe', 'pipe']
      });
    } catch (err) {
      remoteCode = null;
      currentStatus = {
        running: false,
        publicUrl: null,
        provider,
        error: err.message,
        startedAt: null
      };
      startPromise = null;
      return reject(err);
    }
    const proc = tunnelProcess;

    currentStatus.provider = provider;
    currentStatus.startedAt = new Date().toISOString();
    currentStatus.error = null;

    let resolved = false;
    const timeout = setTimeout(() => {
      if (!resolved) {
        resolved = true;
        const err = new Error(`Tunnel initialization timed out (${provider})`);
        stopTunnel();
        currentStatus.error = err.message;
        reject(err);
      }
    }, options.timeoutMs || 15000);

    const onData = (chunk) => {
      if (proc !== tunnelProcess) return;
      const text = chunk.toString();
      // Match Serveo URL: https://[id].serveousercontent.com
      const serveoMatch = text.match(/https:\/\/[a-zA-Z0-9.-]+\.serveousercontent\.com/);
      // Match Pinggy URL: https://[id].a.free.pinggy.link
      const pinggyMatch = text.match(/https:\/\/[a-zA-Z0-9.-]+\.(?:a\.free\.)?pinggy\.(?:link|online)/);
      const matchedUrl = serveoMatch ? serveoMatch[0] : (pinggyMatch ? pinggyMatch[0] : null);

      if (matchedUrl && !resolved) {
        resolved = true;
        clearTimeout(timeout);
        currentStatus.running = true;
        currentStatus.publicUrl = matchedUrl;
        cfg.publicBaseUrl = matchedUrl;
        startPromise = null;
        resolve(matchedUrl);
      }
    };

    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);

    proc.on('error', (err) => {
      if (proc !== tunnelProcess) return;
      currentStatus.error = err.message;
      if (!resolved) {
        resolved = true;
        clearTimeout(timeout);
        startPromise = null;
        reject(err);
      }
      stopTunnel();
    });

    proc.on('close', (code) => {
      if (proc !== tunnelProcess) return;
      currentStatus.running = false;
      if (cfg.publicBaseUrl === currentStatus.publicUrl) {
        cfg.publicBaseUrl = null;
      }
      currentStatus.publicUrl = null;
      remoteCode = null;
      clearAllSessions();
      resetLockout();
      tunnelProcess = null;
      if (!resolved) {
        resolved = true;
        clearTimeout(timeout);
        startPromise = null;
        reject(new Error(`Tunnel SSH process exited with code ${code}`));
      }
    });
  });

  return startPromise;
}

/** Rotate the active tunnel pass code, clearing lockout and existing sessions. */
export function rotateRemoteCode() {
  if (!tunnelProcess && !currentStatus.running) return null;
  remoteCode = newRemoteCode();
  resetLockout();
  clearAllSessions();
  return remoteCode;
}

/**
 * Stop active tunnel process
 */
export function stopTunnel() {
  if (tunnelProcess) {
    try {
      tunnelProcess.kill('SIGTERM');
    } catch {
      // ignore
    }
    tunnelProcess = null;
  }
  remoteCode = null;
  clearAllSessions();
  resetLockout();
  currentStatus = {
    running: false,
    publicUrl: null,
    provider: null,
    error: null,
    startedAt: null
  };
  if (cfg.publicBaseUrl && (cfg.publicBaseUrl.includes('serveousercontent.com') || cfg.publicBaseUrl.includes('pinggy.link'))) {
    cfg.publicBaseUrl = null;
  }
  startPromise = null;
}

/**
 * Ensure a public tunnel URL is available.
 * If already configured in cfg.publicBaseUrl, returns it.
 * Otherwise, spins up the reverse SSH tunnel.
 */
export async function ensureTunnelRunning(port = 4848, options = {}) {
  if (currentStatus.running && currentStatus.publicUrl) {
    return currentStatus.publicUrl;
  }

  if (cfg.publicBaseUrl && !cfg.publicBaseUrl.includes('serveousercontent.com') && !cfg.publicBaseUrl.includes('pinggy') && !cfg.publicBaseUrl.includes('localhost') && !cfg.publicBaseUrl.includes('127.0.0.1')) {
    return cfg.publicBaseUrl;
  }

  return await startTunnel(port, options);
}

// Clean up on node process exit
process.on('exit', () => {
  stopTunnel();
});
