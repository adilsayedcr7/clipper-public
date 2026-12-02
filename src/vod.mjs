import fs from 'node:fs';
import path from 'node:path';
import { cfg, root, SHAPES } from './config.mjs';
import { run } from './recorder.mjs';
import { probe, transcribe, renderLook } from './reel.mjs';
import { findCam } from './cam.mjs';
import { askClaude, jsonFrom } from './ai.mjs';
import { generateCampaignHookAndCopy, campaignLook } from './campaign.mjs';
import { writeCopy, copyToMarkdown } from './copy.mjs';
import { resolveOutRoot, stampNow, keepSource, finish } from './pipeline.mjs';
import { log } from './log.mjs';
import { isUrl } from './stats.mjs';
import { freeGb } from './settings.mjs';

// Downloads a video from a web link (YouTube, Kick, Twitch VOD, etc.) using yt-dlp.
// Forces safe options: no playlist, max 1080p, and mp4 container.
// How long a download may take: twice the video's length (a slow line still finishes a long VOD), at least 30 min, at most 12 h.
// The old fixed 10 min killed every multi-hour Twitch VOD mid-download (2026-11-26).
export const downloadTimeoutMs = (durationSec = 0) => Math.min(12 * 3600e3, Math.max(30 * 60e3, (Number(durationSec) || 0) * 2000));

export async function downloadVideo(url, outPath, { format = 'bestvideo[height<=1080]+bestaudio/best[height<=1080]', durationSec = 0 } = {}) {
  if (!isUrl(url)) throw new Error('invalid URL');
  const timeout = downloadTimeoutMs(durationSec);
  try {
    await run('yt-dlp', [
      '-f', format,
      '--no-playlist',
      '--no-warnings',
      '--concurrent-fragments', '8', // Twitch VODs are HLS: fetch pieces in parallel
      '--retries', '10', '--fragment-retries', '10',
      '-o', outPath,
      '--',
      url,
    ], { timeout, maxBuffer: 1 << 26 });
  } catch (e) {
    if (e.killed) throw new Error(`The download took longer than ${Math.round(timeout / 60e3)} min and was stopped. Try again on a faster connection, or download the video first and upload the file.`);
    throw new Error('yt-dlp could not download the video: ' + String(e.stderr || e.message).trim().split('\n').slice(-2).join(' ').slice(0, 300));
  }
  if (!fs.existsSync(outPath)) {
    const dir = path.dirname(outPath);
    const base = path.basename(outPath);
    const candidate = fs.readdirSync(dir).find((f) => f.startsWith(base));
    if (candidate) {
      const found = path.join(dir, candidate);
      if (path.extname(found).toLowerCase() !== '.mp4') {
        await run(cfg.ffmpeg, ['-y', '-loglevel', 'error', '-i', found, '-c', 'copy', outPath]);
        fs.rmSync(found, { force: true });
      } else {
        fs.renameSync(found, outPath);
      }
    }
  }
  return outPath;
}

// Reads video metadata (title, duration, uploader) without downloading the media.
export async function fetchVideoInfo(url) {
  if (!isUrl(url)) throw new Error('invalid URL');
  const { stdout } = await run('yt-dlp', ['--dump-json', '--skip-download', '--no-warnings', '--no-playlist', '--', url], { maxBuffer: 1 << 26, timeout: 30000 });
  const j = JSON.parse(stdout);
  return {
    title: j.title || '',
    duration: Number(j.duration) || 0,
    uploader: j.uploader || j.channel || '',
    description: j.description || '',
    viewCount: j.view_count || 0,
  };
}

// Detects camera scene cuts using FFmpeg's native scene filter.
// Returns an array of timestamps (in seconds) where scene transitions occurred.
export async function detectSceneCuts(videoPath, { start = 0, duration = null, threshold = 0.35 } = {}) {
  const args = ['-loglevel', 'info'];
  if (start > 0) args.push('-ss', String(start));
  if (duration) args.push('-t', String(duration));
  args.push('-i', videoPath, '-vf', `select='gt(scene,${threshold})',showinfo`, '-f', 'null', '-');

  try {
    const { stderr } = await run(cfg.ffmpeg, args, { maxBuffer: 1 << 24, timeout: 120000 });
    const lines = String(stderr).split('\n');
    const cuts = [];
    for (const l of lines) {
      const m = /pts_time:\s*([\d.]+)/.exec(l);
      if (m) {
        const t = parseFloat(m[1]) + start;
        // Cluster cuts occurring within 0.4s (taking the first frame of the cut)
        if (!cuts.length || t - cuts[cuts.length - 1] > 0.4) {
          cuts.push(+t.toFixed(3));
        }
      }
    }
    return cuts;
  } catch {
    return [];
  }
}

