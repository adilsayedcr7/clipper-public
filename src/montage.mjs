import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { cfg } from './config.mjs';
import { run } from './recorder.mjs';
import { probe, transcribe } from './reel.mjs';
import { askClaude, jsonFrom } from './ai.mjs';
import { log } from './log.mjs';

// Shot lengths (seconds) of a video, from ffmpeg scene-change detection.
export async function shotLengths(file, duration) {
  const stderr = await new Promise((resolve, reject) => {
    const p = spawn(cfg.ffmpeg, ['-hide_banner', '-i', file, '-vf', "select='gt(scene,0.3)',showinfo", '-an', '-f', 'null', '-'], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => (err += d));
    p.on('error', reject);
    p.on('exit', () => resolve(err));
  });
  const cuts = [...stderr.matchAll(/pts_time:([\d.]+)/g)].map((m) => Number(m[1]));
  const edges = [0, ...cuts, duration];
  return edges.slice(1).map((t, i) => +(t - edges[i]).toFixed(2)).filter((d) => d > 0.05);
}

// Model reply -> [{ clip, start, end }] with every segment checked against the real clip lengths.
export function parsePlan(reply, durations) {
  const segs = (jsonFrom(reply).segments || [])
    .map((s) => ({ clip: s.clip, start: Number(s.start), end: Math.min(Number(s.end), durations[s.clip] ?? 0) }))
    .filter((s) => Number.isInteger(s.clip) && s.clip >= 0 && s.clip < durations.length && s.start >= 0 && s.end - s.start >= 0.3);
  if (!segs.length) throw new Error('the edit plan had no usable segments');
  return segs;
}

const phrases = (list) => list.map((p) => `[${p.start.toFixed(1)}-${p.end.toFixed(1)}] ${p.text}`).join('\n') || '(no speech)';

// Raw clips + a reference video -> one landscape cut whose length and cut rhythm follow the reference.
// v1 matches total length, number of shots and shot lengths. It does not copy colour, music, transitions or caption style.
export async function buildMontage(reference, clips, dir, note = '') {
  fs.mkdirSync(dir, { recursive: true });
  const ref = await probe(reference);
  const shots = await shotLengths(reference, ref.duration);
  const refSpeech = await transcribe(reference, dir, false);
  const raw = [];
  for (const file of clips) raw.push({ file, ...(await probe(file)), speech: await transcribe(file, dir, false) });
  log(`Reference: ${ref.duration.toFixed(1)}s, ${shots.length} shots. Planning the edit from ${raw.length} raw clips.`);

  const prompt = `You are a video editor. Build an edit from RAW CLIPS that follows the pacing of a REFERENCE video. You only see transcripts and timings.
Reply with ONE JSON object and nothing else: {"segments":[{"clip":<index>,"start":<seconds>,"end":<seconds>}]} in playback order.
Rules:
- Total length within 15% of the reference (${ref.duration.toFixed(1)}s), or as close as the raw footage allows.
- Follow the reference rhythm: about ${shots.length} segments with lengths like the reference shot list.
- Open with the strongest hook. Cut speech on phrase boundaries, never mid-phrase. Clips with no speech can be cut anywhere.
- Never use the same footage twice. Stay inside each clip's length.
${note ? '- Editor note from the owner: ' + note + '\n' : ''}
REFERENCE shot lengths in seconds: ${shots.join(', ')}
REFERENCE speech:
${phrases(refSpeech)}

RAW CLIPS:
${raw.map((c, i) => `clip ${i} (${c.duration.toFixed(1)}s long)\n${phrases(c.speech)}`).join('\n\n')}`;
  const plan = parsePlan(await askClaude(prompt, { model: cfg.smartModel, json: true }), raw.map((c) => c.duration));

  // every segment is re-encoded to the first clip's size and 30 fps so mixed sources join cleanly
  const W = raw[0].w & ~1;
  const H = raw[0].h & ~1;
  const parts = [];
  for (const [i, s] of plan.entries()) {
    const c = raw[s.clip];
    const d = +(s.end - s.start).toFixed(3);
    const part = path.join(dir, `part${i}.mp4`);
    const audio = c.hasAudio ? [] : ['-f', 'lavfi', '-t', String(d), '-i', 'anullsrc=r=48000:cl=stereo']; // silent track so the join works
    await run(cfg.ffmpeg, ['-y', '-loglevel', 'error', '-ss', String(s.start), '-t', String(d), '-i', c.file, ...audio,
      '-vf', `scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,fps=30,setsar=1`,
      '-af', `afade=in:d=0.03,afade=out:st=${Math.max(0, d - 0.03)}:d=0.03,aresample=48000`, // 30 ms fades stop pops at each cut
      '-map', '0:v', '-map', c.hasAudio ? '0:a' : '1:a', '-c:v', 'h264_videotoolbox', '-a53cc', '0', '-b:v', '10M', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '2', part]);
    parts.push(part);
  }
  const list = path.join(dir, 'parts.txt');
  const out = path.join(dir, 'montage.mp4');
  fs.writeFileSync(list, parts.map((p) => `file '${p}'`).join('\n'));
  await run(cfg.ffmpeg, ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', out]);
  for (const f of [...parts, list]) fs.rmSync(f);
  return { file: out, plan, reference: { duration: ref.duration, shots } };
}
