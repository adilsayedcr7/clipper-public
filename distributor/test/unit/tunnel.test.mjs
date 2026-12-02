import test from 'node:test';
import assert from 'node:assert/strict';
import { getTunnelStatus, stopTunnel, ensureTunnelRunning } from '../../src/tunnel.mjs';
import { cfg } from '../../src/config.mjs';

test('getTunnelStatus returns default inactive state', () => {
  stopTunnel();
  const status = getTunnelStatus();
  assert.equal(status.running, false);
  assert.equal(status.publicUrl, null);
});

test('ensureTunnelRunning respects existing publicBaseUrl', async () => {
  const original = cfg.publicBaseUrl;
  try {
    cfg.publicBaseUrl = 'https://custom-domain.example.com';
    const url = await ensureTunnelRunning(4848);
    assert.equal(url, 'https://custom-domain.example.com');
  } finally {
    cfg.publicBaseUrl = original;
    stopTunnel();
  }
});

test('stopTunnel clears status cleanly', () => {
  stopTunnel();
  const status = getTunnelStatus();
  assert.equal(status.running, false);
  assert.equal(status.publicUrl, null);
});