// Snaps a timestamp to the closest scene cut within maxDelta seconds.
export function snapToSceneCut(time, cuts, { maxDelta = 0.8, direction = 'any' } = {}) {
  if (!cuts || !cuts.length) return time;
  let best = time;
  let bestDist = maxDelta;
  for (const c of cuts) {
    if (direction === 'before' && c > time) continue;
    if (direction === 'after' && c < time) continue;
    const dist = Math.abs(c - time);
    if (dist <= bestDist) {
      bestDist = dist;
      best = c;
    }
  }
  return best;
}

const pad = (n) => String(Math.floor(n)).padStart(2, '0');
export const formatTime = (sec) => `${pad(sec / 60)}:${pad(sec % 60)}`;

// Formats timestamped Whisper words into coherent paragraphs with [MM:SS] markers for LLM analysis.
export function formatTranscriptForAI(words, { maxGapSec = 1.2, maxBlockSec = 30 } = {}) {
  if (!words || !words.length) return '';
  const blocks = [];
  let cur = [];
  let blockStart = words[0].start;

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const prev = words[i - 1];
    const gap = prev ? w.start - prev.end : 0;
    const duration = w.end - blockStart;
    const endsSentence = /[.!?]$/.test((prev?.text || '').trim());

    if (cur.length && (gap > maxGapSec || duration > maxBlockSec || (endsSentence && duration > 12))) {
      blocks.push(`[${formatTime(blockStart)} - ${formatTime(prev.end)}] ${cur.map((x) => x.text).join(' ')}`);
      cur = [];
      blockStart = w.start;
    }
    cur.push(w);
  }
  if (cur.length) {
    blocks.push(`[${formatTime(blockStart)} - ${formatTime(cur[cur.length - 1].end)}] ${cur.map((x) => x.text).join(' ')}`);
  }
  return blocks.join('\n');
}

// Prompt for Gemini / Claude to identify viral podcast / video segments.
export const viralPrompt = (formattedTranscript, { title = '', uploader = '', count = 3 } = {}) => `You are an elite short-form video editor for TikTok, YouTube Shorts, and Instagram Reels.
Below is the timestamped transcript of a video / podcast.
Video Title: ${title || 'Podcast/Interview'}
Creator/Uploader: ${uploader || 'Creator'}

TASK:
Identify the top ${count} MOST VIRAL, engaging, and cohesive moments in this video.

VIRALITY CRITERIA:
1. THE 3-SECOND HOOK: The clip must start with an immediate curiosity gap, controversial statement, shocking admission, or hilarious line that prevents scrolling.
2. COHESIVE NARRATIVE ARC: Must be a complete, self-contained story, debate, or insight. Never cut mid-sentence or mid-thought.
3. DURATION: Optimal length is 30 to 65 seconds (high completion rate on Reels/Shorts). Minimum 20s, maximum 80s.
4. CONTENT ARCHETYPES:
   - Wild/Unbelievable Story (ends on a punchline or twist)
   - Shocking Admission or Unpopular Take
   - Heated Debate or Extreme Reaction
   - Counter-Intuitive Wisdom / Practical Insight
5. NON-OVERLAPPING: The clips must not overlap in time.

Return ONLY a JSON array with exactly ${count} objects (no markdown code blocks, no other text):
[
  {
    "start": 124.5,
    "end": 178.0,
    "headline": "Short curiosity-gap hook under 55 characters",
    "topic": "Brief 2-4 word topic",
    "virality_score": 95,
    "hook_archetype": "Mystery / Intrigue",
    "reason": "1-2 sentence explanation of why this moment will perform well"
  }
]

TRANSCRIPT:
${formattedTranscript}`;

