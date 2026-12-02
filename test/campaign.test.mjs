import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {
  detectCreator,
  auditAndSanitizeCampaignHook,
  auditAndSanitizeCampaignCopy,
  fallbackCampaignHook,
  generateCampaignHookAndCopy,
  campaignLook,
  campaignPrompt,
  loadAnalyticsInsights,
  MIN_ARCHETYPE_CLIPS,
  MAX_INSIGHT_AGE_DAYS,
} from '../src/campaign.mjs';
import { validateOverview } from '../shared/analytics-schema.mjs';

test('detectCreator maps known campaign creators to official names and mandatory tags', () => {
  const kai = detectCreator('kaicenat');
  assert.equal(kai.name, 'Kai Cenat');
  assert.equal(kai.tag, '#KAICENAT');
  assert.ok(kai.aliases.includes('Kai Cenat'));

  const rage = detectCreator('yourragegaming');
  assert.equal(rage.name, 'YourRAGE');
  assert.equal(rage.tag, '#yourrage');

  const lacy = detectCreator('lacy');
  assert.equal(lacy.name, 'Lacy');
  assert.equal(lacy.tag, '#LACY');
});

test('detectCreator dynamically supports any streamer cleanly', () => {
  const custom = detectCreator('tarik');
  assert.equal(custom.name, 'Tarik');
  assert.equal(custom.tag, '#tarik');

  const arbitrary = detectCreator('streamerpro');
  assert.equal(arbitrary.name, 'Streamerpro');
  assert.equal(arbitrary.tag, '#streamerpro');
});

test('auditAndSanitizeCampaignHook enforces mandatory creator name drop', () => {
  const creator = detectCreator('kaicenat');
  const withoutName = auditAndSanitizeCampaignHook('Found the secret Diddy party tape in GTA 6', creator, 'GTA 6');
  assert.match(withoutName, /Kai Cenat/i);
  assert.ok(withoutName.length >= 35 && withoutName.length <= 65);

  const withGenericBro = auditAndSanitizeCampaignHook('Bro found the secret easter egg in GTA 6', creator, 'GTA 6');
  assert.equal(withGenericBro, 'Kai Cenat found the secret easter egg in GTA 6');
});

test('auditAndSanitizeCampaignHook strips emojis and clamps length between 35 and 65 chars', () => {
  const creator = detectCreator('yourrage');
  const withEmojis = auditAndSanitizeCampaignHook('YourRAGE could not believe what Rockstar did in GTA 6 💀🔥😭', creator, 'GTA 6');
  assert.ok(!withEmojis.includes('💀'));
  assert.ok(!withEmojis.includes('🔥'));
  assert.ok(withEmojis.length >= 35 && withEmojis.length <= 65);

  // Very long hook gets truncated at word boundary without exceeding 65 chars
  const veryLong = 'Kai Cenat was completely shocked and overwhelmed by the insane easter egg discovered inside the GTA 6 mansion';
  const truncated = auditAndSanitizeCampaignHook(veryLong, detectCreator('kaicenat'), 'GTA 6');
  assert.ok(truncated.length <= 65, `length ${truncated.length} should be <= 65`);
  assert.ok(truncated.length >= 35, `length ${truncated.length} should be >= 35`);
  assert.match(truncated, /Kai Cenat/);
});

test('auditAndSanitizeCampaignCopy enforces mandatory hashtag and under-125-char fold', () => {
  const creator = detectCreator('lacy');
  const rawCopy = {
    overlay_hook: 'Lacy discovered the wildest hidden easter egg in GTA 6',
    archetype: 'B',
    youtube_title: 'Lacy finds secret easter egg in GTA 6',
    youtube_description: 'Lacy explores the map. Clip from Lacy.',
    instagram_caption: 'Lacy was not ready for what Rockstar put in GTA 6!\n\nWhat would you do?',
    tiktok_caption: 'Lacy in GTA 6 was not ready #fyp',
    hashtags: '#gaming #shorts #streamer',
  };

  const copy = auditAndSanitizeCampaignCopy(rawCopy, creator, 'GTA 6', true);
  assert.ok(copy.instagram_caption.includes('#LACY'), 'Instagram caption must include mandatory campaign hashtag');
  assert.ok(copy.hashtags.includes('#LACY'), 'Hashtags must include mandatory campaign hashtag');
  assert.ok(copy.youtube_title.endsWith('#shorts'), 'Vertical YouTube title must include #shorts');

  const firstSentence = copy.instagram_caption.split('\n')[0];
  assert.ok(firstSentence.length < 125, 'First line of caption must be under 125 characters');
});

