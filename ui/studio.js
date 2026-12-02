// The Studio: change how a saved clip is drawn and draw it again from its original footage.
// It receives the app's helpers as props, so this file has no imports besides Preact and the shared geometry.
import { html, useState, useEffect, useRef } from '/vendor/preact-htm.js';
import { layoutOf, boxFromCorners, moveBox, lockBox } from '/geometry.mjs';
import { CAP_LOOKS, SAMPLE, groupWords, groupAt, drawCaption, wordKey, applyBreaks, applyDrops, applyShifts } from '/captionstyle.mjs';
import { SHOW_SEC, drawHook } from '/hookstyle.mjs';
import { detectGame, hookSuggestions } from '/games.mjs';
import { FontCard, FontDrawer } from '/fontsettings.js';
import { TEMPLATE_LIST, TEMPLATE_FIELDS, SAMPLE_HEADLINE, templatePrims, drawTemplate } from '/templatestyle.mjs';
import { readDraft, writeDraft, clearDraft } from '/studiodraft.mjs';
import { trimKeyAction } from '/studiokeys.mjs';

const store = (() => { try { return window.localStorage; } catch { return null; } })(); // null when the browser blocks storage

export const LAYOUTS = [
  ['fit', 'Blur fill', 'The whole picture on a blurred background'],
  ['crop', 'Crop', 'Fill the reel with the middle of the picture'],
  ['stack', 'Facecam', 'Streamer on top, gameplay below'],
  ['split', 'Split', 'Two speakers, one above the other'],
  ['trio', 'Trio', 'Three speakers, one above the other'],
  ['pip', 'Picture in picture', 'The webcam in a corner'],
];
const VOICE_MODES = [['find', 'Only the streamer'], ['mouth', 'Only when his mouth moves'], ['ai', 'Check with AI (sends audio to Gemini)'], ['both', 'AI + mouth (sends audio to Gemini)']];
const NEEDS_CAM = ['stack', 'split', 'trio', 'pip']; // layouts that draw a marked webcam; the tile and the note under it say so
// The "No captions" button shows a ban sign instead of the sample "Aa" (the sample has no text to show).
export const BAN_ICON = html`<svg class="ban" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2" /><path d="M5.6 5.6l12.8 12.8" fill="none" stroke="currentColor" stroke-width="2" /></svg>`;
export const CAPTIONS = [['highlight', 'Amber'], ['plain', 'Bold white'], ['clean', 'Clean'], ['hormozi', 'Hormozi'], ['yellow_pop', 'Yellow pop'], ['boxed', 'Boxed'], ['pill', 'Pill'], ['lime_box', 'Lime box'], ['one_word', 'One word'], ['buildup', 'Build up'], ['fullline', 'Full line'], ['fullline_hl', 'Full line lit'], ['none', 'No captions']];
const SPEECH_LANGS = [['auto', 'Auto-detect'], ['en', 'English'], ['es', 'Spanish'], ['fr', 'French'], ['de', 'German'], ['hi', 'Hindi'], ['ja', 'Japanese'], ['pt', 'Portuguese'], ['it', 'Italian']];
const LOCKS = {}; // boxes are free-form: the owner can drag any shape; the layout crops the marked region into its panel
const DEFAULT_BOX = { cam: { x: 0.7, y: 0.6, w: 0.28, h: 0.36 }, guestCam: { x: 0.02, y: 0.1, w: 0.28, h: 0.3 }, thirdCam: { x: 0.36, y: 0.1, w: 0.28, h: 0.3 } };
// The boxes a layout with several speakers asks for, top to bottom: [look field, label]. Other layouts mark a single webcam.
const SPEAKERS = { split: [['cam', 'Host'], ['guestCam', 'Guest']], trio: [['cam', 'Speaker 1'], ['guestCam', 'Speaker 2'], ['thirdCam', 'Speaker 3']] };
const MIN_LEN = 3;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const fmt = (s) => { s = Math.max(0, s); const m = Math.floor(s / 60); return `${m}:${(s - m * 60).toFixed(1).padStart(4, '0')}`; };
const pct = (n) => `${Math.round(n * 100)}%`;

export const Slider = ({ label, value, min, max, step, onInput, show }) => html`
  <label class="field">
    <span class="rowline"><span>${label}</span><span class="num dim">${show ? show(value) : value}</span></span>
    <input type="range" min=${min} max=${max} step=${step} value=${value} onInput=${(e) => onInput(Number(e.target.value))} />
  </label>`;

