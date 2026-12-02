// Owner settings, kept in settings.json and applied onto cfg so every module sees them.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { cfg, root, SHAPES, CAPTION_LANGS } from './config.mjs';
import { cleanReelDefaults } from './look.mjs';
import { parseSource } from './source.mjs';

const file = path.join(root, 'settings.json');
const clamp = (v, lo, hi, fallback) => (Number.isFinite(Number(v)) && v !== '' && v != null ? Math.min(hi, Math.max(lo, Number(v))) : fallback);
const pick = (v, allowed, fallback) => (allowed.includes(v) ? v : fallback);

// A list of words, from an array or from text with one word or phrase per line (commas also split). Trimmed, no control characters,
// no repeats ignoring case, at most 200 of at most 40 characters.
export function cleanWordList(v, fallback = []) {
  const raw = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[\n,]/) : null;
  if (!raw) return fallback;
  const seen = new Set(), out = [];
  for (const item of raw) {
    const w = String(item).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (w && !seen.has(w.toLowerCase()) && out.length < 200) { seen.add(w.toLowerCase()); out.push(w); }
  }
  return out;
}

// The followed creators: at most 30, no repeats, each checked with parseSource. strict throws a plain message for the screen;
// otherwise a broken entry is dropped. A brand campaign id is a short safe id, and an entry with one is a campaign entry.
export const MAX_FOLLOWED = 30;
export function cleanFollowed(v, strict = false, fallback = []) {
  if (!Array.isArray(v)) { if (strict) throw new Error('followed must be a list'); return fallback; }
  if (strict && v.length > MAX_FOLLOWED) throw new Error(`at most ${MAX_FOLLOWED} followed creators`);
  const seen = new Set(), out = [];
  for (const e of v.slice(0, MAX_FOLLOWED)) {
    try {
      if (!e || typeof e !== 'object') throw new Error('each followed creator needs a channel');
      const s = parseSource(e.channel);
      if (seen.has(s.key)) throw new Error(s.name + ' is already in the list');
      const id = e.campaignId == null || e.campaignId === '' ? null : e.campaignId;
      if (id !== null && (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(id))) throw new Error('campaignId must be 1 to 64 letters, digits, - or _');
      seen.add(s.key);
      out.push({ channel: s.url, autoRecord: e.autoRecord === true, campaign: e.campaign === true || id !== null, campaignId: id });
    } catch (err) { if (strict) throw err; }
  }
  return out;
}

export const AI_CHOICES = ['claude', 'antigravity', 'groq'];
const SECRETS = ['geminiApiKey', 'groqApiKey']; // saved to settings.json, never sent back to the screen
export const QUALITY_CHOICES = ['best', '720p60', '720p', '480p'];

export function cleanDirPath(v, fallback) {
  if (typeof v !== 'string') return fallback;
  const s = v.trim().replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return s ? s : fallback;
}

