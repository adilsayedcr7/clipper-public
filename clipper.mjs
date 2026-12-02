#!/usr/bin/env node
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { cfg, root, SHAPES } from './src/config.mjs';
import { startWatch } from './src/watch.mjs';
import { enqueue, finish, idle, stampNow, listClips } from './src/pipeline.mjs';
import { buildMontage } from './src/montage.mjs';
import { planNext, isUrl } from './src/stats.mjs';
import { preflight } from './src/preflight.mjs';
import { loadSettings } from './src/settings.mjs';

loadSettings();

const USAGE = `Usage:
  node clipper.mjs ui                                     open the web screen (http://127.0.0.1:4747)
  node clipper.mjs watch <channel-or-link> [topic]        clip a live Twitch, Kick or YouTube stream
  node clipper.mjs vod <video-link-or-file> [topic]       find and render viral clips from a podcast or video
  node clipper.mjs edit <video-file> [topic]              turn any video into a reel
  node clipper.mjs match <reference-video> <clip>... [--topic "text"]
                                                          cut raw clips to the pacing of a reference
  node clipper.mjs chatcheck <channel-or-link>            test that live chat can be read (20 seconds)
  node clipper.mjs plan                                   what to clip next, from posted numbers

Options:
  --stack | --fit        streamer over gameplay (default) | whole landscape frame
  --shape 9:16,4:5,16:9  output shapes, comma separated. 9:16 = Shorts and Reels (default),
                         4:5 = Instagram feed, 16:9 = YouTube video (always fit layout)
  --clips <count>        number of viral clips to extract (default: 3)
  --campaign             render in campaign style with single-line hook and Futura boxed captions`;

// "--shape 9:16,4:5" style options -> { layout, shapes, topic } plus the remaining plain arguments
export function parseArgs(argv) {
  const opts = { layout: cfg.layout, shapes: cfg.shapes, topic: '', clipsCount: 3, campaign: false };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--fit' || a === '--stack') opts.layout = a.slice(2);
    else if (a === '--shape') opts.shapes = String(argv[++i] || '').split(',').map((s) => s.trim());
    else if (a === '--topic') opts.topic = argv[++i] || '';
    else if (a === '--clips') opts.clipsCount = Number(argv[++i]) || 3;
    else if (a === '--campaign') opts.campaign = true;
    else rest.push(a);
  }
  const bad = opts.shapes.find((s) => !SHAPES[s]);
  if (bad !== undefined) throw new Error(`unknown shape "${bad}". Use ${Object.keys(SHAPES).join(', ')}`);
  return { opts, rest };
}

// true when this file is the program being run (also under pm2, which starts it through its own wrapper)
if (import.meta.url === `file://${process.argv[1]}` || process.env.pm_exec_path === fileURLToPath(import.meta.url)) {
  const fail = (msg) => { console.error(msg); process.exit(1); };
  let parsed;
  try { parsed = parseArgs(process.argv.slice(2)); } catch (e) { fail(e.message); }
  const { opts, rest: [cmd, target, ...more] } = parsed;
  const missing = (f) => !fs.existsSync(f) && fail('file not found: ' + f);

  if (cmd === 'ui') {
    await import('./server.mjs');
  } else if ((cmd === 'vod' || cmd === 'podcast') && target) {
    if (!isUrl(target)) missing(target);
    const err = preflight(false); if (err) fail(err);
    const { processVOD } = await import('./src/vod.mjs');
    await enqueue(`Clip VOD: ${target}`, () => processVOD(target, {
      clipsCount: opts.clipsCount,
      topic: opts.topic || more.join(' '),
      layout: opts.layout,
      shapes: opts.shapes,
      campaign: opts.campaign,
    }));
  } else if (cmd === 'edit' && target) {
    missing(target);
    const err = preflight(false); if (err) fail(err);
    await enqueue('Edit', () => finish(target, `${path.parse(target).name}-${stampNow()}`, { source: path.resolve(target) }, { ...opts, topic: opts.topic || more.join(' ') }));
  } else if (cmd === 'match' && target && more.length) {
    [target, ...more].forEach(missing);
    const err = preflight(false); if (err) fail(err);
    await enqueue('Reference edit', async () => {
      const dir = path.join(root, 'work', 'match-' + stampNow());
      try {
        const m = await buildMontage(target, more, dir);
        return await finish(m.file, `match-${stampNow()}`, { source: 'reference edit', reference: { file: path.resolve(target), ...m.reference }, clips: more.map((f) => path.resolve(f)), plan: m.plan }, opts);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    });
  } else if (cmd === 'chatcheck' && target) {
    // counts chat messages for 20 seconds: a quick health check of one platform's reader
    const { connectChat } = await import('./src/chat.mjs');
    const { parseSource } = await import('./src/source.mjs');
    let n = 0, first, problem = null;
    const stop = connectChat(parseSource(target), (m) => { n++; first ??= m; }, (p) => { problem = p; });
    await new Promise((r) => setTimeout(r, 20000));
    stop();
    console.log(`${n} messages in 20 s.${first ? ' First: ' + JSON.stringify(first).slice(0, 120) : ''}${problem ? ' Problem: ' + problem : ''}`);
    process.exit(problem ? 1 : 0);
  } else if (cmd === 'plan') {
    console.log(await planNext(listClips()));
  } else if (cmd === 'watch' && target) {
    const err = preflight(true); if (err) fail(err);
    let w;
    try { w = startWatch({ channel: target, ...opts, topic: opts.topic || more.join(' ') }, () => process.exit(0)); } catch (e) { fail(e.message); }
    process.on('SIGINT', () => w.stop().then(() => process.exit(0)));
    console.log(`Reels land in ${path.join(root, 'out')}. Ctrl+C to stop.`);
  } else console.log(USAGE);
  await idle();
}