// Rounded rectangle path (ctx.roundRect is missing in older Safari)
function rr(ctx, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

// The reel as it will be drawn, from the same layout numbers the render uses, with the caption look as chosen.
// cap = { groups, playing }: the grouped words of the saved speech. With none, sample words show the style.
function paint(ctx, video, look, dims, cw, ch, cap) {
  const lay = layoutOf(look, dims.w, dims.h, 1080, 1920);
  const k = cw / 1080;
  ctx.clearRect(0, 0, cw, ch);
  const { mode, color } = lay.bg;
  if (mode === 'gradient') { const g = ctx.createLinearGradient(0, 0, 0, ch); g.addColorStop(0, color); g.addColorStop(1, '#000'); ctx.fillStyle = g; ctx.fillRect(0, 0, cw, ch); }
  else if (mode === 'blur') {
    const s = Math.max(cw / dims.w, ch / dims.h), w = dims.w * s, h = dims.h * s;
    ctx.save(); if ('filter' in ctx) ctx.filter = 'blur(8px)'; ctx.drawImage(video, (cw - w) / 2, (ch - h) / 2, w, h); ctx.restore();
    ctx.fillStyle = 'rgba(0,0,0,0.22)'; ctx.fillRect(0, 0, cw, ch);
  } else { ctx.fillStyle = color; ctx.fillRect(0, 0, cw, ch); }
  for (const L of lay.layers) {
    const x = L.dst.x * k, y = L.dst.y * k, w = L.dst.w * k, h = L.dst.h * k, b = L.border * k;
    ctx.save(); rr(ctx, x, y, w, h, L.radius * k); ctx.clip();
    if (b) { ctx.fillStyle = '#fff'; ctx.fillRect(x, y, w, h); }
    ctx.restore(); ctx.save();
    rr(ctx, x + b, y + b, w - 2 * b, h - 2 * b, Math.max(0, L.radius * k - b)); ctx.clip(); // inner picture follows the stroke's inner curve
    ctx.drawImage(video, L.src.x, L.src.y, L.src.w, L.src.h, x + b, y + b, w - 2 * b, h - 2 * b);
    ctx.restore();
  }
  const tp = lay.layout === 'template' ? templatePrims(look, 1080, 1920) : null; // a template draws its own header and recolours the captions
  const over = tp?.caption || {};
  const capStyle = over.light && ['pill', 'boxed', 'lime_box'].includes(look.captionStyle) ? 'plain' : look.captionStyle; // boxed looks assume a dark canvas
  const look0 = CAP_LOOKS[capStyle] || CAP_LOOKS.highlight;
  const top = (look.captionPos === 'auto' && look0.middle && !tp ? 1920 * 0.42 : lay.captionTop) * k; // the same rule the render uses
  drawTemplate(ctx, tp, k);
  const staticWords = look.staticCaption && look.staticCaption.trim() ? look.staticCaption.trim().split(/\s+/).map((t) => ({ text: t })) : null;
  const group = staticWords ? { items: staticWords, hl: -1 } : (cap.groups.length ? groupAt(cap.groups, video.currentTime, !cap.playing, look0.reveal !== false) : { items: SAMPLE, hl: 1 });
  if (group && look.captionStyle !== 'none') drawCaption(ctx, group, capStyle, look.captionSize, top, cw, k, { ...over, font: look.captionFont || undefined, sizePx: look.captionSizePx || undefined, bold: look.captionBold, italic: look.captionItalic, underline: look.captionUnderline, strike: look.captionStrike, ink: look.captionColor || over.ink, box: look.captionBoxColor || undefined });
  // The hook shows for the first seconds of the clip. Paused, it always shows so the style can be seen. No text typed yet: sample text.
  if (!cap.playing || video.currentTime - look.start < SHOW_SEC) drawHook(ctx, { ...look.hook, text: look.hook.text || 'WAIT FOR IT' }, look0.font, cw, k);
  return lay.layout;
}

function Preview({ look, video, dims, t, playing, ready, words }) {
  const cv = useRef(null);
  const ref = useRef({});
  const n = (CAP_LOOKS[look.captionStyle] || {}).group || 3;
  const grouped = ref.current.grouped?.words === words && ref.current.grouped.n === n ? ref.current.grouped : { words, n, groups: groupWords(words, n) };
  ref.current = { look, dims, grouped, playing };
  useEffect(() => {
    const draw = () => { const v = video.current, c = cv.current, r = ref.current; if (v && c && r.dims && v.readyState >= 2) paint(c.getContext('2d'), v, r.look, r.dims, c.width, c.height, { groups: r.grouped.groups, playing: r.playing }); };
    draw();
    if (!playing) return;
    let id; const loop = () => { draw(); id = requestAnimationFrame(loop); }; id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, [look, dims, playing, ready, words, playing ? 0 : t]);
  return html`<canvas ref=${cv} width="540" height="960" class="preview" role="img" aria-label="Preview of the reel with the current layout and captions"></canvas>`;
}

// ---- the timeline: waveform, two trim handles, a playhead ----
function Timeline({ dur, start, end, t, peaks, onSeek, onStart, onEnd }) {
  const box = useRef(null), cv = useRef(null);
  const [width, setWidth] = useState(0);
  const endv = end ?? dur;
  const at = (s) => `${dur ? (s / dur) * 100 : 0}%`;
  const fromX = (clientX) => { const r = box.current.getBoundingClientRect(); return clamp((clientX - r.left) / r.width, 0, 1) * dur; };
  useEffect(() => { const ro = new ResizeObserver(() => setWidth(box.current.clientWidth)); ro.observe(box.current); return () => ro.disconnect(); }, []);
  useEffect(() => {
    const c = cv.current, dpr = window.devicePixelRatio || 1;
    c.width = Math.max(1, width * dpr); c.height = 72 * dpr;
    const ctx = c.getContext('2d'); ctx.scale(dpr, dpr); ctx.clearRect(0, 0, width, 72);
    if (!peaks) return;
    const bw = width / peaks.length;
    ctx.fillStyle = 'rgba(237,236,231,0.38)';
    peaks.forEach((p, i) => { const h = Math.max(2, p * 60); ctx.fillRect(i * bw + 0.5, (72 - h) / 2, Math.max(1, bw - 1), h); });
  }, [peaks, width]);
  const drag = (apply) => ({
    onPointerDown: (e) => { e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); },
    onPointerMove: (e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) apply(fromX(e.clientX)); },
  });
  const key = (apply) => (e) => { const d = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0; if (d) { e.preventDefault(); apply(d * (e.shiftKey ? 1 : 0.1)); } };
  return html`
    <div class="timeline" ref=${box} onPointerDown=${(e) => { e.currentTarget.setPointerCapture(e.pointerId); onSeek(fromX(e.clientX)); }} onPointerMove=${(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) onSeek(fromX(e.clientX)); }}>
      <canvas ref=${cv} style=${`width:${width}px;height:72px`} aria-hidden="true"></canvas>
      <div class="cut" style=${`left:0;width:${at(start)}`}></div>
      <div class="cut" style=${`left:${at(endv)};right:0`}></div>
      <div class="kept" style=${`left:${at(start)};width:${dur ? ((endv - start) / dur) * 100 : 0}%`}></div>
      <div class="needle" style=${`left:${at(t)}`}></div>
      <div class="handle in" role="slider" tabindex="0" aria-label="Start of the clip" aria-valuemin="0" aria-valuemax=${dur} aria-valuenow=${start} aria-valuetext=${fmt(start)}
        style=${`left:${at(start)}`} ...${drag((s) => onStart(s))} onKeyDown=${key((d) => onStart(start + d))}></div>
      <div class="handle out" role="slider" tabindex="0" aria-label="End of the clip" aria-valuemin="0" aria-valuemax=${dur} aria-valuenow=${endv} aria-valuetext=${fmt(endv)}
        style=${`left:${at(endv)}`} ...${drag((s) => onEnd(s))} onKeyDown=${key((d) => onEnd(endv + d))}></div>
    </div>`;
}

