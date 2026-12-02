import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { cfg, root } from '../src/config.mjs';

test('campaign rerender: rejects missing clips and clips without source.mp4', async () => {
  const tempBase = fs.mkdtempSync(path.join(os.tmpdir(), 'clipper-test-rerender-'));
  const origOut = cfg.outDir;
  try {
    cfg.outDir = tempBase;
    const clipDir = path.join(tempBase, 'clip-no-source');
    fs.mkdirSync(clipDir, { recursive: true });
    fs.writeFileSync(path.join(clipDir, 'meta.json'), JSON.stringify({ channel: 'kaicenat', created: new Date().toISOString() }));

    const { rerenderToCampaign } = await import('../src/pipeline.mjs');
    await assert.rejects(
      () => rerenderToCampaign('non-existent-clip'),
      /not found/i
    );

    await assert.rejects(
      () => rerenderToCampaign('clip-no-source'),
      /no saved footage/i
    );
  } finally {
    cfg.outDir = origOut;
    fs.rmSync(tempBase, { recursive: true, force: true });
  }
});

test('campaign rerender: converts normal clip to campaign style with full audit and boxed overlay', async () => {
  const tempBase = fs.mkdtempSync(path.join(os.tmpdir(), 'clipper-test-camp-rerender-'));
  const origOut = cfg.outDir;
  const origCamp = cfg.campaignOutDir;
  const origAi = cfg.ai;

  try {
    cfg.outDir = path.join(tempBase, 'normal');
    cfg.campaignOutDir = path.join(tempBase, 'campaigns');
    cfg.ai = 'offline-test'; // deterministic rulebook fallback
    fs.mkdirSync(cfg.outDir, { recursive: true });
    fs.mkdirSync(cfg.campaignOutDir, { recursive: true });

    const clipName = 'kaicenat-clip-test';
    const clipDir = path.join(cfg.outDir, clipName);
    fs.mkdirSync(clipDir, { recursive: true });

    // Generate 2s dummy video with audio
    const sourceMp4 = path.join(clipDir, 'source.mp4');
    execFileSync(cfg.ffmpeg, [
      '-y', '-v', 'error',
      '-f', 'lavfi', '-i', 'color=c=black:s=1280x720:r=15:d=2',
      '-f', 'lavfi', '-i', 'sine=d=2',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-shortest', sourceMp4
    ]);

    fs.writeFileSync(path.join(clipDir, 'words.json'), JSON.stringify([
      { text: 'Rockstar', start: 0.1, end: 0.8 },
      { text: 'did', start: 0.9, end: 1.2 },
      { text: 'what?!', start: 1.3, end: 1.8 }
    ]));

    fs.writeFileSync(path.join(clipDir, 'meta.json'), JSON.stringify({
      channel: 'kaicenat',
      topic: 'GTA 6',
      spikeAt: 1.0,
      created: new Date().toISOString(),
      layout: 'stack',
      files: ['reel-1080x1920.mp4'],
      campaign: false
    }));

    const { rerenderToCampaign } = await import('../src/pipeline.mjs');
    const resultMeta = await rerenderToCampaign(clipName);

    assert.equal(resultMeta.campaign, true);
    assert.equal(resultMeta.campaignAudit.creator, 'Kai Cenat');
    assert.equal(resultMeta.campaignAudit.passedRules, true);
    assert.ok(resultMeta.campaignAudit.overlay_hook.includes('Kai Cenat'));

    // Check look formatting (black text on white boxed rect)
    assert.equal(resultMeta.look.captionStyle, 'boxed');
    assert.equal(resultMeta.look.captionColor, '#000000');
    assert.equal(resultMeta.look.captionBoxColor, '#ffffff');
    assert.equal(resultMeta.look.captionFont, 'Futura');

    // Check target location in campaignOutDir
    const expectedTarget = path.join(cfg.campaignOutDir, clipName);
    assert.ok(fs.existsSync(expectedTarget), 'Clip was migrated to campaignOutDir');
    assert.ok(fs.existsSync(path.join(expectedTarget, 'copy.md')), 'copy.md exists');
    const copyText = fs.readFileSync(path.join(expectedTarget, 'copy.md'), 'utf8');
    assert.ok(copyText.includes('#KAICENAT'), 'Includes mandatory hashtag #KAICENAT');
  } finally {
    cfg.outDir = origOut;
    cfg.campaignOutDir = origCamp;
    cfg.ai = origAi;
    fs.rmSync(tempBase, { recursive: true, force: true });
  }
});