test('fallbackCampaignHook produces audit-compliant copy without AI', () => {
  const creator = detectCreator('kaicenat');
  const fallback = fallbackCampaignHook({
    creator,
    topic: 'Grand Theft Auto VI',
    chat: 'DIDDY TAPE | WTFFFFF | LMAOOO',
    transcript: 'Oh my god is that baby oil',
    vertical: true,
  });

  assert.ok(fallback.fallback);
  assert.ok(fallback.overlay_hook.length >= 35 && fallback.overlay_hook.length <= 65);
  assert.match(fallback.overlay_hook, /Kai Cenat/);
  assert.ok(!/[\u{1F300}-\u{1F9FF}]/u.test(fallback.overlay_hook));
  assert.ok(fallback.instagram_caption.includes('#KAICENAT'));
  assert.ok(fallback.hashtags.includes('#KAICENAT'));
});

test('generateCampaignHookAndCopy uses AI when available and falls back gracefully on error', async () => {
  let capturedOpts = null;
  const mockAi = async (prompt, opts) => {
    capturedOpts = opts;
    return JSON.stringify({
      overlay_hook: 'Kai Cenat found the secret Diddy tape in GTA 6',
      archetype: 'B',
      youtube_title: 'Kai Cenat finds secret tape in GTA 6 #shorts',
      youtube_description: 'Watch Kai Cenat react in GTA 6. Clip from Kai Cenat.',
      instagram_caption: 'Kai Cenat found the secret Diddy tape in GTA 6!\n\nWould you have found this?',
      tiktok_caption: 'Kai Cenat GTA 6 secret tape #fyp',
      hashtags: '#gaming #shorts',
    });
  };

  const res = await generateCampaignHookAndCopy({
    channel: 'kaicenat',
    topic: 'GTA 6',
    transcript: 'No way bro',
    chat: 'LMAOO',
    ask: mockAi,
  });

  assert.equal(res.creator, 'Kai Cenat');
  assert.equal(res.overlay_hook, 'Kai Cenat found the secret Diddy tape in GTA 6');
  assert.ok(res.hashtags.includes('#KAICENAT'));
  assert.equal(capturedOpts.json, true);

  // Test error fallback
  const failingAi = async () => { throw new Error('API down'); };
  const fallbackRes = await generateCampaignHookAndCopy({
    channel: 'kaicenat',
    topic: 'GTA 6',
    transcript: 'No way bro',
    chat: 'LMAOO',
    ask: failingAi,
  });

  assert.ok(fallbackRes.fallback);
  assert.match(fallbackRes.overlay_hook, /Kai Cenat/);
  assert.ok(fallbackRes.hashtags.includes('#KAICENAT'));
});

test('campaignLook returns the exact required visual look for campaign reels', () => {
  const look = campaignLook('KAI CENAT FOUND THE SECRET TAPE IN GTA 6', { x: 10, y: 10, w: 200, h: 200 }, 45);
  assert.equal(look.layout, 'stack');
  assert.equal(look.captionStyle, 'boxed');
  assert.equal(look.captionColor, '#000000');
  assert.equal(look.captionBoxColor, '#ffffff');
  assert.equal(look.captionFont, 'Futura');
  assert.equal(look.captionSizePx, 44);
  assert.equal(look.captionBold, true);
  assert.equal(look.staticCaption, 'KAI CENAT FOUND THE SECRET TAPE IN GTA 6');
});

test('campaignPrompt encapsulates the 4 golden rules and 4 archetypes in a secure data block', () => {
  const prompt = campaignPrompt({
    creator: detectCreator('kaicenat'),
    topic: 'GTA 6',
    transcript: 'hello world',
    chat: 'crazy moment',
    vertical: true,
  });

  assert.match(prompt, /MANDATORY AUDIT RULES/);
  assert.match(prompt, /ZERO HATE FARMING/);
  assert.match(prompt, /OVERLAY LENGTH: The "overlay_hook" MUST be between 35 and 65 characters/);
  assert.match(prompt, /NO EMOJIS IN OVERLAY/);
  assert.match(prompt, /INSTAGRAM FOLD/);
  assert.match(prompt, /MANDATORY HASHTAG: Must include "#KAICENAT"/);
  assert.match(prompt, /Archetype A \(Disbelief \/ What Rockstar Did\)/);
  assert.match(prompt, /<clip_data>/);
  assert.match(prompt, /<\/clip_data>/);
});

