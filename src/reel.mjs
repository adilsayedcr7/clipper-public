import fs from 'node:fs';
import path from 'node:path';
import { cfg, root, SHAPES } from './config.mjs';
import { run } from './recorder.mjs';
import { buildAss, wordsFromWhisper, wordsFromPhrases, PRESETS } from './captions.mjs';
import { hookEvents } from './hooks.mjs';
import { isolateVoices, demucsReady } from './isolate.mjs';
import { speechRuns, readSamples, snapToOnsets, trimEnds, clampLongWords, dropSilentWords, keepRanges, keepLength, remapWords, toOutputTime } from './align.mjs';
import { emphasisPeaks } from './punch.mjs';
import { applyBreaks, applyDrops, applyShifts } from '../ui/captionstyle.mjs';
import { templateEvents, captionOverride } from './templates.mjs';
import { findCam } from './cam.mjs';
import { layoutOf } from '../ui/geometry.mjs';
import { renderArgs, maskArgs, maskName } from './layouts.mjs';
import { cleanLook, defaultLook, layoutFor } from './look.mjs';
import { log } from './log.mjs';

export const ffprobe = cfg.ffmpeg.replace(/ffmpeg$/, 'ffprobe');
let whisperBusy = false;
export function isWhisperBusy() { return whisperBusy; }

// The size a video is drawn at. Phone cameras store frames sideways and add a rotation note (a `rotate` tag, or a display
// matrix in the side data); ffmpeg turns the picture upright before any filter sees it, so a quarter turn swaps width and height.
export function displaySize(v) {
  const rot = Number(v.tags?.rotate ?? v.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? 0) || 0;
  const swap = Math.abs(rot) % 180 === 90;
  return { w: swap ? v.height : v.width, h: swap ? v.width : v.height };
}

// { w, h, fps, duration, hasAudio } of a video file. w and h are the upright picture's size.
export async function probe(input) {
  const { stdout } = await run(ffprobe, ['-v', 'error', '-show_entries', 'stream=codec_type,width,height,r_frame_rate:stream_tags=rotate:stream_side_data=rotation:format=duration', '-of', 'json', input]);
  const j = JSON.parse(stdout);
  const v = j.streams.find((s) => s.codec_type === 'video');
  if (!v) throw new Error('no video stream in ' + path.basename(input));
  const [fn, fd] = String(v.r_frame_rate || '30/1').split('/').map(Number);
  return { ...displaySize(v), fps: fd ? +(fn / fd).toFixed(3) : 30, duration: Number(j.format.duration), hasAudio: j.streams.some((s) => s.codec_type === 'audio') };
}

// Speech in a video -> [{ start, end, text }]. perWord = one entry per word (captions), else per phrase.
// A file with no audio gives [].
// Model file for an accuracy choice. A bigger model that is not installed falls back to the fast one, which is kept.
export const WHISPER_MODELS = { fast: 'ggml-base.bin', accurate: 'ggml-small.bin', best: 'ggml-large-v3-turbo.bin' }; // best: 1.6 GB, about 1 s slower than accurate on a 10 s clip
export const VAD_MODEL = 'ggml-silero-v5.1.2.bin';
export function resolveWhisperModel(accuracy, dir = path.join(root, 'models')) {
  const want = path.join(dir, WHISPER_MODELS[accuracy] || WHISPER_MODELS.fast);
  if (fs.existsSync(want)) return want;
  const small = path.join(dir, WHISPER_MODELS.accurate);
  if (accuracy === 'best' && fs.existsSync(small)) return small; // the big model is not installed
  const fast = path.join(dir, WHISPER_MODELS.fast);
  return fs.existsSync(fast) ? fast : cfg.whisperModel;
}

// The whisper-cli arguments for one file. An English-only model (name ends .en.bin) always listens in English.
// The model name whisper.cpp wants for --dtw (word timing from the model's own attention), from the model file name; null for an unknown one.
export function dtwPreset(model) {
  const n = path.basename(model).replace(/^ggml-/, '').replace(/\.bin$/, '');
  const presets = { 'tiny': 'tiny', 'tiny.en': 'tiny.en', 'base': 'base', 'base.en': 'base.en', 'small': 'small', 'small.en': 'small.en', 'medium': 'medium', 'medium.en': 'medium.en', 'large-v3': 'large.v3', 'large-v3-turbo': 'large.v3.turbo' };
  return presets[n] || null;
}

