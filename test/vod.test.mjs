import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatTranscriptForAI,
  parseViralSegments,
  snapToSceneCut,
  snapSegmentBoundaries,
  sliceWordsForClip,
  detectActiveSpeaker,
  formatTime,
} from '../src/vod.mjs';

test('formatTime: pads minutes and seconds', () => {
  assert.equal(formatTime(0), '00:00');
  assert.equal(formatTime(65), '01:05');
  assert.equal(formatTime(3600), '60:00');
});

test('formatTranscriptForAI: groups words into timestamped paragraphs', () => {
  const words = [
    { start: 0.0, end: 1.0, text: 'Hello' },
    { start: 1.1, end: 2.0, text: 'world.' },
    // 2-second pause triggers a new block
    { start: 4.0, end: 4.8, text: 'This' },
    { start: 4.9, end: 5.5, text: 'is' },
    { start: 5.6, end: 6.2, text: 'Clipper.' },
  ];

  const formatted = formatTranscriptForAI(words, { maxGapSec: 1.0 });
  const lines = formatted.split('\n');
  assert.equal(lines.length, 2);
  assert.ok(lines[0].includes('[00:00 - 00:02] Hello world.'));
  assert.ok(lines[1].includes('[00:04 - 00:06] This is Clipper.'));
});

test('parseViralSegments: extracts valid array from raw JSON or wrapped object', () => {
  const rawArray = JSON.stringify([
    {
      start: 10.5,
      end: 45.2,
      headline: 'The secret nobody knows {safe}',
      topic: 'Secret tech',
      virality_score: 95,
      hook_archetype: 'Mystery / Intrigue',
      reason: 'Great hook',
    },
  ]);
  const parsed = parseViralSegments(rawArray);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].start, 10.5);
  assert.equal(parsed[0].end, 45.2);
  assert.equal(parsed[0].headline, 'The secret nobody knows safe'); // braces stripped
  assert.equal(parsed[0].virality_score, 95);

  // Wrapped in an object: { "clips": [...] }
  const wrapped = JSON.stringify({
    clips: [
      { start: 50.0, end: 90.0, headline: 'Shocking moment', virality_score: 88 },
    ],
  });
  const parsed2 = parseViralSegments(wrapped);
  assert.equal(parsed2.length, 1);
  assert.equal(parsed2[0].start, 50.0);
  assert.equal(parsed2[0].end, 90.0);
});

test('parseViralSegments: rejects bad formats or inverted timestamps', () => {
  assert.throws(() => parseViralSegments('not json at all'));
  assert.throws(() => parseViralSegments('[]'));
  assert.throws(() => parseViralSegments(JSON.stringify([{ start: 100, end: 50 }])));
});

test('snapToSceneCut: snaps to nearest cut within threshold', () => {
  const cuts = [10.2, 25.5, 40.0, 75.1];

  // 25.2 is within 0.8 of 25.5 -> snaps to 25.5
  assert.equal(snapToSceneCut(25.2, cuts, { maxDelta: 0.8 }), 25.5);

  // 30.0 is too far from any cut -> remains 30.0
  assert.equal(snapToSceneCut(30.0, cuts, { maxDelta: 0.8 }), 30.0);

  // Direction constraints
  assert.equal(snapToSceneCut(25.8, cuts, { maxDelta: 0.8, direction: 'before' }), 25.5);
  assert.equal(snapToSceneCut(25.2, cuts, { maxDelta: 0.8, direction: 'before' }), 25.2);
});

test('snapSegmentBoundaries: snaps to Whisper words and camera scene cuts', () => {
  const words = [
    { start: 15.2, end: 15.8, text: 'Listen' },
    { start: 16.0, end: 16.5, text: 'carefully.' },
    { start: 44.0, end: 44.8, text: 'Done.' },
  ];
  // Scene cut right before the first word
  const cuts = [14.8, 45.5];

  const seg = { start: 15.0, end: 44.5, headline: 'Test hook' };
  const snapped = snapSegmentBoundaries(seg, words, cuts);

  // Word snap makes start 15.2, but scene cut 14.8 is within 0.8s before 15.2 -> snaps to 14.8
  assert.equal(snapped.start, 14.8);
  // Word snap makes end 44.8 + 0.15 = 44.95, and scene cut 45.5 is within 0.8s after -> snaps to 45.5
  assert.equal(snapped.end, 45.5);
  assert.equal(snapped.duration, 30.7);
});

test('sliceWordsForClip: filters and rebases timestamps to 0', () => {
  const words = [
    { start: 5.0, end: 6.0, text: 'Too' },
    { start: 6.1, end: 7.0, text: 'early' },
    { start: 10.0, end: 10.5, text: 'In' },
    { start: 10.6, end: 11.2, text: 'clip' },
    { start: 15.0, end: 15.8, text: 'Too' },
    { start: 16.0, end: 16.5, text: 'late' },
  ];

  const sliced = sliceWordsForClip(words, 10.0, 12.0);
  assert.equal(sliced.length, 2);
  assert.equal(sliced[0].text, 'In');
  assert.equal(sliced[0].start, 0.0);
  assert.equal(sliced[0].end, 0.5);
  assert.equal(sliced[1].text, 'clip');
  assert.equal(sliced[1].start, 0.6);
  assert.equal(sliced[1].end, 1.2);
});

test('detectActiveSpeaker: selects speaker with highest mouth variance', () => {
  // Speaker 0: quiet/nodding (almost flat mouth openness ~0.04)
  const series0 = [0.04, 0.041, 0.04, 0.039, 0.04, 0.041, 0.04];
  // Speaker 1: actively speaking (mouth opening and closing between 0.02 and 0.12)
  const series1 = [0.02, 0.08, 0.03, 0.12, 0.04, 0.10, 0.02];

  const active = detectActiveSpeaker([series0, series1], 0, 0.6, 10);
  assert.equal(active, 1);
});

test('download time limit grows with the video length (30 min floor, 12 h cap)', async () => {
  const { downloadTimeoutMs } = await import('../src/vod.mjs');
  assert.equal(downloadTimeoutMs(0), 30 * 60e3);
  assert.equal(downloadTimeoutMs(4 * 3600), 8 * 3600e3); // a 4 h Twitch VOD gets 8 h, not 10 min
  assert.equal(downloadTimeoutMs(10 * 3600), 12 * 3600e3);
});
