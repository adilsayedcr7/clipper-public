import { html, render, useState, useEffect, useRef } from '/vendor/preact-htm.js';
import { Studio, Slider, CAPTIONS, LAYOUTS, BAN_ICON } from '/studio.js';
import { FontCard, FontDrawer } from '/fontsettings.js';
import { InstaKit, ScoreBadge } from '/instakit.js';
import { creditLine } from '/credit.mjs';
import { spoilerHits, clipText } from '/policytext.mjs';
import { GenerateView } from '/generate.js';

// ---------- helpers ----------
const api = async (path, body, raw) => {
  const res = await fetch(path, body === undefined ? {} : { method: 'POST', body: raw ? body : JSON.stringify(body) });
  const json = await res.json().catch(() => ({ error: 'The tool did not answer. Is it still running?' }));
  if (!res.ok) throw Object.assign(new Error(json.error || 'Request failed'), { status: res.status });
  return json;
};
const CHAT_FLAGS = { raid: 'Possible raid', subtrain: 'Possible sub train', ban: 'Possible ban' }; // what chat was busy about (src/flags.mjs); a review hint only
const SHAPES = [['9:16', 'Shorts and Reels'], ['4:5', 'Instagram feed'], ['16:9', 'YouTube video']];
const ago = (iso) => {
  const s = (Date.now() - new Date(iso)) / 1000;
  return s < 90 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
};
const clock = (ms) => { const s = Math.floor(ms / 1000); return `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
const n = (v) => (typeof v === 'number' ? v.toLocaleString() : '–');
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const clipTitle = (c) => c.copy?.youtube_title || c.channel || c.source || c.name;
const totalViews = (c) => Object.values(c.posts || {}).reduce((a, p) => a + (typeof p.views === 'number' ? p.views : 0), 0);

const ICONS = {
  pause: 'M8 5v14M16 5v14', target: 'M12 12m-3 0a3 3 0 1 0 6 0 3 3 0 1 0-6 0M12 3v4M12 17v4M3 12h4M17 12h4', type: 'M5 6h14M12 6v13M9 19h6', audio: 'M4 10v4h4l5 4V6l-5 4zM16.5 9a4 4 0 0 1 0 6', layout: 'M4 4h16v16H4zM4 12h16', hook: 'M4 6h16M4 12h10M4 18h6', undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3', redo: 'M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3',
  play: 'M7 4.5v15l12-7.5z', stop: 'M6 6h12v12H6z', copy: 'M9 9h10v10H9zM5 15V5h10', folder: 'M3 7h6l2 2h10v9H3z',
  refresh: 'M4 12a8 8 0 0 1 14-5l2 2M20 4v5h-5M20 12a8 8 0 0 1-14 5l-2-2M4 20v-5h5', check: 'M5 12.5l4.5 4.5L19 7.5', chevron: 'M9 6l6 6-6 6', phone: 'M8 3h8a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM11 18h2', down2: 'M6 9l6 6 6-6', back: 'M15 6l-6 6 6 6', eye: 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', x: 'M6 6l12 12M18 6L6 18', clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
  film: 'M4 4h16v16H4zM8 4v16M16 4v16M4 9h4M4 15h4M16 9h4M16 15h4', scissors: 'M6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM20 4L8.1 15.9M14.5 14.5L20 20M8.1 8.1L12 12',
  trend: 'M3 17l6-6 4 4 8-8M15 7h6v6', sliders: 'M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M14 4v4M8 10v4M16 16v4', upload: 'M12 16V4M6 10l6-6 6 6M5 20h14',
  pen: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4', template: 'M5 4h14v16H5zM5 9h14M8 13h8M8 16h5', speaker: 'M4 9v6h4l5 4V5L8 9zM16.5 9a4 4 0 0 1 0 6M19 6.5a8 8 0 0 1 0 11', spark: 'M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M18 6l-2.5 2.5M8.5 15.5L6 18', disk: 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3', dot: 'M12 12h.01', trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6', down: 'M12 4v12M6 11l6 6 6-6M5 20h14',
};
const Icon = ({ name }) => html`<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d=${ICONS[name]} /></svg>`;

let showToast = () => {};
function Toast() {
  const [msg, setMsg] = useState(null);
  useEffect(() => { let t; showToast = (m) => { setMsg(m); clearTimeout(t); t = setTimeout(() => setMsg(null), 3200); }; }, []);
  return html`<div role="status" aria-live="polite">${msg && html`<div class="toast">${msg}</div>`}</div>`;
}

// Runs an action, shows its error next to the button that caused it.
function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const go = async (fn) => { setBusy(true); setError(null); try { return await fn(); } catch (e) { setError(e.message); } finally { setBusy(false); } };
  return { busy, error, go };
}

// ---------- shared option fields ----------
function Options({ value, onChange, id }) {
  const set = (patch) => onChange({ ...value, ...patch });
  const toggle = (shape) => {
    const next = value.shapes.includes(shape) ? value.shapes.filter((s) => s !== shape) : [...value.shapes, shape];
    if (next.length) set({ shapes: SHAPES.map((s) => s[0]).filter((s) => next.includes(s)) });
  };
  return html`
    <fieldset>
      <legend>Layout</legend>
      <div class="seg">
        <label><input type="radio" name=${id + 'layout'} checked=${value.layout === 'stack'} onChange=${() => set({ layout: 'stack' })} />Stacked</label>
        <label><input type="radio" name=${id + 'layout'} checked=${value.layout === 'fit'} onChange=${() => set({ layout: 'fit' })} />Whole frame</label>
      </div>
      <p class="hint">${value.layout === 'stack' ? 'Streamer on top, gameplay below' : 'The whole landscape picture, scaled down'}</p>
    </fieldset>
    <div class="field">
      <span id=${id + 'fmt'}>Make it for</span>
      <${Formats} value=${value.shapes} onToggle=${toggle} labelledby=${id + 'fmt'} />
      ${value.shapes.includes('16:9') && value.layout === 'stack' && html`<p class="hint">YouTube video (16:9) always uses the whole frame</p>`}
    </div>`;
}

// A dropdown that holds tick boxes, so several formats can be chosen without taking a tall block of the form.
function Formats({ value, onToggle, labelledby }) {
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  useEffect(() => {
    if (!open) return;
    const away = (e) => { if (!box.current.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') { setOpen(false); box.current.querySelector('button').focus(); } };
    addEventListener('pointerdown', away); addEventListener('keydown', esc);
    return () => { removeEventListener('pointerdown', away); removeEventListener('keydown', esc); };
  }, [open]);
  const chosen = SHAPES.filter(([shape]) => value.includes(shape));
  return html`
    <div class="multi" ref=${box}>
      <button type="button" class="select" aria-haspopup="true" aria-expanded=${open} aria-labelledby=${labelledby} onClick=${() => setOpen(!open)}>
        <span class="val">${chosen.length === 1 ? chosen[0][1] : `${chosen.length} formats`}</span>
        <span class="num">${chosen.map(([shape]) => shape).join('  ')}</span>
        <${Icon} name="down2" />
      </button>
      ${open && html`<div class="menu" role="group" aria-labelledby=${labelledby}>${SHAPES.map(([shape, label]) => html`
        <label class="check"><input type="checkbox" checked=${value.includes(shape)} onChange=${() => onToggle(shape)} />${label}<span class="num">${shape}</span></label>`)}</div>`}
    </div>`;
}
let saved = { layout: 'stack', shapes: ['9:16'] }; // replaced by the owner's settings on first load
const defaultOpts = () => ({ layout: saved.layout, shapes: saved.shapes });

// ---------- rail ----------
// Shown only when the chat feed looks broken or has gone silent. The button hands the fault to the AI.
function ChatHealth({ w, repair, ai }) {
  const act = useAction();
  const why = ['kick', 'youtube'].includes(w.platform) ? w.chatProblem : null;
  if (!why) return null;
  const busy = repair?.status === 'running';
  const name = ai === 'antigravity' ? 'Antigravity' : 'Claude';
  return html`
    <div class="notice problem stack tight" role="status">
      <div><strong>Cannot read ${w.platform === 'kick' ? 'Kick' : 'YouTube'} chat</strong><p class="why">${why}</p></div>
      ${repair && html`<p class=${repair.status === 'failed' ? 'error' : 'why'}>${busy ? `${name} is working on the chat reader. This can take a few minutes` : repair.summary}</p>`}
      <div><button disabled=${busy || act.busy} onClick=${() => act.go(() => api('/api/repair', { platform: w.platform, problem: why }))}><${Icon} name="spark" />${busy ? 'Repairing' : `Repair with ${name}`}</button></div>
      ${act.error && html`<p class="error" role="alert">${act.error}</p>`}
      <p class="hint">${name} may edit the chat reader. A backup is kept and the change is undone if the tests fail</p>
    </div>`;
}

// Shown when the recording runs slower than the stream: the connection cannot keep up, and clips come out short.
function RecordingHealth({ w }) {
  if (!w.recordingBehind) return null;
  return html`
    <div class="notice problem stack tight" role="status">
      <div><strong>Recording is falling behind</strong><p class="why">It is keeping up with ${Math.round(w.recordingRate * 100)}% of the stream. Your connection is slower than this stream, so clips will come out short or miss the moment.</p></div>
      <a class="rowlink" href="#settings"><${Icon} name="sliders" /><span>Lower the recording quality</span><${Icon} name="chevron" /></a>
    </div>`;
}

// One line for the closed Options: what this watch will use if the fields are left as they are.
function optionsSummary(f) {
  const bits = [f.layout === 'stack' ? 'Stacked' : 'Whole frame', f.shapes.join(' '), f.topic && f.topic.trim()];
  return bits.filter(Boolean).join(' · ');
}

function WatchPanel({ state }) {
  // Only what the owner touched is kept here. Layout and formats not touched follow the saved Settings, so the rail refreshes after a save.
  const [typed, setTyped] = useState({ channel: '', topic: '' });
  const [over, setOver] = useState({});
  const form = { ...typed, layout: state.settings.layout, shapes: state.settings.shapes, ...over };
  const setForm = (next) => {
    setTyped({ channel: next.channel, topic: next.topic });
    const o = { ...over };
    for (const k of ['layout', 'shapes', 'campaign', 'campaignId']) if (next[k] !== form[k]) o[k] = next[k];
    setOver(o);
  };
  const act = useAction();
  const [, tick] = useState(0);
  const w = state.watch;
  useEffect(() => { if (!w) return; const t = setInterval(() => tick((x) => x + 1), 1000); return () => clearInterval(t); }, [!!w]);
  const field = (k) => ({ value: form[k], onInput: (e) => setForm({ ...form, [k]: e.target.value }) });

  if (w) {
    const spikeAgo = w.lastSpike && Date.now() - w.lastSpike.at;
    return html`
      <section class="live stack" aria-label="Live watch">
        <div>
          <h3>${w.auto ? 'Auto-recording' : 'Watching'}</h3>
          <div class="channel">${w.channel}</div>
          <div class="dim small">${{ twitch: 'Twitch', kick: 'Kick', youtube: 'YouTube' }[w.platform]}</div>
          ${w.topic && html`<div class="dim small topic">${w.topic}</div>`}
          ${w.campaign && html`<div class="dim small topic">${w.campaignName ? 'Campaign: ' + w.campaignName : 'Campaign active'}</div>`}
        </div>
        <dl>
          <dt>On for</dt><dd class="num">${clock(Date.now() - w.since)}</dd>
          <dt>Chat, last minute</dt><dd class="num">${n(w.msgsLastMin)}</dd>
          <dt>Spikes caught</dt><dd class="num">${w.spikes}</dd>
          <dt>Last spike</dt><dd class=${spikeAgo && spikeAgo < 60000 ? 'spikeflash' : ''}>${w.lastSpike ? html`<span class="num">×${w.lastSpike.score.toFixed(1)}</span> ${ago(new Date(w.lastSpike.at).toISOString())}` : 'none yet'}</dd>
        </dl>
        <${RecordingHealth} w=${w} />
        <${ChatHealth} w=${w} repair=${state.repair} ai=${state.settings.ai} />
        <button class="stop wide" disabled=${act.busy} onClick=${() => act.go(() => api('/api/stop', {}))}><${Icon} name="stop" />Stop watching</button>
        ${act.error && html`<p class="error" role="alert">${act.error}</p>`}
      </section>`;
  }
  const start = (e) => { e.preventDefault(); act.go(() => api('/api/watch', withCampaign(form))); };
  return html`
    <form class="stack" onSubmit=${start} aria-label="Start watching">
      <label class="field">Channel
        <input type="text" required placeholder="Name or stream link" autocomplete="off" spellcheck="false" ...${field('channel')} />
        <span class="hint">A Twitch name, or a Twitch, Kick or YouTube link</span>
      </label>
      ${/^(?:https?:\/\/)?(?:www\.|m\.)?(?:youtube\.com\/watch\?v=|youtu\.be\/)/i.test(form.channel) && html`<p class="hint"><span class="ok">Uploaded video or podcast.</span> <a href="#make" class="quiet">Clip viral moments under Make →</a></p>`}
      ${state.problem && html`<p class="error" role="alert">${state.problem}</p>`}
      ${act.error && html`<p class="error" role="alert">${act.error}</p>`}
      <div class="field">
        <label class="check">
          <input type="checkbox" checked=${!!form.campaign} onChange=${(e) => setForm({ ...form, campaign: e.target.checked, campaignId: e.target.checked ? form.campaignId : '', layout: e.target.checked ? 'stack' : form.layout })} />
          <span>Clipping campaign</span>
        </label>
        <span class="hint">Single-line overlay hooks & audit-passing captions for creator campaigns</span>
      </div>
      <${CampaignPicker} id="w" show=${!!form.campaign} value=${form.campaignId || ''} onChange=${(id) => setForm({ ...form, campaignId: id, ...(id ? { campaign: true, layout: 'stack' } : {}) })} />
      <button class="primary wide" disabled=${act.busy || !!state.problem}><${Icon} name="play" />${act.busy ? 'Starting' : 'Start watching'}</button>
      <details class="watchopts">
        <summary><span>Options</span><span class="optsum hint">${optionsSummary(form)}</span></summary>
        <div class="stack">
          <p class="hint">For this watch only. The starting choices are under Settings, New clips.</p>
          <label class="field">Game or topic
            <input type="text" placeholder="Filled in from the stream" ...${field('topic')} />
            <span class="hint">Left empty, the stream's own game and title are used for titles and hashtags</span>
          </label>
          <${Options} value=${form} onChange=${setForm} id="w" />
          <a class="rowlink" href="#settings" onClick=${() => setTimeout(() => document.getElementById('when')?.scrollIntoView({ block: 'start' }), 60)}>
            <${Icon} name="sliders" /><span>Sensitivity and clip length</span><${Icon} name="chevron" />
          </a>
        </div>
      </details>
    </form>`;
}

const Brand = ({ state }) => html`
  <div class="brand"><span class=${'tally' + (state.watch ? ' on' : '')} aria-hidden="true"></span><h1>Clipper</h1><span class="state">${state.watch ? 'Recording ' + state.watch.channel : 'Idle'}</span></div>`;

function RailBody({ state }) {
  const active = state.jobs.filter((j) => j.status === 'running' || j.status === 'queued').length;
  return html`
    <div class="railbody">
      <${WatchPanel} state=${state} />
      <section>
        <h3>Render queue${active ? html` <span class="num">${active}</span>` : ''}</h3>
        ${state.jobs.length === 0
          ? html`<p class="hint mt2">Nothing rendering right now</p>`
          : html`<ul class="jobs">${state.jobs.slice(0, 6).map((j) => html`
              <li key=${j.id} class=${'st-' + j.status}><${Icon} name=${{ queued: 'clock', running: 'refresh', done: 'check', failed: 'x' }[j.status]} /><span class="label" title=${j.error || j.label}>${j.label}</span><span class="status">${{ queued: 'Waiting', running: 'Rendering', done: 'Done', failed: 'Failed' }[j.status]}</span></li>`)}</ul>`}
      </section>
      <details>
        <summary>Activity log</summary>
        <pre class="log" tabindex="0">${state.log.join('\n') || 'Nothing yet.'}</pre>
      </details>
    </div>`;
}

// true on phone-width screens; the layout changes shape there, not just size
function useNarrow() {
  const q = matchMedia('(max-width: 900px)');
  const [narrow, setNarrow] = useState(q.matches);
  useEffect(() => { const on = () => setNarrow(q.matches); q.addEventListener('change', on); return () => q.removeEventListener('change', on); }, []);
  return narrow;
}

// ---------- clips ----------
function CopyBlock({ label, text }) {
  const [done, setDone] = useState(false);
  const copy = async () => { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1600); };
  return html`
    <div class="copyblock">
      <header><h3>${label}</h3><button class="quiet" onClick=${copy} aria-label=${'Copy ' + label}><${Icon} name=${done ? 'check' : 'copy'} />${done ? 'Copied' : 'Copy'}</button></header>
      <p>${text}</p>
    </div>`;
}

// the same link, ignoring a trailing slash and spaces
const sameLink = (a, b) => !!a && !!b && String(a).trim().replace(/\/+$/, '') === String(b).trim().replace(/\/+$/, '');
function Posted({ clip, platform, label, refresh, distroUrls = [] }) {
  const p = clip.posts?.[platform] || {};
  const dupe = distroUrls.some((u) => sameLink(u, p.url)); // Distro already lists this link above, so it is not shown here twice
  const [url, setUrl] = useState(dupe ? '' : p.url || '');
  const [views, setViews] = useState(p.manual ? String(p.views) : '');
  const act = useAction();
  useEffect(() => { setUrl(dupe ? '' : p.url || ''); setViews(p.manual ? String(p.views) : ''); }, [clip.name, dupe]);
  const save = (e) => { e.preventDefault(); act.go(async () => { const r = await api('/api/post', { clip: clip.name, platform, url: dupe && !url ? p.url : url, views }); // a blank box over a Distro-listed link keeps that link
    await refresh(); showToast(r.note || 'Saved'); }); };
  return html`
    <form onSubmit=${save}>
      <div class="posted">
        <span class="who">${label}</span>
        <input type="url" placeholder="Paste the link after posting" aria-label=${label + ' link'} value=${url} onInput=${(e) => setUrl(e.target.value)} />
        <input type="number" min="0" placeholder=${typeof p.views === 'number' ? n(p.views) + ' views' : 'Views'} aria-label=${label + ' views, typed by hand'} value=${views} onInput=${(e) => setViews(e.target.value)} />
        <button disabled=${act.busy}>${act.busy ? 'Saving' : 'Save'}</button>
      </div>
      ${typeof p.views === 'number' && html`<p class="hint mt1"><span class="num">${n(p.views)}</span> views, <span class="num">${n(p.likes)}</span> likes${p.manual ? ', typed by hand' : p.checked ? ', read ' + ago(p.checked) : ''}</p>`}
      ${act.error && html`<p class="error" role="alert">${act.error}</p>`}
    </form>`;
}

function RetryCopy({ clip, refresh, fallback = false }) {
  const act = useAction();
  return html`
    <div class="notice stack">
      <p>${fallback ? 'The AI could not be reached, so these titles and hashtags were made from the chat instead. They are plainer than usual.' : 'The titles and hashtags could not be written for this clip. The reel itself is fine.'}</p>
      <div><button disabled=${act.busy} onClick=${() => act.go(async () => { await api('/api/copy', { clip: clip.name }); await refresh(); })}>${act.busy ? 'Writing' : fallback ? 'Write them with the AI' : 'Write them now'}</button></div>
      ${act.error && html`<p class="error" role="alert">${act.error}</p>`}
    </div>`;
}

// Two-step delete, in place: no pop-up, and the first click can never remove anything.
// The More menu only asks (sets `asking` in the detail); this confirmation stays mounted while the menu closes.
function DeleteClip({ clip, refresh, onCancel }) {
  const act = useAction();
  const keep = useRef(null);
  useEffect(() => keep.current?.focus(), []); // focus lands on the safe choice
  return html`
    <div class="notice stack tight mt2" role="group" aria-label="Confirm delete">
      <p>Delete this clip's ${clip.files.length > 1 ? clip.files.length + ' reels' : 'reel'}, titles and numbers? This cannot be undone.</p>
      <div class="row">
        <button class="stop" disabled=${act.busy} onClick=${() => act.go(async () => { await api('/api/delete', { clip: clip.name }); await refresh(); showToast('Clip deleted'); })}>${act.busy ? 'Deleting' : 'Yes, delete'}</button>
        <button ref=${keep} disabled=${act.busy} onClick=${onCancel}>Keep it</button>
      </div>
      ${act.error && html`<p class="error" role="alert">${act.error}</p>`}
    </div>`;
}

// A button that opens a short list of actions. Escape closes it and returns focus to the button; so does a click outside or Tab.
function MoreMenu({ items }) {
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  const trigger = () => box.current.querySelector('button.more');
  useEffect(() => {
    if (!open) return;
    const entries = () => [...box.current.querySelectorAll('[role="menuitem"]')];
    entries()[0]?.focus();
    const away = (e) => { if (!box.current.contains(e.target)) setOpen(false); };
    const key = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); setOpen(false); trigger().focus(); }
      else if (e.key === 'Tab') setOpen(false);
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const list = entries(), at = list.indexOf(document.activeElement);
        list[(at + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length]?.focus();
      }
    };
    addEventListener('pointerdown', away); addEventListener('keydown', key);
    return () => { removeEventListener('pointerdown', away); removeEventListener('keydown', key); };
  }, [open]);
  return html`
    <div class="morewrap" ref=${box}>
      <button type="button" class="more" aria-haspopup="menu" aria-expanded=${open} onClick=${() => setOpen(!open)}>More<${Icon} name="down2" /></button>
      ${open && html`<div class="menu menu-end" role="menu" aria-label="More actions">${items.map((it) => html`
        <button type="button" role="menuitem" class=${'menuitem' + (it.danger ? ' danger' : '')} disabled=${!!it.disabled} onClick=${() => { setOpen(false); trigger().focus(); it.onClick(); }}><${Icon} name=${it.icon} />${it.label}</button>`)}</div>`}
    </div>`;
}

function CopyTitle({ text }) {
  const [done, setDone] = useState(false);
  const copy = async () => { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1600); };
  return html`<button disabled=${!text} onClick=${copy}><${Icon} name=${done ? 'check' : 'copy'} />${done ? 'Copied' : 'Copy title'}</button>`;
}

// Reminders before posting, kept in this browser for each clip. Nothing is sent or blocked.
const CHECKS = [['allowed', 'The streamer allows clipping'], ['privacy', 'No personal info on screen: donations, chat names, messages'], ['credit', 'The credit line is in the post']];
function PrePost({ clip }) {
  const key = 'clipper.prepost.' + clip.name;
  const read = () => { try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return {}; } };
  const [done, setDone] = useState(read);
  useEffect(() => setDone(read()), [clip.name]);
  const toggle = (id) => {
    const next = { ...done, [id]: !done[id] };
    setDone(next);
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* blocked: the ticks last until the page closes */ }
  };
  const left = CHECKS.filter(([id]) => !done[id]).length;
  const hits = spoilerHits(clipText(clip), saved.spoilerWords); // the owner's list, from Settings
  const warns = [
    clip.letterbox && `Black bars above and below the picture (${clip.letterbox.ratio}:1), like a game cutscene. Publishers can take down cutscene footage.`,
    hits.length > 0 && `Spoiler words in the title, captions or speech: ${hits.join(', ')}.`,
  ].filter(Boolean);
  return html`
    <div class="section">
      <h3>Before you post</h3>
      ${warns.length > 0 && html`<div class="notice stack tight mb2" role="status"><h3>Check before posting</h3>${warns.map((w) => html`<p>${w}</p>`)}</div>`}
      ${CHECKS.map(([id, label]) => html`<label class="check"><input type="checkbox" checked=${!!done[id]} onChange=${() => toggle(id)} />${label}</label>`)}
      <p class="hint mt2" role="status">${left ? left + (left === 1 ? ' thing' : ' things') + ' still to check' : 'All checked'}. These are reminders kept in this browser. Nothing is blocked.</p>
      <p class="hint">Music: game radio and music can still be claimed. Check the sound is yours or licensed.</p>
    </div>`;
}

// ---------- Distro (relayed by the server, see src/distro.mjs; the only write is the automation switch) ----------
const DISTRO_URL = 'http://127.0.0.1:4848';
const PLATFORM = { youtube: 'YouTube', instagram: 'Instagram', tiktok: 'TikTok' };
const when = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '');
// Distro's answer, refreshed about every 15 s, and only while the page is showing
function useDistro() {
  const [d, setD] = useState(null);
  useEffect(() => {
    let on = true;
    const load = async () => { if (document.hidden) return; try { const r = await api('/api/distro'); if (on) setD(r); } catch { if (on) setD({ running: false }); } };
    load();
    const t = setInterval(load, 15000);
    const vis = () => { if (!document.hidden) load(); };
    document.addEventListener('visibilitychange', vis);
    return () => { on = false; clearInterval(t); document.removeEventListener('visibilitychange', vis); };
  }, []);
  return [d, setD];
}
function useSetupState() {
  const [s, setS] = useState(null);
  useEffect(() => {
    let on = true;
    const load = async () => { if (document.hidden) return; try { const r = await api('/api/setup-state'); if (on) setS(r); } catch { if (on) setS({ error: true, steps: [] }); } };
    load();
    const t = setInterval(load, 15000);
    const vis = () => { if (!document.hidden) load(); };
    document.addEventListener('visibilitychange', vis);
    return () => { on = false; clearInterval(t); document.removeEventListener('visibilitychange', vis); };
  }, []);
  return s;
}
// "For campaign": a brand campaign from Distro (the clip is made for it and goes only to it), or the default,
// where a streamer campaign is picked by the streamer's name. Distro off: only the default, with the reason.
function CampaignPicker({ value, onChange, id, show = true }) {
  const [d] = useDistro();
  const brands = (d?.running && d.campaigns || []).filter((c) => c.kind === 'brand');
  const why = !d ? 'Reading the campaigns from Distro.' : !d.running ? 'Distro is not running, so brand campaigns are not listed. Start Distro to pick one.' : !brands.length ? 'No brand campaigns in Distro yet.' : 'A brand campaign gets only the clips made for it. The default sends clips to the streamer\'s campaign.';
  const known = value === 'none' || brands.some((c) => c.id === value);
  useEffect(() => { if (d && value && !known) onChange(''); }, [d, value, known]); // a choice Distro no longer lists is dropped, so it is never sent
  if (!show) return null; // shown only once Clipping campaign is ticked (owner, 2026-11-26)
  return html`
    <label class="field">For campaign
      <select id=${'camp-' + id} value=${known ? value : ''} onChange=${(e) => onChange(e.target.value)}>
        <option value="">Streamer campaigns (matched by streamer)</option>
        <option value="none">Just post (no campaign)</option>
        ${brands.map((c) => html`<option value=${c.id}>${c.name}</option>`)}
      </select>
      <span class="hint">${why}</span>
    </label>`;
}
// The payload gains campaignId only when a brand campaign is chosen.
const withCampaign = (o) => { const { campaignId, ...rest } = o; return campaignId ? { ...rest, campaign: true, campaignId } : rest; };

const POST_TONE = { published: 'st-done', failed: 'st-failed', check: 'st-failed', uploading: 'st-running' };
const POST_WORD = { published: 'Live', failed: 'Failed', check: 'Check platform', uploading: 'Uploading', scheduled: 'Scheduled', staged: 'Scheduled', paused: 'Paused' };
const CLIP_WORD = { scheduled: 'Scheduled', uploading: 'Uploading now', live: 'Live', partial: 'Some live, the rest scheduled', failed: 'Failed', check: 'Check platform', paused: 'Paused', in_distro: 'In Distro, nothing scheduled' };
const SETUP_TONE = { done: 'st-done', warn: 'st-running', todo: 'dim' };
const SETUP_WORD = { done: 'Ready', warn: 'Check', todo: 'To do' };

function SetupChecklist({ setup }) {
  return html`
    <div class="section">
      <h3>Setup checklist</h3>
      ${!setup ? html`<p class="hint">Checking setup</p>`
        : setup.error ? html`<p class="hint">Could not check setup state.</p>`
        : html`<ul class="dlist">${(setup.steps || []).map((s) => html`
          <li key=${s.id}>
            <span>
              <span class="dclip">${s.label}</span>
              <span class="meta">${s.detail}</span>
              ${s.next && html`<span class="hint">Next: ${s.next}</span>`}
            </span>
            <span class=${SETUP_TONE[s.status] || 'dim'}>${SETUP_WORD[s.status] || s.status}</span>
          </li>`)}</ul>`}
    </div>`;
}

function DistributeView() {
  const [d, setD] = useDistro();
  const setup = useSetupState();
  const act = useAction();
  const [busyOp, setBusyOp] = useState(null);
  const flip = () => { setBusyOp('flip'); return act.go(async () => { const r = await api('/api/distro/automation', { enabled: d.automation !== 'on' }); setD({ ...d, automation: r.automation }); }).finally(() => setBusyOp(null)); };
  const scan = () => { setBusyOp('scan'); return act.go(async () => { const r = await api('/api/distro/scan', {}); setD(await api('/api/distro')); showToast(`Scanned folder: ${r.newIngested} added, ${r.scheduledCount} scheduled`); }).finally(() => setBusyOp(null)); };
  if (!d) return html`<div class="distro"><h2>Distribute</h2><p class="hint mt2">Checking Distro</p><${SetupChecklist} setup=${setup} /></div>`;
  if (!d.running) return html`<div class="distro"><h2>Distribute</h2><p class="mt3">Distro is off</p><p class="hint mt2">Distro posts your reels. Start it on the Mac, and its queue and recent posts show up here.</p><${SetupChecklist} setup=${setup} /></div>`;
  const tunnelOn = Boolean(d.tunnel?.running && d.tunnel?.publicUrl);
  const distroUrl = d.local ? DISTRO_URL : (tunnelOn ? d.tunnel.publicUrl : null);
  const items = d.items || [];
  const campaigns = d.campaigns || [];
  return html`
    <div class="distro">
      <h2>Distribute</h2>
      <p class="meta dstat"><span>Distro is running</span><span>Automation ${d.automation === 'on' ? 'on' : d.automation === 'paused' ? 'paused' : 'unknown'}</span><span><span class="num">${d.queued}</span> in the queue</span></p>
      <div class="row mt2 mb3"><button disabled=${act.busy || d.automation === 'unknown'} onClick=${flip}>${busyOp === 'flip' && act.busy ? 'Switching' : d.automation === 'on' ? 'Pause automation' : 'Turn automation on'}</button><button disabled=${act.busy} onClick=${scan}>${busyOp === 'scan' && act.busy ? 'Scanning' : 'Scan folder'}</button>${distroUrl && html`<a class="btn primary" href=${distroUrl} target="_blank" rel="noopener noreferrer">Open Distro</a>`}${act.error && html`<span class="st-failed">${act.error}</span>`}</div>
      ${d.automation === 'paused' && html`<p class="hint mb3">Paused: scheduled reels will not upload until automation is on again.</p>`}
      ${!d.local && html`<p class="hint">${tunnelOn ? "Distro asks for its phone code. The code is on the Mac, in Distro's Phone link window." : 'Phone link is off. Turn it on in Distro on the Mac.'}</p>`}
      <div class="section">
        <h3>Queue</h3>
        ${items.length ? html`<ul class="dlist">${items.map((it) => html`
          <li key=${it.name}><span><span class="dclip">${it.name}</span><span class="meta">${[...(it.scheduled_at ? ['Next: ' + when(it.scheduled_at)] : []), ...(it.posts || []).map((p) => `${PLATFORM[p.platform] || p.platform}: ${POST_WORD[p.status] || p.status}`)].join(' · ')}</span></span>
          <span class=${it.state === 'failed' || it.state === 'check' ? 'st-failed' : it.state === 'live' ? 'st-done' : it.state === 'uploading' ? 'st-running' : 'dim'}>${CLIP_WORD[it.state] || it.state}</span></li>`)}</ul>`
          : html`<p class="hint">Queue is empty.</p>`}
      </div>
      <div class="section">
        <h3>Recent posts</h3>
        ${d.recent.length ? html`<ul class="dlist">${d.recent.map((r) => html`
          <li><span><span class="dclip">${r.clip}</span><span class="meta">${PLATFORM[r.platform] || r.platform}${r.account ? ' · ' + r.account : ''}${r.published_at || r.scheduled_at ? ' · ' + when(r.published_at || r.scheduled_at) : ''}</span></span>
          <span class=${POST_TONE[r.status] || 'dim'}>${POST_WORD[r.status] || r.status}${r.live_url ? html` · <a href=${r.live_url} target="_blank" rel="noopener noreferrer">Open post</a>` : ''}</span></li>`)}</ul>`
          : html`<p class="hint">Nothing has been posted yet.</p>`}
      </div>
      <div class="section">
        <h3>Campaigns</h3>
        ${campaigns.length ? html`<ul class="dlist">${campaigns.map((c) => html`
          <li key=${c.id}><span><span class="dclip">${c.name}</span><span class="meta">${c.kind === 'brand' ? 'Brand campaign' : 'Streamer campaign'}${c.channel_handles?.length ? ' · ' + c.channel_handles.map((h) => '@' + h).join(', ') : ''}</span></span>
          <span class=${c.submissions_closed ? 'dim' : 'st-done'}>${c.submissions_closed ? 'Closed' : 'Open'}</span></li>`)}</ul>`
          : html`<p class="hint">No active campaigns in Distro.</p>`}
      </div>
      <${SetupChecklist} setup=${setup} />
    </div>`;
}

// Small block in a clip's detail: what Distro knows about this clip. Nothing when Distro is off or does not have it.
function DistroClip({ clip }) {
  const [d] = useDistro();
  const it = d?.running ? d.items.find((i) => i.name === clip.name) : null;
  if (!it) return null;
  return html`
    <div class="section distroclip">
      <h3>In Distro</h3>
      <p class=${it.state === 'failed' || it.state === 'check' ? 'st-failed' : it.state === 'live' ? 'st-done' : it.state === 'uploading' ? 'st-running' : ''}>${CLIP_WORD[it.state] || it.state}${it.state === 'scheduled' && it.scheduled_at ? ' for ' + when(it.scheduled_at) : ''}</p>
      ${it.posts.some((p) => p.live_url) && html`<p class="hint mt1">${it.posts.filter((p) => p.live_url).map((p, i) => html`${i ? ' · ' : ''}<a href=${p.live_url} target="_blank" rel="noopener noreferrer">${PLATFORM[p.platform] || p.platform}</a>`)}</p>`}
      ${d.local && html`<p class="hint mt1"><a href=${DISTRO_URL} target="_blank" rel="noopener noreferrer">Open in Distro</a></p>`}
    </div>`;
}

// "Where you posted it": what Distro published (read-only, from its live links) first, then the hand fields for anywhere else.
// Distro off or nothing published: just the hand fields, with no message about it.
function PostedSection({ clip, refresh }) {
  const [d] = useDistro();
  const mine = d?.running ? d.items.find((i) => i.name === clip.name) : null;
  const live = (mine?.posts || []).filter((p) => p.status === 'published').sort((a, b) => (Date.parse(b.published_at) || 0) - (Date.parse(a.published_at) || 0));
  const urls = live.map((p) => p.live_url).filter(Boolean);
  return html`
    <div class="section">
      <h3>Where you posted it</h3>
      ${live.length > 0 && html`<ul class="dlist">${live.map((p, i) => html`
        <li key=${i}><span><span class="dclip">${PLATFORM[p.platform] || p.platform}${p.account ? ' · ' + p.account : ''}</span>${p.published_at && html`<span class="meta">${when(p.published_at)}</span>`}</span>
        <span class="st-done">Live${p.live_url ? html` · <a href=${p.live_url} target="_blank" rel="noopener noreferrer">Open post</a>` : ''}</span></li>`)}</ul>`}
      <${Posted} clip=${clip} platform="youtube" label="YouTube" refresh=${refresh} distroUrls=${urls} />
      <${Posted} clip=${clip} platform="instagram" label="Instagram" refresh=${refresh} distroUrls=${urls} />
      <p class="hint mt2">${live.length ? 'Posts above come from Distro. Use the boxes for anywhere else. ' : ''}YouTube numbers are read from the link. Instagram usually hides them, so type the views in.</p>
    </div>`;
}

function ClipDetail({ clip, refresh, onEdit, narrow }) {
  const [file, setFile] = useState(clip.files[0]);
  const [asking, setAsking] = useState(false); // the delete confirmation is open
  const act = useAction();
  const box = useRef(null);
  // a new clip starts at the top of the detail, so its player is in view
  useEffect(() => { setFile(clip.files[0]); setAsking(false); if (box.current) box.current.scrollTop = 0; }, [clip.name]);
  // the version in the address makes the browser fetch the new reel after the Studio draws it again
  const src = `/media/${encodeURIComponent(clip.name)}/${file}?v=${clip.rendered || ''}`;
  const shapeOf = (f) => (f.match(/reel-(\d+)x(\d+)/) || []).slice(1).join(':') || '9:16';
  const c = clip.copy;
  const rerenderCamp = () => act.go(async () => {
    await api('/api/campaign-rerender', { clip: clip.name });
    showToast('Queued for campaign re-render');
    await refresh();
  });
  const head = html`
    <div>
      <h2>${clipTitle(clip)}</h2>
      <p class="meta">
        ${clip.channel ? clip.channel : clip.source === 'generated' ? 'Generated from a prompt' : clip.source === 'reference edit' ? 'Reference edit' : 'From a file'} · ${ago(clip.created)}
        ${clip.spike && html` · chat spike <span class="num">×${clip.spike.score.toFixed(1)}</span>`}${clip.screenEvents?.length > 0 && html` · <span title="The whole picture turned grey, like a death or arrest screen">grey screen at <span class="num">${mmss(clip.screenEvents[0].start)}</span>${clip.screenEvents.length > 1 ? ` and ${clip.screenEvents.length - 1} more` : ''}</span>`}${CHAT_FLAGS[clip.chatFlag] && html` · <span class="chatflag" title="Chat was mostly about this, so the spike may not be a game moment">${CHAT_FLAGS[clip.chatFlag]}</span>`} · ${clip.layout === 'stack' ? 'streamer over gameplay' : 'whole frame'}
      </p>
    </div>`;
  const video = html`
    <video key=${src} src=${src} controls playsinline preload="metadata"></video>
    ${clip.files.length > 1 && html`<div class="seg" role="group" aria-label="Shape">${clip.files.map((f) => html`
      <label><input type="radio" name="shape" checked=${f === file} onChange=${() => setFile(f)} /><span class="num">${shapeOf(f)}</span></label>`)}</div>`}`;
  const download = html`<a class="btn" href=${src} download=${`${clip.name}-${file}`}><${Icon} name="down" />Download</a>`;
  const edit = html`<button disabled=${!clip.hasSource} onClick=${onEdit}><${Icon} name="scissors" />Edit in Studio</button>`;
  // Show in Finder opens the Mac's Finder, so it is not offered on the phone layout
  const more = html`<${MoreMenu} items=${[
    !narrow && { label: 'Show in Finder', icon: 'folder', onClick: () => api('/api/reveal', { clip: clip.name }).catch((e) => showToast(e.message)) },
    clip.hasSource && { label: act.busy ? 'Queuing' : 'Re-render as campaign', icon: 'spark', disabled: act.busy, onClick: rerenderCamp },
    { label: 'Delete clip', icon: 'trash', danger: true, onClick: () => setAsking(true) },
  ].filter(Boolean)} />`;
  const noSource = !clip.hasSource && html`<p class="hint mt2">${clip.source === 'generated' ? 'Generated shorts cannot be edited in the Studio' : 'The original footage was not kept for this clip'}</p>`;
  const confirm = asking && html`<${DeleteClip} clip=${clip} refresh=${refresh} onCancel=${() => setAsking(false)} />`;
  const copyBlocks = html`
    <div>
      ${c?.fallback && html`<${RetryCopy} clip=${clip} refresh=${refresh} fallback />`}
      ${c ? html`
        <${CopyBlock} label="YouTube title" text=${c.youtube_title} />
        <${CopyBlock} label="YouTube description" text=${c.youtube_description} />
        <${CopyBlock} label="Instagram caption" text=${c.instagram_caption} />
        ${c.tiktok_caption && html`<${CopyBlock} label="TikTok caption" text=${c.tiktok_caption} />`}
        <${CopyBlock} label="Hashtags" text=${c.hashtags} />`
      : html`<${RetryCopy} clip=${clip} refresh=${refresh} />`}
      ${creditLine(clip) && html`<${CopyBlock} label="Credit line" text=${creditLine(clip)} />`}
    </div>`;
  const rest = html`
    <div>
      <${DistroClip} key=${clip.name} clip=${clip} />
      <${InstaKit} key=${clip.name} clip=${clip} api=${api} Icon=${Icon} toast=${showToast} refresh=${refresh} />
      ${clip.source !== 'generated' && html`<${PrePost} clip=${clip} />`}
      <${PostedSection} key=${clip.name} clip=${clip} refresh=${refresh} />
      ${clip.transcript && html`<details class="section"><summary>What was said</summary><p class="dim mt2 measure">${clip.transcript}</p></details>`}
    </div>`;
  // Wide: the player and its actions on the left, text on the right.
  if (!narrow) return html`
    <div class="detail" ref=${box}>
      <div class="player">
        ${video}
        <div class="row">${download}${edit}${more}</div>
        ${noSource}${confirm}
      </div>
      <div>${head}${copyBlocks}${rest}</div>
    </div>`;
  // Phone: title and meta, the video, Download and Copy title, the copy blocks, then the rest.
  return html`
    <div class="detail" ref=${box}>
      ${head}
      <div class="player">
        ${video}
        <div class="row">${download}<${CopyTitle} text=${c?.youtube_title} /></div>
      </div>
      ${copyBlocks}
      <div><div class="row">${edit}${more}</div>${noSource}${confirm}</div>
      ${rest}
    </div>`;
}

// A clip another tab wants Clips to open (the Generate result card), read once when Clips mounts.
let clipToOpen = null;
function ClipsView({ state, refresh, narrow }) {
  const [wanted] = useState(() => { const w = clipToOpen; clipToOpen = null; return w; });
  const [picked, setPicked] = useState(wanted?.name || null);
  const [editing, setEditing] = useState(wanted?.edit ? wanted.name : null); // the clip open in the Studio
  const [selecting, setSelecting] = useState(false); // the tick boxes show only after Select clips
  const [marked, setMarked] = useState([]); // names of the ticked clips, to delete together
  const [confirmDel, setConfirmDel] = useState(false);
  const delAct = useAction();
  const campAct = useAction();
  const toggleMark = (name) => setMarked((m) => (m.includes(name) ? m.filter((x) => x !== name) : [...m, name]));
  const endSelect = () => { setSelecting(false); setMarked([]); setConfirmDel(false); };
  const rerenderMarked = () => campAct.go(async () => {
    const names = marked;
    await api('/api/campaign-rerender', { clips: names });
    showToast(`Queued ${names.length} clip${names.length > 1 ? 's' : ''} for campaign re-render`);
    endSelect();
    await refresh();
  });
  const clips = state.clips;
  if (!clips.length) return html`<div class="empty"><h2>No clips yet</h2><p>Start watching a channel${narrow ? ' under Watch' : ' on the left'}. When chat spikes, the moment is cut, captioned and listed here with its titles and hashtags. You can also make a reel from a file under Make.</p></div>`;
  const chosen = clips.find((c) => c.name === picked);
  const clip = chosen || (narrow ? null : clips[0]);
  const bar = html`<div class="clipsel stack tight">
    <div class="row">
      ${selecting
        ? html`<span class="num dim">${marked.length} selected</span><span class="grow"></span><button class="quiet" onClick=${endSelect}>Done</button>`
        : html`<span class="grow"></span><button class="quiet" onClick=${() => setSelecting(true)}>Select clips</button>`}
    </div>
  </div>`;
  // Delete and Re-render stay in view at the bottom edge while the list scrolls (above the tab bar on a phone)
  const actions = ((selecting && marked.length > 0) || confirmDel) && html`<div class="stickybar selbar" role="group" aria-label="Selected clips">
    ${selecting && marked.length > 0 && html`
      <button class="quiet" onClick=${() => setConfirmDel(true)}><${Icon} name="trash" />Delete selected</button>
      <button class="quiet" disabled=${campAct.busy} onClick=${rerenderMarked}><${Icon} name="spark" />${campAct.busy ? 'Queuing' : 'Re-render as campaign'}</button>`}
    ${confirmDel && html`<div class="stack tight fullrow" role="group" aria-label="Confirm delete selected">
      <p>Delete ${marked.length} clip${marked.length > 1 ? 's' : ''}? Their reels, titles and numbers go. This cannot be undone.</p>
      <div class="row">
        <button class="stop" disabled=${delAct.busy} onClick=${() => delAct.go(async () => { const names = marked; for (const name of names) await api('/api/delete', { clip: name }); endSelect(); await refresh(); showToast(names.length + ' clip' + (names.length > 1 ? 's' : '') + ' deleted'); })}>${delAct.busy ? 'Deleting' : 'Yes, delete them'}</button>
        <button disabled=${delAct.busy} onClick=${() => setConfirmDel(false)}>Keep them</button>
      </div>
      ${delAct.error && html`<p class="error" role="alert">${delAct.error}</p>`}
    </div>`}
  </div>`;
  const list = html`<div class=${narrow ? '' : 'clipcol'}>${bar}
    <ul class="cliplist" aria-label="Clips">${clips.map((c) => html`
      <li key=${c.name}>${selecting && html`<input type="checkbox" class="pickbox" checked=${marked.includes(c.name)} onChange=${() => toggleMark(c.name)} aria-label=${'Select ' + clipTitle(c)} />`}<button aria-pressed=${selecting ? marked.includes(c.name) : c.name === clip?.name} onClick=${() => { if (selecting) return toggleMark(c.name); setPicked(c.name); if (narrow) scrollTo(0, 0); }}>
        <img src=${'/thumb/' + encodeURIComponent(c.name)} alt="" loading="lazy" width="40" height="56" />
        <span><span class="title">${clipTitle(c)}</span><span class="meta">${ago(c.created)}${totalViews(c) ? html` · <span class="num">${n(totalViews(c))}</span> views` : ''}${c.insta?.score ? html` · <${ScoreBadge} score=${c.insta.score} small />` : ''}${CHAT_FLAGS[c.chatFlag] ? html` · <span class="chatflag">${CHAT_FLAGS[c.chatFlag]}</span>` : ''}</span></span>
      </button></li>`)}</ul>${actions}</div>`;
  const open = clips.find((c) => c.name === editing && c.hasSource && c.look);
  if (open) return html`<${Studio} key=${open.name} clip=${open} jobs=${state.jobs} api=${api} Icon=${Icon} toast=${showToast} refresh=${refresh} onClose=${() => setEditing(null)} />`;
  const edit = () => setEditing(clip.name);
  if (narrow) return clip
    ? html`<div><button class="quiet back" onClick=${() => setPicked(null)}><${Icon} name="back" />All clips</button><${ClipDetail} clip=${clip} refresh=${async () => { await refresh(); }} onEdit=${edit} narrow /></div>`
    : list;
  return html`<div class="clips">${list}<${ClipDetail} clip=${clip} refresh=${refresh} onEdit=${edit} /></div>`;
}

// ---------- make ----------
function FilePick({ label, hint, multiple, files, onPick }) {
  return html`
    <label class="drop">
      <input type="file" accept="video/*" multiple=${multiple} onChange=${(e) => onPick([...e.target.files])} />
      <${Icon} name=${files.length ? 'check' : 'upload'} />
      <span class="what">${label}</span>
      ${files.length ? html`<span class="picked">${files.map((f) => f.name).join(', ')}</span>` : html`<span class="hint">${hint}</span>`}
    </label>`;
}
const uploadAll = (files) => Promise.all(files.map((f) => api('/api/upload?name=' + encodeURIComponent(f.name), f, true).then((r) => r.id)));

function VodClipForm({ refresh, onStart }) {
  const [sourceType, setSourceType] = useState('link');
  const [url, setUrl] = useState('');
  const [files, setFiles] = useState([]);
  const [clipsCount, setClipsCount] = useState(3);
  const [topic, setTopic] = useState('');
  const [opts, setOpts] = useState(defaultOpts());
  const act = useAction();

  const submit = (e) => {
    e.preventDefault();
    act.go(async () => {
      if (sourceType === 'file') {
        const [file] = await uploadAll(files);
        await api('/api/vod-clip', { file, topic, clipsCount, ...withCampaign(opts) });
        setFiles([]);
      } else {
        await api('/api/vod-clip', { url: url.trim(), topic, clipsCount, ...withCampaign(opts) });
        setUrl('');
      }
      showToast('Added VOD clipping to the render queue');
      onStart?.();
      refresh();
    });
  };

  const hasTarget = sourceType === 'link' ? Boolean(url.trim()) : Boolean(files.length);

  return html`
    <section>
      <h2>Find moments in a long video</h2>
      <p>Transcribe a long video or YouTube podcast, discover the top viral moments with AI, snap cuts to camera scene changes, and render captioned reels.</p>
      <form class="stack" onSubmit=${submit}>
        <div class="field"><span id="vodsrc-l">Source</span>
        <div class="seg" role="group" aria-labelledby="vodsrc-l">
          <label><input type="radio" name="vodSrc" checked=${sourceType === 'link'} onChange=${() => setSourceType('link')} /><span>Web link</span></label>
          <label><input type="radio" name="vodSrc" checked=${sourceType === 'file'} onChange=${() => setSourceType('file')} /><span>Upload file</span></label>
        </div></div>
        ${sourceType === 'link'
          ? html`<label class="field">Video or podcast link
              <input type="url" required placeholder="https://youtube.com/watch?v=..." value=${url} onInput=${(e) => setUrl(e.target.value)} />
              <span class="hint">A YouTube video, podcast or Twitch VOD link</span>
            </label>`
          : html`<${FilePick} label="Choose a video" hint="Click to choose, or drop a video file here" files=${files} onPick=${setFiles} />`}
        <div class="field">
          <span id="vodcnt">Clips to find</span>
          <div class="seg" role="group" aria-labelledby="vodcnt">
            ${[3, 5, 10].map((n) => html`<label><input type="radio" name="vodClips" checked=${clipsCount === n} onChange=${() => setClipsCount(n)} /><span class="num">${n} clips</span></label>`)}
          </div>
        </div>
        <label class="field">Game or topic (optional)<input type="text" placeholder="Filled in from video title" value=${topic} onInput=${(e) => setTopic(e.target.value)} /></label>
        <${Options} value=${opts} onChange=${setOpts} id="v" />
        <div class="field">
          <label class="check">
            <input type="checkbox" checked=${!!opts.campaign} onChange=${(e) => setOpts({ ...opts, campaign: e.target.checked, campaignId: e.target.checked ? opts.campaignId : '', layout: e.target.checked ? 'stack' : opts.layout })} />
            <span>Clipping campaign</span>
          </label>
          <span class="hint">Single-line overlay hooks & audit-passing captions for creator campaigns</span>
        </div>
        <${CampaignPicker} id="v" show=${!!opts.campaign} value=${opts.campaignId || ''} onChange=${(id) => setOpts({ ...opts, campaignId: id, ...(id ? { campaign: true, layout: 'stack' } : {}) })} />
        ${act.error && html`<p class="error" role="alert">${act.error}</p>`}
        <button class="primary" disabled=${act.busy || !hasTarget}><${Icon} name="scissors" />${act.busy ? 'Sending request' : 'Find & cut viral clips'}</button>
      </form>
    </section>`;
}

function EditForm({ refresh, onStart }) {
  const [files, setFiles] = useState([]);
  const [topic, setTopic] = useState('');
  const [opts, setOpts] = useState(defaultOpts());
  const act = useAction();
  const submit = (e) => { e.preventDefault(); act.go(async () => {
    const [file] = await uploadAll(files);
    await api('/api/edit', { file, topic, ...withCampaign(opts) });
    setFiles([]); showToast('Added to the render queue'); onStart?.(); refresh();
  }); };
  return html`
    <section>
      <h2>Make one reel from a file</h2>
      <p>Any video file becomes a captioned reel with titles and hashtags.</p>
      <form class="stack" onSubmit=${submit}>
        <${FilePick} label="Choose a video" hint="Click to choose, or drop a file here" files=${files} onPick=${setFiles} />
        <label class="field">Game or topic<input type="text" value=${topic} onInput=${(e) => setTopic(e.target.value)} /></label>
        <${Options} value=${opts} onChange=${setOpts} id="e" />
        <div class="field">
          <label class="check">
            <input type="checkbox" checked=${!!opts.campaign} onChange=${(e) => setOpts({ ...opts, campaign: e.target.checked, campaignId: e.target.checked ? opts.campaignId : '', layout: e.target.checked ? 'stack' : opts.layout })} />
            <span>Clipping campaign</span>
          </label>
          <span class="hint">Single-line overlay hooks & audit-passing captions for creator campaigns</span>
        </div>
        <${CampaignPicker} id="e" show=${!!opts.campaign} value=${opts.campaignId || ''} onChange=${(id) => setOpts({ ...opts, campaignId: id, ...(id ? { campaign: true, layout: 'stack' } : {}) })} />
        ${act.error && html`<p class="error" role="alert">${act.error}</p>`}
        <button class="primary" disabled=${act.busy || !files.length}><${Icon} name="scissors" />${act.busy ? 'Sending the file' : 'Make the reel'}</button>
      </form>
    </section>`;
}

function MatchForm({ refresh, onStart }) {
  const [ref, setRef] = useState([]);
  const [clips, setClips] = useState([]);
  const [topic, setTopic] = useState('');
  const [note, setNote] = useState('');
  const [opts, setOpts] = useState({ layout: 'fit', shapes: ['9:16'] });
  const act = useAction();
  const submit = (e) => { e.preventDefault(); act.go(async () => {
    const [reference] = await uploadAll(ref);
    const ids = await uploadAll(clips);
    await api('/api/match', { reference, clips: ids, topic, note, ...opts });
    setRef([]); setClips([]); showToast('Added to the render queue'); onStart?.(); refresh();
  }); };
  return html`
    <section>
      <h2>Match a reference edit</h2>
      <p>Give it raw clips and a video whose pacing you like. It copies the reference's length and cut rhythm. It does not copy colour, music, transitions or caption style.</p>
      <form class="stack" onSubmit=${submit}>
        <${FilePick} label="Reference video" hint="The edit whose pacing you want" files=${ref} onPick=${setRef} />
        <${FilePick} label="Raw clips" hint="One or more, any size" multiple files=${clips} onPick=${setClips} />
        <label class="field">Game or topic<input type="text" value=${topic} onInput=${(e) => setTopic(e.target.value)} /></label>
        <label class="field">Note for the editor<textarea rows="2" placeholder="Open on the crash, keep it fast" value=${note} onInput=${(e) => setNote(e.target.value)}></textarea></label>
        <${Options} value=${opts} onChange=${setOpts} id="m" />
        ${act.error && html`<p class="error" role="alert">${act.error}</p>`}
        <button class="primary" disabled=${act.busy || !ref.length || !clips.length}><${Icon} name="scissors" />${act.busy ? 'Sending the files' : 'Make the edit'}</button>
      </form>
    </section>`;
}

const MAKE_JOBS = [['vod', 'Find moments in a long video'], ['edit', 'Make one reel from a file'], ['match', 'Match a reference edit']];
// Make: one job at a time, so one form and one primary button. After a start, a status line links to Clips.
function MakeView({ refresh }) {
  const [job, setJob] = useState('vod');
  const [started, setStarted] = useState(false);
  const Form = { vod: VodClipForm, edit: EditForm, match: MatchForm }[job];
  return html`
    <div class="make makepick">
      <div class="field"><span id="makejob">What do you want to make?</span>
        <div class="seg jobs" role="radiogroup" aria-labelledby="makejob">
          ${MAKE_JOBS.map(([id, label]) => html`<label><input type="radio" name="makeJob" checked=${job === id} onChange=${() => { setJob(id); setStarted(false); }} /><span>${label}</span></label>`)}
        </div>
      </div>
      <${Form} key=${job} refresh=${refresh} onStart=${() => setStarted(true)} />
      ${started && html`<div class="genstatus done" role="status" aria-live="polite"><p>Added to the render queue. Follow it under <a href="#clips">Clips</a> when it finishes.</p></div>`}
    </div>`;
}

// Generate: the tab from generate.js plus a labelled state for the voice list and the newest result with Open and Edit in Studio.
function GenerateTab({ state, refresh }) {
  const [voices, setVoices] = useState('loading'); // loading, ready, empty or error
  const watched = (path, ...rest) => {
    const p = api(path, ...rest);
    if (path === '/api/voices') p.then((r) => setVoices(r.voices?.length ? 'ready' : 'empty'), () => setVoices('error'));
    return p;
  };
  const newest = state.clips.filter((c) => c.source === 'generated').sort((a, b) => String(b.created).localeCompare(String(a.created)))[0];
  const show = (edit) => { clipToOpen = { name: newest.name, edit }; location.hash = 'clips'; };
  return html`
    <div class="genpage" data-voices=${voices}>
      <${GenerateView} state=${state} api=${watched} Icon=${Icon} toast=${showToast} refresh=${refresh} />
      ${newest && html`
        <section class="genresult" aria-labelledby="genres-h">
          <h3 id="genres-h">Newest generated short</h3>
          <div class="genres-body">
            <img src=${'/thumb/' + encodeURIComponent(newest.name)} alt="" loading="lazy" width="40" height="56" />
            <span><span class="title">${clipTitle(newest)}</span><span class="meta">${ago(newest.created)}</span></span>
          </div>
          <div class="row">
            <button type="button" onClick=${() => show(false)}><${Icon} name="film" />Open</button>
            <button type="button" disabled=${!newest.hasSource} onClick=${() => show(true)}><${Icon} name="scissors" />Edit in Studio</button>
          </div>
          ${!newest.hasSource && html`<p class="hint">Generated shorts cannot be edited in the Studio.</p>`}
        </section>`}
    </div>`;
}

// ---------- next ----------
function Markdown({ text }) {
  const out = [];
  let list = null;
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (!t) { list = null; continue; }
    if (t.startsWith('#')) { list = null; out.push(html`<h3>${t.replace(/^#+\s*/, '')}</h3>`); }
    else if (/^([-*]|\d+\.)\s/.test(t)) { if (!list) { list = []; out.push(html`<ul>${list}</ul>`); } list.push(html`<li>${t.replace(/^([-*]|\d+\.)\s+/, '').replace(/\*\*/g, '')}</li>`); }
    else { list = null; out.push(html`<p>${t.replace(/\*\*/g, '')}</p>`); }
  }
  return html`<div class="plan">${out}</div>`;
}

function NextView({ state, refresh }) {
  const plan = useAction();
  const nums = useAction();
  const viaDistro = new Set(state.distroPublished || []); // Distro published these, so they count as posted even with no views yet
  const posted = state.clips.filter((c) => totalViews(c) > 0 || viaDistro.has(c.name) || Object.values(c.posts || {}).some((p) => p.url)).sort((a, b) => totalViews(b) - totalViews(a));
  return html`
    <div class="next">
      <div>
        <h2>What to clip next</h2>
        <p class="lede">Built from the views on clips you posted. It needs at least ${state.minPosted} posted clips (a clip you posted by hand or through Distro counts); you have <span class="num">${posted.length}</span>.</p>
      </div>
      <div class="row">
        <button class="primary" disabled=${plan.busy} onClick=${() => plan.go(async () => { await api('/api/plan', {}); await refresh(); })}><${Icon} name="pen" />${plan.busy ? 'Writing' : 'Write the plan'}</button>
        <button disabled=${nums.busy} onClick=${() => nums.go(async () => { const r = await api('/api/refresh', {}); await refresh(); showToast(`${r.updated} updated${r.failed ? `, ${r.failed} could not be read` : ''}`); })}><${Icon} name="refresh" />${nums.busy ? 'Reading' : 'Refresh numbers'}</button>
      </div>
      ${(plan.error || nums.error) && html`<p class="error" role="alert">${plan.error || nums.error}</p>`}
      ${state.plan ? html`<${Markdown} text=${state.plan} />` : html`<div class="empty"><p>No plan written yet. Post a few clips, paste each link on its clip, then press Write the plan.</p></div>`}
      ${posted.length > 0 && html`
        <div>
          <h3 class="mt2 mb2">Posted clips</h3>
          <table>
            <thead><tr><th>Clip</th><th>Channel</th><th class="n">Spike</th><th class="n">Views</th></tr></thead>
            <tbody>${posted.map((c) => html`<tr key=${c.name}><td>${clipTitle(c)}</td><td class="dim">${c.channel || '–'}</td><td class="n num">${c.spike ? '×' + c.spike.score.toFixed(1) : '–'}</td><td class="n num">${totalViews(c) > 0 ? n(totalViews(c)) : '–'}</td></tr>`)}</tbody>
          </table>
        </div>`}
    </div>`;
}

// ---------- app ----------
// ---------- settings ----------
function SettingsView({ state, refresh }) {
  const [form, setForm] = useState(state.settings);
  const loaded = useRef(state.settings); // the values last loaded or saved: Discard puts the form back to these, with no call to the server
  const dirty = JSON.stringify(form) !== JSON.stringify(loaded.current);
  const [page, setPage] = useState('general'); // General | Reel defaults
  const [fontPanel, setFontPanel] = useState(false); // the right-side font settings, the same drawer as the Studio's
  const [fonts, setFonts] = useState([]); // every font installed on this Mac
  useEffect(() => { api('/api/fonts').then((r) => setFonts(r.fonts || [])).catch(() => {}); }, []);
  const act = useAction();
  const [askReset, setAskReset] = useState(false); // the reset confirmation is open
  const keepReset = useRef(null);
  useEffect(() => { if (askReset) keepReset.current?.focus(); }, [askReset]); // focus lands on the safe choice
  const rd = form.reelDefaults || {}; // the Studio options every new clip starts with
  const setRd = (patch) => setForm({ ...form, reelDefaults: { ...rd, ...patch } });
  const setRdIn = (k, patch) => setRd({ [k]: { ...(rd[k] || {}), ...patch } });
  const resetReel = () => act.go(async () => { const r = await api('/api/settings', { ...form, reelDefaults: {} }); loaded.current = r.settings; setForm(r.settings); await refresh(); showToast('Reel defaults reset'); });
  const seg = (name, label, value, options, onPick) => html`<div class="field"><span id=${'rd-' + name}>${label}</span><div class="seg" role="radiogroup" aria-labelledby=${'rd-' + name}>${options.map(([v, l]) => html`<label><input type="radio" name=${'rd-' + name} checked=${value === v} onChange=${() => onPick(v)} />${l}</label>`)}</div></div>`;
  const pct = (v) => Math.round(v * 100) + '%';
  // the Stacked / Whole frame switch picks the family, the default picks the variant (same rule as layoutFor in src/look.mjs)
  const family = form.layout === 'stack' ? ['stack', 'pip'] : ['fit', 'crop'];
  const layoutNow = family.includes(rd.layout) ? rd.layout : family[0];
  const pickLayout = (id) => setForm({ ...form, layout: id === 'stack' || id === 'pip' ? 'stack' : 'fit', reelDefaults: { ...rd, layout: id } });
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const pickFolder = (key, prompt) => act.go(async () => {
    const r = await api('/api/pick-folder', { prompt });
    if (r.folder) {
      setForm((f) => ({ ...f, [key]: r.folder }));
      showToast('Folder selected');
    }
  });
  const save = (e) => { e.preventDefault(); act.go(async () => { const r = await api('/api/settings', form); saved = r.settings; loaded.current = r.settings; setForm(r.settings); await refresh(); showToast('Settings saved'); }); };
  const AI = { claude: 'Claude', antigravity: 'Antigravity (Gemini)', groq: 'Groq' };
  const KEY = { antigravity: ['geminiApiKey', 'Gemini API key', state.keys.gemini, 'https://aistudio.google.com/apikey'], groq: ['groqApiKey', 'Groq API key', state.keys.groq, 'https://console.groq.com/keys'] }[form.ai];
  const Q = { best: 'Best the stream offers', '720p60': '720p at 60 fps', '720p': '720p', '480p': '480p' };
  return html`
    <h2 class="settings-title">Settings</h2>
    <form class="settings stack" onSubmit=${save}>
      <div class="settings-bar">
        <div class="seg tabs2" role="tablist" aria-label="Settings pages">${[['general', 'General'], ['reel', 'Reel defaults']].map(([id, label]) => html`<button type="button" role="tab" aria-selected=${page === id} class=${page === id ? 'on' : ''} onClick=${() => setPage(id)}>${label}</button>`)}</div>
        <div class="stickybar">
          <button class="primary" disabled=${act.busy}><${Icon} name="check" />${act.busy ? 'Saving' : 'Save settings'}</button>
          <button type="button" disabled=${act.busy || !dirty} onClick=${() => setForm(loaded.current)}>Discard changes</button>
          <span class="hint" role="status">${dirty ? 'Unsaved changes' : ''}</span>
        </div>
      </div>
      ${page === 'general' && html`
      <section class="stack">
        <h2 id="when"><${Icon} name="trend" />When to clip</h2>
        <div class="split">
          <label class="field">Messages in 5 s<input type="number" min="2" max="500" value=${form.minBurst} onInput=${set('minBurst')} /><span class="hint">Chat must reach this many</span></label>
          <label class="field">Times busier than usual<input type="number" min="1" max="20" step="0.5" value=${form.ratio} onInput=${set('ratio')} /><span class="hint">Compared with the last minute</span></label>
          <label class="field">Seconds before spike<input type="number" min="5" max="120" value=${form.preSec} onInput=${set('preSec')} /><span class="hint">Lead-in kept in the clip</span></label>
          <label class="field">Seconds after spike<input type="number" min="3" max="60" value=${form.postSec} onInput=${set('postSec')} /><span class="hint">Time kept after the moment</span></label>
        </div>
        <p class="hint">A clip is cut when both of the first two are met. Lower them for small channels.</p>
      </section>
      <section class="stack">
        <h2><${Icon} name="film" />New clips</h2>
        <${Options} value=${form} onChange=${setForm} id="s" />
        <p class="hint">Starting choices for every new watch. Captions, panel size, background and sound are under Reel defaults.</p>
      </section>
      <section class="stack">
        <h2><${Icon} name="disk" />Recording and disk</h2>
        <label class="field">Recording quality
          <select value=${form.quality} onChange=${set('quality')}>${state.choices.quality.map((q) => html`<option value=${q}>${Q[q]}</option>`)}</select>
          <span class="hint">Lower uses less data, disk and processor. If the stream lacks it, the next lower one is used.</span>
        </label>
        <div class="field">
          <label class="check"><input type="checkbox" checked=${form.normalizeLoudness} onChange=${(e) => setForm({ ...form, normalizeLoudness: e.target.checked })} />Even out the volume of every reel (about -14 LUFS)</label>
        </div>
        <div class="field">
          <label class="check"><input type="checkbox" checked=${form.keepSource} onChange=${(e) => setForm({ ...form, keepSource: e.target.checked })} />Keep each clip's original footage so it can be edited in the Studio</label>
          <span class="hint">Adds about 40 MB per clip. Without it a clip cannot be trimmed, re-framed or restyled later.</span>
        </div>
        <label class="field">Stop making live clips below this much free disk (GB)
          <input type="number" min="0" max="500" value=${form.minFreeGb} onInput=${set('minFreeGb')} />
          <span class="hint">You have <span class="num">${state.freeGb}</span> GB free now</span>
        </label>
      </section>
      <section class="stack">
        <h2><${Icon} name="folder" />Output folders</h2>
        <div class="field">
          <span>Normal clips folder</span>
          <div class="input-action">
            <input type="text" spellcheck="false" placeholder="out" value=${form.outDir || ''} onInput=${set('outDir')} />
            <button type="button" disabled=${act.busy} onClick=${() => pickFolder('outDir', 'Select normal clips folder')}>Change</button>
          </div>
          <span class="hint">Where normal clips are saved (relative to Clipper or an absolute path)</span>
        </div>
        <div class="field">
          <span>Campaign clips folder</span>
          <div class="input-action">
            <input type="text" spellcheck="false" placeholder="out/campaigns" value=${form.campaignOutDir || ''} onInput=${set('campaignOutDir')} />
            <button type="button" disabled=${act.busy} onClick=${() => pickFolder('campaignOutDir', 'Select campaign clips folder')}>Change</button>
          </div>
          <span class="hint">Where campaign clips are saved when the clipping campaign box is checked</span>
        </div>
      </section>
      <section class="stack">
        <h2><${Icon} name="type" />Captions and speech</h2>
        <label class="field">Caption language<select value=${form.captionLang} onChange=${(e) => setForm({ ...form, captionLang: e.target.value })}><option value="auto">Auto-detect</option><option value="en">English</option><option value="es">Spanish</option><option value="fr">French</option><option value="de">German</option><option value="hi">Hindi</option><option value="ja">Japanese</option><option value="pt">Portuguese</option><option value="it">Italian</option></select></label>
        <label class="check"><input type="checkbox" checked=${form.translate} onChange=${(e) => setForm({ ...form, translate: e.target.checked })} />Translate non-English speech into English captions</label>
        <div class="field"><span id="wacc-l">Speech accuracy</span>
        <div class="seg" role="group" aria-labelledby="wacc-l"><label><input type="radio" name="wacc" checked=${form.whisperAccuracy === 'fast'} onChange=${() => setForm({ ...form, whisperAccuracy: 'fast' })} />Fast</label><label><input type="radio" name="wacc" checked=${form.whisperAccuracy === 'accurate'} onChange=${() => setForm({ ...form, whisperAccuracy: 'accurate' })} />Accurate</label><label><input type="radio" name="wacc" checked=${form.whisperAccuracy === 'best'} onChange=${() => setForm({ ...form, whisperAccuracy: 'best' })} />Best</label></div>
        <span class="hint">Accurate uses the larger model, which is slower. It falls back to Fast if that model is not installed.</span></div>
        <div class="field"><span id="wtim-l">Word timing</span>
        <div class="seg" role="group" aria-labelledby="wtim-l"><label><input type="radio" name="wtim" checked=${form.wordTiming === 'spread'} onChange=${() => setForm({ ...form, wordTiming: 'spread' })} />Estimated</label><label><input type="radio" name="wtim" checked=${form.wordTiming === 'aligned'} onChange=${() => setForm({ ...form, wordTiming: 'aligned' })} />From the model (experimental)</label></div>
        <span class="hint">Estimated shares each phrase's time over its letters. From the model turns the speech filter off and drops words in silence.</span></div>
      </section>
      <section class="stack">
        <h2><${Icon} name="spark" />AI</h2>
        <label class="field">Who writes titles, finds the webcam and plans
          <select value=${form.ai} onChange=${set('ai')}>${state.choices.ai.map((a) => html`<option value=${a}>${AI[a]}</option>`)}</select>
          <span class="hint">Each clip uses up to two AI calls from that account's limit</span>
        </label>
        ${KEY && html`
        <label class="field">${KEY[1]}
          <input type="password" autocomplete="off" spellcheck="false" placeholder=${KEY[2] ? 'A key is saved. Type a new one to replace it' : 'Paste your key'} value=${form[KEY[0]] || ''} onInput=${set(KEY[0])} />
          <span class="hint">${KEY[2] ? 'Saved on this Mac only and never shown again.' : 'Needed before this AI can write titles.'} Get one at <a href=${KEY[3]} target="_blank" rel="noreferrer">${KEY[3].replace('https://', '')}</a></span>
        </label>`}
      </section>
      <section class="stack">
        <h2><${Icon} name="check" />Before you post</h2>
        <label class="field">Spoiler words
          <textarea rows="4" placeholder="One word or phrase per line" value=${Array.isArray(form.spoilerWords) ? form.spoilerWords.join('\n') : form.spoilerWords || ''} onInput=${set('spoilerWords')}></textarea>
          <span class="hint">A clip whose title, captions or speech contains one of these gets a warning before you post. Whole words only. The warning never blocks a post.</span>
        </label>
      </section>
      ${state.phone && html`
      <section class="stack">
        <h2><${Icon} name="phone" />Phone access</h2>
        <label class="check"><input type="checkbox" checked=${!!form.phoneAccess} onChange=${(e) => setForm({ ...form, phoneAccess: e.target.checked })} />Let my phone open this screen</label>
        ${state.phone.on && state.phone.code ? html`
          <div class="notice stack tight">
            <div><h3>On the same Wi-Fi, open</h3>${state.phone.urls.length ? state.phone.urls.map((u) => html`<p class="num big">${u}</p>`) : html`<p>This Mac is not on a network right now</p>`}</div>
            <div><h3>Access code</h3><p class="num big">${state.phone.code}</p></div>
          </div>
          <p class="hint">Away from home: install Tailscale on this Mac and on your phone, then open the Mac's Tailscale address with :4747 on the end. Keep this Mac awake and Clipper running. The connection is not encrypted on plain Wi-Fi, so use it on networks you trust.</p>`
        : html`<p class="hint">Off: only this Mac can open Clipper. Turn it on and save to get an address and a code for your phone.</p>`}
      </section>`}
      `}
      ${page === 'reel' && html`
      <p class="hint">Every new clip starts with these. Clips you already made keep their own look, and you can still change anything per clip in the Studio.</p>
      <section class="stack">
        <h2><${Icon} name="film" />Frame</h2>
        <div class="layouts">${LAYOUTS.filter(([id]) => ['fit', 'crop', 'stack', 'pip'].includes(id)).map(([id, label, hint]) => html`<button type="button" class=${'lay' + (layoutNow === id ? ' on' : '')} aria-pressed=${layoutNow === id} title=${hint} onClick=${() => pickLayout(id)}><span class=${'ico ' + id}></span>${label}</button>`)}</div>
        <p class="hint">${LAYOUTS.find((l) => l[0] === layoutNow)[2]}. Split and Trio need speakers marked on each clip, so they are set in the Studio.</p>
        ${layoutNow === 'stack' && html`<${Slider} label="Streamer panel height" value=${rd.stackFill ?? 0.75} min=${0.5} max=${1} step=${0.05} show=${pct} onInput=${(v) => setRd({ stackFill: v })} />`}
        ${layoutNow === 'pip' && html`
          <${Slider} label="Webcam zoom" value=${rd.pipZoom ?? 1} min=${1} max=${1.5} step=${0.01} show=${(v) => v.toFixed(2) + 'x'} onInput=${(v) => setRd({ pipZoom: v })} />
          <${Slider} label="Webcam up or down" value=${rd.pipY ?? 0.5} min=${0} max=${1} step=${0.01} show=${(v) => (v < 0.35 ? 'up' : v > 0.65 ? 'down' : 'centre')} onInput=${(v) => setRd({ pipY: v })} />`}
        ${['fit', 'crop'].includes(layoutNow) && html`<${Slider} label="Zoom" value=${rd.zoom ?? 1} min=${1} max=${1.5} step=${0.01} show=${(v) => v.toFixed(2) + 'x'} onInput=${(v) => setRd({ zoom: v })} />`}
        ${layoutNow === 'crop' && html`<${Slider} label="Window position" value=${rd.cropX ?? 0.5} min=${0} max=${1} step=${0.01} show=${(v) => (v < 0.4 ? 'left' : v > 0.6 ? 'right' : 'centre')} onInput=${(v) => setRd({ cropX: v })} />`}
        ${['stack', 'pip'].includes(layoutNow) && html`<label class="check"><input type="checkbox" checked=${!!rd.punchIn} onChange=${(e) => setRd({ punchIn: e.target.checked })} />Push in on loud moments</label>`}
        <h3 class="mt2">Canvas</h3>
        ${seg('bg', 'Background', rd.canvas?.mode ?? null, [[null, 'Auto'], ['blur', 'Blur'], ['color', 'Colour'], ['gradient', 'Gradient']], (v) => setRdIn('canvas', { mode: v }))}
        ${['color', 'gradient'].includes(rd.canvas?.mode) && html`<label class="field">Colour<input type="color" value=${rd.canvas.color} onInput=${(e) => setRdIn('canvas', { color: e.target.value })} /></label>`}
        ${['fit', 'pip'].includes(layoutNow) && html`<${Slider} label="Padding" value=${rd.canvas?.padding ?? 0} min=${0} max=${0.2} step=${0.005} show=${pct} onInput=${(v) => setRdIn('canvas', { padding: v })} />`}
        ${['fit', 'pip'].includes(layoutNow) && html`<${Slider} label="Corner radius" value=${rd.canvas?.radius ?? 0} min=${0} max=${80} step=${1} show=${(v) => v + ' px'} onInput=${(v) => setRdIn('canvas', { radius: v })} />`}
      </section>
      <section class="stack">
        <h2><${Icon} name="type" />Captions</h2>
        <div class="capgrid">${CAPTIONS.map(([id, label]) => html`<button type="button" class=${'cap cap-' + id + (rd.captionStyle === id ? ' on' : '')} aria-pressed=${rd.captionStyle === id} onClick=${() => setRd({ captionStyle: id })}>${id === 'none' ? BAN_ICON : html`<span class="sample">Aa</span>`}${label}</button>`)}</div>
        <${FontCard} look=${rd} onOpen=${() => setFontPanel(true)} />
      </section>
      <section class="stack">
        <h2><${Icon} name="audio" />Sound</h2>
        <label class="check"><input type="checkbox" checked=${!!rd.removePauses} onChange=${(e) => setRd({ removePauses: e.target.checked })} />Shorten pauses between words</label>
        <${Slider} label="Volume" value=${rd.audio?.volume ?? 1} min=${0} max=${2} step=${0.05} show=${pct} onInput=${(v) => setRdIn('audio', { volume: v })} />
        <label class="check"><input type="checkbox" checked=${!!rd.audio?.riser} onChange=${(e) => setRdIn('audio', { riser: e.target.checked })} />Rising tone before the end</label>
      </section>
      <div class="resetrow stack tight">
        ${askReset
          ? html`<div class="notice stack tight" role="group" aria-label="Confirm reset"><p>Put every reel default back to the built-in look? This saves right away.</p><div class="row"><button type="button" class="stop" disabled=${act.busy} onClick=${() => { setAskReset(false); resetReel(); }}>Yes, reset</button><button type="button" ref=${keepReset} disabled=${act.busy} onClick=${() => setAskReset(false)}>Keep my defaults</button></div></div>`
          : html`<button type="button" class="quiet" disabled=${act.busy} onClick=${() => setAskReset(true)}><${Icon} name="refresh" />Reset to the built-in look</button>`}
      </div>
      `}
      ${act.error && html`<p class="error" role="alert">${act.error}</p>`}
    </form>
    <div class="settings-extra">
      <${FollowedCreators} active=${page === 'general'} />
      <${CampaignRules} active=${page === 'general'} />
    </div>
    ${fontPanel && html`<${FontDrawer} look=${rd} set=${setRd} fonts=${fonts} onClose=${() => setFontPanel(false)} />`}`;
}

// ---------- followed creators (Settings) ----------
// The list auto-record watches, in priority order, with its own master switch. Saves through POST /api/followed, not the Settings form.
const FOLLOW_STATE = (st) => (!st ? 'Not checked yet' : st.waitUntil > Date.now() ? 'Waiting after failures until ' + new Date(st.waitUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : st.live === true ? 'Live' : st.live === false ? 'Offline' : 'Not checked yet');
function FollowedCreators({ active }) {
  const [data, setData] = useState({ enabled: false, list: [], status: {} });
  const [draft, setDraft] = useState({ channel: '', campaign: false, campaignId: '' });
  const act = useAction();
  const reload = () => api('/api/followed').then(setData).catch(() => {});
  useEffect(() => { if (!active) return; reload(); const t = setInterval(reload, 20000); return () => clearInterval(t); }, [active]);
  if (!active) return null;
  const save = (patch, done) => act.go(async () => { setData(await api('/api/followed', patch)); done?.(); });
  const keyOf = (c) => c.replace(/^https?:\/\/(www\.)?/, '').replace(/\/live$/, '');
  const move = (i, d) => { const l = [...data.list]; [l[i], l[i + d]] = [l[i + d], l[i]]; save({ list: l }); };
  const edit = (i, patch) => save({ list: data.list.map((e, j) => (j === i ? { ...e, ...patch } : e)) });
  const add = (e) => { e.preventDefault(); save({ list: [...data.list, { channel: draft.channel, autoRecord: true, campaign: draft.campaign || !!draft.campaignId, campaignId: draft.campaignId || null }] }, () => setDraft({ channel: '', campaign: false, campaignId: '' })); };
  return html`
    <section class="campaignrules stack" aria-labelledby="followed-h">
      <h2 id="followed-h"><${Icon} name="film" />Followed creators</h2>
      <label class="check"><input type="checkbox" checked=${data.enabled} disabled=${act.busy} onChange=${(e) => save({ enabled: e.target.checked })} /><span>Auto-record</span></label>
      <p class="hint">When on and nothing is being watched, Clipper checks every 2 minutes and watches the first creator in this list who is live. It never stops a watch you started. This list saves by itself.</p>
      ${data.list.length === 0 && html`<p class="hint">No creators yet. Add one below.</p>`}
      ${data.list.map((c, i) => html`
        <div class="stack tight" key=${c.channel} role="group" aria-label=${keyOf(c.channel)}>
          <div class="rulerow">
            <div><strong>${i + 1}. ${keyOf(c.channel)}</strong><div class="hint" role="status">${FOLLOW_STATE(data.status[c.channel])}${c.campaign ? ' · Clipping campaign' : ''}${c.campaignId ? ' · brand campaign ' + c.campaignId : ''}</div></div>
            <div class="row flush">
              <label class="check"><input type="checkbox" checked=${c.autoRecord} disabled=${act.busy} onChange=${(e) => edit(i, { autoRecord: e.target.checked })} /><span>Auto-record</span></label>
              <label class="check"><input type="checkbox" checked=${c.campaign} disabled=${act.busy || !!c.campaignId} onChange=${(e) => edit(i, { campaign: e.target.checked })} /><span>Clipping campaign</span></label>
              <button type="button" class="quiet" disabled=${act.busy || i === 0} aria-label=${'Move ' + keyOf(c.channel) + ' up'} onClick=${() => move(i, -1)}>Up</button>
              <button type="button" class="quiet" disabled=${act.busy || i === data.list.length - 1} aria-label=${'Move ' + keyOf(c.channel) + ' down'} onClick=${() => move(i, 1)}>Down</button>
              <button type="button" class="quiet" disabled=${act.busy} aria-label=${'Remove ' + keyOf(c.channel)} onClick=${() => save({ list: data.list.filter((_, j) => j !== i) })}>Remove</button>
            </div>
          </div>
        </div>`)}
      <form class="stack tight" onSubmit=${add}>
        <label class="field">Add a creator<input type="text" spellcheck="false" placeholder="Twitch name, or a Twitch, Kick or YouTube link" value=${draft.channel} onInput=${(e) => setDraft({ ...draft, channel: e.target.value })} /></label>
        <label class="check"><input type="checkbox" checked=${draft.campaign || !!draft.campaignId} onChange=${(e) => setDraft({ ...draft, campaign: e.target.checked, campaignId: e.target.checked ? draft.campaignId : '' })} /><span>Clipping campaign</span></label>
        <${CampaignPicker} id="f" show=${!!draft.campaign} value=${draft.campaignId} onChange=${(id) => setDraft((d) => ({ ...d, campaignId: id, ...(id ? { campaign: true } : {}) }))} />
        <div class="row"><button disabled=${act.busy || !draft.channel.trim()}>Add creator</button></div>
      </form>
    </section>`;
}

// ---------- campaign rules (Settings) ----------
// One rule set per streamer, read from the campaign's own rules and applied to campaign-mode hooks and copy (src/campaignrules.mjs).
const RULE_PLATFORMS = [['instagram', 'Instagram'], ['youtube', 'YouTube'], ['tiktok', 'TikTok'], ['x', 'X'], ['facebook', 'Facebook']];
const RULE_LISTS = [
  ['requiredHashtags', 'Required hashtags', 'One per line, for example #ExampleTag'],
  ['requiredMentions', 'Required mentions', 'One per line, for example @ExampleName'],
  ['bannedWords', 'Banned words and phrases', 'One per line. Removed from every caption, title and hashtag set'],
  ['bannedTopics', 'Banned topics', 'One per line. Passed to the writer'],
  ['hookStyleNotes', 'Hook style notes', 'One per line'],
  ['dos', 'Content dos', 'One per line'],
  ['donts', 'Content don\'ts', 'One per line'],
  ['payoutNotes', 'Payout notes', 'Shown here only, never used when writing'],
  ['writerNotes', 'Notes for the writer', 'One per line'],
  ['channels', 'Other channel names', 'One per line. A watched channel with one of these names uses this streamer\'s rules'],
];
const RULE_NUMS = [['maxCaptionLength', 'Caption maximum length (characters)'], ['maxTitleLength', 'Title maximum length (characters)']];
const END_BLENDS = [['screen', 'Screen'], ['normal', 'Normal'], ['add', 'Add'], ['lighten', 'Lighten']];
const rulesDate = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : 'never');
const ruleLines = (v) => (Array.isArray(v) ? v.join('\n') : '');

function CampaignRules({ active }) {
  const [saved, setSaved] = useState([]);
  const [draft, setDraft] = useState(null); // { rules, editing, dropped } while the review form is open
  const [src, setSrc] = useState({ handle: '', url: '', text: '', file: null }); // the Add rules form
  const [adding, setAdding] = useState(false);
  const [asking, setAsking] = useState(null); // handle waiting for the remove confirmation
  const [camps, setCamps] = useState([]); // Distro's campaigns (names and flags only), to label auto-read sets
  const act = useAction();
  const reload = () => api('/api/campaign-rules').then((r) => setSaved(r.rules || [])).catch(() => {});
  useEffect(() => { reload(); api('/api/distro').then((d) => setCamps(d.campaigns || [])).catch(() => {}); }, []);
  if (!active) return null;
  const read = () => act.go(async () => {
    let file;
    if (src.file) file = (await api('/api/upload?name=' + encodeURIComponent(src.file.name), src.file, true)).id;
    const r = await api('/api/campaign-rules/read', { handle: src.handle, url: src.url, text: src.text, file, fileName: src.file?.name });
    setDraft({ rules: r.rules, dropped: r.dropped || [], editing: false });
  });
  const save = () => act.go(async () => {
    const r = await api('/api/campaign-rules', { rules: draft.rules });
    setDraft(null); setAdding(false); setSrc({ handle: '', url: '', text: '', file: null });
    await reload();
    showToast(`Rules saved for ${r.rules.handle}`);
  });
  const reread = (handle) => act.go(async () => {
    await api('/api/campaign-rules/reread', { handle });
    await reload();
    showToast('Rules read again. Check them');
  });
  const remove = (handle) => act.go(async () => {
    const res = await fetch('/api/campaign-rules/' + encodeURIComponent(handle), { method: 'DELETE' });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || 'Could not remove the rules');
    setAsking(null); await reload(); showToast('Rules removed');
  });
  const R = draft?.rules;
  const up = (patch) => setDraft({ ...draft, rules: { ...R, ...patch } });
  const togglePlatform = (id) => up({ platforms: R.platforms.includes(id) ? R.platforms.filter((p) => p !== id) : [...R.platforms, id] });
  const togglePlace = (id) => up({ hashtagPlacement: (R.hashtagPlacement || []).includes(id) ? R.hashtagPlacement.filter((p) => p !== id) : [...(R.hashtagPlacement || []), id] });
  // the end card is saved at once (the file and its two selects), apart from the rest of the form; the form only takes the new card state
  const cardUpdate = (r) => { setDraft((d) => (d ? { ...d, rules: { ...d.rules, endCard: r.rules.endCard } } : d)); reload(); };
  const uploadCard = (file) => act.go(async () => {
    const up = await api('/api/upload?name=' + encodeURIComponent(file.name), file, true);
    cardUpdate(await api('/api/campaign-rules/endcard', { handle: R.handle, file: up.id, fileName: file.name }));
    showToast('End card added');
  });
  const cardSettings = (patch) => act.go(async () => { cardUpdate(await api('/api/campaign-rules/endcard-settings', { handle: R.handle, seconds: R.endCard.seconds, blend: R.endCard.blend, ...patch })); });
  const cardRemove = () => act.go(async () => { cardUpdate(await api('/api/campaign-rules/endcard-remove', { handle: R.handle })); showToast('End card removed'); });
  const spec = R?.clipSpec || { minSec: null, maxSec: null };
  const setSpec = (k, v) => { const n = v === '' ? null : Number(v); const next = { ...spec, [k]: n }; up({ clipSpec: next, minClipSeconds: next.minSec, maxClipSeconds: next.maxSec }); };
  const ov = R?.requiredOverlay || { about: '', keywords: [], examples: [] };
  const setOv = (patch) => up({ requiredOverlay: { ...ov, ...patch } });
  const sourceOk = src.handle.trim() && (src.url.trim() || src.text.trim() || src.file);
  return html`
    <section class="stack campaignrules" aria-labelledby="camprules">
      <h2 id="camprules"><${Icon} name="check" />Campaign rules</h2>
      <p class="hint">Rules read from a campaign's own rules page or document. Campaign clips for that streamer follow them: required tags, banned words, length limits and the disclosure are applied after the AI writes.</p>
      ${saved.length === 0 && !adding && html`<p class="hint">No streamers have rules yet.</p>`}
      ${!draft && saved.map((r) => html`
        <div class="rulerow" key=${r.handle}>
          <div>
            <div>${r.creatorName || r.handle} <span class="dim">(${r.handle})</span></div>
            <div class="hint">${r.campaign ? r.campaign + '. ' : ''}Updated ${rulesDate(r.updatedAt)}</div>
            ${r.autoRead && html`<div class="hint">Auto-read from ${camps.find((c) => c.id === r.source?.campaignId)?.name || 'Distro'} on ${rulesDate(r.source?.fetchedAt)}: check these</div>`}
            ${r.newerRulesAt && html`<div class="hint">Newer rules found: <button type="button" class="quiet" disabled=${act.busy} onClick=${() => reread(r.handle)}>Re-read</button></div>`}
            ${camps.find((c) => c.id === r.source?.campaignId)?.submissions_closed === 1 && html`<div class="hint">Submissions closed</div>`}
          </div>
          ${asking === r.handle
            ? html`<div class="row" role="group" aria-label=${'Remove rules for ' + r.handle}><button type="button" class="stop" disabled=${act.busy} onClick=${() => remove(r.handle)}>Yes, remove</button><button type="button" disabled=${act.busy} onClick=${() => setAsking(null)}>Keep them</button></div>`
            : html`<div class="row"><button type="button" disabled=${act.busy} onClick=${() => setDraft({ rules: r, dropped: [], editing: true })}>Edit rules</button><button type="button" class="quiet" disabled=${act.busy} onClick=${() => setAsking(r.handle)}>Remove</button></div>`}
        </div>`)}
      ${!draft && !adding && html`<div class="row"><button type="button" onClick=${() => setAdding(true)}>Add rules</button></div>`}
      ${!draft && adding && html`
        <div class="stack tight notice">
          <label class="field">Streamer handle
            <input type="text" spellcheck="false" autocomplete="off" placeholder="laurenhamden" value=${src.handle} onInput=${(e) => setSrc({ ...src, handle: e.target.value })} />
            <span class="hint">Letters, digits and underscores. This is the channel Clipper watches.</span>
          </label>
          <label class="field">Link to the rules
            <input type="url" spellcheck="false" placeholder="https://" value=${src.url} onInput=${(e) => setSrc({ ...src, url: e.target.value })} />
            <span class="hint">A public page or a PDF link. Clipper only reads it, it never logs in.</span>
          </label>
          <label class="field">Or a file
            <input type="file" accept=".pdf,.txt,.md,.docx" onChange=${(e) => setSrc({ ...src, file: e.target.files[0] || null })} />
            <span class="hint">PDF (needs a Gemini key), .txt, .md or .docx</span>
          </label>
          <label class="field">Or paste the rules
            <textarea rows="6" value=${src.text} onInput=${(e) => setSrc({ ...src, text: e.target.value })}></textarea>
          </label>
          <div class="row">
            <button type="button" disabled=${act.busy || !sourceOk} onClick=${read}>${act.busy ? 'Reading rules' : 'Read rules'}</button>
            <button type="button" class="quiet" disabled=${act.busy} onClick=${() => setAdding(false)}>Cancel</button>
          </div>
          <p class="hint">The link, file and paste box are tried in that order. The AI reads the text and fills in only what it says. You review the result before anything is saved.</p>
        </div>`}
      ${draft && html`
        <div class="stack tight notice" role="group" aria-label=${'Rules for ' + R.handle}>
          <h3>${draft.editing ? 'Edit rules for ' : 'Review rules for '}${R.handle}</h3>
          ${draft.dropped.length > 0 && html`<p class="hint">Left out because the source text does not contain them: ${draft.dropped.join('; ')}.</p>`}
          <label class="field">Campaign name<input type="text" value=${R.campaign} onInput=${(e) => up({ campaign: e.target.value })} /></label>
          <label class="field">Streamer name in hooks<input type="text" value=${R.creatorName} onInput=${(e) => up({ creatorName: e.target.value })} /></label>
          <div class="field"><span id="rl-plat">Platforms allowed</span>
            <div class="row" role="group" aria-labelledby="rl-plat">${RULE_PLATFORMS.map(([id, label]) => html`<label class="check"><input type="checkbox" checked=${R.platforms.includes(id)} onChange=${() => togglePlatform(id)} />${label}</label>`)}</div>
            <span class="hint">Leave all empty if the rules do not say. Clipper Distro still posts where it is set to post, so check it matches.</span>
          </div>
          <div class="field"><span id="rl-place">Hashtags and mentions go in</span>
            <div class="row" role="group" aria-labelledby="rl-place">${[['caption', 'Caption'], ['description', 'Description']].map(([id, label]) => html`<label class="check"><input type="checkbox" checked=${(R.hashtagPlacement || []).includes(id)} onChange=${() => togglePlace(id)} />${label}</label>`)}</div>
            <span class="hint">Empty means caption only.</span>
          </div>
          <label class="field">Required disclosure<input type="text" placeholder="for example #ad" value=${R.disclosure} onInput=${(e) => up({ disclosure: e.target.value })} /></label>
          <label class="field">Credit line format<input type="text" placeholder="Clip from {creator}" value=${R.creditLineFormat} onInput=${(e) => up({ creditLineFormat: e.target.value })} /><span class="hint">You can use {creator}, {handle} and {channel}. Empty means no credit line.</span></label>
          <div class="split">${RULE_NUMS.map(([k, label]) => html`<label class="field">${label}<input type="number" min="1" value=${R[k] ?? ''} onInput=${(e) => up({ [k]: e.target.value === '' ? null : Number(e.target.value) })} /></label>`)}</div>
          <div class="split">
            <label class="field">Shortest clip (seconds)<input type="number" min="1" value=${spec.minSec ?? ''} onInput=${(e) => setSpec('minSec', e.target.value)} /></label>
            <label class="field">Longest clip (seconds)<input type="number" min="1" value=${spec.maxSec ?? ''} onInput=${(e) => setSpec('maxSec', e.target.value)} /></label>
          </div>
          <p class="hint">Every campaign clip for this set is cut to fit this length when it is rendered, around the moment. Leave empty for no limit.</p>
          <label class="field">Required on-screen line is about<input type="text" placeholder="for example making AI characters or making money with them" value=${ov.about} onInput=${(e) => setOv({ about: e.target.value })} /></label>
          <label class="field">Words, one of which must appear<textarea rows="3" value=${ruleLines(ov.keywords)} onInput=${(e) => setOv({ keywords: e.target.value.split('\n') })}></textarea><span class="hint">One per line, whole words. If none is in the overlay, the writer is asked again, then the first example below is used. Empty means no required line.</span></label>
          <label class="field">Example lines<textarea rows="3" value=${ruleLines(ov.examples)} onInput=${(e) => setOv({ examples: e.target.value.split('\n') })}></textarea><span class="hint">One per line. Style hints for the writer, and the last resort.</span></label>
          ${draft.editing ? html`
            <div class="field" role="group" aria-label="End card">
              <span>End card</span>
              <span class="hint">${R.endCard?.file ? 'Added (' + R.endCard.file.split('.').pop() + ' file). It is laid over the last seconds of every clip for this set.' : 'None yet. A video or image laid over the last seconds of every clip for this set.'}</span>
              <input type="file" accept=".mp4,.mov,.png" disabled=${act.busy} onChange=${(e) => { const f = e.target.files[0]; e.target.value = ''; if (f) uploadCard(f); }} />
              <span class="hint">mp4, mov or png, at most 50 MB. Its own sound is not used.</span>
              <div class="split">
                <label class="field">End card length (seconds)<select value=${R.endCard?.seconds ?? 3} disabled=${act.busy} onChange=${(e) => cardSettings({ seconds: Number(e.target.value) })}>${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => html`<option value=${n}>${n}</option>`)}</select></label>
                <label class="field">Blend<select value=${R.endCard?.blend || 'screen'} disabled=${act.busy} onChange=${(e) => cardSettings({ blend: e.target.value })}>${END_BLENDS.map(([id, label]) => html`<option value=${id}>${label}</option>`)}</select></label>
              </div>
              ${R.endCard?.file && html`<div class="row"><button type="button" class="quiet" disabled=${act.busy} onClick=${cardRemove}>Remove end card</button></div>`}
            </div>` : html`<p class="hint">Save the rules first, then edit them to add an end card.</p>`}
          ${RULE_LISTS.map(([k, label, hint]) => html`<label class="field">${label}<textarea rows="3" value=${ruleLines(R[k])} onInput=${(e) => up({ [k]: e.target.value.split('\n') })}></textarea><span class="hint">${hint}</span></label>`)}
          ${R.sourceExcerpt && html`<details><summary>Source text the rules were read from${R.source?.ref ? ' (' + R.source.ref + ')' : ''}</summary><pre class="log">${R.sourceExcerpt}</pre></details>`}
          <div class="row">
            <button type="button" disabled=${act.busy} onClick=${save}>${act.busy ? 'Saving' : 'Save rules'}</button>
            <button type="button" class="quiet" disabled=${act.busy} onClick=${() => setDraft(null)}>Discard</button>
          </div>
        </div>`}
      ${act.error && html`<p class="error" role="alert">${act.error}</p>`}
    </section>`;
}

// Shown on a phone until it has typed the access code from the Mac's Settings page.
function SignIn({ onDone }) {
  const [code, setCode] = useState('');
  const act = useAction();
  const go = (e) => { e.preventDefault(); act.go(async () => { await api('/api/login', { code }); await onDone(); }); };
  return html`
    <form class="signin stack" onSubmit=${go}>
      <div class="brand"><span class="tally" aria-hidden="true"></span><h1>Clipper</h1></div>
      <label class="field">Access code
        <input type="text" required autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" value=${code} onInput=${(e) => setCode(e.target.value)} />
        <span class="hint">Find it on the Mac: Clipper, Settings, Phone access</span>
      </label>
      ${act.error && html`<p class="error" role="alert">${act.error}</p>`}
      <button class="primary" disabled=${act.busy || !code.trim()}>${act.busy ? 'Checking' : 'Open Clipper'}</button>
    </form>`;
}

const TABS = [['clips', 'Clips', 'film'], ['make', 'Make', 'scissors'], ['generate', 'Generate', 'spark'], ['next', 'Next', 'trend'], ['distribute', 'Distribute', 'upload'], ['settings', 'Settings', 'sliders']];
function App() {
  const [state, setState] = useState(null);
  const [down, setDown] = useState(false);
  const [tab, setTab] = useState(location.hash.slice(1) || 'clips');
  const [locked, setLocked] = useState(false);
  const refresh = useRef(async () => { try { const s = await api('/api/state'); saved = s.settings; setState(s); setDown(false); setLocked(false); } catch (e) { if (e.status === 401) setLocked(true); else setDown(true); } }).current;
  useEffect(() => { refresh(); const t = setInterval(refresh, 2000); return () => clearInterval(t); }, []);
  useEffect(() => { const on = () => setTab(location.hash.slice(1) || 'clips'); addEventListener('hashchange', on); return () => removeEventListener('hashchange', on); }, []);
  if (locked) return html`<${SignIn} onDone=${refresh} />`;
  if (!state) return html`<p class="pad6 dim">${down ? 'Clipper is not running. Start it with: node clipper.mjs ui' : 'Loading…'}</p>`;
  const narrow = useNarrow();
  // Phone: five tabs. Generate is the second option of the switch at the top of Make, and Settings is the gear in the top bar.
  const tabs = narrow ? [['watch', 'Watch', 'eye'], ...TABS.filter(([id]) => id !== 'generate' && id !== 'settings')] : TABS;
  const current = [...TABS, ['watch']].some((t) => t[0] === tab) && (narrow || tab !== 'watch') ? tab : 'clips';
  const lit = narrow && current === 'generate' ? 'make' : current;
  const nav = html`
    <nav class=${narrow ? 'tabs bottom' : 'tabs'} aria-label="Sections">${tabs.map(([id, label, icon]) => html`
      <a href=${'#' + id} aria-current=${lit === id ? 'page' : null}><${Icon} name=${icon} /><span>${narrow && id === 'distribute' ? 'Distro' : label}</span>${id === 'clips' && state.clips.length && !narrow ? html`<span class="count num">${state.clips.length}</span>` : ''}</a>`)}</nav>`;
  return html`
    <div class=${narrow ? 'shell narrow' : 'shell'}>
      ${narrow ? html`<header class="topbar"><${Brand} state=${state} /><a class="gear" href="#settings" aria-label="Settings" aria-current=${current === 'settings' ? 'page' : null}><${Icon} name="sliders" /></a></header>` : html`<aside class="rail"><${Brand} state=${state} /><${RailBody} state=${state} /></aside>`}
      <main class="main">
        ${down && html`<p class="error mb3" role="alert">Lost contact with Clipper. Showing the last known state.</p>`}
        ${!narrow && nav}
        ${current === 'watch' && html`<${RailBody} state=${state} />`}
        ${current === 'clips' && html`<${ClipsView} state=${state} refresh=${refresh} narrow=${narrow} />`}
        ${narrow && (current === 'make' || current === 'generate') && html`<div class="seg tabs2 makeswitch" role="tablist" aria-label="Make or Generate">${[['make', 'Make'], ['generate', 'Generate']].map(([id, label]) => html`<button type="button" role="tab" aria-selected=${current === id} class=${current === id ? 'on' : ''} onClick=${() => { location.hash = id; }}>${label}</button>`)}</div>`}
        ${current === 'make' && html`<${MakeView} refresh=${refresh} />`}
        ${current === 'generate' && html`<${GenerateTab} state=${state} refresh=${refresh} />`}
        ${current === 'next' && html`<${NextView} state=${state} refresh=${refresh} />`}
        ${current === 'distribute' && html`<${DistributeView} />`}
        ${current === 'settings' && html`<${SettingsView} state=${state} refresh=${refresh} />`}
      </main>
      ${narrow && nav}
      <${Toast} />
    </div>`;
}
render(html`<${App} />`, document.getElementById('app'));