// Safely extracts and validates viral segments from model JSON text.
export function parseViralSegments(text, { minDuration = 20, maxDuration = 90 } = {}) {
  let list = [];
  try {
    const s = text.indexOf('[');
    const e = text.lastIndexOf(']');
    if (s !== -1 && e !== -1 && e > s) {
      list = JSON.parse(text.slice(s, e + 1));
    } else {
      const obj = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
      list = Array.isArray(obj) ? obj : (obj.clips || obj.segments || obj.moments || []);
    }
  } catch (err) {
    throw new Error('Could not parse viral segments from AI response: ' + err.message);
  }
  if (!Array.isArray(list) || !list.length) throw new Error('No viral segments found by AI');

  return list.map((item, idx) => {
    const start = parseFloat(item.start);
    const end = parseFloat(item.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
      throw new Error(`Segment ${idx + 1} has invalid timestamps: start=${item.start}, end=${item.end}`);
    }
    const duration = end - start;
    const clampedDuration = Math.min(maxDuration, Math.max(minDuration, duration));
    const clampedEnd = start + clampedDuration;

    return {
      start: +start.toFixed(2),
      end: +clampedEnd.toFixed(2),
      headline: String(item.headline || item.hook || '').replace(/[{}\\]/g, '').trim().slice(0, 70),
      topic: String(item.topic || '').trim().slice(0, 100),
      virality_score: Math.min(100, Math.max(0, parseInt(item.virality_score || item.score || 80, 10))),
      hook_archetype: String(item.hook_archetype || item.archetype || 'Viral Story').slice(0, 40),
      reason: String(item.reason || item.explanation || '').slice(0, 250),
    };
  }).filter((item) => item.end > item.start);
}

// Calls Claude / Gemini to identify the top viral segments in a transcript.
export async function findViralSegments(transcriptText, { title = '', uploader = '', count = 3 } = {}) {
  const prompt = viralPrompt(transcriptText, { title, uploader, count });
  const reply = await askClaude(prompt, { json: true });
  return parseViralSegments(reply);
}

// Snaps an AI segment's start and end times to:
// 1) Closest Whisper word boundaries (preventing cut words).
// 2) Closest FFmpeg camera scene cuts (producing natural camera cuts).
export function snapSegmentBoundaries(segment, words = [], sceneCuts = [], { minSec = 20, maxSec = 80 } = {}) {
  let { start, end } = segment;

  if (words && words.length) {
    // Snap start to nearest word start
    let bestStart = null;
    let minStartDist = Infinity;
    for (const w of words) {
      const dist = Math.abs(w.start - start);
      if (dist < minStartDist && dist < 4.0) {
        minStartDist = dist;
        bestStart = w.start;
      }
    }
    if (bestStart !== null) start = bestStart;

    // Snap end to nearest word end + 0.15s buffer
    let bestEnd = null;
    let minEndDist = Infinity;
    for (const w of words) {
      const dist = Math.abs(w.end - end);
      if (dist < minEndDist && dist < 4.0) {
        minEndDist = dist;
        bestEnd = w.end + 0.15;
      }
    }
    if (bestEnd !== null) end = bestEnd;
  }

  // Snap to scene cut within 0.8s
  if (sceneCuts && sceneCuts.length) {
    const cutBefore = sceneCuts.filter((c) => c <= start && start - c <= 0.8).pop();
    if (cutBefore !== undefined) start = cutBefore;

    const cutAfter = sceneCuts.find((c) => c >= end && c - end <= 0.8);
    if (cutAfter !== undefined) end = cutAfter;
  }

  let duration = end - start;
  if (duration < minSec) end = start + minSec;
  if (duration > maxSec) end = start + maxSec;

  return {
    ...segment,
    start: +Math.max(0, start).toFixed(3),
    end: +end.toFixed(3),
    duration: +(end - start).toFixed(3),
  };
}

// Slices Whisper words that fall within [start, end] and rebases times to 0.
export function sliceWordsForClip(words, start, end) {
  return words
    .filter((w) => w.end > start && w.start < end)
    .map((w) => ({
      ...w,
      start: +Math.max(0, w.start - start).toFixed(3),
      end: +Math.min(end - start, w.end - start).toFixed(3),
    }));
}

