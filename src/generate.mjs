// Generate: a 9:16 short made from one prompt. The AI writes a script in beats, the Mac reads it aloud, Whisper times the words,
// and ffmpeg draws the picture (moving gradients, noise, scanlines: no stock footage) with the words burned in.
// The pieces below are pure where they can be, so tests run them without the AI, the speech engine or Whisper.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { cfg, root } from './config.mjs';
import { run } from './recorder.mjs';
import { askClaude, jsonFrom } from './ai.mjs';
import { transcribe, ffprobe } from './reel.mjs';
import { buildAss, PRESETS } from './captions.mjs';
import { wrap } from './hooks.mjs';
import { writeCopy, copyToMarkdown } from './copy.mjs';
import { heuristicScore } from './insta.mjs';
import { humanize } from '../ui/instatext.mjs';
import { GEN_SAMPLE_TEXT } from '../ui/genchoices.mjs';
import { outRoot, stampNow } from './pipeline.mjs';
import { Bad } from './studio.mjs';
import { STYLE_DEFS, W, H, FPS } from './genstyles.mjs';
import { log } from './log.mjs';
import { LOUDNORM } from './layouts.mjs';

export { W, H, FPS };
export const MAX_PROMPT = 200;
export const SPEECH_RATE = 185; // words a minute, the same for every voice (the Mac voices; Kokoro has its own speed)
export const MIN_WORDS = 60, MAX_WORDS = 130; // about 20 s to 45 s when read aloud at that rate

// The styles: label, hint, caption look, headline tags and colours (see src/genstyles.mjs for the ffmpeg recipes).
export const STYLES = Object.fromEntries(Object.entries(STYLE_DEFS).map(([id, d]) => [id, { label: d.label, hint: d.hint, caption: d.caption, title: d.title, typewriter: d.typewriter, titleScale: d.titleScale, colors: d.colors, wave: d.wave }]));

