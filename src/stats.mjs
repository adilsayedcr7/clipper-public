import fs from 'node:fs';
import path from 'node:path';
import { root, cfg } from './config.mjs';
import { run } from './recorder.mjs';
import { askClaude } from './ai.mjs';
import { outRoot } from './pipeline.mjs';
import { validateClipAnalytics } from '../shared/analytics-schema.mjs';

export const isUrl = (u) => /^https?:\/\/\S+$/.test(String(u));

// Public numbers for a posted video, read with yt-dlp. Throws when the page needs a login (common on Instagram).
export async function fetchStats(url) {
  if (!isUrl(url)) throw new Error('not a web link');
  const { stdout } = await run('yt-dlp', ['--dump-json', '--skip-download', '--no-warnings', '--no-playlist', '--', url], { maxBuffer: 1 << 26, timeout: 60000 });
  const j = JSON.parse(stdout);
  return { views: j.view_count ?? null, likes: j.like_count ?? null, comments: j.comment_count ?? null, checked: new Date().toISOString() };
}

// Clips that have at least one posted link with a view count, as plain rows for the planner.
// Seamlessly checks c.posts and the autonomous analytics feed directory (analytics/clips/*.json)
export function postedRows(clips, analyticsDir = path.join(root, 'analytics')) {
  return clips.flatMap((c) => {
    let views = Object.values(c.posts || {}).map((p) => p.views).filter((v) => typeof v === 'number');
    let likes = Object.values(c.posts || {}).reduce((a, p) => a + (p.likes || 0), 0);
    if (!views.length) {
      try {
        const af = path.join(analyticsDir, 'clips', `${c.name}.json`);
        if (fs.existsSync(af)) {
          const ad = JSON.parse(fs.readFileSync(af, 'utf8'));
          const res = validateClipAnalytics({ clip_name: c.name, ...ad });
          if (!res.ok || !res.data) return [];
          const valid = res.data;
          const pViews = Object.values(valid.platforms || {}).map((p) => p.views).filter((v) => typeof v === 'number');
          if (pViews.length) {
            views = pViews;
            likes = Object.values(valid.platforms || {}).reduce((a, p) => a + (p.likes || 0), 0);
          } else if (typeof valid.totals?.views === 'number' && valid.totals.views > 0) {
            views = [valid.totals.views];
            likes = valid.totals.likes || 0;
          }
        }
      } catch {}
    }
    if (!views.length) return [];
    return [{ clip: c.name, channel: c.channel || '', topic: c.topic || '', layout: c.layout, spikeScore: c.spike ? +c.spike.score.toFixed(1) : null,
      title: c.copy?.youtube_title || '', said: (c.transcript || '').slice(0, 200), views: views.reduce((a, b) => a + b, 0),
      likes }];
  });
}

export const MIN_POSTED = 5;

// Writes out/plan.md: what the posted numbers say and what to clip next. Refuses to guess from too little data.
export async function planNext(clips, distroPublished = []) {
  const rows = postedRows(clips);
  let text;
  if (rows.length < MIN_POSTED) {
    // Distro-published clips count once Distro has read their views (analytics/clips/<name>.json, read in postedRows); a pattern needs views, so a clip without them is only reported.
    const have = new Set(rows.map((r) => r.clip));
    const waiting = distroPublished.filter((n) => !have.has(n)).length;
    const wait = waiting ? ` ${waiting} more ${waiting === 1 ? 'clip is' : 'clips are'} published through Distro and will count once Distro reads their views (it checks on its own).` : '';
    text = `# Not enough data yet\n\n${rows.length} of your clips have view counts. The planner needs at least ${MIN_POSTED} before any pattern is more than luck.${wait}\n\nNext: post clips through Distro (or paste a link on a clip card for anything posted by hand), then press Refresh numbers.\n`;
  } else {
    text = await askClaude(`You advise a solo stream clipper on what to clip next. Below are their posted clips with view counts.
Write short markdown with exactly these sections:
# What worked (2 to 4 bullets, each citing specific clips and numbers)
# What did not (1 to 3 bullets)
# Clip next (3 to 5 concrete, checkable instructions: which streamers, which kinds of moments, title style, layout)
# Confidence (one line: how much to trust this given ${rows.length} clips; say plainly if the sample is small)
Only state patterns the numbers support. Do not invent data.

${JSON.stringify(rows, null, 1)}`, { model: cfg.smartModel });
  }
  fs.mkdirSync(outRoot, { recursive: true });
  fs.writeFileSync(path.join(outRoot, 'plan.md'), text);
  return text;
}