// Cuts a portion of a video into an isolated mp4 file with fast seeking and re-encoding.
export async function sliceClipSource(fullVideo, start, end, outPath) {
  const duration = +(end - start).toFixed(3);
  await run(cfg.ffmpeg, [
    '-y', '-loglevel', 'error',
    '-ss', String(start),
    '-accurate_seek',
    '-i', fullVideo,
    '-t', String(duration),
    '-avoid_negative_ts', 'make_zero',
    '-c:v', 'libx264',
    '-preset', 'fast',
    '-crf', '18',
    '-c:a', 'aac',
    '-b:a', '192k',
    '-movflags', '+faststart',
    outPath,
  ]);
  return outPath;
}

// Active Speaker Detection: measures mouth movement variance across multiple speaker series in a given time window.
export function detectActiveSpeaker(speakerSeries, windowStart, windowEnd, fps = 10) {
  if (!speakerSeries || !speakerSeries.length) return 0;
  let bestSpeaker = 0;
  let maxVariance = -1;

  speakerSeries.forEach((series, idx) => {
    if (!series || !series.length) return;
    const startIdx = Math.max(0, Math.floor(windowStart * fps));
    const endIdx = Math.min(series.length, Math.ceil(windowEnd * fps) + 1);
    const window = series.slice(startIdx, endIdx).filter((v) => typeof v === 'number');
    if (window.length < 3) return;

    const mean = window.reduce((a, b) => a + b, 0) / window.length;
    const variance = window.reduce((a, b) => a + (b - mean) ** 2, 0) / window.length;

    if (variance > maxVariance) {
      maxVariance = variance;
      bestSpeaker = idx;
    }
  });

  return bestSpeaker;
}