// A request body -> { prompt, style, voice }, or a Bad (400) saying what is wrong.
export function cleanGenerate(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw new Bad('send a JSON object');
  const prompt = String(b.prompt ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (prompt.length < 3) throw new Bad('write a topic, a quote or a prompt of a few words');
  if (prompt.length > MAX_PROMPT) throw new Bad(`keep the prompt under ${MAX_PROMPT} characters`);
  const style = b.style === undefined ? 'auto' : b.style; // auto: the AI picks a look that fits the topic
  if (style !== 'auto' && !STYLES[style]) throw new Bad('unknown style');
  const voice = b.voice === undefined ? 'default' : b.voice;
  if (!validVoiceName(voice)) throw new Bad('unknown voice');
  return { prompt, style, voice };
}

// ---- the script ----
export const scriptPrompt = (prompt) => `You write scripts for 30 to 45 second vertical videos that are read aloud. Reply with ONE JSON object and nothing else.
Shape: {"beats": [{"text": "...", "visualText": "..."}]}
Rules: 4 or 5 beats. The first beat is a hook that makes people keep watching. All "text" together is 80 to 110 words (never more than 120) of plain, spoken English, short sentences, no emoji, no hashtags, no stage directions. "visualText" is the 2 to 4 word headline shown on screen for that beat, in capital letters.
Topic: ${prompt}`;

const stripBad = (t, n) => String(t ?? '').replace(/[\u0000-\u001f\u007f{}\\]/g, ' ').replace(/\p{Extended_Pictographic}/gu, '').replace(/\s+/g, ' ').trim().slice(0, n);

// The AI's reply -> { beats: [{ text, visualText }] }. Throws if it cannot be used.
export function parseScript(reply) {
  const obj = jsonFrom(reply);
  if (!Array.isArray(obj.beats) || obj.beats.length < 3 || obj.beats.length > 7) throw new Error('the script needs 3 to 7 beats');
  const beats = obj.beats.map((b, i) => {
    const text = humanize(stripBad(b?.text, 400));
    if (text.split(' ').length < 3) throw new Error(`beat ${i + 1} has no words to say`);
    return { text, visualText: stripBad(b?.visualText, 40).toUpperCase() };
  });
  const total = beats.reduce((n, b) => n + b.text.split(' ').length, 0);
  if (total < MIN_WORDS) throw new Error(`the script is too short (${total} words, at least ${MIN_WORDS})`);
  if (total > MAX_WORDS) throw new Error(`the script is too long (${total} words, at most ${MAX_WORDS})`);
  return { beats };
}

// ---- timing ----
// When each beat starts and ends. Words from Whisper are matched to the script by position; when Whisper heard a very different
// number of words, the beats share the time by how long their text is.
export function beatTimes(beats, words, duration) {
  const counts = beats.map((b) => b.text.split(/\s+/).filter(Boolean).length);
  const total = counts.reduce((a, b) => a + b, 0);
  const useWords = words.length >= beats.length && Math.abs(words.length - total) <= total * 0.25;
  const starts = [];
  if (useWords) {
    let cum = 0;
    counts.forEach((c, i) => { starts.push(i === 0 ? 0 : words[Math.min(words.length - 1, Math.round((cum / total) * words.length))].start); cum += c; });
  } else {
    const chars = beats.map((b) => b.text.length), sum = chars.reduce((a, b) => a + b, 0);
    let cum = 0;
    chars.forEach((c) => { starts.push((cum / sum) * duration); cum += c; });
  }
  // strictly increasing, inside the video
  for (let i = 1; i < starts.length; i++) starts[i] = Math.min(Math.max(starts[i], starts[i - 1] + 0.3), duration - 0.1 * (starts.length - i));
  return beats.map((b, i) => ({ ...b, start: +starts[i].toFixed(3), end: +(starts[i + 1] ?? duration).toFixed(3) }));
}

// ---- the words on screen ----
const stamp = (s) => { const cs = Math.round(Math.max(0, s) * 100); return `${Math.floor(cs / 360000)}:${String(Math.floor(cs / 6000) % 60).padStart(2, '0')}:${String(Math.floor(cs / 100) % 60).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`; };

// The big headline of each beat, as subtitle events above the captions. Retro Terminal types it out letter by letter.
export function titleEvents(beats, style) {
  const st = STYLES[style] || STYLES.neon_cyber;
  return beats.filter((b) => b.visualText).map((b) => {
    const text = stripBad(b.visualText, 40).toUpperCase();
    const lines = wrap(text, 14).slice(0, 2);
    const fs = Math.round((Math.max(...lines.map((l) => l.length)) > 10 ? 96 : 120) * (st.titleScale || 1));
    let body = lines.join('\\N');
    if (st.typewriter) {
      const chars = [...lines.join('')].length, cs = Math.max(2, Math.round((Math.min(b.end - b.start, 3) * 0.5 * 100) / Math.max(1, chars)));
      body = lines.map((l) => [...l].map((c) => `{\\k${cs}}${c}`).join('')).join('\\N');
    }
    const fade = st.typewriter ? '' : '\\fad(150,200)';
    return `Dialogue: 2,${stamp(b.start)},${stamp(b.end)},Cap,{\\an5\\pos(${W / 2},${Math.round(H * 0.3)})\\fs${fs}${st.title}${st.typewriter ? '\\2a&HFF&' : ''}${fade}}${body}`;
  }).join('\n');
}

// ---- the picture and the sound ----
const f3 = (n) => +Number(n).toFixed(3);

// { source: the lavfi generator, filter: from [0:v] to [v], wave }. Every style is built from ffmpeg's own generators.
// wave: the filter also reads [wv], a copy of the voice (the oscilloscope draws it).
export function buildGenerateVideo({ style, duration, captions = 'caps.ass' }) {
  const def = STYLE_DEFS[style];
  if (!def) throw new Bad('unknown style');
  return { ...def.build(f3(duration), `format=yuv420p,subtitles=${captions}[v]`), wave: !!def.wave };
}

// The voice (input 1) padded to the full length, over a quiet two-note bed with a riser in the last two seconds. -> [aout]
export function buildGenerateAudio({ duration, wave = false, normalize = false }) {
  const D = f3(duration), r = f3(Math.max(0, D - 2));
  const bed = `aevalsrc='0.035*sin(2*PI*110*t)+0.02*sin(2*PI*165.5*t)+0.12*sin(2*PI*(260+520*(t-${r})/2)*t)*between(t,${r},${D})*(t-${r})/2':s=44100:d=${D}`;
  return { bed, filter: `[1:a]${wave ? 'asplit=2[a1][wv];[a1]' : ''}apad=pad_dur=${D}[vo];[2:a]anull[bed];[vo][bed]amix=inputs=2:duration=longest:normalize=0,atrim=0:${D}${normalize ? ',' + LOUDNORM : ''}[aout]` };
}

export function generateArgs({ style, speech, duration, out, hardware = true, captions = 'caps.ass', normalize = false }) {
  const v = buildGenerateVideo({ style, duration, captions }), a = buildGenerateAudio({ duration, wave: v.wave, normalize });
  const encode = hardware ? ['-c:v', 'h264_videotoolbox', '-a53cc', '0', '-b:v', '8M'] : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20'];
  return ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', v.source, '-i', speech, '-f', 'lavfi', '-i', a.bed,
    '-filter_complex', `${v.filter};${a.filter}`, '-map', '[v]', '-map', '[aout]', '-t', String(f3(duration)),
    ...encode, '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', out];
}

