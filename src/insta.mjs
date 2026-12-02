// Instagram helpers: a rough viral-potential score, a caption whose hook sits above the "... more" fold, the humanizer,
// and an engagement kit (pinned comment and a DM keyword). The score is a guide drawn from the clip's own hook, pacing and
// wording: it does not predict views. Every AI step has a plain fallback, so a failed call never loses anything.
import { askClaude, jsonFrom } from './ai.mjs';
import { log } from './log.mjs';
import { captionFold, foldFit, humanize, FOLD } from '../ui/instatext.mjs';

export { captionFold, foldFit, humanize, FOLD };

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const POWER = /\b(never|secret|why|how|nobody|no one|insane|crazy|wait|stop|hack|truth|worst|best|wrong|impossible|unbelievable|shocking)\b/gi;
const MOMENT = /\b(clutch|ace|no way|insane|crazy|wtf|let'?s go|oh my god|omg|unreal)\b/i;
const CAPS = { hook: 35, retention: 35, share: 30 };

export function label(overall) {
  return overall >= 80 ? { tone: 'high', text: 'High viral potential' } : overall >= 60 ? { tone: 'good', text: 'Good potential' } : overall >= 40 ? { tone: 'mid', text: 'Average' } : { tone: 'low', text: 'Needs work' };
}

const TIPS = {
  hook: 'Open with a question or a number in the first 3 seconds, and add a 2 to 4 word hook banner.',
  retention: 'Tighten it to 15 to 45 seconds and cut the pauses at the start and end so the words keep coming.',
  share: 'Give people something to react to: a bold claim in the first line and a question at the end.',
};

// A score with no AI. { topic, transcript, words: [{start,end,text}], duration (s), hook (banner text), layout, captionStyle }
export function heuristicScore({ topic = '', transcript = '', words = [], duration = 0, hook = '', layout = 'fit', captionStyle = 'highlight' } = {}) {
  const text = String(transcript || '');
  const tw = text.split(/\s+/).filter(Boolean);
  const early = words.length ? words.filter((w) => w.start < 3).map((w) => w.text).join(' ') : tw.slice(0, 8).join(' ');
  const earlyN = early.split(/\s+/).filter(Boolean).length;
  const hookN = String(hook || '').trim().split(/\s+/).filter(Boolean).length;

  let h = 8;
  h += hookN >= 2 && hookN <= 5 ? 10 : hookN ? 5 : 0; // a short hook banner
  h += earlyN >= 4 ? 6 : earlyN >= 1 ? 3 : 0; // somebody is talking in the first 3 seconds
  h += /[?\d]/.test(early + ' ' + hook) || new RegExp(POWER.source, 'i').test(early + ' ' + hook) ? 8 : 0; // a question, a number or a power word up front

  const wps = duration > 0 ? tw.length / duration : 0;
  let r = 6;
  r += wps >= 2 && wps <= 4.5 ? 10 : wps >= 1.2 ? 6 : wps > 0 ? 2 : 0; // words per second
  r += duration >= 15 && duration <= 45 ? 9 : duration >= 8 && duration <= 60 ? 5 : duration > 0 ? 1 : 0;
  r += captionStyle === 'none' ? 0 : ['plain', 'clean'].includes(captionStyle) ? 2 : 5; // styled captions hold attention; no captions do not
  r += ['stack', 'split', 'pip'].includes(layout) ? 5 : layout === 'crop' ? 3 : 2; // a face over the action moves more

  let s = 6;
  const all = `${text} ${topic} ${hook}`;
  s += Math.min(8, (all.match(POWER)?.length || 0) * 2);
  s += /\?/.test(text + hook) ? 4 : 0;
  s += /\d/.test(`${topic} ${hook}`) ? 3 : 0;
  s += /!/.test(text) ? 3 : 0;
  s += MOMENT.test(all) ? 6 : 0;

  const sub = { hook: clamp(h, 0, CAPS.hook), retention: clamp(r, 0, CAPS.retention), share: clamp(s, 0, CAPS.share) };
  return finish(sub, Object.entries(sub).sort((a, b) => a[1] / CAPS[a[0]] - b[1] / CAPS[b[0]]).slice(0, 2).map(([k]) => TIPS[k]));
}

function finish(sub, tips) {
  const overall = clamp(sub.hook + sub.retention + sub.share, 0, 100);
  return { ...sub, overall, ...label(overall), tips };
}

// The heuristic score, nudged halfway toward an AI reader's score when the AI answers. Tips come from the AI when it gives them.
export async function scoreReel(args, { ask = askClaude } = {}) {
  const base = heuristicScore(args);
  const prompt = `You judge short vertical videos for Instagram Reels. Score this clip and reply with ONE JSON object and nothing else.
Keys: hook (0 to 35: does the first 3 seconds create a curiosity gap or a strong reaction), retention (0 to 35: is the pacing fast, are captions and visuals engaging), share (0 to 30: is it relatable, controversial or useful enough to send to a friend), tips (array of exactly 2 short, specific ways to raise the score).
Topic: ${args.topic || 'unknown'}
Hook banner: ${args.hook || '(none)'}
Length: ${Math.round(args.duration || 0)} s. Layout: ${args.layout || 'unknown'}.
What was said (auto transcript, may contain errors): ${String(args.transcript || '(no speech)').slice(0, 1500)}`;
  try {
    const o = jsonFrom(await ask(prompt, { json: true }));
    const mix = (k) => (Number.isFinite(+o[k]) ? Math.round((base[k] + clamp(+o[k], 0, CAPS[k])) / 2) : base[k]);
    const tips = Array.isArray(o.tips) ? o.tips.filter((t) => typeof t === 'string' && t.trim()).slice(0, 2).map((t) => humanize(t).slice(0, 160)) : [];
    return { ...finish({ hook: mix('hook'), retention: mix('retention'), share: mix('share') }, tips.length ? tips : base.tips), ai: true };
  } catch (e) {
    log('Score: the AI did not answer, using the plain score: ' + e.message);
    return { ...base, ai: false };
  }
}

// A caption whose first line (at most 120 characters) is the hook, then a line break and the rest. No hashtags.
export async function optimizeCaption({ topic = '', transcript = '', caption = '' } = {}, { ask = askClaude } = {}) {
  const fallback = humanize(foldFit(caption));
  const prompt = `You write Instagram Reel captions. Instagram shows only the first ${FOLD} characters before "... more", so the first line must be a hook of at most 120 characters that makes people tap more. Then a line break, then one or two lines of context, then a question that drives comments. Plain, conversational words. No hashtags. Reply with ONE JSON object: {"caption": "..."}.
Topic: ${topic || 'unknown'}
Current caption: ${caption || '(none)'}
What was said (auto transcript, may contain errors): ${String(transcript || '(no speech)').slice(0, 1500)}`;
  try {
    const out = jsonFrom(await ask(prompt, { json: true }));
    if (typeof out.caption !== 'string' || !out.caption.trim()) throw new Error('no caption in the answer');
    return { caption: humanize(foldFit(out.caption.slice(0, 1200))), ai: true };
  } catch (e) {
    log('Caption: the AI did not answer, keeping the current caption: ' + e.message);
    return { caption: fallback, ai: false };
  }
}

const keywordOf = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
const fallbackKeyword = (hook, topic) => {
  const word = `${hook} ${topic}`.toUpperCase().match(/[A-Z0-9]{4,12}/g)?.[0];
  return word || 'CLIP';
};

// A pinned creator comment, and a DM trigger: the word people comment, the line that tells them, and the reply you send.
export async function engagementKit({ topic = '', hook = '', copy = null, game = null } = {}, { ask = askClaude } = {}) {
  const kw0 = fallbackKeyword(hook, topic);
  const askGame = game ? game.moments[0].replace(/^an? /, '') : '';
  const fallback = {
    pinned_comment: humanize(askGame ? `What was the best ${askGame} you have ever pulled off? Tell me below.` : 'What would you have done here? Tell me in the comments.'),
    dm_keyword: kw0,
    dm_trigger_line: `Comment "${kw0}" and I will send you the breakdown.`,
    dm_reply: humanize(`Hey! Here is the breakdown you asked for. Tell me what you think after you watch it.`),
  };
  const prompt = `You write engagement text for an Instagram Reel creator. Reply with ONE JSON object and nothing else.
Keys: pinned_comment (one short question that makes people reply, under 140 characters), dm_keyword (ONE word of 4 to 10 letters that viewers comment to get a free extra), lead_magnet (what they get, under 80 characters), dm_reply (the direct message you send back, under 300 characters, friendly, ends with a question).
Plain, conversational words. No hashtags.
Topic: ${topic || 'unknown'}
Hook: ${hook || '(none)'}
Caption: ${copy?.instagram_caption || '(none)'}`;
  try {
    const o = jsonFrom(await ask(prompt, { json: true }));
    const kw = keywordOf(o.dm_keyword);
    const need = (v, n) => (typeof v === 'string' && v.trim() ? humanize(v.trim().slice(0, n)) : null);
    const pinned = need(o.pinned_comment, 140), reply = need(o.dm_reply, 300);
    let magnet = need(o.lead_magnet, 80);
    if (magnet && /^[a-z]/.test(String(o.lead_magnet).trim())) magnet = magnet[0].toLowerCase() + magnet.slice(1); // a fragment in the middle of a sentence keeps its small letter
    if (kw.length < 3 || !pinned || !reply) throw new Error('the answer was missing a part');
    return { pinned_comment: pinned, dm_keyword: kw, dm_trigger_line: `Comment "${kw}" and I will send you ${magnet || 'the breakdown'}.`, dm_reply: reply, ai: true };
  } catch (e) {
    log('Engagement kit: the AI did not answer, using a plain template: ' + e.message);
    return { ...fallback, ai: false };
  }
}
