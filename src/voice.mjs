import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cfg, root } from './config.mjs';
import { run } from './recorder.mjs';
import { log } from './log.mjs';

const FAST_MODEL = path.join(root, 'models', 'ggml-base.bin');
const VAD_MODEL_PATH = path.join(root, 'models', 'ggml-silero-v5.1.2.bin');

// Lowercases, strips punctuation, collapses whitespace, and trims.
export function normalizePhraseText(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Finds the first trigger phrase in transcript entries (single or sliding windows up to 4 entries).
export function findTriggerHit(transcript, phrases) {
  if (!Array.isArray(transcript) || !transcript.length || !Array.isArray(phrases) || !phrases.length) return null;
  const targets = phrases
    .map((p) => ({ raw: p, norm: normalizePhraseText(p) }))
    .filter((p) => p.norm);
  if (!targets.length) return null;

  const norms = transcript.map((e) => normalizePhraseText(e?.text));
  for (let i = 0; i < transcript.length; i++) {
    if (!norms[i]) continue;
    for (let win = 1; win <= Math.min(4, transcript.length - i); win++) {
      if (!norms[i + win - 1]) continue;
      const windowNorm = norms.slice(i, i + win).filter(Boolean).join(' ');
      const padded = ` ${windowNorm} `;
      for (const t of targets) {
        if (padded.includes(` ${t.norm} `)) {
          const first = transcript[i];
          const last = transcript[i + win - 1];
          const s = Number(first?.start);
          const e = Number(last?.end);
          const at = Number.isFinite(s) && Number.isFinite(e) && e >= s
            ? +((s + e) / 2).toFixed(3)
            : (Number.isFinite(s) ? s : 0);
          return { phrase: t.raw, at };
        }
      }
    }
  }
  return null;
}

// Runs CPU-only whisper-cli (-ng -t 2) on a 16 kHz mono WAV and returns [{ start, end, text }].
export async function transcribeChunkCpu(wavPath, modelPath, vadModelPath) {
  const outBase = path.join(os.tmpdir(), `voice-${process.pid}-${process.hrtime.bigint()}`);
  const args = ['-ng', '-t', '2', '-m', modelPath, '-f', wavPath, '-oj', '-np', '-of', outBase, '-l', 'en'];
  if (vadModelPath && fs.existsSync(vadModelPath)) {
    args.push('--vad', '-vm', vadModelPath, '-vt', '0.30', '-vsd', '120');
  }
  try {
    await run('whisper-cli', args, { maxBuffer: 1 << 26, timeout: 30000 });
    const raw = fs.readFileSync(outBase + '.json', 'utf8');
    const json = JSON.parse(raw);
    const out = [];
    for (const s of json.transcription || []) {
      const text = String(s.text || '').trim();
      if (!text || /^[\[(*\u266a]/.test(text)) continue;
      const from = Number(s.offsets?.from);
      const to = Number(s.offsets?.to);
      if (!Number.isFinite(from) || !Number.isFinite(to)) continue;
      out.push({ start: from / 1000, end: to / 1000, text });
    }
    return out;
  } finally {
    fs.rmSync(outBase + '.json', { force: true });
  }
}

// Transcribes a WAV chunk on CPU and checks for any trigger phrase.
export async function scanWavForTrigger(wavPath, phrases, modelPath, vadModelPath) {
  const transcript = await transcribeChunkCpu(wavPath, modelPath, vadModelPath);
  return findTriggerHit(transcript, phrases);
}

const listSegments = (dir, segSec = cfg.segSec) => {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((f) => /^seg_\d+\.ts$/.test(f))
    .flatMap((f) => {
      const file = path.join(dir, f);
      const st = fs.statSync(file, { throwIfNoEntry: false });
      return st ? [{ n: parseInt(f.slice(4), 10), t: +((st.birthtimeMs > 0 ? st.birthtimeMs : st.mtimeMs - segSec * 1000) / 1000).toFixed(3), file }] : [];
    })
    .sort((a, b) => a.n - b.n);
};

// Polls rolling seg_*.ts files in dir, scans newest chunkSec audio on CPU, and fires onTrigger({ phrase, at }).
export function startVoiceTrigger({
  dir,
  phrases = cfg.voicePhrases,
  cooldownSec = cfg.voiceCooldownSec,
  chunkSec = cfg.voiceChunkSec,
  isWhisperBusy = () => false,
  onTrigger,
  pollMs = 4000,
}) {
  let stopped = false;
  let scanning = false;
  let lastTriggerAt = 0;
  let lastScannedSeg = -1;

  const tick = async () => {
    if (stopped || scanning) return;
    if (Date.now() - lastTriggerAt < cooldownSec * 1000) return;
    if (isWhisperBusy()) return;

    scanning = true;
    const stamp = `${process.pid}-${process.hrtime.bigint()}`;
    const listPath = path.join(os.tmpdir(), `voice-list-${stamp}.txt`);
    const wavPath = path.join(os.tmpdir(), `voice-chunk-${stamp}.wav`);
    try {
      const segs = listSegments(dir);
      if (!segs.length) return;
      const count = Math.max(1, Math.ceil(chunkSec / cfg.segSec));
      const picked = segs.slice(-count);
      const newestN = picked[picked.length - 1].n;
      if (newestN <= lastScannedSeg) return;

      const baseStartSec = picked[0].t;
      fs.writeFileSync(listPath, picked.map((s) => `file '${s.file}'`).join('\n'));
      await run(cfg.ffmpeg, ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', listPath, '-vn', '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', wavPath], { timeout: 15000 });

      const modelPath = fs.existsSync(FAST_MODEL) ? FAST_MODEL : cfg.whisperModel;
      const vadModelPath = VAD_MODEL_PATH;
      const hit = await scanWavForTrigger(wavPath, phrases, modelPath, vadModelPath);
      lastScannedSeg = newestN;

      if (hit && !stopped) {
        if (Date.now() - lastTriggerAt < cooldownSec * 1000) return;
        lastTriggerAt = Date.now();
        const atEpoch = baseStartSec + hit.at;
        if (typeof onTrigger === 'function') onTrigger({ phrase: hit.phrase, at: atEpoch });
      }
    } catch (e) {
      if (!stopped) log(`Voice trigger scan skipped: ${e.message}`);
    } finally {
      fs.rmSync(listPath, { force: true });
      fs.rmSync(wavPath, { force: true });
      scanning = false;
    }
  };

  const timer = setInterval(() => { tick(); }, pollMs);
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}
