import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAudio, renderArgs, LOUDNORM } from '../src/layouts.mjs';
import { buildGenerateAudio } from '../src/generate.mjs';
import { cleanSettings } from '../src/settings.mjs';
import { cfg } from '../src/config.mjs';
import { cleanLook, defaultLook } from '../src/look.mjs';
import { belowStart, belowStop, diskProblem, diskStopReason } from '../src/preflight.mjs';

const look = (audio) => cleanLook({ layout: 'fit', audio }, defaultLook({}), 60);
const args = (normalize) => renderArgs({ source: '/x/s.mp4', out: 'o.mp4', look: look({}), srcW: 1920, srcH: 1080, W: 1080, H: 1920, fps: 30, hasAudio: true, duration: 12, hardware: false, normalize }).args;

test('loudnorm has the right targets and comes last in the audio chain', () => {
  assert.match(LOUDNORM, /loudnorm=I=-14:TP=-1.5:LRA=11/);
  const a = buildAudio({ look: look({}), duration: 10, hasAudio: true, normalize: true });
  assert.equal(a.filter, `[0:a]${LOUDNORM}[aout]`);
  const v = buildAudio({ look: look({ volume: 0.5 }), duration: 10, hasAudio: true, normalize: true });
  assert.match(v.filter, /volume=0\.5,loudnorm=.*\[aout\]$/);
  const r = buildAudio({ look: look({ riser: true }), duration: 10, hasAudio: true, normalize: true });
  assert.match(r.filter, /amix=[^\[]*,loudnorm=I=-14:TP=-1\.5:LRA=11,aresample=48000\[aout\]$/);
});

test('loudnorm is absent when off, and a silent clip gets none', () => {
  assert.ok(!args(false).join(' ').includes('loudnorm'));
  assert.ok(args(true).join(' ').includes('loudnorm=I=-14:TP=-1.5:LRA=11'));
  assert.equal(buildAudio({ look: look({}), duration: 10, hasAudio: false, normalize: true }).filter, '');
});

test('generated reels are normalised only when on', () => {
  assert.ok(buildGenerateAudio({ duration: 8, normalize: true }).filter.endsWith(`${LOUDNORM}[aout]`));
  assert.ok(!buildGenerateAudio({ duration: 8 }).filter.includes('loudnorm'));
});

test('normalizeLoudness defaults on and is a setting', () => {
  assert.equal(cfg.normalizeLoudness, true);
  assert.equal(cleanSettings({}).normalizeLoudness, true);
  assert.equal(cleanSettings({ normalizeLoudness: false }).normalizeLoudness, false);
});

test('disk threshold math: start needs min, a watch stops under half', () => {
  assert.equal(belowStart(4.9, 5), true);
  assert.equal(belowStart(5, 5), false);
  assert.equal(belowStop(2.4, 5), true);
  assert.equal(belowStop(2.5, 5), false);
  assert.equal(belowStart(0, 0), false); // 0 = guard off
  assert.equal(belowStop(0, 0), false);
});

test('a start is refused below the limit, with the free space and what to clear', () => {
  const m = diskProblem({ free: 3.2, min: 5 });
  assert.match(m, /Only 3\.2 GB free/);
  assert.match(m, /5 GB limit/);
  assert.match(m, /Delete old clips/);
  assert.equal(diskProblem({ free: 40, min: 5 }), null);
  assert.equal(diskStopReason({ free: 3, min: 5 }), null);
  assert.match(diskStopReason({ free: 2, min: 5 }), /Stopped watching: only 2\.0 GB free/);
});
