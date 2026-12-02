// Captions for the streamer's voice only, decided on this Mac (nothing leaves it). The clip's speech is cut into runs, tools/speaker_cluster.py
// groups the runs by voice (SpeechBrain ECAPA, models/speaker), and the words of the other voices become "removed captions" (look.dropWords).
// The owner marks which voice is the streamer once; its fingerprint is saved per channel (logs/voice-<channel>.json) and found again in later clips.
// Without the speaker environment nothing happens. Limit: the fingerprints are taken from the original sound, so loud game audio can blur them.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { root, cfg } from './config.mjs';
import { askGeminiAudio } from './ai.mjs';
import { wordKey } from '../ui/captionstyle.mjs';

const PY = path.join(root, 'models', 'speaker', 'venv', 'bin', 'python');
export const speakerReady = () => fs.existsSync(PY) && fs.existsSync(path.join(root, 'models', 'speaker', 'ecapa', 'embedding_model.ckpt'));
const profileFile = (key) => path.join(root, 'logs', `voice-${String(key || 'none').replace(/[^A-Za-z0-9_-]/g, '_')}.json`);

// words -> speech runs [[start, end]]: a pause over `gap` seconds, or a run over `max` seconds, starts a new one.
export function speechSegments(words, gap = 0.6, max = 10) {
  const segs = [];
  for (const w of words) {
    const s = segs[segs.length - 1];
    if (s && w.start - s[1] <= gap && w.end - s[0] <= max) s[1] = Math.max(s[1], w.end); else segs.push([w.start, w.end]);
  }
  return segs;
}

// The voice (cluster number) of each word: the run it falls in, by its midpoint. Words outside every run get null.
export function voiceOfWord(w, segments) {
  const m = (w.start + w.end) / 2;
  const s = segments.find((x) => m >= x.start - 0.01 && m <= x.end + 0.01);
  return s ? s.cluster : null;
}

// Word keys to remove so only `voice` is captioned. A word with no known voice stays.
export function dropKeysFor(words, segments, voice) {
  return words.filter((w) => { const v = voiceOfWord(w, segments); return v !== null && v !== voice; }).map(wordKey);
}

// A short description of each voice for the screen: how long it speaks and a few of its words.
export function describeVoices(words, result) {
  return result.seconds.map((sec, id) => ({
    id, seconds: +sec.toFixed(1),
    sample: words.filter((w) => voiceOfWord(w, result.segments) === id).slice(0, 8).map((w) => w.text).join(' '),
  }));
}

const run = (file, args, opts) => new Promise((resolve, reject) => execFile(file, args, opts, (e, out, err) => (e ? reject(new Error(String(err || e.message).slice(-300))) : resolve(out))));

// Finds the voices in a clip's saved footage. Saves speakers.json beside it and returns { voices, streamer, by, drop }.
export async function findVoices(dir, words, channelKey) {
  if (!speakerReady()) throw new Error('Voice matching is not installed on this Mac (models/speaker).');
  const segs = speechSegments(words);
  if (!segs.length) throw new Error('This clip has no speech.');
  const tmp = path.join(dir, 'speaker-' + process.hrtime.bigint());
  try {
    await run(cfg.ffmpeg, ['-y', '-loglevel', 'error', '-i', path.join(dir, 'source.mp4'), '-vn', '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', tmp + '.wav']);
    fs.writeFileSync(tmp + '.segs.json', JSON.stringify(segs));
    await run(PY, [path.join(root, 'tools', 'speaker_cluster.py'), tmp + '.wav', tmp + '.segs.json', tmp + '.out.json', profileFile(channelKey)], { cwd: root, timeout: 300000 });
    const result = JSON.parse(fs.readFileSync(tmp + '.out.json', 'utf8'));
    fs.writeFileSync(path.join(dir, 'speakers.json'), JSON.stringify(result));
    return summary(words, result, result.streamer);
  } finally {
    for (const s of ['.wav', '.segs.json', '.out.json']) fs.rmSync(tmp + s, { force: true });
  }
}

const summary = (words, result, streamer) => ({ voices: describeVoices(words, result), streamer, by: result.by, drop: dropKeysFor(words, result.segments, streamer) });