// High-level orchestrator: Ingests an uploaded video or YouTube VOD,
// transcribes the entire video, detects viral moments, and renders each as a complete reel.
export async function processVOD(sourceUrlOrFile, {
  clipsCount = 3,
  topic = '',
  layout = cfg.layout,
  shapes = cfg.shapes,
  campaign = false,
  campaignTag = null,
  whisperAccuracy = 'accurate',
  onProgress = () => {},
} = {}) {
  if (freeGb() < cfg.minFreeGb) {
    throw new Error(`Only ${freeGb().toFixed(1)} GB free, below your ${cfg.minFreeGb} GB limit.`);
  }

  const workDir = path.join(root, 'work', 'vod-' + stampNow());
  fs.mkdirSync(workDir, { recursive: true });

  try {
    let videoFile;
    let videoMeta = { title: '', uploader: 'VOD', duration: 0 };

    if (isUrl(sourceUrlOrFile)) {
      onProgress({ stage: 'info', message: 'Fetching video metadata...' });
      log(`VOD: Fetching metadata for ${sourceUrlOrFile}`);
      try {
        const info = await fetchVideoInfo(sourceUrlOrFile);
        videoMeta = info;
      } catch (e) {
        log(`VOD: Failed to read video info with yt-dlp: ${e.message}`);
      }
      videoFile = path.join(workDir, 'source.mp4');
      onProgress({ stage: 'downloading', message: `Downloading video (${videoMeta.title || 'VOD'})...` });
      log(`VOD: Downloading video from ${sourceUrlOrFile}`);
      await downloadVideo(sourceUrlOrFile, videoFile, { durationSec: videoMeta.duration });
    } else {
      if (!fs.existsSync(sourceUrlOrFile)) throw new Error('File not found: ' + sourceUrlOrFile);
      videoFile = sourceUrlOrFile;
      const baseName = path.parse(sourceUrlOrFile).name;
      videoMeta = { title: baseName, uploader: 'Local Upload', duration: 0 };
    }

    const src = await probe(videoFile);
    videoMeta.duration = src.duration;
    log(`VOD: Source video ready: ${src.w}x${src.h}, ${src.duration.toFixed(1)}s, fps=${src.fps}`);

    // Transcribe full video
    onProgress({ stage: 'transcribing', message: 'Transcribing full audio with Whisper...' });
    log(`VOD: Transcribing ${src.duration.toFixed(1)}s audio...`);
    const fullWords = await transcribe(videoFile, workDir, true, { whisperAccuracy: whisperAccuracy || 'accurate', isolate: false, vad: false });
    if (!fullWords || !fullWords.length) {
      throw new Error('No speech detected in this video.');
    }
    log(`VOD: Transcribed ${fullWords.length} words.`);

    // Scene cut detection
    onProgress({ stage: 'scenes', message: 'Detecting camera cuts...' });
    log(`VOD: Detecting camera scene transitions...`);
    const sceneCuts = await detectSceneCuts(videoFile, { threshold: 0.35 });
    log(`VOD: Found ${sceneCuts.length} scene cuts.`);

    // AI Semantic Viral Discovery
    onProgress({ stage: 'discovering', message: 'Analyzing transcript with AI for viral moments...' });
    const formatted = formatTranscriptForAI(fullWords);
    log(`VOD: Sending formatted transcript (${formatted.length} chars) to AI...`);
    const rawSegments = await findViralSegments(formatted, {
      title: videoMeta.title,
      uploader: videoMeta.uploader,
      count: clipsCount,
    });
    log(`VOD: AI identified ${rawSegments.length} viral candidate moments.`);

    const channelKey = (videoMeta.uploader || 'vod').toLowerCase().replace(/[^a-z0-9_-]/g, '_').slice(0, 30);
    const results = [];

    // Process and cut each viral moment
    for (let i = 0; i < rawSegments.length; i++) {
      const rawSeg = rawSegments[i];
      const snapped = snapSegmentBoundaries(rawSeg, fullWords, sceneCuts);
      // The AI sometimes names a time past the end of the video (seen: 4320 s in a 3772 s VOD); skip it, keep the rest.
      if (!(snapped.start < src.duration - 1)) { log(`VOD: Moment ${i + 1}/${rawSegments.length} skipped: starts at ${snapped.start}s, after the video ends (${src.duration.toFixed(0)}s).`); continue; }
      if (snapped.end > src.duration) { snapped.end = +src.duration.toFixed(3); snapped.duration = +(snapped.end - snapped.start).toFixed(3); }
      log(`VOD: Moment ${i + 1}/${rawSegments.length}: [${snapped.start}s - ${snapped.end}s] "${snapped.headline}" (score ${snapped.virality_score})`);

      onProgress({
        stage: 'rendering',
        clipIndex: i + 1,
        total: rawSegments.length,
        message: `Cutting and rendering clip ${i + 1}/${rawSegments.length}: "${snapped.headline}"`,
      });

      const clipName = `${channelKey}-${stampNow()}-${i + 1}`;
      const slicePath = path.join(workDir, `slice-${i + 1}.mp4`);
      try {
      await sliceClipSource(videoFile, snapped.start, snapped.end, slicePath);

      const meta = {
        channel: videoMeta.uploader || 'VOD',
        source: 'vod',
        vodUrl: isUrl(sourceUrlOrFile) ? sourceUrlOrFile : null,
        topic: snapped.topic || topic || videoMeta.title,
        spike: { score: +(snapped.virality_score / 20).toFixed(1) },
        virality: snapped.virality_score,
        campaign: Boolean(campaign),
        hook_archetype: snapped.hook_archetype || 'Viral Story',
        reason: snapped.reason || '',
        vodSegment: { start: snapped.start, end: snapped.end },
      };

      const clipWords = sliceWordsForClip(fullWords, snapped.start, snapped.end);

      const finishedName = await finish(slicePath, clipName, meta, {
        topic: meta.topic,
        layout,
        shapes,
        campaign,
        campaignTag,
        words: clipWords,
      });

      results.push({
        name: finishedName,
        headline: snapped.headline,
        score: snapped.virality_score,
        topic: meta.topic,
        start: snapped.start,
        end: snapped.end,
        duration: snapped.duration,
      });

      fs.rmSync(slicePath, { force: true });
      } catch (e) {
        // One bad moment must not throw away the clips already made or the ones still to come.
        log(`VOD: Moment ${i + 1}/${rawSegments.length} failed: ${e.message}`);
        fs.rmSync(slicePath, { force: true });
      }
    }

    if (!results.length && rawSegments.length) throw new Error('no moment could be cut; see the log above');
    log(`VOD: Completed processing ${results.length} viral clips.`);
    return results;
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}