const NOW = Date.parse('2026-11-24T16:00:00Z');
function feed(overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipper-insights-'));
  const file = path.join(dir, 'overview.json');
  const data = {
    generated_at: '2026-11-24T15:00:00Z',
    summary: { total_tracked_clips: 16, total_views: 2806 },
    archetype_rankings: [
      { archetype: 'other', name: 'Standard / Custom Hook', clip_count: 10, avg_views: 243 },
      { archetype: 'D', name: 'Mystery Hook', clip_count: 1, avg_views: 160 },
      { archetype: 'A', name: 'Disbelief / Shock Reaction', clip_count: 5, avg_views: 73 },
    ],
    top_clips: [
      { clip_name: 'std-clip-1', hook: 'Standard one', archetype: 'Standard Hook', views: 900 },
      { clip_name: 'shock-clip-2', hook: 'Shock one', archetype: 'A (Disbelief / Shock Reaction)', views: 300 },
      { clip_name: 'mystery-clip-3', hook: 'Mystery one', archetype: 'D (Mystery Hook)', views: 200 },
      { clip_name: 'fourth-clip-4', hook: 'Fourth one', archetype: 'other', views: 100 },
    ],
    recommendations_for_clipper: ['Keep captions short.'],
    ...overrides,
  };
  fs.writeFileSync(file, JSON.stringify(data));
  return file;
}

test('loadAnalyticsInsights reads a fixture feed and campaignPrompt incorporates performance signals', () => {
  assert.equal(MIN_ARCHETYPE_CLIPS, 5);
  assert.equal(MAX_INSIGHT_AGE_DAYS, 7);
  const real = loadAnalyticsInsights(feed(), NOW);
  assert.ok(typeof real.totalViews === 'number');
  assert.equal(real.totalViews, 2806);
  assert.equal(real.topExamples.length, 3);

  const insights = {
    topArchetype: { code: 'D', name: 'Mystery Hook', avgViews: 172 },
    topExamples: ['"Kai Cenat reaction to GTA 6 club scene is wild!" (198 views)'],
    totalViews: 2398,
  };
  const prompt = campaignPrompt({
    creator: detectCreator('kaicenat'),
    topic: 'GTA 6',
    transcript: 'test',
    chat: 'test',
    vertical: true,
    insights,
  });
  assert.match(prompt, /LIVE AUDIENCE SIGNALS/);
  assert.match(prompt, /Archetype D \(Mystery Hook\)/);
  assert.match(prompt, /172 average views/);
});

test('loadAnalyticsInsights needs at least 5 clips for a top archetype', () => {
  const r = loadAnalyticsInsights(feed(), NOW);
  assert.equal(r.topArchetype.code, 'A');
  const none = loadAnalyticsInsights(feed({
    archetype_rankings: [
      { archetype: 'D', name: 'Mystery Hook', clip_count: 4, avg_views: 500 },
      { archetype: 'A', name: 'Disbelief', clip_count: 1, avg_views: 100 },
    ],
  }), NOW);
  assert.equal(none.topArchetype, null);
});

test('loadAnalyticsInsights ignores missing, unparseable, undated and stale feeds', () => {
  assert.equal(loadAnalyticsInsights(path.join(os.tmpdir(), 'clipper-no-such-feed.json'), NOW), null);
  const bad = feed();
  fs.writeFileSync(bad, '{not json');
  assert.equal(loadAnalyticsInsights(bad, NOW), null);
  assert.equal(loadAnalyticsInsights(feed({ generated_at: undefined }), NOW), null);
  assert.equal(loadAnalyticsInsights(feed({ generated_at: '2026-11-16T16:00:00Z' }), NOW), null);
  assert.ok(loadAnalyticsInsights(feed({ generated_at: '2026-11-18T16:00:00Z' }), NOW));
});

test('loadAnalyticsInsights reads up to 3 sanitized recommendations', () => {
  const r = loadAnalyticsInsights(feed({
    recommendations_for_clipper: ['<b>Bold</b>\u0007 move' + 'x'.repeat(300), 'two', 'three', 'four'],
  }), NOW);
  assert.equal(r.recommendations.length, 3);
  assert.ok(!/[<>\u0000-\u001f]/.test(r.recommendations[0]));
  assert.ok(r.recommendations[0].startsWith('bBold/b move'));
  assert.equal(r.recommendations[0].length, 200);
});

test('campaignPrompt names the real top archetype and lists recommendations', () => {
  const insights = loadAnalyticsInsights(feed(), NOW);
  const prompt = campaignPrompt({ creator: detectCreator('kaicenat'), topic: 'GTA 6', transcript: 't', chat: 'c', insights });
  assert.match(prompt, /Archetype A \(Disbelief \/ Shock Reaction\)/);
  assert.match(prompt, /Strategy: Lean toward Archetype A/);
  assert.match(prompt, /\* Keep captions short\./);
  assert.ok(!/Mystery\/Curiosity/.test(prompt));

  const noTop = loadAnalyticsInsights(feed({ archetype_rankings: [] }), NOW);
  const p2 = campaignPrompt({ creator: detectCreator('kaicenat'), topic: 'GTA 6', transcript: 't', chat: 'c', insights: noTop });
  assert.match(p2, /LIVE AUDIENCE SIGNALS/);
  assert.match(p2, /Not enough data yet/);
  assert.match(p2, /\* Keep captions short\./);
});

