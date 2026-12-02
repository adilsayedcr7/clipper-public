import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { cfg, root } from '../src/config.mjs';
import { cleanSettings } from '../src/settings.mjs';
import { resolveOutRoot, outputRoots, findClipDir, listClips } from '../src/pipeline.mjs';

test('settings: outDir and campaignOutDir clean and fall back gracefully', () => {
  const defaults = cleanSettings({});
  assert.equal(defaults.outDir, cfg.outDir || 'out');
  assert.equal(defaults.campaignOutDir, cfg.campaignOutDir || 'out/campaigns');

  const custom = cleanSettings({
    outDir: '  custom_clips  ',
    campaignOutDir: '/absolute/path/to/campaigns\u0000',
  });
  assert.equal(custom.outDir, 'custom_clips');
  assert.equal(custom.campaignOutDir, '/absolute/path/to/campaigns');

  const empty = cleanSettings({ outDir: '', campaignOutDir: '   ' });
  assert.equal(empty.outDir, cfg.outDir || 'out');
  assert.equal(empty.campaignOutDir, cfg.campaignOutDir || 'out/campaigns');
});

test('resolveOutRoot: resolves relative paths to root and preserves absolute paths', () => {
  const origOut = cfg.outDir;
  const origCamp = cfg.campaignOutDir;

  try {
    cfg.outDir = 'custom_normal';
    cfg.campaignOutDir = 'custom_campaigns';
    assert.equal(resolveOutRoot(false), path.resolve(root, 'custom_normal'));
    assert.equal(resolveOutRoot(true), path.resolve(root, 'custom_campaigns'));

    cfg.outDir = '/var/clips/normal';
    cfg.campaignOutDir = '/var/clips/campaign';
    assert.equal(resolveOutRoot(false), path.resolve('/var/clips/normal'));
    assert.equal(resolveOutRoot(true), path.resolve('/var/clips/campaign'));
  } finally {
    cfg.outDir = origOut;
    cfg.campaignOutDir = origCamp;
  }
});

test('outputRoots: contains normal, campaign, and default out directories', () => {
  const roots = outputRoots();
  assert.ok(roots.includes(path.join(root, 'out')));
  assert.ok(roots.length >= 2);
});

test('findClipDir and listClips: discovers clips across both normal and campaign roots', () => {
  const tempBase = fs.mkdtempSync(path.join(os.tmpdir(), 'clipper-test-out-'));
  const tempNormal = path.join(tempBase, 'normal');
  const tempCampaign = path.join(tempBase, 'campaigns');
  fs.mkdirSync(tempNormal, { recursive: true });
  fs.mkdirSync(tempCampaign, { recursive: true });

  const clipNormal = path.join(tempNormal, 'clip-norm-1');
  fs.mkdirSync(clipNormal, { recursive: true });
  fs.writeFileSync(path.join(clipNormal, 'meta.json'), JSON.stringify({
    channel: 'streamerA',
    created: '2026-11-20T10:00:00.000Z',
    campaign: false,
  }));
  fs.writeFileSync(path.join(clipNormal, 'reel-1080x1920.mp4'), 'dummy-video');

  const clipCamp = path.join(tempCampaign, 'clip-camp-1');
  fs.mkdirSync(clipCamp, { recursive: true });
  fs.writeFileSync(path.join(clipCamp, 'meta.json'), JSON.stringify({
    channel: 'streamerB',
    created: '2026-11-21T12:00:00.000Z',
    campaign: true,
  }));
  fs.writeFileSync(path.join(clipCamp, 'reel-1080x1920.mp4'), 'dummy-video');

  const origOut = cfg.outDir;
  const origCamp = cfg.campaignOutDir;
  try {
    cfg.outDir = tempNormal;
    cfg.campaignOutDir = tempCampaign;

    assert.equal(findClipDir('clip-norm-1'), clipNormal);
    assert.equal(findClipDir('clip-camp-1'), clipCamp);

    const allClips = listClips();
    const foundNorm = allClips.find((c) => c.name === 'clip-norm-1');
    const foundCamp = allClips.find((c) => c.name === 'clip-camp-1');

    assert.ok(foundNorm, 'Normal clip was discovered');
    assert.equal(foundNorm.channel, 'streamerA');
    assert.ok(foundCamp, 'Campaign clip was discovered');
    assert.equal(foundCamp.channel, 'streamerB');
    assert.equal(foundCamp.campaign, true);
  } finally {
    cfg.outDir = origOut;
    cfg.campaignOutDir = origCamp;
    fs.rmSync(tempBase, { recursive: true, force: true });
  }
});
