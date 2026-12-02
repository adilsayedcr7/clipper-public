import fs from 'node:fs';
import path from 'node:path';
import { root, cfg, SHAPES } from './config.mjs';
import { run } from './recorder.mjs';
import { makeReel, renderLook, probe, transcribe } from './reel.mjs';
import { findCam } from './cam.mjs';
import { generateCampaignHookAndCopy, campaignLook, resolveCampaignRules, clipWindow } from './campaign.mjs';
import { endCardPath } from './campaignrules.mjs';
import { analyseScreen } from './screen.mjs';
import { detectLetterbox } from './policy.mjs';
import { cleanLook, defaultLook } from './look.mjs';
import { writeCopy, copyToMarkdown } from './copy.mjs';
import { creditLine } from '../ui/credit.mjs';
import { heuristicScore } from './insta.mjs';
import { log } from './log.mjs';

export const outRoot = path.join(root, 'out');

// Resolves normal or campaign output folder. Relative paths resolve against project root.
export function resolveOutRoot(isCampaign = false) {
  const dir = isCampaign ? (cfg.campaignOutDir || 'out/campaigns') : (cfg.outDir || 'out');
  return path.isAbsolute(dir) ? path.resolve(dir) : path.resolve(root, dir);
}

// All output directories where clips might be stored (deduplicated)
export function outputRoots() {
  const normal = resolveOutRoot(false);
  const campaign = resolveOutRoot(true);
  const legacy = path.join(root, 'out');
  return Array.from(new Set([normal, campaign, legacy]));
}

// Finds the folder for a given clip across the output roots
export function findClipDir(name) {
  const base = path.basename(String(name || ''));
  for (const r of outputRoots()) {
    const candidate = path.join(r, base);
    if (fs.existsSync(path.join(candidate, 'meta.json'))) return candidate;
  }
  return path.join(resolveOutRoot(false), base);
}

export const stampNow = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

// One render at a time: live clips, edits and reference edits all share this queue.
export const jobs = []; // newest first, shown on the web screen
let queue = Promise.resolve();
export function enqueue(label, fn) {
  const job = { id: Date.now() + '-' + jobs.length, label, status: 'queued' };
  jobs.unshift(job);
  if (jobs.length > 30) jobs.pop();
  queue = queue.then(async () => {
    job.status = 'running';
    try { job.clip = await fn(); job.status = 'done'; } catch (e) { job.status = 'failed'; job.error = e.message; log(`FAILED ${label}: ${e.message}`); }
  });
  return queue;
}
export const idle = () => queue;

// Keeps the clip's original footage next to its reels, so it can be edited later. Anything that is not an mp4 is
// remuxed (no re-encoding) so the browser can play it; if that fails the file is copied as it is.
export async function keepSource(input, dir) {
  const dest = path.join(dir, 'source.mp4');
  if (/\.(mp4|m4v|mov)$/i.test(input)) { fs.copyFileSync(input, dest); return dest; }
  try { await run(cfg.ffmpeg, ['-y', '-loglevel', 'error', '-i', path.resolve(input), '-c', 'copy', '-movflags', '+faststart', dest]); } catch { fs.copyFileSync(input, dest); }
  return dest;
}

