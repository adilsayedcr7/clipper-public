// Local web screen for Clipper. Answers this Mac always, and other devices only when phone access is on.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { cfg, root, SHAPES } from './src/config.mjs';
import { startWatch } from './src/watch.mjs';
import { createAutoWatch } from './src/autowatch.mjs';
import { enqueue as enqueueJob, finish, jobs, listClips, updateMeta, rerender, rerenderToCampaign, outRoot, stampNow, resolveOutRoot, outputRoots, findClipDir } from './src/pipeline.mjs';
import { buildMontage } from './src/montage.mjs';
import { fetchStats, planNext, isUrl, MIN_POSTED } from './src/stats.mjs';
import { run } from './src/recorder.mjs';
import { repairChat } from './src/repair.mjs';
import { writeCopy, copyToMarkdown } from './src/copy.mjs';
import { lines, log } from './src/log.mjs';
import { preflight, diskProblem } from './src/preflight.mjs';
import os from 'node:os';
import { scoreReel, optimizeCaption, engagementKit } from './src/insta.mjs';
import { generateReel, cleanGenerate, availableVoices, voiceSample } from './src/generate.mjs';
import { detectGame } from './ui/games.mjs';
import { mouthVoices, stillKeys } from './src/mouth.mjs';
import { findVoices, markStreamer, aiVoices } from './src/speaker.mjs';
import { Bad, cleanClipName, cleanWords, parseFrameQuery, parseWaveQuery, parseSuggestQuery, parseTweak, peaksOf } from './src/studio.mjs';
import { measureVolume, suggestAudio } from './src/audio.mjs';
import { creditLine } from './ui/credit.mjs';
import { installedFonts } from './src/fonts.mjs';
import { probe } from './src/reel.mjs';
import { processVOD } from './src/vod.mjs';
import { getDistro, getTunnelLink, publishedNames, setDistroAutomation, scanDistroFolder, cleanCampaignId, campaignTagFor, readSetupState } from './src/distro.mjs';
import { askClaude } from './src/ai.mjs';
import { startRulesSync, syncRulesFromDistro, ruleKeyFor } from './src/rulessync.mjs';
import { readRules, cleanRules, saveRules, listRules, deleteRules, cleanHandle, RulesError, saveEndCard, removeEndCard, saveEndCardSettings } from './src/campaignrules.mjs';
import { loadSettings, saveSettings, currentSettings, savedKeys, cleanFollowed, freeGb, addSession, sameText, AI_CHOICES, QUALITY_CHOICES } from './src/settings.mjs';

loadSettings();

const PORT = Number(process.env.PORT || 4747);
const uiRoot = path.join(root, 'ui');
const sharedTokensPath = path.join(root, 'shared', 'tokens.css');
const uploads = path.join(root, 'work', 'uploads');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.mp4': 'video/mp4', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml' };
let watch = null;
let repair = null; // { status: 'running' | 'done' | 'failed', summary }

const HANDLED = Symbol('handled'); // a route that wrote its own (non-JSON) answer returns this

// path.join that refuses to leave its base folder
const inside = (base, ...parts) => {
  const p = path.resolve(base, ...parts);
  if (p !== base && !p.startsWith(base + path.sep)) throw new Bad('path outside the project');
  return p;
};

const readJson = (req) =>
  new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (d) => { body += d; if (body.length > 1e6) reject(new Bad('request too large')); });
    req.on('end', () => { try { resolve(body ? JSON.parse(body) : {}); } catch { reject(new Bad('bad JSON')); } });
  });

// options shared by every job form
async function jobOpts(b) {
  let campaignId = null;
  try { campaignId = cleanCampaignId(b.campaignId); } catch (e) { throw new Bad(e.message); }
  const shapes = Array.isArray(b.shapes) && b.shapes.length ? b.shapes : cfg.shapes;
  if (shapes.some((s) => !SHAPES[s])) throw new Bad('unknown shape');
  return { topic: String(b.topic || '').slice(0, 200), layout: ['fit', 'stack'].includes(b.layout) ? b.layout : cfg.layout, shapes, campaign: Boolean(b.campaign) || !!campaignId, ...(campaignId && { campaignTag: await campaignTagFor(campaignId) }) };
}
const num = (v, lo, hi, fallback) => (Number.isFinite(Number(v)) && v !== '' && v != null ? Math.min(hi, Math.max(lo, Number(v))) : fallback);
const upload = (id) => {
  const f = inside(uploads, path.basename(String(id)));
  if (!fs.existsSync(f)) throw new Bad('uploaded file is gone, add it again');
  return f;
};