test('fallback copy is labelled other, never D', () => {
  const creator = detectCreator('kaicenat');
  const fb = fallbackCampaignHook({ creator, topic: 'GTA 6', chat: 'lol | lmao', transcript: 'x' });
  assert.equal(fb.archetype, 'other');
  const audited = auditAndSanitizeCampaignCopy({ overlay_hook: 'Kai Cenat is shocked by this', archetype: 'Z' }, creator, 'GTA 6');
  assert.equal(audited.archetype, 'other');
});

test('campaignLook puts the creator tag into the burned-in caption once', async () => {
  const { cleanLook } = await import('../src/look.mjs');
  const cam = { x: 10, y: 10, w: 200, h: 200 };
  const hook = 'Kai Cenat found the secret tape in GTA 6';
  const look = campaignLook(hook, cam, 45, undefined, '#KAICENAT');
  assert.equal(look.staticCaption, `${hook} #KAICENAT`);
  assert.equal(look.staticCaption.split('#KAICENAT').length - 1, 1);
  // survives the safety sanitizer
  assert.ok(cleanLook(look, undefined, 45).staticCaption.includes('#KAICENAT'));
  // no duplicate when the hook already has it (case-insensitive)
  const dup = campaignLook(`${hook} #kaicenat`, cam, 45, undefined, '#KAICENAT');
  assert.equal(dup.staticCaption.toLowerCase().split('#kaicenat').length - 1, 1);
  // invalid tags are ignored
  assert.equal(campaignLook(hook, cam, 45, undefined, '{bad}').staticCaption, hook);
  assert.equal(campaignLook(hook, cam, 45, undefined, '#a').staticCaption, hook);
});

test('youtube_description carries the creator tag in the AI path and the fallback', async () => {
  const count = (s) => s.toLowerCase().split('#kaicenat').length - 1;
  const mk = (desc) => async () => JSON.stringify({
    overlay_hook: 'Kai Cenat found the secret Diddy tape in GTA 6', archetype: 'B',
    youtube_title: 'Kai Cenat GTA 6 #shorts', youtube_description: desc,
    instagram_caption: 'x', tiktok_caption: 'y', hashtags: '#gaming',
  });
  const base = { channel: 'kaicenat', topic: 'GTA 6', transcript: 'No way', chat: 'LOL' };
  const a = await generateCampaignHookAndCopy({ ...base, ask: mk('Watch Kai Cenat react in GTA 6.') });
  assert.equal(count(a.youtube_description), 1);
  const b = await generateCampaignHookAndCopy({ ...base, ask: mk('Watch Kai Cenat react. #kaicenat') });
  assert.equal(count(b.youtube_description), 1);
  const c = await generateCampaignHookAndCopy({ ...base, ask: async () => { throw new Error('down'); } });
  assert.ok(c.fallback);
  assert.equal(count(c.youtube_description), 1);
});

test('validateOverview and loadAnalyticsInsights drop invalid top_clips rows cleanly', () => {
  const file = feed({
    top_clips: [
      { hook: 'Missing clip name', archetype: 'A', views: 999 },
      { clip_name: '', hook: 'Empty clip name', archetype: 'A', views: 888 },
      { clip_name: '../evil', hook: 'Traversal clip name', archetype: 'A', views: 777 },
      { clip_name: 'unknown', hook: 'Placeholder clip name', archetype: 'A', views: 666 },
      { clip_name: 'neg-views-1', hook: 'Negative views', archetype: 'A', views: -5 },
      { clip_name: 'float-views-1', hook: 'Float views', archetype: 'A', views: 12.5 },
      { clip_name: 'good-clip-1', hook: 'Real winner', archetype: 'A (Disbelief)', views: 450 },
    ],
  });
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const checked = validateOverview(raw);
  assert.equal(checked.ok, true);
  assert.equal(checked.data.top_clips.length, 1);
  assert.equal(checked.data.top_clips[0].clip_name, 'good-clip-1');
  assert.equal(checked.errors.length, 6);

  const insights = loadAnalyticsInsights(file, NOW);
  assert.ok(insights);
  assert.deepEqual(insights.topExamples, ['"Real winner" (450 views, Archetype A (Disbelief))']);
});