// What a campaign's rules ask of the clip itself, worked out once: the part of the footage to keep (clip length) and the end card file.
// The words are only used to keep the cut off the inside of a word. Returns { win, endCard, noteShort }.
export function campaignClipPlan(rules, { duration, moment, words }) {
  const spec = rules?.clipSpec;
  const win = clipWindow({ duration, spec, moment: typeof moment === 'number' ? moment : null, words });
  const file = rules ? endCardPath(rules) : '';
  return { win, endCard: file ? { file, seconds: rules.endCard.seconds, blend: rules.endCard.blend } : null, spec };
}
// The words that fall inside the kept part, for the transcript the AI reads.
const wordsIn = (words, win) => (win.trimmed ? words.filter((w) => w.end > win.start && w.start < win.end) : words);
// The copy.md note for a clip that is shorter than the campaign's minimum (the footage cannot be made longer).
const shortNote = (dur, spec) => `\n\nNote: this clip is shorter than the campaign minimum (${dur.toFixed(1)} s, the minimum is ${spec.minSec} s).\n`;
// The audit record: how the clip met the rules.
const auditOf = (copy, plan, dur) => ({
  creator: copy.creator,
  overlay_hook: copy.overlay_hook,
  archetype: copy.archetype,
  passedRules: true,
  ...(copy.requiredLine ? { requiredLine: copy.requiredLine, requiredLinePassedFirst: copy.requiredLinePassedFirst === true } : {}),
  ...(plan.spec && (plan.spec.minSec != null || plan.spec.maxSec != null) ? { clipLength: { start: plan.win.start, end: plan.win.end, seconds: +(plan.win.end - plan.win.start).toFixed(2), trimmed: plan.win.trimmed, shorterThanMinimum: plan.win.short } } : {}),
  ...(plan.endCard ? { endCard: { seconds: plan.endCard.seconds, blend: plan.endCard.blend } } : {}),
});

const shapeOfFile = (f) => (/^reel-(\d+)x(\d+)\.mp4$/.exec(f) || []).slice(1).join(':');

// video file -> <outDir>/<name>/reel-*.mp4 + source.mp4 + words.json + copy.md + meta.json. Returns the clip folder name.
// meta.json `campaign`: the chosen brand campaign { id, name, kind }, else an existing one is kept, else plain true.
export function campaignField(tag, meta) {
  if (tag?.kind === 'none') return { kind: 'none' }; // just posting: campaign look, no campaign
  if (tag?.id) return tag;
  if (meta?.campaign?.kind === 'none') return { kind: 'none' };
  return meta?.campaign && typeof meta.campaign === 'object' && meta.campaign.id ? meta.campaign : true;
}