// ---- marking the webcam (or two speakers) on a frozen frame ----
function Marker({ clip, t, dims, boxes, speakers, lock, onChange, onDone, onCancel }) {
  const [which, setWhich] = useState('cam');
  const wrap = useRef(null);
  const drag = useRef(null);
  const frameAspect = dims.w / dims.h;
  const box = boxes[which];
  const ptr = (e) => { const r = wrap.current.getBoundingClientRect(); return [clamp((e.clientX - r.left) / r.width, 0, 1), clamp((e.clientY - r.top) / r.height, 0, 1)]; };
  const set = (w, b) => onChange({ ...boxes, [w]: b });
  const down = (e) => {
    const [x, y] = ptr(e);
    const corner = e.target.dataset.corner, el = e.target.closest('[data-box]');
    wrap.current.setPointerCapture(e.pointerId);
    if (corner) {
      const w = el.dataset.box, b = boxes[w]; setWhich(w);
      const anchor = { tl: [b.x + b.w, b.y + b.h], tr: [b.x, b.y + b.h], bl: [b.x + b.w, b.y], br: [b.x, b.y] }[corner];
      drag.current = { type: 'corner', w, anchor };
    } else if (el) { const w = el.dataset.box; setWhich(w); drag.current = { type: 'move', w, last: [x, y] }; }
    else drag.current = { type: 'draw', w: which, anchor: [x, y] };
  };
  const move = (e) => {
    const d = drag.current; if (!d) return;
    const [x, y] = ptr(e);
    if (d.type === 'move') { set(d.w, moveBox(boxes[d.w], x - d.last[0], y - d.last[1])); d.last = [x, y]; }
    else set(d.w, boxFromCorners(d.anchor[0], d.anchor[1], x, y, lock, frameAspect));
  };
  const up = () => { drag.current = null; };
  const nudge = (e) => {
    if (e.key === 'Enter') return onDone();
    if (e.key === 'Escape') return onCancel();
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (d && box) { e.preventDefault(); set(which, moveBox(box, d[0] * (e.shiftKey ? 0.02 : 0.005), d[1] * (e.shiftKey ? 0.02 : 0.005))); }
  };
  useEffect(() => { wrap.current.focus(); }, []);
  const list = speakers || [['cam', 'Webcam']];
  const several = list.length > 1;
  return html`
    <div class="marker-pane">
      <div class="row">
        ${several && html`<div class="seg" role="group" aria-label="Which box">${list.map(([w, label]) => html`<label><input type="radio" name="which" checked=${which === w} onChange=${() => setWhich(w)} />${label}</label>`)}</div>`}
        <span class="dim small marker-help">${several ? 'Draw one box per speaker, top to bottom. Drag a corner to resize, drag the box to move.' : 'Draw a box around the webcam. Drag a box to move it, a corner to resize it.'}</span>
      </div>
      <div class="marker" ref=${wrap} tabindex="0" onPointerDown=${down} onPointerMove=${move} onPointerUp=${up} onKeyDown=${nudge} aria-label="Frozen frame. Draw the box with the mouse; arrow keys nudge it; Enter finishes; Escape cancels.">
        <img src=${`/api/frame?clip=${encodeURIComponent(clip.name)}&t=${t.toFixed(2)}&w=1280`} alt="" draggable="false" />
        ${list.map(([w, label]) => boxes[w] && html`
          <div class=${'mbox' + (w === which ? ' active' : '') + (w !== 'cam' ? ' guest' : '')} data-box=${w} style=${`left:${boxes[w].x * 100}%;top:${boxes[w].y * 100}%;width:${boxes[w].w * 100}%;height:${boxes[w].h * 100}%`}>
            <span class="mlabel">${label}</span>
            ${['tl', 'tr', 'bl', 'br'].map((c) => html`<i class=${'corner ' + c} data-corner=${c}></i>`)}
          </div>`)}
      </div>
      <div class="row">
        <span class="num dim small marker-readout">${box ? `x ${pct(box.x)}  y ${pct(box.y)}  w ${pct(box.w)}  h ${pct(box.h)}` : 'Draw a box on the picture'}</span>
        <span class="grow"></span>
        ${box && html`<button class="quiet" onClick=${() => set(which, null)}>Clear</button>`}
        ${!box && html`<button class="quiet" onClick=${() => set(which, lockBox(DEFAULT_BOX[which], lock, frameAspect))}>Start with a box</button>`}
        <button onClick=${onCancel}>Cancel</button>
        <button class="primary" onClick=${onDone}>Done</button>
      </div>
    </div>`;
}