// Draws the reel from a finished voice track. dir holds speech.wav; the reel is written to dir/out (default reel-9x16.mp4).
export async function renderGenerated({ dir, style, words, beats, duration, speech, out = 'reel-9x16.mp4' }) {
  const st = STYLES[style];
  if (!st) throw new Bad('unknown style');
  const ass = buildAss(words, Math.round(H * 0.62), W, H, true, { preset: PRESETS[st.caption] ? st.caption : 'hormozi', size: 'M', ink: st.colors?.ink, stroke: st.colors?.stroke, hl: st.colors?.hl, extra: titleEvents(beats, style) });
  fs.writeFileSync(path.join(dir, 'caps.ass'), ass);
  const part = 'part-' + out;
  const go = (hardware) => run(cfg.ffmpeg, generateArgs({ style, speech: path.resolve(speech), duration, out: part, hardware, normalize: cfg.normalizeLoudness }), { cwd: dir });
  try { await go(true); } catch (e) {
    log('The hardware encoder failed, using the software encoder: ' + String(e.message).split('\n')[0].slice(0, 120));
    await go(false);
  }
  fs.rmSync(path.join(dir, 'caps.ass'), { force: true });
  fs.renameSync(path.join(dir, part), path.join(dir, out));
}

// ---- the voice ----
const audioSeconds = async (file) => Number((await run(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file])).stdout);

// ---- the voices ----
// Two engines. Kokoro is an open speech model that runs on this Mac (installed in models/kokoro): it gives the natural voices.
// The Mac's own `say` keeps one voice, Ava (Premium); the other Mac voices sounded robotic. An unknown `say` voice silently
// speaks in the default one, so a Mac voice is checked against `say -v ?` before use.
const KOKORO_DIR = path.join(root, 'models', 'kokoro');
const KOKORO = { py: path.join(KOKORO_DIR, 'venv', 'bin', 'python'), script: path.join(root, 'tools', 'kokoro_say.py'), model: path.join(KOKORO_DIR, 'kokoro-v1.0.onnx'), voices: path.join(KOKORO_DIR, 'voices-v1.0.bin') };
const kokoroReady = () => Object.values(KOKORO).every((f) => fs.existsSync(f));
export const KOKORO_SPEED = 0.85; // at 1.0 Kokoro reads about 3.6 words a second: this matches the pace of the script length limits
export const KOKORO_VOICES = [['af_heart', 'Heart'], ['af_bella', 'Bella'], ['af_nicole', 'Nicole'], ['af_sarah', 'Sarah'], ['af_nova', 'Nova'], ['am_michael', 'Michael'], ['am_adam', 'Adam'], ['am_fenrir', 'Fenrir'], ['am_onyx', 'Onyx'], ['bf_emma', 'Emma'], ['bm_george', 'George'], ['bm_fable', 'Fable']];
const kokoroLabel = (id, name) => `${name} \u00b7 ${id[0] === 'b' ? 'UK' : 'US'} ${id[1] === 'f' ? 'woman' : 'man'}`;
const MAC_VOICES = new Set(['Ava (Premium)']);
const REGION = { en_US: 'US', en_GB: 'UK', en_AU: 'Australia', en_IN: 'India', en_IE: 'Ireland', en_ZA: 'South Africa' };