export async function finish(input, name, meta, { topic = '', layout, shapes, campaign, campaignTag = null, words = null } = {}) {
  const isCampaign = Boolean(campaign ?? meta.campaign) || Boolean(campaignTag?.id);
  const outDir = path.join(resolveOutRoot(isCampaign), name);
  fs.mkdirSync(outDir, { recursive: true });
  if (isCampaign) {
    const finalWords = words || (await transcribe(input, outDir, true, { saveSpeech: true, vad: meta.source === 'vod' ? false : undefined }));
    const transcript = finalWords.map((w) => w.text).join(' ');
    const src = await probe(input);
    const camKey = meta.camKey || meta.channel;
    const cam = await findCam(input, outDir, { camKey, duration: src.duration });
    if (!cam) log('No webcam found for campaign clip, using default stack placement.');
    const rules = resolveCampaignRules(meta.channel, campaignTag, topic); // one lookup: copy, length and end card use the same set
    const plan = campaignClipPlan(rules, { duration: src.duration, moment: meta.spikeAt, words: finalWords });
    const copy = await generateCampaignHookAndCopy({
      channel: meta.channel,
      campaignTag,
      rules,
      topic,
      transcript: wordsIn(finalWords, plan.win).map((w) => w.text).join(' '), // only what the reel keeps
      chat: meta.chat?.join(' | '),
      input,
      outDir,
      spikeAt: meta.spikeAt,
      duration: src.duration,
      window: plan.win.trimmed ? plan.win : null,
      vertical: (shapes || ['9:16']).some((s) => !s.includes('16:9')),
    });
    const look = campaignLook(copy.overlay_hook, cam, src.duration, undefined, copy.campaignTag, plan.win.trimmed ? plan.win : null);
    const reel = await renderLook({ source: input, outDir, look, words: finalWords, src, shapes: shapes || ['9:16'], endCard: plan.endCard });
    const letterbox = await detectLetterbox(input, src);
    const screenEvents = await analyseScreen(input);
    const kept = cfg.keepSource ? await keepSource(input, outDir) : null;
    if (kept) fs.writeFileSync(path.join(outDir, 'words.json'), JSON.stringify(finalWords));
    if (copy) fs.writeFileSync(path.join(outDir, 'copy.md'), copyToMarkdown(copy, creditLine(meta)) + (plan.win.short ? shortNote(src.duration, plan.spec) : ''));
    const length = (look.end ?? src.duration) - look.start;
    const insta = { duration: length, score: heuristicScore({ topic, transcript, words: finalWords, duration: length, hook: copy.overlay_hook, layout: reel.layout, captionStyle: look.captionStyle }) };
    const metaRecord = {
      ...meta,
      campaign: campaignField(campaignTag, meta),
      campaignAudit: auditOf(copy, plan),
      screenEvents,
      letterbox,
      topic,
      layout: reel.layout,
      files: reel.files,
      look,
      transcript,
      copy,
      insta,
      created: new Date().toISOString(),
      rendered: Date.now(),
    };
    fs.writeFileSync(path.join(outDir, 'meta.json'), JSON.stringify(metaRecord, null, 2));
    log(`DONE  ${path.relative(root, outDir)}  (${reel.files.join(', ')}${copy ? ' + campaign copy.md' : ', no copy'}${kept ? ', original kept' : ''})`);
    return name;
  }
  const reel = await makeReel(input, outDir, { layout, shapes, camKey: meta.camKey || meta.channel, words, vad: meta.source === 'vod' ? false : undefined });
  const letterbox = await detectLetterbox(input, reel.src); // black bars like a game cutscene: a warning before posting, nothing more
  const screenEvents = await analyseScreen(input); // death and arrest screens: a note on the clip, never a reason to lose it (analyseScreen never throws)
  const kept = cfg.keepSource ? await keepSource(input, outDir) : null;
  if (kept) fs.writeFileSync(path.join(outDir, 'words.json'), JSON.stringify(reel.words));
  const copy = await writeCopy({ topic, channel: meta.channel, transcript: reel.transcript, chat: meta.chat?.join(' | '), vertical: reel.files.some((f) => !f.includes('16x9')), fallback: !!meta.chat?.length }); // a live clip gets chat-mood titles if the AI is out
  if (copy) fs.writeFileSync(path.join(outDir, 'copy.md'), copyToMarkdown(copy, creditLine(meta)));
  // meta.json is the record the analytics step matches against views
  const length = (reel.look.end ?? reel.src.duration) - reel.look.start;
  const insta = { duration: length, score: heuristicScore({ topic, transcript: reel.transcript, words: reel.words, duration: length, hook: reel.look.hook?.text, layout: reel.layout, captionStyle: reel.look.captionStyle }) };
  fs.writeFileSync(path.join(outDir, 'meta.json'), JSON.stringify({ ...meta, screenEvents, letterbox, topic, layout: reel.layout, files: reel.files, look: reel.look, transcript: reel.transcript, copy, insta, created: new Date().toISOString(), rendered: Date.now() }, null, 2));
  log(`DONE  ${path.relative(root, outDir)}  (${reel.files.join(', ')}${copy ? ' + copy.md' : ', no copy'}${kept ? ', original kept' : ''})`);
  return name;
}

async function updateThumbnail(dir, files = []) {
  try {
    const mainReel = files.find((f) => /^reel.*\.mp4$/.test(f)) || 'reel-9x16.mp4';
    const reelPath = path.join(dir, mainReel);
    if (fs.existsSync(reelPath)) {
      await run(cfg.ffmpeg, ['-y', '-loglevel', 'error', '-ss', '2', '-i', reelPath, '-frames:v', '1', '-vf', 'scale=240:-2', path.join(dir, 'thumb.jpg')]);
    }
  } catch (e) {
    log(`Thumbnail update skipped for ${dir}: ${e.message}`);
  }
}