export function Studio({ clip, jobs, api, Icon, toast, refresh, onClose }) {
  // clips saved before templates existed have none of the template fields: the server fills them in, and so does the screen
  const saved = { thirdCam: null, template: 'none', templateText: '', displayName: '', handle: '', verified: true, staticCaption: '', captionColor: '', captionBoxColor: '', captionFont: '', captionSizePx: null, captionBold: true, captionItalic: false, captionUnderline: false, captionStrike: false, ...clip.look };
  const [look, setLook] = useState(saved);
  // undo and redo: every change to the look goes through edit(), which keeps the steps. Changes within 0.6 s of each other
  // (a slider drag, a run of nudges) count as one step.
  const cur = useRef(saved); // the look as last set
  const hist = useRef({ past: [], future: [], last: 0 });
  const edit = (fn) => {
    const prev = cur.current, next = fn(prev);
    if (next === prev) return;
    const h = hist.current, now = Date.now();
    if (now - h.last > 600 || !h.past.length) { h.past.push(prev); if (h.past.length > 100) h.past.shift(); }
    h.future = []; h.last = now; cur.current = next; setLook(next);
  };
  const undo = () => { const h = hist.current; if (!h.past.length) return; h.future.push(cur.current); const p = h.past.pop(); h.last = 0; cur.current = p; setLook(p); };
  const redo = () => { const h = hist.current; if (!h.future.length) return; h.past.push(cur.current); const n = h.future.pop(); h.last = 0; cur.current = n; setLook(n); };
  // unsaved edits survive a crash or reload as a draft (studiodraft.mjs). The offer is shown first; nothing is written while it is open.
  const [offer, setOffer] = useState(() => store && readDraft(store, clip.name, saved));
  const restoreDraft = () => { edit(() => offer.look); setOffer(null); }; // an edit, so Undo goes back to the saved look
  const discardDraft = () => { clearDraft(store, clip.name); setOffer(null); };
  const [tab, setTab] = useState('frame');
  const [fontPanel, setFontPanel] = useState(false); // the right-side font settings
  const [t, setT] = useState(saved.start || 0);
  const [playing, setPlaying] = useState(false);
  const [dur, setDur] = useState(0);
  const [dims, setDims] = useState(null);
  const [ready, setReady] = useState(false); // the video has a picture to draw from
  const [wave, setWave] = useState(null);
  const [words, setWords] = useState([]);
  const [levelNote, setLevelNote] = useState('');
  const [fonts, setFonts] = useState([]); // every font installed on this Mac, for the font drawer
  useEffect(() => { api('/api/fonts').then((r) => setFonts(r.fonts || [])).catch(() => {}); }, []);
  // the captions the owner removed: their words are left out of the preview and the render; the others keep their own times
  const dropSet = new Set(look.dropWords || []);
  const activeWords = applyShifts(applyDrops(applyBreaks(words, look.breakWords), look.dropWords), look.captionShift, look.wordShifts);
  // manual sync: the shift of one caption is written to each of its words; zero removes it
  const groupShift = (g) => (g.items[0] ? (look.wordShifts || {})[wordKey(g.items[0])] || 0 : 0);
  const setGroupShift = (g, value) => {
    const ws = { ...(look.wordShifts || {}) };
    for (const x of g.items) { const k = wordKey(x); if (value) ws[k] = value; else delete ws[k]; }
    set({ wordShifts: ws });
  };
  const nudge = (g, by) => setGroupShift(g, Math.max(-2, Math.min(2, +(groupShift(g) + by).toFixed(2))));
  const captionGroups = groupWords(applyBreaks(words, look.breakWords), CAP_LOOKS[look.captionStyle]?.group || 3);
  const isGone = (g) => g.items.every((x) => dropSet.has(wordKey(x)));
  // Enter in a caption's text starts a new caption at the word after the cursor; Backspace at the very start joins it to the one before.
  // The text itself cannot be edited: the cursor only picks the place.
  const breakKey = (g, i) => wordKey(g.items[i]);
  const editCaption = (g, e) => {
    if (e.key !== 'Enter' && e.key !== 'Backspace') { if (!e.metaKey && !e.ctrlKey && e.key.length === 1) e.preventDefault(); return; }
    e.preventDefault();
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    const r = sel.getRangeAt(0).cloneRange();
    const pre = document.createRange(); pre.selectNodeContents(e.currentTarget); pre.setEnd(r.startContainer, r.startOffset);
    const at = pre.toString().length;
    const starts = []; let pos = 0;
    g.items.forEach((x) => { starts.push(pos); pos += x.text.length + 1; });
    const cur = new Set(look.breakWords || []);
    if (e.key === 'Backspace') { if (at === 0) { cur.delete(breakKey(g, 0)); set({ breakWords: [...cur] }); } return; }
    let best = 1, bd = Infinity; // the word boundary nearest the cursor, never before the first word
    for (let i = 1; i < g.items.length; i++) if (Math.abs(starts[i] - at) < bd) { bd = Math.abs(starts[i] - at); best = i; }
    if (g.items.length > 1) { cur.add(breakKey(g, best)); set({ breakWords: [...cur] }); }
  };
  const toggleCaption = (g) => {
    const keys = g.items.map(wordKey);
    set({ dropWords: isGone(g) ? (look.dropWords || []).filter((k) => !keys.includes(k)) : [...new Set([...(look.dropWords || []), ...keys])] });
  };
  const [voices, setVoices] = useState(null); // { voices: [{ id, seconds, sample }], streamer, by } from /api/clip-voices
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [voiceMode, setVoiceMode] = useState('find'); // the action sent to /api/clip-voices; same four values as the old buttons
  const voiceCall = async (body) => { // finds the voices, or records which one is the streamer; the other voices' captions are removed
    setVoiceBusy(true);
    try { const r = await api('/api/clip-voices', { clip: clip.name, ...body }); setVoices(r);
      if (r.fixed) { const w = await api(`/api/words?clip=${encodeURIComponent(clip.name)}`); setWords(w.words || []); toast(`Fixed ${r.fixed} misheard word${r.fixed > 1 ? 's' : ''}`); }
      set({ dropWords: r.drop }); }
    catch (e) { toast(e.message); } finally { setVoiceBusy(false); }
  };
  const [marking, setMarking] = useState(null); // { t, boxes, split }
  const [jobId, setJobId] = useState(null);
  const [reelDone, setReelDone] = useState(false); // a render finished while this Studio was open, so the new reel can be opened
  const [error, setError] = useState(null);
  const video = useRef(null);
  const lookRef = useRef(look); lookRef.current = look;
  const set = (patch) => edit((l) => ({ ...l, ...patch }));
  const setIn = (key, patch) => edit((l) => ({ ...l, [key]: { ...l[key], ...patch } }));
  const src = `/media/${encodeURIComponent(clip.name)}/source.mp4`;
  const dirty = JSON.stringify(look) !== JSON.stringify(saved);
  const job = jobId && jobs.find((j) => j.id === jobId);
  const busy = !!job && (job.status === 'queued' || job.status === 'running');
  const start = look.start, end = look.end ?? dur;
  const suggestLevels = async () => { // measures the speech between the trim marks, then sets the clip volume and the tone loudness
    setLevelNote('Measuring...');
    try {
      const r = await api(`/api/audio-suggest?clip=${encodeURIComponent(clip.name)}&start=${look.start}${look.end != null ? '&end=' + look.end : ''}`);
      setIn('audio', { volume: r.volume, riserPeak: r.riserPeak });
      setLevelNote(r.message);
    } catch (e) { setLevelNote('Could not measure the loudness: ' + e.message); }
  };

  const savedKey = JSON.stringify(saved);
  // Not cancelled when the look changes again: the timers fire in order, so the last write wins, and one still pending when the Studio closes is not lost.
  useEffect(() => { if (store && !offer) setTimeout(() => writeDraft(store, clip.name, look, saved), 400); }, [look, savedKey, clip.name, !!offer]);
  useEffect(() => { api(`/api/words?clip=${encodeURIComponent(clip.name)}`).then((r) => setWords(r.words || [])).catch(() => {}); }, [clip.name, clip.rendered]);
  useEffect(() => { api(`/api/waveform?clip=${encodeURIComponent(clip.name)}&samples=400`).then((w) => { setWave(w.peaks); setDur((d) => d || w.duration); }).catch(() => {}); }, [clip.name]);
  useEffect(() => { // a finished render: bring the new reel into the clip view
    if (job?.status === 'done') { toast('Reel updated'); setReelDone(true); setJobId(null); refresh(); }
    if (job?.status === 'failed') { setError(job.error || 'The render failed'); setJobId(null); }
  }, [job?.status]);

  const seek = (s) => { const v = video.current; if (!v) return; v.currentTime = clamp(s, 0, dur || v.duration || 0); setT(v.currentTime); };
  const toggle = () => { const v = video.current; if (v.paused) { if (v.currentTime < start || v.currentTime >= end - 0.05) v.currentTime = start; v.play(); } else v.pause(); };
  const setStart = (s) => set({ start: +clamp(s, 0, Math.max(0, end - MIN_LEN)).toFixed(2) });
  const setEnd = (s) => { const e = clamp(s, start + MIN_LEN, dur); set({ end: e >= dur - 0.05 ? null : +e.toFixed(2) }); };

  useEffect(() => { // playback stays inside the kept part
    if (!playing) return;
    let id; const tick = () => { const v = video.current, l = lookRef.current; if (v.currentTime >= (l.end ?? v.duration) - 0.03) v.currentTime = l.start; setT(v.currentTime); id = requestAnimationFrame(tick); };
    id = requestAnimationFrame(tick); return () => cancelAnimationFrame(id);
  }, [playing]);

  useEffect(() => { // keys: space plays, I and O set the in and out points, Q and W go to them, Alt+X clears them, J and L step a second
    const on = (e) => {
      if (marking || e.target.closest('input, textarea, select, [contenteditable]')) return;
      const v = video.current; if (!v) return;
      const trim = trimKeyAction(e);
      if (trim) { if (trim === 'toIn') seek(start); else if (trim === 'toOut') seek(end); else set({ start: 0, end: null }); return; }
      if (e.code === 'Space') { e.preventDefault(); toggle(); }
      else if (e.key === 'i' || e.key === 'I') setStart(v.currentTime);
      else if (e.key === 'o' || e.key === 'O') setEnd(v.currentTime);
      else if (e.key === 'j' || e.key === 'J') seek(v.currentTime - 1);
      else if (e.key === 'l' || e.key === 'L') seek(v.currentTime + 1);
    };
    window.addEventListener('keydown', on); return () => window.removeEventListener('keydown', on);
  });

  useEffect(() => { // Ctrl/Cmd+Z undoes, Shift+Ctrl/Cmd+Z or Ctrl+Y redoes. Real text fields keep their own undo; the caption text is not one.
    const on = (e) => {
      const k = e.key.toLowerCase();
      if (!(e.metaKey || e.ctrlKey) || (k !== 'z' && k !== 'y')) return;
      if (marking || e.target.closest?.('input:not([type=range]), textarea, select')) return;
      e.preventDefault();
      if (k === 'y' || e.shiftKey) redo(); else undo();
    };
    window.addEventListener('keydown', on, true); return () => window.removeEventListener('keydown', on, true);
  }, [marking]);

  const used = dims ? layoutOf(look, dims.w, dims.h, 1080, 1920).layout : look.layout;
  const templated = used === 'template';
  const needsCam = !templated && ['stack', 'pip'].includes(look.layout) && !look.cam;
  const needsBoth = !templated && look.layout in SPEAKERS && !SPEAKERS[look.layout].every(([w]) => look[w]); // a speaker layout with a box still missing
  const pickTemplate = (id) => edit((l) => {
    if (id === 'none') return { ...l, template: 'none' };
    const channel = clip.channel || '';
    return { ...l, template: id, hook: { ...l.hook, template: 'none' }, // a template replaces the older 4 second banner
      templateText: l.templateText || SAMPLE_HEADLINE[id], displayName: l.displayName || channel,
      handle: l.handle || (channel ? '@' + channel.toLowerCase().replace(/[^a-z0-9_]/g, '') : ''), verified: TEMPLATE_FIELDS[id]?.verified ? true : l.verified };
  });
  const openMarker = () => {
    const v = video.current, lock = LOCKS[look.layout] || null, fit = (b) => (b && lock ? lockBox(b, lock, dims.w / dims.h) : b); // a saved box takes the shape of this layout's panel
    v.pause(); setMarking({ t: v.currentTime, boxes: { cam: fit(look.cam), guestCam: fit(look.guestCam), thirdCam: fit(look.thirdCam) }, speakers: SPEAKERS[look.layout] || null });
  };
  const [speech, setSpeech] = useState({ captionLang: 'auto', translate: true });
  const send = async (resync = false) => {
    setError(null);
    try { const r = await api('/api/clip-tweak', { clip: clip.name, look, resync, transcribe: speech }); setReelDone(false); setJobId(r.job); toast('Drawing the reel again'); await refresh(); }
    catch (e) { setError(e.message); }
  };

  const tabs = [['frame', 'Frame', 'layout'], ['captions', 'Captions', 'type'], ['template', 'Templates', 'template'], ['audio', 'Audio', 'audio']];
  return html`
    <div class=${"studio" + (fontPanel ? " fontpanel-open" : "")}>
      <div class="studio-head stickybar" role="toolbar" aria-label="Studio actions">
        <button class="quiet back" aria-label="Back to the clip" onClick=${onClose}><${Icon} name="back" /><span class="lbl">Back to the clip</span></button>
        <div class="row history" role="group" aria-label="Undo and redo">
          <button aria-label="Undo" title="Undo (Ctrl or Cmd + Z)" disabled=${!hist.current.past.length} onClick=${undo}><${Icon} name="undo" /></button>
          <button aria-label="Redo" title="Redo (Shift + Ctrl or Cmd + Z)" disabled=${!hist.current.future.length} onClick=${redo}><${Icon} name="redo" /></button>
        </div>
        <button class="quiet" disabled=${!dirty || busy} onClick=${() => { edit(() => saved); setError(null); }}>Reset</button>
        <button class="primary" disabled=${busy || (!dirty)} onClick=${() => send(false)}><${Icon} name="refresh" />${busy ? (job.status === 'queued' ? 'Waiting' : 'Rendering') : 'Re-render'}</button>
        ${(error || reelDone) && html`<div class="status">
          ${error && html`<span class="error" role="alert">${error}</span>`}
          ${reelDone && !error && clip.files?.length > 0 && html`<a class="reellink" href=${`/media/${encodeURIComponent(clip.name)}/${clip.files[0]}?v=${clip.rendered || ''}`} target="_blank" rel="noopener">View the new reel</a>`}
        </div>`}
      </div>
      ${offer && html`
        <div class="notice stack tight" role="group" aria-label="Unsaved edits found">
          <p>You have unsaved edits to this clip from ${new Date(offer.at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}.</p>
          <div class="row">
            <button class="primary" onClick=${restoreDraft}>Restore edits</button>
            <button onClick=${discardDraft}>Discard</button>
          </div>
        </div>`}
      <div class="studio-main">
        <div class="stage">
          <div class="source">
            <video ref=${video} src=${src} preload="auto" playsinline hidden=${!!marking} onLoadedMetadata=${(e) => { setDur(e.target.duration); setDims({ w: e.target.videoWidth, h: e.target.videoHeight }); e.target.currentTime = start; }}
              onLoadedData=${() => setReady(true)} onSeeked=${(e) => { setT(e.target.currentTime); setReady(true); }}
              onTimeUpdate=${(e) => !playing && setT(e.target.currentTime)} onPlay=${() => setPlaying(true)} onPause=${() => setPlaying(false)}></video>
            ${marking && dims
              ? html`<${Marker} clip=${clip} t=${marking.t} dims=${dims} boxes=${marking.boxes} speakers=${marking.speakers} lock=${LOCKS[look.layout] || null}
                  onChange=${(boxes) => setMarking({ ...marking, boxes })}
                  onCancel=${() => setMarking(null)}
                  onDone=${() => { set({ cam: marking.boxes.cam || null, guestCam: marking.boxes.guestCam || null, thirdCam: marking.boxes.thirdCam || null }); setMarking(null); }} />`
              : html`
                <div class="row transport">
                  <button onClick=${toggle} aria-label=${playing ? 'Pause' : 'Play'}><${Icon} name=${playing ? 'pause' : 'play'} />${playing ? 'Pause' : 'Play'}</button>
                  <span class="num">${fmt(t)}</span><span class="dim small">of ${fmt(dur)}</span>
                  <span class="grow"></span>
                  <span class="dim small keys"><kbd>Space</kbd> play <kbd>I</kbd> in <kbd>O</kbd> out <kbd>Q</kbd> <kbd>W</kbd> go to them <kbd>Alt</kbd>+<kbd>X</kbd> clear <kbd>J</kbd> <kbd>L</kbd> ±1 s</span>
                </div>`}
          </div>
          <div class="out">
            <${Preview} look=${look} video=${video} dims=${dims} t=${t} playing=${playing} ready=${ready} words=${activeWords} />
            <p class="hint">${templated ? 'A template draws the whole frame: a header on top, the video in a 16:9 card, captions underneath. Choose None to go back to the Frame layouts.' : needsCam || needsBoth ? html`<strong>${look.layout === 'split' ? 'Split needs both boxes.' : look.layout === 'trio' ? 'Trio needs all three boxes.' : 'This layout needs the webcam box.'}</strong> Showing blur fill until you mark it.` : used !== look.layout ? 'This layout does not fit this shape, so blur fill is used.' : (look.staticCaption?.trim() ? 'Live preview with full-clip caption.' : words.length ? 'Live preview with your caption style. It follows the saved speech.' : 'Live preview. No saved speech for this clip, so sample words show the caption style.')}</p>
          </div>
        </div>
        <div class="trim">
          <div class="row"><h3>Clip</h3><span class="grow"></span><span class="num small">${fmt(start)} to ${fmt(end)}</span><span class="num dim small">${(end - start).toFixed(1)} s</span></div>
          <${Timeline} dur=${dur} start=${start} end=${look.end} t=${t} peaks=${wave} onSeek=${seek} onStart=${setStart} onEnd=${setEnd} />
          <div class="row flush"><button class="quiet" onClick=${() => setStart(t)}>Set in here</button><button class="quiet" onClick=${() => setEnd(t)}>Set out here</button><span class="hint">The clip can be shortened inside the footage that was saved. It cannot be made longer.</span></div>
          ${tab === 'captions' && look.captionStyle !== 'none' && html`
              <div class="capedit">
                ${look.staticCaption?.trim()
                  ? html`<p class="hint">Spoken captions are replaced by the full-clip caption. Clear it under Captions to edit them here.</p>`
                  : html`
                    <div class="row"><h3>Captions in this reel</h3><span class="grow"></span><span class="num dim small">${captionGroups.filter((g) => !isGone(g)).length} of ${captionGroups.length} kept</span></div>
                    <div class="row voicepick">
                      <label class="field grow">Keep captions from
                        <select value=${voiceMode} onChange=${(e) => setVoiceMode(e.target.value)} disabled=${voiceBusy}>${VOICE_MODES.map(([v, l]) => html`<option value=${v}>${l}</option>`)}</select>
                      </label>
                      <button disabled=${voiceBusy} onClick=${() => voiceCall({ action: voiceMode })}>${voiceBusy ? 'Listening to voices' : 'Apply'}</button>
                    </div>
                    <p class="hint">${['both', 'ai'].includes(voiceMode) ? "Sends this clip's sound to Gemini, which also fixes misheard words. \"AI + mouth\" removes only words both agree on." : voiceMode === 'mouth' ? 'Reads the marked webcam on this Mac. Nothing leaves the Mac.' : 'Matches voices on this Mac. Nothing leaves the Mac.'}</p>
                    ${voices && html`<ul class="spkvoices">${voices.voices.map((v) => html`<li><span class="num dim">${v.seconds}s</span> <span>${v.sample || 'no words'}</span>${v.id === voices.streamer ? html`<span class="dim small">streamer${voices.by === 'profile' ? ' (remembered)' : ''}</span>` : html`<button class="quiet" disabled=${voiceBusy} onClick=${() => voiceCall({ action: 'mark', voice: v.id })}>This is the streamer</button>`}</li>`)}</ul>`}
                    <p class="hint">Click in a caption's text, put the cursor before a word and press Enter to start a new caption there. Backspace at the start of a caption joins it to the one before.</p>
                    <ol class="caplist">${captionGroups.map((g) => html`
                      <li class=${isGone(g) ? 'gone' : ''}><span class="num dim">${fmt(g.start + (look.captionShift || 0) + groupShift(g))}</span><span class="ctext" contentEditable=${!isGone(g)} spellcheck="false" role="textbox" aria-label="Caption text: Enter breaks it at the cursor" onKeyDown=${(e) => editCaption(g, e)} onPaste=${(e) => e.preventDefault()} onDrop=${(e) => e.preventDefault()}>${g.items.map((x) => x.text).join(' ')}</span>
                        <span class="nudge"><button class="quiet" aria-label="Earlier" disabled=${isGone(g)} onClick=${() => nudge(g, -0.1)}>−0.1</button><button class="quiet" aria-label="Later" disabled=${isGone(g)} onClick=${() => nudge(g, 0.1)}>+0.1</button>${groupShift(g) ? html`<button class="quiet" aria-label="Reset this caption" onClick=${() => setGroupShift(g, 0)}>reset</button>` : ''}</span>
                        <button class="quiet" aria-pressed=${isGone(g)} onClick=${() => toggleCaption(g)}>${isGone(g) ? 'Restore' : 'Remove'}</button></li>`)}</ol>`}
              </div>
          `}
        </div>
        <div class="inspector">
          <div class="seg tabs4" role="tablist">${tabs.map(([id, label, icon]) => html`<button role="tab" aria-selected=${tab === id} class=${tab === id ? 'on' : ''} onClick=${() => setTab(id)}><${Icon} name=${icon} />${label}</button>`)}</div>
          ${tab === 'frame' && html`
            <div class="stack tight" role="tabpanel">
              <div class="layouts">${LAYOUTS.map(([id, label, hint]) => html`<button class=${'lay' + (look.layout === id ? ' on' : '')} aria-pressed=${look.layout === id} title=${hint} onClick=${() => set({ layout: id })}><span class=${'ico ' + id}></span>${label}${NEEDS_CAM.includes(id) && html`<span class="lay-note">needs webcam</span>`}</button>`)}</div>
              ${templated && html`<p class="notice">A template is on, so the layouts below are not used. Choose No template under Templates to use them.</p>`}
              <p class="hint">${LAYOUTS.find((l) => l[0] === look.layout)[2]}</p>
              ${!templated && (needsCam || needsBoth) && html`<p class="notice">${look.layout === 'split' ? 'Split needs both boxes.' : look.layout === 'trio' ? 'Trio needs all three boxes.' : 'This layout needs the webcam box.'} The preview shows blur fill until you mark it.</p>`}
              ${NEEDS_CAM.includes(look.layout) && html`<button class=${!templated && (needsCam || needsBoth) ? 'primary' : ''} onClick=${openMarker} disabled=${!dims}><${Icon} name="target" />${look.layout === 'split' ? 'Mark host and guest' : look.layout === 'trio' ? 'Mark the three speakers' : look.cam ? 'Adjust the webcam box' : 'Mark the webcam'}</button>`}
              ${look.layout === 'fit' && html`<p class="hint">Streaming with a webcam? Switch to Facecam or Picture in picture, then mark it.</p>`}
              ${look.layout === 'pip' && html`
                <${Slider} label="Webcam zoom" value=${look.pipZoom ?? 1} min=${1} max=${1.5} step=${0.01} show=${(v) => v.toFixed(2) + 'x'} onInput=${(v) => set({ pipZoom: v })} />
                <${Slider} label="Webcam up or down" value=${look.pipY ?? 0.5} min=${0} max=${1} step=${0.01} show=${(v) => (v < 0.35 ? 'up' : v > 0.65 ? 'down' : 'centre')} onInput=${(v) => set({ pipY: v })} />
                <p class="hint">Zoom in if the face is too small. If the face is cut off by the box itself, press Adjust the webcam box and draw it again.</p>`}
              ${['fit', 'crop'].includes(look.layout) && html`<${Slider} label="Zoom" value=${look.zoom} min=${1} max=${1.5} step=${0.01} show=${(v) => v.toFixed(2) + 'x'} onInput=${(v) => set({ zoom: v })} />`}
              ${look.layout === 'crop' && html`<${Slider} label="Window position" value=${look.cropX} min=${0} max=${1} step=${0.01} show=${(v) => (v < 0.4 ? 'left' : v > 0.6 ? 'right' : 'centre')} onInput=${(v) => set({ cropX: v })} />`}
              ${['stack', 'pip', 'split', 'trio'].includes(look.layout) && html`
                <label class="check"><input type="checkbox" checked=${!!look.punchIn} onChange=${(e) => set({ punchIn: e.target.checked })} />Push in on loud moments</label>
                ${look.punchIn && html`<p class="hint">The streamer's picture zooms in by up to 10% when the voice peaks. It needs the clip's voice record, so press Re-sync captions once on an older clip. The preview does not show it.</p>`}`}
              <h3 class="mt2">Canvas</h3>
              <div class="field"><span id="bg-l">Background</span><div class="seg" role="group" aria-labelledby="bg-l">${[[null, 'Auto'], ['blur', 'Blur'], ['color', 'Colour'], ['gradient', 'Gradient']].map(([m, label]) => html`<label><input type="radio" name="bg" checked=${look.canvas.mode === m} onChange=${() => setIn('canvas', { mode: m })} />${label}</label>`)}</div></div>
              ${['color', 'gradient'].includes(look.canvas.mode) && html`<label class="field">Colour<input type="color" value=${look.canvas.color} onInput=${(e) => setIn('canvas', { color: e.target.value })} /></label>`}
              ${['fit', 'pip'].includes(look.layout) && html`<${Slider} label="Padding" value=${look.canvas.padding} min=${0} max=${0.2} step=${0.005} show=${(v) => pct(v)} onInput=${(v) => setIn('canvas', { padding: v })} />`}
              ${['fit', 'pip'].includes(look.layout) && html`<${Slider} label="Corner radius" value=${look.canvas.radius} min=${0} max=${80} step=${1} show=${(v) => v + ' px'} onInput=${(v) => setIn('canvas', { radius: v })} />`}
            </div>`}
          ${tab === 'captions' && html`
            <div class="stack tight" role="tabpanel">
              <div class="capgrid">${CAPTIONS.map(([id, label]) => html`<button class=${'cap cap-' + id + (look.captionStyle === id ? ' on' : '')} aria-pressed=${look.captionStyle === id} onClick=${() => set({ captionStyle: id })}>${id === 'none' ? BAN_ICON : html`<span class="sample">Aa</span>`}${label}</button>`)}</div>
              ${look.captionStyle !== 'none' && html`<div class="stack tight">
              <${FontCard} look=${look} onOpen=${() => setFontPanel(true)} />
              <p class="hint">Font, size, position and colours are in Font settings.</p>
              <label class="field">Full-clip caption<input type="text" maxlength="120" value=${look.staticCaption || ''} placeholder="Leave empty for spoken captions" onInput=${(e) => set({ staticCaption: e.target.value })} /><span class="hint">A single caption that stays on screen for the whole clip.</span></label>
              ${look.staticCaption?.trim() && html`<p class="notice">This caption stays on screen for the entire clip and replaces the spoken captions. Clear the field to use spoken captions again.</p>`}
              ${!look.staticCaption?.trim() && html`
                <label class="field">Move all captions<span class="rowline"><input type="range" min="-1" max="1" step="0.05" value=${look.captionShift || 0} onInput=${(e) => set({ captionShift: +e.target.value })} /><span class="num dim">${(look.captionShift || 0) >= 0 ? '+' : ''}${(look.captionShift || 0).toFixed(2)} s</span></span></label><p class="hint">Remove a caption to leave it out. Nudge one caption earlier or later with the arrows; the others keep their timing.</p>
                <label class="field">Spoken language<select value=${speech.captionLang} onChange=${(e) => setSpeech({ ...speech, captionLang: e.target.value })}>${SPEECH_LANGS.map(([v, l]) => html`<option value=${v}>${l}</option>`)}</select></label>
                <label class="check"><input type="checkbox" checked=${speech.translate} onChange=${(e) => setSpeech({ ...speech, translate: e.target.checked })} />Translate to English captions</label>
                <button disabled=${busy} onClick=${() => send(true)}><${Icon} name="refresh" />Re-sync captions</button>
                <p class="hint">Listens to the footage again in the language above and draws the reel with the new captions. Turn translation off to keep the original language.</p>
              `}
            </div>`}
            </div>`}
          ${tab === 'template' && html`
            <div class="stack tight" role="tabpanel">
              <div class="tplgrid" role="group" aria-label="Template">${TEMPLATE_LIST.map(([id, label]) => html`
                <button class=${'lay tpl' + (look.template === id ? ' on' : '')} aria-pressed=${look.template === id} onClick=${() => pickTemplate(id)}><i class=${'tpt ' + id} aria-hidden="true"></i>${label}</button>`)}</div>
              <p class="hint">A template draws the whole frame. It replaces the Frame layouts and the 4 second banner.</p>
              <button class=${'quiet' + (look.template === 'none' ? ' on' : '')} aria-pressed=${look.template === 'none'} onClick=${() => pickTemplate('none')}>No template: the Frame layouts</button>
              ${look.hook.template !== 'none' && html`
                <p class="hint">This clip has the older 4 second banner (${look.hook.text || look.hook.template}). <button class="quiet" onClick=${() => setIn('hook', { template: 'none' })}>Remove it</button></p>`}
              ${look.template !== 'none' && html`
                <label class="field">Headline<textarea rows="3" maxlength="100" value=${look.templateText} placeholder=${SAMPLE_HEADLINE[look.template]} onInput=${(e) => set({ templateText: e.target.value })}></textarea><span class="hint">${look.templateText.length} of 100. Emoji are removed: the video cannot draw them.</span></label>
                <div class="chips">${[...hookSuggestions(detectGame(clip.topic, clip.channel), 4), SAMPLE_HEADLINE[look.template]].map((x) => html`<button class="chip" onClick=${() => set({ templateText: x.slice(0, 100) })}>${x}</button>`)}</div>
                ${TEMPLATE_FIELDS[look.template]?.name && html`
                  <label class="field">${TEMPLATE_FIELDS[look.template].name[0]}<input type="text" maxlength="30" value=${look.displayName} placeholder=${TEMPLATE_FIELDS[look.template].name[1]} onInput=${(e) => set({ displayName: e.target.value })} /></label>`}
                ${TEMPLATE_FIELDS[look.template]?.handle && html`
                  <label class="field">${TEMPLATE_FIELDS[look.template].handle[0]}<input type="text" maxlength="30" value=${look.handle} placeholder=${TEMPLATE_FIELDS[look.template].handle[1]} onInput=${(e) => set({ handle: e.target.value })} /></label>`}
                ${TEMPLATE_FIELDS[look.template]?.verified && html`
                  <label class="check"><input type="checkbox" checked=${look.verified} onChange=${(e) => set({ verified: e.target.checked })} />Verified badge</label>`}`}
            </div>`}
          ${tab === 'audio' && html`
            <div class="stack tight" role="tabpanel">
              <label class="check"><input type="checkbox" checked=${!!look.removePauses} onChange=${(e) => set({ removePauses: e.target.checked })} />Shorten pauses between words</label>
              ${look.removePauses && html`<p class="hint">Gaps of half a second to three seconds shrink to 0.3 s, picture and sound together. Longer silences stay. The preview plays the original timing, the reel is shorter. If a clip made before this existed does not change, press Re-sync captions once.</p>`}
              <button class="quiet" onClick=${suggestLevels}>Suggest levels</button>
              ${levelNote && html`<p class="hint" role="status">${levelNote}</p>`}
              <${Slider} label="Clip volume" value=${look.audio.volume} min=${0} max=${2} step=${0.05} show=${(v) => Math.round(v * 100) + '%'} onInput=${(v) => setIn('audio', { volume: v })} />
              <label class="check"><input type="checkbox" checked=${look.audio.riser} onChange=${(e) => setIn('audio', { riser: e.target.checked })} />Rising tone before the end</label>
              ${look.audio.riser && html`
                <${Slider} label="Length" value=${look.audio.riserDur} min=${3} max=${7} step=${0.5} show=${(v) => v + ' s'} onInput=${(v) => setIn('audio', { riserDur: v })} />
                <${Slider} label="Loudness" value=${look.audio.riserPeak} min=${0.2} max=${1} step=${0.05} show=${(v) => Math.round(v * 100) + '%'} onInput=${(v) => setIn('audio', { riserPeak: v })} />`}
              <p class="hint">The tone is mixed under the original sound. The original is never turned down.</p>
            </div>`}
        </div>
      </div>
      ${fontPanel && html`<${FontDrawer} look=${look} set=${set} fonts=${fonts} onClose=${() => setFontPanel(false)} />`}
    </div>`;
}