function sendFile(req, res, file) {
  let stat;
  try { stat = fs.statSync(file); } catch { res.writeHead(404).end('not found'); return; }
  // the screen's own files are always revalidated, so an update shows without a hard refresh
  const noStore = (file.startsWith(uiRoot) && !file.includes('/fonts/')) || file === sharedTokensPath;
  const head = { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': noStore ? 'no-store' : 'private, max-age=3600' }; // no-store: a browser once kept a stale script under no-cache
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (m && (m[1] || m[2])) { // video seeking asks for byte ranges
    const start = m[1] ? Number(m[1]) : stat.size - Number(m[2]);
    const end = m[1] && m[2] ? Math.min(Number(m[2]), stat.size - 1) : stat.size - 1;
    if (start > end || start < 0) { res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` }).end(); return; }
    res.writeHead(206, { ...head, 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Content-Length': end - start + 1 });
    fs.createReadStream(file, { start, end }).pipe(res);
  } else {
    res.writeHead(200, { ...head, 'Content-Length': stat.size });
    fs.createReadStream(file).pipe(res);
  }
}

// ---- phone access ----
const isLocal = (req) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
const cookie = (req) => (/(?:^|;\s*)clipper_pass=([a-f0-9]{48})/.exec(req.headers.cookie || '') || [])[1];
const hasPass = (req) => { const c = cookie(req); return !!c && cfg.sessions.some((t) => sameText(t, c)); };
// addresses other devices can use to reach this Mac
const lanUrls = () => Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => `http://${i.address}:${PORT}`);
let badTries = 0;
let lockedUntil = 0;

// the saved original footage of a clip, or a plain explanation of why there is none
function clipSource(clip) {
  const dir = findClipDir(cleanClipName(clip));
  if (!fs.existsSync(path.join(dir, 'meta.json'))) throw new Bad('clip not found');
  const source = path.join(dir, 'source.mp4');
  if (!fs.existsSync(source)) throw new Bad('This clip has no saved original footage, so it cannot be edited. Clips made from now on keep it.');
  return source;
}

const ffmpegBuffer = (args) => new Promise((resolve, reject) => {
  execFile(cfg.ffmpeg, args, { encoding: 'buffer', maxBuffer: 1 << 28, timeout: 60000 }, (err, stdout) => (err ? reject(new Bad('could not read that part of the video')) : resolve(stdout)));
});

// Every render or job is refused when the disk is nearly full (setting minFreeGb), with a message saying what to clear.
function queueJob(label, fn) {
  const full = diskProblem();
  if (full) throw new Bad(full);
  return enqueueJob(label, fn);
}

// The one way a watch starts, for the Watch form and for auto-record: preflight, the disk guard, then startWatch.
async function beginWatch(b, { auto = false, onEnd = null } = {}) {
  const problem = preflight(true) || diskProblem();
  if (problem) throw new Bad(problem);
  const opts = await jobOpts(b);
  if (watch) throw new Bad('already watching ' + watch.info.channel + '. Stop it first.'); // another request may have started one meanwhile
  repair = null;
  let w;
  try {
    w = startWatch({ channel: b.channel, ...opts, minBurst: num(b.minBurst, 2, 500, cfg.minBurst), ratio: num(b.ratio, 1, 20, cfg.ratio), preSec: num(b.preSec, 5, 120, cfg.preSec), postSec: num(b.postSec, 3, 60, cfg.postSec) }, (why) => { watch = null; onEnd?.(why); });
  } catch (e) { throw new Bad(e.message); }
  watch = w;
  watchAuto = auto;
  return w;
}
let watchAuto = false; // the running watch was started by auto-record
const auto = createAutoWatch({
  getList: () => cfg.followed,
  enabled: () => cfg.autoRecord,
  isWatching: () => !!watch,
  startFor: (e, onEnd) => beginWatch({ channel: e.channel, campaign: e.campaign, campaignId: e.campaignId, ...(e.campaign && { layout: 'stack' }) }, { auto: true, onEnd }), // the same start as the Watch form
});

const routes = {
  'GET /api/state': async (req) => ({
    watch: watch && { ...watch.info, auto: watchAuto, label: (watchAuto ? 'Auto-recording ' : 'Watching ') + watch.info.channel },
    repair,
    jobs,
    clips: listClips(),
    log: lines.slice(-60),
    plan: fs.existsSync(path.join(resolveOutRoot(false), 'plan.md')) ? fs.readFileSync(path.join(resolveOutRoot(false), 'plan.md'), 'utf8') : (fs.existsSync(path.join(outRoot, 'plan.md')) ? fs.readFileSync(path.join(outRoot, 'plan.md'), 'utf8') : null),
    minPosted: MIN_POSTED,
    distroPublished: publishedNames((await getDistro()).items), // clips Distro has published (cached read, never throws); the Next tab counts them as posted
    settings: currentSettings(),
    keys: savedKeys(),
    choices: { ai: AI_CHOICES, quality: QUALITY_CHOICES },
    freeGb: Math.round(freeGb()),
    problem: preflight(true),
    // the code is shown on this Mac only, never to a phone
    phone: isLocal(req) ? { on: cfg.phoneAccess, code: cfg.accessCode, urls: lanUrls() } : null,
  }),

  // Distro's state, relayed over loopback (src/distro.mjs). Behind the same sign-in gate as every /api/ route; GET always 200.
  'GET /api/distro': async (req) => { // the rules text stays on the Mac side: the screen only needs names and flags
    const [d, tunnel] = await Promise.all([getDistro(), getTunnelLink()]);
    return { ...d, ...(d.campaigns && { campaigns: d.campaigns.map(({ rules_text, ...c }) => c) }), tunnel, local: isLocal(req) };
  },
  'GET /api/setup-state': async (req) => {
    const state = await readSetupState({
      clipperCampaignOut: cfg.campaignOutDir,
      phoneAccess: cfg.phoneAccess,
      accessCodeSet: Boolean(cfg.accessCode),
    });
    if (!isLocal(req) && state.outputFolder) {
      // On remote phone requests, keep host filesystem paths redacted while keeping ok/matches/next
      state.outputFolder = { matches: state.outputFolder.matches, ok: state.outputFolder.ok, next: state.outputFolder.next };
      state.steps = state.steps.map((s) => (
        s.id === 'outputFolder'
          ? { ...s, detail: state.outputFolder.ok ? 'Clipper and Distro folders match.' : (state.distroRunning ? 'Clipper and Distro folders do not match.' : 'Distro is not running.') }
          : s
      ));
    }
    return state;
  },
  'POST /api/distro/automation': async (req) => {
    const b = await readJson(req);
    if (typeof b?.enabled !== 'boolean') throw new Bad('enabled must be true or false');
    const automation = await setDistroAutomation(b.enabled);
    if (!automation) throw new Bad('Distro did not answer. Is it running?');
    return { ok: true, automation };
  },
  'POST /api/distro/scan': async () => {
    const r = await scanDistroFolder();
    if (!r) throw new Bad('Distro did not answer. Is it running?');
    return r;
  },

  'POST /api/watch': async (req) => {
    if (watch) throw new Bad('already watching ' + watch.info.channel + '. Stop it first.');
    await beginWatch(await readJson(req));
    return { ok: true };
  },

  // The followed creators and the master switch. The live state of each row comes from the last check (src/autowatch.mjs).
  'GET /api/followed': () => ({ enabled: cfg.autoRecord, list: cfg.followed, status: auto.status() }),
  'POST /api/followed': async (req) => {
    const b = await readJson(req);
    const next = { ...currentSettings() };
    try {
      if (b.list !== undefined) next.followed = cleanFollowed(b.list, true);
      if (b.enabled !== undefined) { if (typeof b.enabled !== 'boolean') throw new Error('enabled must be true or false'); next.autoRecord = b.enabled; }
    } catch (e) { throw new Bad(e.message); }
    saveSettings(next);
    log(`Followed creators saved: ${cfg.followed.length}, auto-record ${cfg.autoRecord ? 'on' : 'off'}`);
    return { enabled: cfg.autoRecord, list: cfg.followed, status: auto.status() };
  },

  'POST /api/stop': async () => {
    const w = watch;
    watch = null;
    if (w) { log('Stopped watching ' + w.info.channel); w.stop(); }
    return { ok: true };
  },

  // raw file body -> work/uploads. Returns the id the edit and match forms send back.
  'POST /api/upload': (req, res, url) =>
    new Promise((resolve, reject) => {
      const safe = path.basename(url.searchParams.get('name') || 'video').replace(/[^\w.\- ]/g, '_').slice(-80);
      fs.mkdirSync(uploads, { recursive: true });
      const id = `${Date.now()}-${safe}`;
      const out = fs.createWriteStream(inside(uploads, id));
      req.pipe(out);
      out.on('finish', () => resolve({ id, name: safe }));
      out.on('error', reject);
      req.on('aborted', () => { out.destroy(); fs.rmSync(inside(uploads, id), { force: true }); reject(new Bad('upload interrupted')); });
    }),

  // Campaign rules per streamer (src/campaignrules.mjs). Read parses a link, an uploaded file or pasted text and saves nothing.
  'GET /api/campaign-rules': () => ({ rules: listRules() }),
  'POST /api/campaign-rules/read': async (req) => {
    const b = await readJson(req);
    const handle = cleanHandle(b.handle);
    if (!handle) throw new Bad('Streamer handle: use letters, digits and underscores only');
    const url = String(b.url || '').trim(), text = String(b.text || '');
    if (![url, text.trim(), b.file].some(Boolean)) throw new Bad('Add a link, a file or some pasted text');
    try {
      return await readRules({ handle, url: url || undefined, text: url || b.file ? undefined : text, file: b.file ? upload(b.file) : undefined, fileName: b.fileName ? String(b.fileName).slice(0, 120) : undefined, ask: askClaude });
    } catch (e) { throw e instanceof RulesError ? new Bad(e.message) : e; }
  },
  'POST /api/campaign-rules': async (req) => {
    const b = await readJson(req);
    try { return { rules: saveRules({ ...cleanRules(b.rules, b.rules?.handle), editedByOwner: true, autoRead: false }) }; } catch (e) { throw e instanceof RulesError ? new Bad(e.message) : e; } // a saved form is the owner's: the sync never overwrites it
  },
  // The campaign's end card: the file goes up through /api/upload first, then it is checked (type, 50 MB, first bytes) and moved in beside the
  // rules. The temp upload is removed either way. Seconds and blend are saved apart from the rules form; removal is a POST (the DELETE route takes one handle).
  'POST /api/campaign-rules/endcard': async (req) => {
    const b = await readJson(req);
    const file = upload(b.file);
    try { return { rules: saveEndCard({ file, name: String(b.fileName || '').slice(0, 120), handle: b.handle }) }; } catch (e) { throw e instanceof RulesError ? new Bad(e.message) : e; } finally { fs.rmSync(file, { force: true }); }
  },
  'POST /api/campaign-rules/endcard-settings': async (req) => {
    const b = await readJson(req);
    try { return { rules: saveEndCardSettings(b.handle, { seconds: b.seconds, blend: b.blend }) }; } catch (e) { throw e instanceof RulesError ? new Bad(e.message) : e; }
  },
  'POST /api/campaign-rules/endcard-remove': async (req) => {
    const b = await readJson(req);
    try { return { rules: removeEndCard(b.handle) }; } catch (e) { throw e instanceof RulesError ? new Bad(e.message) : e; }
  },
  // Re-read one set from Distro's current rules text (the owner pressed Re-read).
  'POST /api/campaign-rules/reread': async (req) => {
    const b = await readJson(req);
    const handle = cleanHandle(b.handle);
    const d = await getDistro();
    const c = handle && d.running ? d.campaigns.find((x) => ruleKeyFor(x) === handle && x.rules_text) : null;
    if (!c) throw new Bad('Distro has no rules text for that set right now');
    const r = await syncRulesFromDistro({ campaigns: [c], ask: askClaude, only: c.id, force: true });
    if (!r.updated.length) throw new Bad('Could not read those rules. The old set was kept.');
    return { rules: listRules().find((x) => x.handle === handle) || null };
  },

  'POST /api/edit': async (req) => {
    const b = await readJson(req);
    const file = upload(b.file);
    const opts = await jobOpts(b);
    const label = path.parse(file).name.replace(/^\d+-/, '');
    queueJob(`Reel from ${label}`, async () => {
      try { return await finish(file, `${label.replace(/\s+/g, '-')}-${stampNow()}`, { source: label }, opts); } finally { fs.rmSync(file, { force: true }); }
    });
    return { ok: true };
  },

  'POST /api/vod-clip': async (req) => {
    const b = await readJson(req);
    const opts = await jobOpts(b);
    let source;
    if (b.url) {
      source = String(b.url).trim();
      if (!isUrl(source)) throw new Bad('Invalid web link. Must start with http:// or https://');
    } else if (b.file) {
      source = upload(b.file);
    } else {
      throw new Bad('Provide a video link or upload a file');
    }
    const clipsCount = num(b.clipsCount, 1, 10, 3);
    const label = b.url ? (b.url.length > 40 ? b.url.slice(0, 37) + '...' : b.url) : path.parse(source).name.replace(/^\d+-/, '');
    queueJob(`Clip VOD: ${label}`, async () => {
      try {
        return await processVOD(source, {
          clipsCount,
          topic: opts.topic,
          layout: opts.layout,
          shapes: opts.shapes,
          campaign: opts.campaign,
          campaignTag: opts.campaignTag,
        });
      } finally {
        if (b.file) fs.rmSync(source, { force: true });
      }
    });
    return { ok: true };
  },

  'POST /api/match': async (req) => {
    const b = await readJson(req);
    const reference = upload(b.reference);
    if (!Array.isArray(b.clips) || !b.clips.length) throw new Bad('add at least one raw clip');
    const clips = b.clips.map(upload);
    const opts = await jobOpts(b);
    queueJob(`Reference edit from ${clips.length} clips`, async () => {
      const dir = path.join(root, 'work', 'match-' + stampNow());
      try {
        const m = await buildMontage(reference, clips, dir, String(b.note || '').slice(0, 300));
        return await finish(m.file, `match-${stampNow()}`, { source: 'reference edit', reference: m.reference, plan: m.plan }, opts);
      } finally { for (const f of [dir, reference, ...clips]) fs.rmSync(f, { recursive: true, force: true }); }
    });
    return { ok: true };
  },

  // save where a clip was posted; numbers come from the page when it allows it, else from what the owner typed
  'POST /api/post': async (req) => {
    const b = await readJson(req);
    if (!['youtube', 'instagram'].includes(b.platform)) throw new Bad('unknown platform');
    const clip = listClips().find((c) => c.name === b.clip);
    if (!clip) throw new Bad('clip not found');
    const url = String(b.url || '').trim();
    if (url && !isUrl(url)) throw new Bad('that is not a web link (it must start with https://)');
    const entry = { ...(clip.posts?.[b.platform] || {}), url };
    if (b.views !== '' && b.views != null) { entry.views = num(b.views, 0, 1e12, 0); entry.manual = true; }
    let note = null;
    if (url && !entry.manual) {
      try { Object.assign(entry, await fetchStats(url)); } catch { note = 'Could not read numbers from that page (it may need a login). Type the views in by hand.'; }
    }
    updateMeta(clip.name, { posts: { ...(clip.posts || {}), [b.platform]: entry } });
    return { ok: true, note };
  },

  'POST /api/refresh': async () => {
    let updated = 0, failed = 0;
    for (const clip of listClips()) {
      const posts = { ...(clip.posts || {}) };
      let changed = false;
      for (const [platform, p] of Object.entries(posts)) {
        if (!p.url || p.manual) continue;
        try { posts[platform] = { ...p, ...(await fetchStats(p.url)) }; changed = true; updated++; } catch { failed++; }
      }
      if (changed) updateMeta(clip.name, { posts });
    }
    log(`Numbers refreshed: ${updated} updated, ${failed} could not be read`);
    return { updated, failed };
  },

  // write the titles and hashtags again for a clip whose AI call failed (for example at a usage limit)
  'POST /api/copy': async (req) => {
    const b = await readJson(req);
    const clip = listClips().find((c) => c.name === b.clip);
    if (!clip) throw new Bad('clip not found');
    const copy = await writeCopy({ topic: clip.topic, channel: clip.channel, transcript: clip.transcript, chat: clip.chat?.join(' | '), vertical: clip.files.some((f) => !f.includes('16x9')) });
    if (!copy) throw new Bad('The AI did not answer. You may be at your Claude usage limit; try again later.');
    updateMeta(clip.name, { copy });
    const dir = findClipDir(clip.name);
    fs.writeFileSync(inside(dir, 'copy.md'), copyToMarkdown(copy, creditLine(clip)));
    return { ok: true };
  },

  // the Instagram kit for a clip: a score, a caption with its hook above the fold, a pinned comment and a DM keyword. Saved in meta.json.
  'POST /api/insta': async (req) => {
    const b = await readJson(req);
    const dir = findClipDir(cleanClipName(b.clip));
    const metaFile = path.join(dir, 'meta.json');
    if (!fs.existsSync(metaFile)) throw new Bad('clip not found');
    const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
    const game = detectGame(meta.topic, meta.channel);
    const length = meta.insta?.duration || 30;
    const hook = meta.look?.hook?.text || '';
    const work = Promise.all([
      scoreReel({ topic: meta.topic, transcript: meta.transcript, duration: length, hook, layout: meta.layout, captionStyle: meta.look?.captionStyle }),
      optimizeCaption({ topic: meta.topic, transcript: meta.transcript, caption: meta.copy?.instagram_caption }),
      engagementKit({ topic: meta.topic, hook, copy: meta.copy, game }),
    ]);
    const [score, cap, kit] = await Promise.race([work, new Promise((_, no) => setTimeout(() => no(new Bad('The AI took too long. Try again.')), 90000))]);
    const insta = { score, caption: cap.caption, kit, at: new Date().toISOString() };
    fs.writeFileSync(metaFile, JSON.stringify({ ...meta, insta }, null, 2));
    return { insta };
  },

  // which of the offered voices this Mac has
  'GET /api/voices': async () => ({ voices: await availableVoices() }),

  // a few seconds of one voice, for the speaker buttons on the Generate tab
  'GET /api/voice-sample': async (req, res, url) => {
    const wav = await voiceSample(url.searchParams.get('voice') || 'default', url.searchParams.get('text') || undefined);
    res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': wav.length, 'Cache-Control': 'no-store' }).end(wav);
    return HANDLED;
  },

  // a short made from one prompt: script, voice, picture. Runs in the render queue; the screen polls the queue.
  'POST /api/generate': async (req) => {
    const g = cleanGenerate(await readJson(req));
    queueJob(`Generate: ${g.prompt}`.slice(0, 80), () => generateReel(g));
    return { ok: true, job: jobs[0].id };
  },

  'POST /api/settings': async (req) => {
    const b = await readJson(req);
    if (!isLocal(req)) delete b.phoneAccess; // only this Mac can switch phone access on or off
    delete b.followed; delete b.autoRecord; // these have their own routes
    return { settings: saveSettings(b) };
  },

  // a phone trades the access code for a pass (a cookie). Five wrong codes lock it for a minute.
  'POST /api/login': async (req, res) => {
    if (Date.now() < lockedUntil) throw new Bad('Too many wrong codes. Wait a minute and try again.');
    const b = await readJson(req);
    if (!cfg.accessCode || !sameText(String(b.code || '').trim().toLowerCase(), cfg.accessCode)) {
      if (++badTries >= 5) { badTries = 0; lockedUntil = Date.now() + 60000; log('Phone access: five wrong codes, locked for a minute'); }
      throw new Bad('That code is not right.');
    }
    badTries = 0;
    res.setHeader('Set-Cookie', `clipper_pass=${addSession()}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${60 * 60 * 24 * 90}`);
    log('Phone access: a device signed in');
    return { ok: true };
  },

  // hand a broken chat feed to the AI. Runs in the background; the screen polls for the result.
  'POST /api/repair': async (req) => {
    const b = await readJson(req);
    if (!['twitch', 'kick', 'youtube'].includes(b.platform)) throw new Bad('unknown platform');
    if (repair?.status === 'running') throw new Bad('a repair is already running');
    repair = { status: 'running', summary: '' };
    repairChat(b.platform, String(b.problem || 'no messages arrive').slice(0, 400))
      .then((r) => { repair = { status: r.ok ? 'done' : 'failed', summary: r.summary }; })
      .catch((e) => { repair = { status: 'failed', summary: e.message }; });
    return { ok: true };
  },

  'POST /api/plan': async () => ({ plan: await planNext(listClips(), publishedNames((await getDistro()).items)) }),

  // removes one finished clip folder (reels, copy, numbers). Cannot be undone.
  'POST /api/delete': async (req) => {
    const b = await readJson(req);
    const name = cleanClipName(b.clip);
    const dir = findClipDir(name);
    const roots = outputRoots();
    const isAllowed = roots.some((r) => dir === path.join(r, name) && dir !== r);
    if (!name || !isAllowed || !fs.existsSync(path.join(dir, 'meta.json'))) throw new Bad('clip not found');
    fs.rmSync(dir, { recursive: true, force: true });
    log('Deleted clip ' + name);
    return { ok: true };
  },

  // ---- the Studio ----
  // one still picture from a clip's saved footage, for marking the webcam on a frozen frame
  'GET /api/frame': async (req, res, url) => {
    const { clip, t, w } = parseFrameQuery(url.searchParams);
    const source = clipSource(clip);
    const jpg = await ffmpegBuffer(['-v', 'error', '-ss', String(t), '-i', source, '-frames:v', '1', '-vf', `scale=${w}:-2`, '-q:v', '3', '-f', 'image2pipe', '-vcodec', 'mjpeg', 'pipe:1']);
    if (!jpg.length) throw new Bad('there is no picture at that time');
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': jpg.length, 'Cache-Control': 'no-store' }).end(jpg);
    return HANDLED;
  },

  // loudness along the clip's saved footage, for the timeline. Saved next to the clip after the first time.
  'GET /api/waveform': async (req, res, url) => {
    const { clip, samples } = parseWaveQuery(url.searchParams);
    const source = clipSource(clip);
    const cache = path.join(path.dirname(source), `wave-${samples}.json`);
    if (fs.existsSync(cache)) return JSON.parse(fs.readFileSync(cache, 'utf8'));
    const [info, pcm] = [await probe(source), await ffmpegBuffer(['-v', 'error', '-t', '1800', '-i', source, '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', 'pipe:1'])];
    const out = { duration: info.duration, peaks: peaksOf(pcm, samples) };
    fs.writeFileSync(cache, JSON.stringify(out));
    return out;
  },

  // the font families installed on this Mac, for the Studio's caption font list
  'GET /api/fonts': async () => ({ fonts: [...installedFonts()] }),

  // suggested clip volume and rising-tone loudness, from how loud the speech is between the clip's start and end
  'GET /api/audio-suggest': async (req, res, url) => {
    const { clip, start, end } = parseSuggestQuery(url.searchParams);
    return suggestAudio(await measureVolume(clipSource(clip), { start, end }));
  },

  // the words of a clip's saved speech, for the Studio's live caption preview
  'GET /api/words': async (req, res, url) => {
    const dir = findClipDir(cleanClipName(url.searchParams.get('clip')));
    if (!fs.existsSync(path.join(dir, 'meta.json'))) throw new Bad('clip not found');
    const file = path.join(dir, 'words.json');
    return { words: fs.existsSync(file) ? cleanWords(JSON.parse(fs.readFileSync(file, 'utf8'))) : [] };
  },

  // which voice is the streamer: finds the voices in a clip (action "find") or records the owner's pick (action "mark", voice = number).
  // Returns the captions to remove so only that voice is captioned. All local: the footage never leaves this Mac.
  'POST /api/clip-voices': async (req) => {
    const b = await readJson(req);
    const dir = findClipDir(cleanClipName(b.clip));
    const file = path.join(dir, 'words.json');
    if (!fs.existsSync(path.join(dir, 'meta.json')) || !fs.existsSync(file) || !fs.existsSync(path.join(dir, 'source.mp4'))) throw new Bad('clip not found, or it has no saved footage');
    const words = cleanWords(JSON.parse(fs.readFileSync(file, 'utf8')));
    const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
    const key = meta.camKey || meta.channel;
    try {
      if (b.action === 'mouth') return await mouthVoices(dir, words, meta.look?.cam);
      if (b.action === 'ai') return await aiVoices(dir, words);
      if (b.action === 'both') return await aiVoices(dir, words, (fixedWords) => stillKeys(dir, fixedWords, meta.look?.cam));
      if (b.action === 'mark') return markStreamer(dir, words, Number(b.voice), key);
      return await findVoices(dir, words, key);
    } catch (e) { throw new Bad(e.message); }
  },

  // change how a clip is drawn and draw it again from its saved footage. Runs in the render queue; the screen polls the queue.
  'POST /api/clip-tweak': async (req) => {
    const { clip, look, resync, transcribe } = parseTweak(await readJson(req));
    const source = clipSource(clip);
    const meta = JSON.parse(fs.readFileSync(path.join(path.dirname(source), 'meta.json'), 'utf8'));
    queueJob(`Edit ${meta.copy?.youtube_title || meta.channel || clip}`.slice(0, 80), () => rerender(clip, { look, resync, transcribe }).then(() => clip));
    return { ok: true, clip, job: jobs[0].id }; // enqueue puts the new job first in the list straight away
  },

  // re-renders one or multiple existing clips into the campaign reel style
  'POST /api/campaign-rerender': async (req) => {
    const b = await readJson(req);
    const clips = Array.isArray(b.clips) ? b.clips : b.clip ? [b.clip] : [];
    if (!clips.length) throw new Bad('no clips specified');
    const cleanNames = clips.map(cleanClipName);
    for (const name of cleanNames) {
      const dir = findClipDir(name);
      if (!fs.existsSync(path.join(dir, 'meta.json'))) throw new Bad(`clip ${name} not found`);
      if (!fs.existsSync(path.join(dir, 'source.mp4'))) throw new Bad(`clip ${name} has no saved footage (source.mp4)`);
    }
    for (const name of cleanNames) {
      const dir = findClipDir(name);
      const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
      const title = meta.copy?.youtube_title || meta.channel || name;
      queueJob(`Campaign ${title}`.slice(0, 80), () => rerenderToCampaign(name).then(() => name));
    }
    return { ok: true, queued: cleanNames.length };
  },

  'POST /api/reveal': async (req) => {
    const b = await readJson(req);
    const dir = findClipDir(cleanClipName(b.clip));
    if (!fs.existsSync(dir)) throw new Bad('clip not found');
    execFile('open', [dir]);
    return { ok: true };
  },

  // opens native Finder or Explorer folder picker dialog and returns selected path
  'POST /api/pick-folder': async (req) => {
    const b = await readJson(req).catch(() => ({}));
    const prompt = String(b.prompt || 'Select folder').slice(0, 100);
    return new Promise((resolve) => {
      if (process.platform === 'darwin') {
        const script = ['try', `return POSIX path of (choose folder with prompt "${prompt.replace(/"/g, '\\"')}")`, 'on error', 'return "canceled"', 'end try'];
        const args = script.flatMap((s) => ['-e', s]);
        execFile('osascript', args, { timeout: 120000 }, (err, stdout) => {
          if (err || !stdout) return resolve({ canceled: true });
          const res = stdout.trim();
          if (res === 'canceled' || !res) return resolve({ canceled: true });
          resolve({ folder: res.replace(/\/$/, '') });
        });
      } else if (process.platform === 'win32') {
        const ps = `Add-Type -AssemblyName System.Windows.Forms; $f = New-Object System.Windows.Forms.FolderBrowserDialog; $f.Description = '${prompt.replace(/'/g, "''")}'; if ($f.ShowDialog() -eq 'OK') { [Console]::WriteLine($f.SelectedPath) } else { [Console]::WriteLine('canceled') }`;
        execFile('powershell', ['-NoProfile', '-Command', ps], { timeout: 120000 }, (err, stdout) => {
          if (err || !stdout) return resolve({ canceled: true });
          const res = stdout.trim();
          if (res === 'canceled' || !res) return resolve({ canceled: true });
          resolve({ folder: res });
        });
      } else {
        resolve({ error: 'Folder picker is not supported on this platform' });
      }
    });
  },

  'GET /shared/tokens.css': (req, res) => { sendFile(req, res, sharedTokensPath); return HANDLED; },
};

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    // Only this machine's own page may talk to the tool: blocks other sites and DNS-rebinding tricks.
    if (isLocal(req)) {
      const hostOk = [`127.0.0.1:${PORT}`, `localhost:${PORT}`].includes(req.headers.host);
      const originOk = !req.headers.origin || [`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`].includes(req.headers.origin);
      if (!hostOk || !originOk) { res.writeHead(403).end('forbidden'); return; }
    } else {
      // another device: only with phone access on, only its own page, and (beyond the sign-in files) only with a pass
      if (!cfg.phoneAccess) { res.writeHead(403).end('Phone access is off. Turn it on in Settings on the Mac.'); return; }
      if (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) { res.writeHead(403).end('forbidden'); return; }
      const open = req.method === 'GET' ? !/^\/(api|media|thumb)\//.test(url.pathname) : url.pathname === '/api/login';
      if (!open && !hasPass(req)) { res.writeHead(401, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'sign in' })); return; }
      if (url.pathname === '/api/reveal' || url.pathname === '/api/pick-folder') { res.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'Showing files in Finder only works on the Mac itself.' })); return; }
    }

    const route = routes[`${req.method} ${url.pathname}`];
    if (route) {
      const body = await route(req, res, url);
      if (body === HANDLED) return;
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
    } else if (req.method === 'DELETE' && url.pathname.startsWith('/api/campaign-rules/')) {
      // the handle comes from the address: decoded once, then only [a-z0-9_] passes (no slash, no dots, so no path can be built)
      let raw = '';
      try { raw = decodeURIComponent(url.pathname.slice('/api/campaign-rules/'.length)); } catch {}
      if (!/^[a-z0-9_]{1,40}$/.test(raw)) throw new Bad('Streamer handle: use letters, digits and underscores only');
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: true, removed: deleteRules(raw) }));
    } else if (req.method !== 'GET') {
      res.writeHead(404).end('not found');
    } else if (url.pathname.startsWith('/media/')) {
      const [, , name, file] = decodeURIComponent(url.pathname).split('/');
      const dir = findClipDir(cleanClipName(name));
      sendFile(req, res, inside(dir, path.basename(file || '')));
    } else if (url.pathname.startsWith('/thumb/')) {
      const dir = findClipDir(cleanClipName(decodeURIComponent(url.pathname.slice(7))));
      const thumb = path.join(dir, 'thumb.jpg');
      const reel = fs.readdirSync(dir).find((f) => /^reel.*\.mp4$/.test(f));
      const reelPath = reel ? path.join(dir, reel) : null;
      const needsRegen = !fs.existsSync(thumb) || (reelPath && fs.statSync(thumb).mtimeMs < fs.statSync(reelPath).mtimeMs);
      if (needsRegen && reelPath) {
        await run(cfg.ffmpeg, ['-y', '-loglevel', 'error', '-ss', '2', '-i', reelPath, '-frames:v', '1', '-vf', 'scale=240:-2', thumb]);
      }
      sendFile(req, res, thumb);
    } else {
      sendFile(req, res, inside(uiRoot, url.pathname === '/' ? 'index.html' : url.pathname.slice(1)));
    }
  } catch (e) {
    if (!(e instanceof Bad)) log('server error: ' + e.message);
    if (!res.headersSent) res.writeHead(e instanceof Bad ? 400 : 500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: e.message }));
  }
});

fs.rmSync(uploads, { recursive: true, force: true }); // files left by an earlier run that never finished
// Listens on every network interface, but other devices are refused unless phone access is on (see the request check above).
server.listen(PORT, '0.0.0.0', () => log(`Clipper screen: http://127.0.0.1:${PORT}${cfg.phoneAccess ? '  (phone access on)' : ''}`));
auto.start(); // checks 30 s after start, then every 2 minutes; does nothing while the master switch is off
startRulesSync({ getCampaigns: () => getDistro(), ask: askClaude }); // Distro's rules text -> auto-read rule sets, at start and every 30 minutes while Distro is up
const shutdown = () => { const w = watch; watch = null; Promise.resolve(w?.stop()).then(() => process.exit(0)); };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