export function buildWhisperArgs({ model, wav, out, perWord = true, lang = 'auto', translate = true, vadModel = null, aligned = false }) {
  const language = /\.en\.bin$/.test(model) ? 'en' : lang;
  // loose thresholds: with game sound under the voice, the stricter defaults dropped real words
  const args = ['-m', model, '-f', wav, '-oj', '-np', '-of', out, '-nth', '0.90', '-lpt', '-3', '-wt', '0.01', '-l', language];
  if (translate && language !== 'en') args.push('-tr'); // non-English speech becomes English text
  if (vadModel) args.push('--vad', '-vm', vadModel, '-vt', '0.30', '-vsd', '120'); // skip music and effects between speech
  const dtw = aligned && dtwPreset(model);
  if (dtw) args.push('-dtw', dtw, '-ml', '1', '-sow'); // one word per entry, timed by the model (wordsFromWhisper reads them)
  return args; // otherwise whole phrases: their words are timed from the phrase (see wordsFromPhrases)
}

// The audio is cleaned before Whisper hears it: rumble and hiss out, quiet speech lifted, loud shouting evened out.
export const SPEECH_FILTER = ['highpass=f=120', 'lowpass=f=3800', 'afftdn=nf=-25', 'dynaudnorm=f=150:g=15'].join(',');

// Speech in a video -> [{ start, end, text }]. perWord = one entry per word (captions), else per phrase.
// options: { captionLang, translate, whisperAccuracy } (default from settings), audioOnly for a sound file. A file with no audio gives [].
export async function transcribe(input, dir, perWord = true, options = {}) {
  if (!options.audioOnly && !(await probe(input)).hasAudio) return []; // audioOnly: the file is a sound file, with no picture to probe
  const base = path.join(dir, 'audio-' + process.hrtime.bigint());
  // Demucs keeps the human voices (game sound, music and gunfire are dropped). Without it, the sound is used as it is.
  let voices = null;
  if (options.isolate !== false && demucsReady()) {
    await run(cfg.ffmpeg, ['-y', '-loglevel', 'error', '-i', input, '-vn', '-ar', '44100', '-ac', '2', '-c:a', 'pcm_s16le', base + '.stereo.wav']);
    voices = await isolateVoices(base + '.stereo.wav', dir);
    fs.rmSync(base + '.stereo.wav', { force: true });
  }
  await run(cfg.ffmpeg, ['-y', '-loglevel', 'error', '-i', voices || input, '-vn', ...(voices || !options.denoise ? [] : ['-af', SPEECH_FILTER]), '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', base + '.wav']);
  if (voices) fs.rmSync(path.dirname(voices), { recursive: true, force: true }); // the separated tracks are large
  const vad = path.join(root, 'models', VAD_MODEL);
  const model = process.env.WHISPER_MODEL ? cfg.whisperModel : resolveWhisperModel(options.whisperAccuracy || cfg.whisperAccuracy);
  const args = buildWhisperArgs({
    model, wav: base + '.wav', out: base, perWord,
    lang: options.captionLang || cfg.captionLang,
    translate: options.translate ?? cfg.translate,
    aligned: (options.wordTiming || cfg.wordTiming) === 'aligned',
    vadModel: options.vad !== false && (options.wordTiming || cfg.wordTiming) !== 'aligned' && fs.existsSync(vad) ? vad : null, // aligned timing and VAD do not mix: with VAD the word times collapsed onto one moment (measured); silent words are dropped by dropSilentWords instead // vad:false is for tests: keeps every quiet word Whisper hears
  });
  whisperBusy = true;
  try {
    await run('whisper-cli', args, { maxBuffer: 1 << 26 });
  } finally {
    whisperBusy = false;
  }
  const json = JSON.parse(fs.readFileSync(base + '.json', 'utf8'));
  const alignedRun = args.includes('-dtw');
  let words = perWord && !alignedRun ? wordsFromPhrases(json) : wordsFromWhisper(json);
  if (perWord && words.length) { // each word starts on the real onset of sound near its guessed time
    const samples = await readSamples(base + '.wav');
    const onsets = speechRuns(samples, { maxGap: 0.03, minRun: 0.06 }).map((r) => r.start);
    words = snapToOnsets(words, onsets);
    const fineRuns = speechRuns(samples, { maxGap: 0.08, minRun: 0.05, rise: 8 });
    words = trimEnds(words, fineRuns, { tail: 0.04 }); // a caption ends when the speech does
    const runs = speechRuns(samples, { maxGap: 0.3, minRun: 0.06 });
    // Where the voice really is (from the voice-only sound), saved for shortening pauses: Whisper's word times drift by seconds, the sound does not.
    // peaks: the loud moments of the voice, for the punch-in. (An older speech.json is just the list of runs.)
    if (options.saveSpeech) fs.writeFileSync(path.join(dir, 'speech.json'), JSON.stringify({ runs: runs.map((r) => ({ start: +r.start.toFixed(3), end: +r.end.toFixed(3) })), peaks: emphasisPeaks(samples, runs) }));
    // Off by default: dropping words with no sound near them removed real lines ("Oh my god", "Stop the fucking vehicle") on the kaicenat clip.
    if (options.cleanWords === true) words = clampLongWords(dropSilentWords(words, runs));
  }
  fs.rmSync(base + '.wav'); fs.rmSync(base + '.json');
  return words;
}