// The owner says voice `id` is the streamer: remember its fingerprint for this channel and return the captions to remove.
export function markStreamer(dir, words, id, channelKey) {
  const result = JSON.parse(fs.readFileSync(path.join(dir, 'speakers.json'), 'utf8'));
  if (!Number.isInteger(id) || id < 0 || id >= result.centers.length) throw new Error('unknown voice');
  fs.mkdirSync(path.dirname(profileFile(channelKey)), { recursive: true });
  fs.writeFileSync(profileFile(channelKey), JSON.stringify({ center: result.centers[id] }));
  return summary(words, result, id);
}

// ---- the AI check: Gemini listens to the clip, says which captioned words are not the streamer, and fixes misheard words ----
// Sends the clip's AUDIO to Google (only when the owner presses the button). Any failure changes nothing.
export const aiPrompt = (words) => `This is audio from a live stream clip. The streamer is the main person talking live into the microphone, reacting to the game. Other voices (game characters, NPCs, in-game phone or GPS voices, other players, videos, music lyrics) are NOT the streamer.
Below is a transcript made by a speech recogniser, one word per line: index, start second, word. It contains mistakes: misheard words, and words that nobody said.
Return JSON with two lists:
"not_streamer": indices of words that are NOT spoken by the streamer at that moment, including words where nobody is speaking.
"fixes": [{"i": index, "text": the word actually said}] for words that were misheard. One word replaces one word: never merge or split words, keep the language spoken.
Listen to the audio; do not guess from the text.

${words.map((w, i) => `${i}\t${w.start.toFixed(1)}\t${w.text}`).join('\n')}`;

// The AI's answer -> word keys to remove. Only whole numbers that point at a real word count.
export function dropKeysFromAi(words, answer) {
  const list = Array.isArray(answer?.not_streamer) ? answer.not_streamer : [];
  return [...new Set(list.filter((i) => Number.isInteger(i) && i >= 0 && i < words.length))].map((i) => wordKey(words[i]));
}

// Words with the AI's spelling fixes applied (times unchanged). Only a real index and a short plain word count; returns { words, fixed }.
export function applyFixes(words, answer) {
  const out = words.map((w) => ({ ...w })); let fixed = 0;
  for (const f of Array.isArray(answer?.fixes) ? answer.fixes : []) {
    const t = typeof f?.text === 'string' ? f.text.replace(/[\u0000-\u001f{}\\]/g, '').trim().slice(0, 30) : '';
    if (!(Number.isInteger(f?.i) && f.i >= 0 && f.i < out.length && t && !/\s/.test(t))) continue;
    const old = out[f.i].text, tail = /[.,!?;:]+$/.exec(old)?.[0] || ''; // keep the punctuation the word already had
    const next = /[.,!?;:]$/.test(t) ? t : t + tail;
    if (next !== old) { out[f.i].text = next; fixed++; }
  }
  return { words: out, fixed };
}

async function askAi(dir, words) {
  const mp3 = path.join(dir, 'ai-' + process.hrtime.bigint() + '.mp3');
  try {
    await run(cfg.ffmpeg, ['-y', '-loglevel', 'error', '-i', path.join(dir, 'source.mp4'), '-vn', '-ar', '16000', '-ac', '1', '-c:a', 'libmp3lame', '-b:a', '48k', mp3]);
    return await askGeminiAudio(aiPrompt(words), mp3);
  } finally { fs.rmSync(mp3, { force: true }); }
}

// Listens, saves the spelling fixes into words.json (the first version is kept once as words.orig.json), and returns the captions to remove.
// stillKeys (optional): word keys whose mouth was still; when given, only words the AI flagged AND the mouth confirms are removed.
export async function aiVoices(dir, words, stillFor = null) {
  const answer = await askAi(dir, words);
  const { words: fixedWords, fixed } = applyFixes(words, answer);
  if (fixed) {
    const orig = path.join(dir, 'words.orig.json');
    if (!fs.existsSync(orig)) fs.copyFileSync(path.join(dir, 'words.json'), orig);
    fs.writeFileSync(path.join(dir, 'words.json'), JSON.stringify(fixedWords));
  }
  let drop = dropKeysFromAi(fixedWords, answer);
  if (stillFor) { const still = new Set(await stillFor(fixedWords)); drop = drop.filter((k) => still.has(k)); }
  return { drop, voices: [], streamer: null, by: stillFor ? 'ai+mouth' : 'ai', removed: drop.length, fixed };
}