// Draws the clip in `dir` again from its saved original footage with the changes in patch.look (checked by cleanLook).
// patch.resync: listen to the footage again for the words. The old reels stay until the new ones are finished.
export async function rerenderClip(dir, patch = {}) {
  const metaFile = path.join(dir, 'meta.json');
  const source = path.join(dir, 'source.mp4');
  if (!fs.existsSync(source)) throw new Error('This clip has no saved original footage, so it cannot be edited. Clips made from now on keep it (Settings, Recording and disk).');
  const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
  const src = await probe(source);
  const look = cleanLook(patch.look, meta.look || defaultLook(cfg), src.duration);
  const wordsFile = path.join(dir, 'words.json');
  let words = null;
  if (!patch.resync) { try { words = JSON.parse(fs.readFileSync(wordsFile, 'utf8')); } catch { /* fall through and listen again */ } }
  if (!words) { words = await transcribe(source, dir, true, { ...(patch.transcribe || {}), saveSpeech: true }); fs.writeFileSync(wordsFile, JSON.stringify(words)); }
  const shapes = (meta.files || []).map(shapeOfFile).filter((s) => SHAPES[s]);
  // an edited campaign clip keeps its campaign's end card (the owner's own start and end are not forced back to the campaign length)
  const endCard = meta.campaign ? campaignClipPlan(resolveCampaignRules(meta.channel, meta.campaign?.id || meta.campaign?.kind === 'none' ? meta.campaign : null, meta.topic || ''), { duration: src.duration, moment: null, words: [] }).endCard : null;
  const done = await renderLook({ source, outDir: dir, look, words, src, shapes: shapes.length ? shapes : ['9:16'], extraCaptions: patch.extraCaptions, endCard });
  await updateThumbnail(dir, done.files);
  const length = (look.end ?? src.duration) - look.start;
  const insta = { ...(meta.insta || {}), duration: length, score: heuristicScore({ topic: meta.topic, transcript: words.map((w) => w.text).join(' '), words, duration: length, hook: look.hook?.text, layout: done.layout, captionStyle: look.captionStyle }) };
  fs.writeFileSync(metaFile, JSON.stringify({ ...meta, look, layout: done.layout, files: done.files, insta, rendered: Date.now(), transcript: words.map((w) => w.text).join(' '), ...(patch.resync && patch.transcribe ? { transcribe: patch.transcribe } : {}) }, null, 2));
  return look;
}
export const rerender = (name, patch) => rerenderClip(findClipDir(name), patch);