// Any object in -> a complete, valid settings object out. Unknown or broken values fall back to what is set now.
export function cleanSettings(s = {}) {
  const shapes = Array.isArray(s.shapes) ? Object.keys(SHAPES).filter((k) => s.shapes.includes(k)) : [];
  return {
    ai: pick(s.ai, AI_CHOICES, cfg.ai),
    quality: pick(s.quality, QUALITY_CHOICES, cfg.quality),
    layout: pick(s.layout, ['stack', 'fit'], cfg.layout),
    captionStyle: pick(s.captionStyle, ['highlight', 'plain', 'none'], cfg.captionStyle),
    shapes: shapes.length ? shapes : cfg.shapes,
    minBurst: clamp(s.minBurst, 2, 500, cfg.minBurst),
    spoilerWords: cleanWordList(s.spoilerWords, cfg.spoilerWords),
    settleSec: clamp(s.settleSec, 0, 300, cfg.settleSec),
    settleRatio: clamp(s.settleRatio, 1, 5, cfg.settleRatio),
    chatLagSec: clamp(s.chatLagSec, 0, 30, cfg.chatLagSec),
    ratio: clamp(s.ratio, 1, 20, cfg.ratio),
    preSec: clamp(s.preSec, 5, 120, cfg.preSec),
    postSec: clamp(s.postSec, 3, 60, cfg.postSec),
    stackFill: clamp(s.stackFill, 0.5, 1, cfg.stackFill),
    minFreeGb: clamp(s.minFreeGb, 0, 500, cfg.minFreeGb),
    normalizeLoudness: typeof s.normalizeLoudness === 'boolean' ? s.normalizeLoudness : cfg.normalizeLoudness,
    secondOpinion: typeof s.secondOpinion === 'boolean' ? s.secondOpinion : cfg.secondOpinion,
    jumpPct: clamp(s.jumpPct, 20, 300, cfg.jumpPct),
    forcedPickMin: clamp(s.forcedPickMin, 0, 240, cfg.forcedPickMin),
    keepSource: typeof s.keepSource === 'boolean' ? s.keepSource : cfg.keepSource,
    captionLang: pick(s.captionLang, CAPTION_LANGS, cfg.captionLang),
    translate: typeof s.translate === 'boolean' ? s.translate : cfg.translate,
    wordTiming: pick(s.wordTiming, ['spread', 'aligned'], cfg.wordTiming),
    whisperAccuracy: pick(s.whisperAccuracy, ['fast', 'accurate', 'best'], cfg.whisperAccuracy),
    reelDefaults: cleanReelDefaults(s.reelDefaults ?? cfg.reelDefaults, cfg), // Studio options every new clip starts with (see look.mjs)
    phoneAccess: typeof s.phoneAccess === 'boolean' ? s.phoneAccess : cfg.phoneAccess,
    autoRecord: typeof s.autoRecord === 'boolean' ? s.autoRecord : cfg.autoRecord,
    followed: cleanFollowed(s.followed, false, cfg.followed),
    outDir: cleanDirPath(s.outDir, cfg.outDir),
    campaignOutDir: cleanDirPath(s.campaignOutDir, cfg.campaignOutDir),
    voiceTrigger: typeof s.voiceTrigger === 'boolean' ? s.voiceTrigger : cfg.voiceTrigger,
    voicePhrases: cleanWordList(s.voicePhrases, cfg.voicePhrases),
    voiceCooldownSec: clamp(s.voiceCooldownSec, 15, 300, cfg.voiceCooldownSec),
    voiceChunkSec: clamp(s.voiceChunkSec, 5, 30, cfg.voiceChunkSec),
  };
}

export const currentSettings = () => cleanSettings({});
// which keys are saved, as yes/no only
export const savedKeys = () => ({ gemini: !!cfg.geminiApiKey, groq: !!cfg.groqApiKey });

// accessCode and sessions are never taken from the screen: the tool makes them itself.
const write = () => { fs.writeFileSync(file, JSON.stringify({ ...currentSettings(), accessCode: cfg.accessCode, sessions: cfg.sessions, geminiApiKey: cfg.geminiApiKey, groqApiKey: cfg.groqApiKey }, null, 2)); fs.chmodSync(file, 0o600); }; // holds the access code: owner-only

export function saveSettings(s) {
  const clean = cleanSettings(s);
  Object.assign(cfg, clean);
  // a key is replaced only when a new one is typed; an empty field keeps the saved key
  for (const k of SECRETS) if (typeof s[k] === 'string' && s[k].trim()) cfg[k] = s[k].trim().slice(0, 300);
  if (cfg.phoneAccess && !cfg.accessCode) cfg.accessCode = newCode();
  write();
  return clean;
}

// 8 characters without look-alikes (no 0/O, 1/l/I)
const newCode = () => Array.from(crypto.randomBytes(8), (b) => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');

// A phone that typed the right code gets a long random pass, remembered across restarts (newest 5 kept).
export function addSession() {
  const token = crypto.randomBytes(24).toString('hex');
  cfg.sessions = [...cfg.sessions, token].slice(-5);
  write();
  return token;
}
export const sameText = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

export function loadSettings() {
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    Object.assign(cfg, cleanSettings(saved));
    if (typeof saved.accessCode === 'string') cfg.accessCode = saved.accessCode;
    for (const k of SECRETS) if (typeof saved[k] === 'string' && saved[k]) cfg[k] = saved[k];
    if (Array.isArray(saved.sessions)) cfg.sessions = saved.sessions.filter((t) => typeof t === 'string').slice(-5);
  } catch {} // no file yet: defaults stand
}

// Free space on the project's disk, in GB.
export const freeGb = () => { const s = fs.statfsSync(root); return (s.bavail * s.bsize) / 1e9; };
