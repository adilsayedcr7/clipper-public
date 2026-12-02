// The Generate tab: one prompt in, a finished 9:16 short out. It receives the app's helpers as props.
import { html, useState, useEffect, useRef } from '/vendor/preact-htm.js';
import { GEN_STYLES, GEN_HINTS, GEN_SAMPLE_TEXT } from '/genchoices.mjs';

// An example picture of a style (drawn by tools/make-style-previews.mjs). "Let AI decide" has none: a coloured card with the spark.
const Thumb = ({ id, Icon, size = 'sm' }) => id === 'auto'
  ? html`<span class=${'sthumb auto ' + size} aria-hidden="true"><${Icon} name="spark" /></span>`
  : html`<img class=${'sthumb ' + size} src=${'/styles/' + id + '.jpg'} alt="" loading="lazy" width="54" height="96" />`;

// The right-side panel: search on top, "Let AI decide" first, every style with its example picture.
function StyleDrawer({ value, onPick, onClose, Icon }) {
  const [q, setQ] = useState('');
  const box = useRef(null);
  useEffect(() => { box.current?.focus(); const on = (e) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', on); return () => window.removeEventListener('keydown', on); }, []);
  const needle = q.trim().toLowerCase();
  const shown = GEN_STYLES.filter(([id, label]) => id === 'auto' || !needle || `${label} ${GEN_HINTS[id]} ${id}`.toLowerCase().includes(needle)); // "Let AI decide" always stays first
  return html`
    <div class="backdrop" onClick=${onClose}></div>
    <aside class="drawer" role="dialog" aria-modal="true" aria-label="Choose a style">
      <header><h3>Choose a style</h3><button type="button" class="quiet" onClick=${onClose} aria-label="Close">Close</button></header>
      <input ref=${box} type="search" class="dsearch" placeholder="Search styles" value=${q} onInput=${(e) => setQ(e.target.value)} aria-label="Search styles" />
      <ul class="stylegrid">${shown.map(([id, label]) => html`
        <li><button type="button" class=${'stylecard' + (value === id ? ' on' : '')} aria-pressed=${value === id} onClick=${() => onPick(id)}>
          <${Thumb} id=${id} Icon=${Icon} size="lg" /><b>${label}</b><span class="hint">${GEN_HINTS[id]}</span></button></li>`)}
        ${shown.length === 1 && needle && html`<li class="none hint">No style matches "${q}".</li>`}</ul>
    </aside>`;
}

export function GenerateView({ state, api, Icon, toast, refresh }) {
  const [prompt, setPrompt] = useState('');
  const [style, setStyle] = useState('auto'); // the AI picks, unless you choose
  const [drawer, setDrawer] = useState(false);
  const [voice, setVoice] = useState('default');
  const [sample, setSample] = useState(GEN_SAMPLE_TEXT);
  const [playing, setPlaying] = useState(null); // the voice being played
  const audio = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [voices, setVoices] = useState([]); // the voices on this Mac, best first
  useEffect(() => { api('/api/voices').then((r) => { setVoices(r.voices); if (r.voices[0]) setVoice((v) => (v === 'default' ? r.voices[0].name : v)); }).catch(() => {}); }, []);
  const stop = () => { audio.current?.pause(); audio.current = null; setPlaying(null); };
  useEffect(() => stop, []); // leaving the tab stops the sound
  const hear = (name) => {
    if (playing === name) return stop();
    stop();
    const a = new Audio(`/api/voice-sample?voice=${encodeURIComponent(name)}&text=${encodeURIComponent(sample.trim() || GEN_SAMPLE_TEXT)}`);
    audio.current = a; setPlaying(name);
    a.onended = () => { if (audio.current === a) stop(); };
    a.onerror = () => { if (audio.current === a) { stop(); toast('That voice could not be played'); } };
    a.play().catch(() => { if (audio.current === a) stop(); });
  };
  const job = (state.jobs || []).find((j) => String(j.label).startsWith('Generate:')); // newest first
  const working = job && (job.status === 'queued' || job.status === 'running');
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try { await api('/api/generate', { prompt, style, voice }); toast('Added to the render queue'); await refresh(); }
    catch (err) { setError(err.message); }
    setBusy(false);
  };
  const current = GEN_STYLES.find(([id]) => id === style) || GEN_STYLES[0];
  return html`
    <section class="generate">
      <h2>Generate a short</h2>
      <p>Type a topic, a quote or a prompt. Clipper writes a short script, reads it aloud, and draws the video with captions. The AI service in Settings writes the script.</p>
      <form class="stack" onSubmit=${submit}>
        <label class="field">Prompt<input type="text" maxlength="200" value=${prompt} placeholder="e.g. 3 psychological tricks that make anyone listen to you" onInput=${(e) => setPrompt(e.target.value)} /></label>
        <div class="field">
          <span id="vstyle">Visual style</span>
          <button type="button" class="stylepick" aria-labelledby="vstyle" onClick=${() => setDrawer(true)}>
            <${Thumb} id=${current[0]} Icon=${Icon} /><span class="grow"><b>${current[1]}</b><span class="hint">${GEN_HINTS[current[0]]}</span></span><span class="dim change">Change</span>
          </button>
        </div>
        <div class="field">
          <span id="vsample">Sentence to hear</span>
          <input type="text" maxlength="200" aria-labelledby="vsample" value=${sample} onInput=${(e) => setSample(e.target.value)} />
          <span class="hint">Press the speaker on a voice to hear it say this sentence. You can change the sentence.</span>
          <span id="vlist" class="mt2">Voice</span>
          <ul class="voices" role="radiogroup" aria-labelledby="vlist">
            ${voices.map((v) => html`
              <li class=${voice === v.name ? 'on' : ''}>
                <label><input type="radio" name="voice" checked=${voice === v.name} onChange=${() => setVoice(v.name)} /><span>${v.label}</span></label>
                <button type="button" class="speak" aria-label=${(playing === v.name ? 'Stop ' : 'Hear ') + v.label} aria-pressed=${playing === v.name} onClick=${() => hear(v.name)}><${Icon} name=${playing === v.name ? 'stop' : 'speaker'} /></button>
              </li>`)}
          </ul>
        </div>
        ${error && html`<p class="error" role="alert">${error}</p>`}
        <button class="primary" disabled=${busy || working || prompt.trim().length < 3}><${Icon} name="spark" />${busy ? 'Sending' : working ? 'Making your short' : 'Create short film'}</button>
      </form>
      ${job && html`
        <div class=${'genstatus ' + job.status} role="status" aria-live="polite">
          ${job.status === 'queued' && html`<p>Waiting in the render queue.</p>`}
          ${job.status === 'running' && html`<p>Making it: the script, the voice, then the video.</p>`}
          ${job.status === 'done' && html`<p>Done. It is the newest one under <a href="#clips">Clips</a>.</p>`}
          ${job.status === 'failed' && html`<p class="error">It did not work: ${job.error}</p>`}
          <p class="hint">${job.label}</p>
        </div>`}
      ${drawer && html`<${StyleDrawer} value=${style} Icon=${Icon} onClose=${() => setDrawer(false)} onPick=${(id) => { setStyle(id); setDrawer(false); }} />`}
    </section>`;
}