// Converts an existing finished clip into a campaign reel (viral hook, overlay, copy, campaign meta)
export async function rerenderToCampaign(name) {
  const currentDir = findClipDir(name);
  const metaFile = path.join(currentDir, 'meta.json');
  if (!fs.existsSync(metaFile)) throw new Error(`Clip ${name} not found`);
  const source = path.join(currentDir, 'source.mp4');
  if (!fs.existsSync(source)) {
    throw new Error(`Clip ${name} has no saved footage (source.mp4), so it cannot be rerendered.`);
  }

  // Determine target directory (move to campaignOutDir if configured differently)
  const targetRoot = resolveOutRoot(true);
  const targetDir = path.join(targetRoot, path.basename(name));
  let workDir = currentDir;

  if (targetDir !== currentDir) {
    fs.mkdirSync(targetDir, { recursive: true });
    for (const f of fs.readdirSync(currentDir)) {
      const srcFile = path.join(currentDir, f);
      const dstFile = path.join(targetDir, f);
      if (fs.statSync(srcFile).isFile()) {
        fs.copyFileSync(srcFile, dstFile);
      }
    }
    fs.rmSync(currentDir, { recursive: true, force: true });
    workDir = targetDir;
  }

  const meta = JSON.parse(fs.readFileSync(path.join(workDir, 'meta.json'), 'utf8'));
  const src = await probe(path.join(workDir, 'source.mp4'));
  const wordsFile = path.join(workDir, 'words.json');
  let words = null;
  if (fs.existsSync(wordsFile)) {
    try { words = JSON.parse(fs.readFileSync(wordsFile, 'utf8')); } catch {}
  }
  if (!words || !words.length) {
    words = await transcribe(path.join(workDir, 'source.mp4'), workDir, true, { saveSpeech: true });
    fs.writeFileSync(wordsFile, JSON.stringify(words));
  }

  const transcript = words.map((w) => w.text).join(' ');
  const camKey = meta.camKey || meta.channel;
  const cam = meta.look?.cam || (await findCam(path.join(workDir, 'source.mp4'), workDir, { camKey, duration: src.duration }));

  const campaignTag = meta.campaign?.id || meta.campaign?.kind === 'none' ? meta.campaign : null; // a brand clip re-rendered keeps its campaign's rules
  const rules = resolveCampaignRules(meta.channel, campaignTag, meta.topic || '');
  const plan = campaignClipPlan(rules, { duration: src.duration, moment: meta.spikeAt, words });
  const copy = await generateCampaignHookAndCopy({
    channel: meta.channel,
    campaignTag,
    rules,
    topic: meta.topic || '',
    transcript: wordsIn(words, plan.win).map((w) => w.text).join(' '),
    chat: meta.chat?.join(' | '),
    input: path.join(workDir, 'source.mp4'),
    outDir: workDir,
    spikeAt: meta.spikeAt,
    duration: src.duration,
    window: plan.win.trimmed ? plan.win : null,
    vertical: true,
  });

  const look = campaignLook(copy.overlay_hook, cam, src.duration, undefined, copy.campaignTag, plan.win.trimmed ? plan.win : null);
  const reel = await renderLook({ source: path.join(workDir, 'source.mp4'), outDir: workDir, look, words, src, shapes: ['9:16'], endCard: plan.endCard });
  await updateThumbnail(workDir, reel.files);
  if (copy) fs.writeFileSync(path.join(workDir, 'copy.md'), copyToMarkdown(copy, creditLine(meta)) + (plan.win.short ? shortNote(src.duration, plan.spec) : ''));

  const length = (look.end ?? src.duration) - look.start;
  const insta = { duration: length, score: heuristicScore({ topic: meta.topic, transcript, words, duration: length, hook: copy.overlay_hook, layout: reel.layout, captionStyle: look.captionStyle }) };

  const metaRecord = {
    ...meta,
    campaign: campaignField(null, meta), // a tag from an earlier render stays
    campaignAudit: auditOf(copy, plan),
    topic: meta.topic,
    layout: reel.layout,
    files: reel.files,
    look,
    transcript,
    copy,
    insta,
    rendered: Date.now(),
  };
  fs.writeFileSync(path.join(workDir, 'meta.json'), JSON.stringify(metaRecord, null, 2));
  log(`DONE  ${path.relative(root, workDir)} (rerendered as campaign)`);
  return metaRecord;
}

// Every finished clip, newest first, read from disk so the list survives a restart.
export function listClips() {
  const roots = outputRoots();
  const seen = new Set();
  const clips = [];
  for (const dir of roots) {
    if (!fs.existsSync(dir)) continue;
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const name = entry.name;
        if (seen.has(name)) continue;
        const clipDir = path.join(dir, name);
        try {
          const metaPath = path.join(clipDir, 'meta.json');
          if (!fs.existsSync(metaPath)) continue;
          const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
          const files = fs.readdirSync(clipDir).filter((f) => /^reel.*\.mp4$/.test(f));
          if (files.length) {
            seen.add(name);
            clips.push({ name, ...meta, files, hasSource: fs.existsSync(path.join(clipDir, 'source.mp4')) });
          }
        } catch {}
      }
    } catch {}
  }
  return clips.sort((a, b) => (a.created < b.created ? 1 : -1));
}

export function updateMeta(name, patch) {
  const dir = findClipDir(name);
  const file = path.join(dir, 'meta.json');
  const meta = { ...JSON.parse(fs.readFileSync(file, 'utf8')), ...patch };
  fs.writeFileSync(file, JSON.stringify(meta, null, 2));
  return meta;
}
