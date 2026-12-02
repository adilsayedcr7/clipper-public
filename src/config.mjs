import { fileURLToPath } from 'node:url';

const num = (name, fallback) => Number(process.env[name] ?? fallback);
export const root = fileURLToPath(new URL('..', import.meta.url));

// output shapes by platform: [width, height]
export const SHAPES = { '9:16': [1080, 1920], '4:5': [1080, 1350], '16:9': [1920, 1080] };

export const cfg = {
  // recording
  segSec: 4,
  keepSec: 300, // disk guard: segments older than this are deleted
  quality: process.env.CLIP_QUALITY || 'best',
  phoneAccess: false, // when on, other devices may open the screen after typing accessCode
  accessCode: '',
  sessions: [],
  keepSource: true, // keep each clip's original footage so it can be edited later (adds about 40 MB per clip)
  normalizeLoudness: true, // every finished reel is evened to about -14 LUFS (loudnorm, last in the audio chain)
  minFreeGb: 5, // live clips are skipped when the disk has less free space than this
  secondOpinion: true, // a live chat spike is clipped only when the audio also jumps (src/judge.mjs)
  jumpPct: 50, // loudness jump the second opinion needs, in percent
  forcedPickMin: 20, // after this many minutes with no clip, the next spike skips the audio check (0 = never)
  // spike detection: starting values, tune per channel size
  windowSec: 5,
  baselineSec: 60,
  ratio: num('CLIP_RATIO', 3),
  minBurst: num('CLIP_MIN_BURST', 8),
  cooldownSec: num('CLIP_COOLDOWN', 90),
  minUniqueUsers: num('CLIP_MIN_USERS', 8), // a burst needs at least this many different people
  perUserCap: num('CLIP_USER_CAP', 3), // one person counts for at most this many messages in the window, so a spammer cannot fake a burst
  hourlyCap: num('CLIP_HOURLY_CAP', 20), // at most this many live clips an hour
  maxSpikeSec: num('CLIP_MAX_SPIKE', 0), // a spike that lasts this long is ended even if chat is still busy, so the next can fire (0 = off; Clipper Engine uses 300). Replay with tools/tune.mjs before turning it on
  hypeBonus: num('CLIP_HYPE_BONUS', 1), // multiplies the score of a burst that is mostly hype words, for ranking only (1 = off; Clipper Engine uses 1.25)
  spoilerWords: [], // words and phrases that earn a warning before posting; the owner's list lives in settings.json
  settleSec: num('CLIP_SETTLE', 45), // after a spike, wait this long and drop the clip if chat fell back (0 = off). 240 is what stream-clipper uses; to be tested
  settleRatio: num('CLIP_SETTLE_RATIO', 1), // chat after the spike must be at least this many times the chat before it. 1 drops only spikes that die at once; 1.5 dropped about half of all spikes on saved lacy and kaicenat logs (2026-11-19), so it stays 1 until tested
  chatLagSec: num('CHAT_LAG', 0), // the moment happened this many seconds before chat reacted; measure on a saved clip, 0 until then
  // clip window around the spike. Chat reacts late, so pre-roll is generous (a guess until tuned).
  preSec: num('CLIP_PRE', 30),
  postSec: num('CLIP_POST', 15),
  // reel
  shapes: ['9:16'],
  captionStyle: 'highlight', // highlight = the spoken word turns amber; plain = static lines
  layout: process.env.CLIP_LAYOUT || 'stack', // stack = streamer panel on top, gameplay below; fit = whole landscape frame scaled down. CLI: --stack / --fit
  stackFill: num('CLIP_STACK_FILL', 0.75), // share of the reel height the stacked panels use; the rest is black border
  zoom: num('CLIP_ZOOM', 1), // 1 = whole frame visible. Higher = bigger gameplay, but sides (often the facecam) get cut off
  // tools
  ai: process.env.CLIPPER_AI || 'claude', // claude | antigravity (Gemini API) | groq
  agyModel: process.env.AGY_MODEL || 'gemini-3.8-flash-medium', // only for chat-reader repairs, which need the agy command line
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiAudioModel: process.env.GEMINI_AUDIO_MODEL || 'gemini-3.1-flash-lite', // listens to a clip: about 3 s. gemini-flash-lite-latest found no other voices; gemini-flash-latest and 3.5-flash timed out or were busy (2026-11-19)
  geminiModel: process.env.GEMINI_MODEL || 'gemini-flash-lite-latest', // 1 to 2 s. The full flash models took over 10 s or hung in testing
  groqApiKey: process.env.GROQ_API_KEY || '',
  groqModel: process.env.GROQ_MODEL || 'openai/gpt-oss-20b',
  groqVisionModel: process.env.GROQ_VISION_MODEL || 'qwen/qwen3.8-27b',
  ffmpeg: process.env.FFMPEG || '/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg',
  whisperModel: process.env.WHISPER_MODEL || root + 'models/ggml-base.en.bin',
  reelDefaults: null, // the owner's defaults for new clips, set under Settings, Reel defaults (null = the built-in look)
  wordTiming: 'spread', // spread = a phrase's time shared out by letters (default, measured). aligned = whisper.cpp --dtw, each word timed by the model
  whisperAccuracy: 'best', // best = models/ggml-large-v3-turbo.bin (the Best and Spread reels, 2026-11-19). accurate = models/ggml-small.bin (falls back to base if it is missing). fast = models/ggml-base.bin. Tested: base turned "in the park" into "in the parking lot" when translating German
  captionLang: 'auto', // the spoken language, or 'auto' to detect it
  translate: true, // translate non-English speech into English captions
  smartModel: process.env.SMART_MODEL || 'sonnet', // webcam finding, edit plans, analytics. haiku drew the webcam box too narrow in testing
  claudeModel: process.env.CLAUDE_MODEL || 'haiku',
  outDir: process.env.CLIP_OUT_DIR || 'out',
  autoRecord: false, // master switch: record followed creators automatically when they go live (src/autowatch.mjs)
  followed: [], // followed creators, in priority order: { channel, autoRecord, campaign, campaignId }
  campaignOutDir: process.env.CLIP_CAMPAIGN_OUT_DIR || 'out/campaigns',
  voiceTrigger: false,
  voicePhrases: ['clip that', 'clip it', 'clipper'],
  voiceCooldownSec: 60,
  voiceChunkSec: 12,
};

// Languages the screen offers for the spoken audio (ISO codes Whisper understands).
export const CAPTION_LANGS = ['auto', 'en', 'es', 'fr', 'de', 'hi', 'ja', 'pt', 'it'];
