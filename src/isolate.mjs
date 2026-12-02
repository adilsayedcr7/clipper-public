// Keeps the human voices and drops the rest (game sound, music, gunfire) before transcription, with Demucs (MIT licence,
// installed in models/demucs). If Demucs is not installed, or fails, the caller uses the unseparated sound: nothing breaks.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { root } from './config.mjs';

export const DEMUCS = {
  py: path.join(root, 'models', 'demucs', 'venv', 'bin', 'python'),
  torch: path.join(root, 'models', 'demucs', 'torch'),
};
export const demucsReady = () => fs.existsSync(DEMUCS.py);

// wav (any rate, stereo ok) -> path of a vocals-only wav inside dir, or null when Demucs is missing or fails.
export function isolateVoices(wav, dir) {
  if (!demucsReady()) return Promise.resolve(null);
  return new Promise((resolve) => {
    execFile(DEMUCS.py, ['-m', 'demucs.separate', '-n', 'htdemucs', '--two-stems=vocals', '-o', dir, wav],
      { env: { ...process.env, TORCH_HOME: DEMUCS.torch }, timeout: 600000, maxBuffer: 1 << 24 }, (err) => {
        if (err) return resolve(null);
        const name = path.basename(wav, path.extname(wav));
        const out = path.join(dir, 'htdemucs', name, 'vocals.wav');
        resolve(fs.existsSync(out) ? out : null);
      });
  });
}