// The Mac voices we keep, out of `say -v ?` (lines like "Ava (Premium)  en_US  # Hello! My name is Ava.").
export function parseVoices(stdout) {
  return String(stdout).split('\n').map((l) => {
    const m = l.match(/^(.+?)\s+([a-z]{2,3}_[A-Z]{2})\s/);
    return m && MAC_VOICES.has(m[1].trim()) ? { name: m[1].trim(), locale: m[2], label: `${m[1].trim()} \u00b7 ${REGION[m[2]] || m[2]}` } : null;
  }).filter(Boolean);
}
// Best first: the Kokoro voices (when installed), then Ava.
export async function availableVoices() {
  const out = kokoroReady() ? KOKORO_VOICES.map(([id, name]) => ({ name: 'kokoro:' + id, locale: id[0] === 'b' ? 'en_GB' : 'en_US', label: kokoroLabel(id, name) })) : [];
  try { out.push(...parseVoices((await run('say', ['-v', '?'])).stdout)); } catch { /* no speech engine: no Mac voice */ }
  return out;
}
export const SAMPLE_TEXT = GEN_SAMPLE_TEXT;

// Any voice name is fine here; this only checks the shape, so no request can add a flag or a path to a command.
// "default" means the best voice there is.
export const validVoiceName = (v) => v === 'default' || (typeof v === 'string' && (/^kokoro:[a-z]{2}_[a-z]+$/.test(v) || /^[A-Za-z][A-Za-z0-9 ().'-]{0,59}$/.test(v)));

async function pickVoice(voice) {
  if (!validVoiceName(voice)) throw new Bad('unknown voice');
  const list = await availableVoices();
  if (voice === 'default') return list[0]?.name ?? 'default';
  if (!list.some((v) => v.name === voice)) throw new Bad(`The voice ${voice} is not available. Pick another.`);
  return voice;
}

// Reads `text` aloud into dir/speech.wav (44.1 kHz, mono). The text goes in through a file, never the command line.
async function synth(text, voice, dir) {
  const v = await pickVoice(voice);
  const txt = path.join(dir, 'speech.txt'), raw = path.join(dir, v.startsWith('kokoro:') ? 'speech.raw.wav' : 'speech.aiff'), wav = path.join(dir, 'speech.wav');
  fs.writeFileSync(txt, text);
  try {
    if (v.startsWith('kokoro:')) await run(KOKORO.py, [KOKORO.script, KOKORO.model, KOKORO.voices, txt, v.slice(7), String(KOKORO_SPEED), raw]);
    else await run('say', [...(v === 'default' ? [] : ['-v', v]), '-r', String(SPEECH_RATE), '-o', raw, '-f', txt]); // no --data-format: it makes `say` fail for .aiff here
    await run(cfg.ffmpeg, ['-y', '-loglevel', 'error', '-i', raw, '-ar', '44100', '-ac', '1', wav]);
  } catch (e) { throw new Bad('The voice could not read the script aloud: ' + String(e.message).split('\n')[0].slice(0, 120)); }
  finally { fs.rmSync(txt, { force: true }); fs.rmSync(raw, { force: true }); }
  return wav;
}

// A short clip of a voice saying `text`, as wav bytes, for the speaker buttons.
export async function voiceSample(voice, text = SAMPLE_TEXT) {
  const clean = stripBad(text || SAMPLE_TEXT, 200) || SAMPLE_TEXT;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipper-voice-'));
  try { return fs.readFileSync(await synth(clean, voice, dir)); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

export async function sayToWav(text, voice, dir) {
  const wav = await synth(text, voice, dir);
  return { wav, duration: await audioSeconds(wav) };
}

// Tries again when a step fails (a busy AI service, an unusable reply), waiting a little longer each time.
export async function withRetry(fn, { tries = 3, wait = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  let last;
  for (let i = 0; i < tries; i++) {
    try { return await fn(); } catch (e) {
      last = e;
      if (i < tries - 1) { log(`Generate: that step failed (${String(e.message).split('\n')[0].slice(0, 100)}), trying again`); await wait(3000 * (i + 1)); }
    }
  }
  throw last;
}

// "Let AI decide": the AI picks the look that fits the topic. Any trouble gives the default look.
export async function pickStyle(prompt, ask = askClaude) {
  const list = Object.entries(STYLES).map(([id, s]) => `${id}: ${s.hint}`).join('\n');
  try {
    const o = jsonFrom(await ask(`Pick the visual style that best fits this short video topic. Reply with ONE JSON object and nothing else: {"style": "<id>"}.\nStyles:\n${list}\nTopic: ${prompt}`, { json: true }));
    if (STYLES[o.style]) return o.style;
    throw new Error('not a style: ' + String(o.style).slice(0, 30));
  } catch (e) {
    log('Generate: the AI did not pick a style, using the default: ' + String(e.message).split('\n')[0].slice(0, 100));
    return 'neon_cyber';
  }
}

// ---- the whole job ----
// deps (for tests): ask, speak, listen, copy, root. Returns the clip's folder name. A failed job leaves no folder behind.
export async function generateReel(opts, deps = {}) {
  let { prompt, style, voice } = cleanGenerate(opts);
  const { ask = askClaude, speak = sayToWav, copy = writeCopy, root = outRoot, wait } = deps;
  const listen = deps.listen || ((wav, dir) => transcribe(wav, dir, true, { audioOnly: true, captionLang: 'en', translate: false }));
  const name = 'generated-' + stampNow();
  const dir = path.join(root, name);
  fs.mkdirSync(dir, { recursive: true });
  try {
    log(`Generate: writing the script for "${prompt}"`);
    const script = await withRetry(async () => parseScript(await ask(scriptPrompt(prompt), { json: true })), { wait });
    const text = script.beats.map((b) => b.text).join(' ');
    if (style === 'auto') { style = await pickStyle(prompt, ask); log(`Generate: the AI chose the ${STYLES[style].label} style`); }
    log('Generate: reading it aloud');
    const speech = await speak(text, voice, dir);
    const duration = f3(speech.duration + 1.2); // a short silence at the end for the riser
    log('Generate: timing the words');
    const words = await listen(speech.wav, dir);
    const beats = beatTimes(script.beats, words, duration);
    log('Generate: drawing the video');
    await renderGenerated({ dir, style, words, beats, duration, speech: speech.wav });
    const cp = await copy({ topic: prompt, channel: '', transcript: text, chat: '', vertical: true });
    if (cp) fs.writeFileSync(path.join(dir, 'copy.md'), copyToMarkdown(cp));
    const insta = { duration, score: heuristicScore({ topic: prompt, transcript: text, words, duration, hook: script.beats[0].visualText, layout: 'fit', captionStyle: STYLES[style].caption }) };
    fs.writeFileSync(path.join(dir, 'script.json'), JSON.stringify({ prompt, style, voice, beats }, null, 2));
    fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({
      source: 'generated', channel: null, topic: prompt, layout: 'fit', files: ['reel-9x16.mp4'], transcript: text, copy: cp, insta,
      generated: { prompt, style, voice, beats: beats.length }, created: new Date().toISOString(), rendered: Date.now(),
    }, null, 2));
    fs.rmSync(path.join(dir, 'speech.wav'), { force: true });
    log(`DONE  out/${name}  (generated, ${duration.toFixed(0)} s)`);
    return name;
  } catch (e) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw e;
  }
}