// The words that fall inside the kept part of the footage, with times counted from the start of the kept part.
export function shiftWords(words, start, duration) {
  return words
    .map((w) => ({ ...w, start: w.start - start, end: w.end - start }))
    .filter((w) => w.end > 0 && w.start < duration)
    .map((w) => ({ ...w, start: Math.max(0, w.start), end: Math.min(duration, w.end) }));
}

// Draws every shape from `source` with `look` and puts the files in outDir. Nothing is replaced until a whole file is finished,
// so a failed or cancelled render leaves the previous reel as it was. Returns { files, layout }.
// endCard: { file, seconds, blend } of a campaign's end card, laid over the last seconds of every shape (see layouts.mjs endCardParts).
// Cwd for ffmpeg is outDir: the subtitles filter and the corner masks are found there by bare name.
export async function renderLook({ source, outDir, look, words, src, shapes = ['9:16'], extraCaptions = () => '', endCard = null }) {
  const start = look.start, duration = +((look.end ?? src.duration) - start).toFixed(3);
  const kept = shiftWords(applyShifts(applyDrops(applyBreaks(words, look.breakWords), look.dropWords), look.captionShift, look.wordShifts), start, duration); // removed captions are left out; the rest keep their times
  // Shorter pauses: the ranges of the clip to keep, judged on where the voice is (speech.json), not on word times. The captions move onto the shorter timeline.
  let speech = null; // where the voice is and where it is loud, saved when the captions were made
  if (look.removePauses || look.punchIn) {
    try { const d = JSON.parse(fs.readFileSync(path.join(outDir, 'speech.json'), 'utf8')); speech = { runs: Array.isArray(d) ? d : d.runs || [], peaks: d.peaks || [] }; } catch { /* an older clip: no record of the voice */ }
    if (!speech) log('Pauses and punch-ins not applied: this clip has no record of where the voice is. Re-sync the captions once to make it.');
  }
  const keep = look.removePauses && speech ? keepRanges(shiftWords(speech.runs, start, duration), duration) : null;
  const shown = keep ? keepLength(keep) : duration; // the reel's length
  const captionWords = keep ? remapWords(kept, keep) : kept;
  const punchTimes = look.punchIn && speech?.peaks.length ? speech.peaks.map((t) => t - start).filter((t) => t >= 0 && t < duration).map((t) => (keep ? toOutputTime(t, keep) : t)) : null; // reel time
  const files = [];
  let layout = look.layout;
  for (const shape of shapes) {
    const [W, H] = SHAPES[shape];
    const lay = layoutOf(look, src.w, src.h, W, H);
    layout = lay.layout;
    const over = captionOverride(look);
    const style = over.plainBoxes && ['pill', 'boxed', 'lime_box'].includes(look.captionStyle) ? 'plain' : look.captionStyle; // boxed looks assume a dark canvas
    const preset = PRESETS[style] || PRESETS.highlight;
    const top = look.captionPos === 'auto' && preset.middle && lay.layout !== 'template' ? Math.round(H * 0.42) : lay.captionTop; // a template keeps captions under its card
    const extra = [hookEvents(look.hook, { W, H, duration: shown }), lay.layout === 'template' ? templateEvents(look, { W, H, duration: shown }) : '', extraCaptions({ W, H, duration: shown })].filter(Boolean).join('\n');
    const ink = look.captionColor || over.ink;
    const box = look.captionBoxColor || undefined;
    fs.writeFileSync(path.join(outDir, 'caps.ass'), buildAss(look.captionStyle === 'none' ? [] : captionWords, top, W, H, true, { preset: style, font: look.captionFont || undefined, sizePx: look.captionSizePx || undefined, bold: look.captionBold, italic: look.captionItalic, underline: look.captionUnderline, strike: look.captionStrike, size: look.captionSize, ink, stroke: over.stroke, hl: over.hl, box, extra, staticText: look.captionStyle === 'none' ? '' : (look.staticCaption || '').trim(), duration: shown }));
    const out = `part-reel-${shape.replace(':', 'x')}.mp4`;
    const opts = { source: path.resolve(source), out, look, srcW: src.w, srcH: src.h, W, H, fps: src.fps, hasAudio: src.hasAudio, duration, start, keep, punch: punchTimes, normalize: cfg.normalizeLoudness, endCard: endCard?.file && fs.existsSync(endCard.file) ? { ...endCard, file: path.resolve(endCard.file) } : null };
    let plan = renderArgs({ ...opts, hardware: true });
    for (const m of plan.masks) await run(cfg.ffmpeg, maskArgs(m, maskName(m)), { cwd: outDir });
    try {
      await run(cfg.ffmpeg, plan.args, { cwd: outDir });
    } catch (e) {
      log('The hardware encoder failed, using the software encoder: ' + String(e.message).split('\n')[0].slice(0, 120));
      plan = renderArgs({ ...opts, hardware: false });
      await run(cfg.ffmpeg, plan.args, { cwd: outDir });
    }
    for (const m of plan.masks) fs.rmSync(path.join(outDir, maskName(m)), { force: true });
    files.push({ shape, out, name: `reel-${shape.replace(':', 'x')}.mp4` });
  }
  for (const f of ['caps.ass', 'frame.jpg']) fs.rmSync(path.join(outDir, f), { force: true });
  for (const f of files) fs.renameSync(path.join(outDir, f.out), path.join(outDir, f.name)); // the new reel replaces the old one only now
  return { files: files.map((f) => f.name), layout };
}

// input video -> one captioned reel per shape in outDir, in the default look. Returns { transcript, files, layout, words, look, src }.
export async function makeReel(input, outDir, { layout = cfg.layout, shapes = ['9:16'], camKey = null, words = null, vad = undefined } = {}) {
  const finalWords = words || (await transcribe(input, outDir, true, { saveSpeech: true, ...(vad !== undefined ? { vad } : {}) }));
  const src = await probe(input);
  const lookLayout = layoutFor(layout, cfg.reelDefaults?.layout); // stack or pip for the webcam family, fit or crop for the whole frame
  const wantStack = ['stack', 'pip'].includes(lookLayout) && shapes.some((s) => s !== '16:9');
  const cam = wantStack ? await findCam(input, outDir, { camKey, duration: src.duration }) : null;
  if (wantStack && !cam) log('No webcam found, using the fit layout for this clip.');
  const look = cleanLook({ layout: lookLayout, cam }, defaultLook(cfg), src.duration);
  const done = await renderLook({ source: input, outDir, look, words: finalWords, src, shapes });
  return { transcript: finalWords.map((w) => w.text).join(' '), files: done.files, layout: done.layout, words: finalWords, look, src };
}
