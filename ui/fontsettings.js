// The caption font settings: a summary card in the Captions tab, and the right-side panel that edits them.
// They receive the Studio's look and its set() as props, so this file has no imports besides Preact and the caption styles.
import { html, useEffect, useState } from '/vendor/preact-htm.js';
import { CAP_LOOKS, CAPTION_FONTS, CAPTION_PX } from '/captionstyle.mjs';

const POSITIONS = [['auto', 'Auto'], ['top', 'Top'], ['middle', 'Middle'], ['bottom', 'Bottom']];
// look field, letter, name, class. Bold is on by default: every caption look is bold.
const FLAGS = [['captionBold', 'B', 'Bold', 'b'], ['captionItalic', 'I', 'Italic', 'i'], ['captionUnderline', 'U', 'Underline', 'u'], ['captionStrike', 'S', 'Strikethrough', 's']];

const fontOf = (look) => look.captionFont || CAP_LOOKS[look.captionStyle]?.font || 'Arial Black';
const sizeOf = (look) => (look.captionSizePx ? `${look.captionSizePx} px` : `Size ${look.captionSize}`);
const posOf = (look) => (POSITIONS.find(([id]) => id === look.captionPos) || POSITIONS[0])[1];

// What is chosen, in two lines: the font with its position and size, then which of bold, italic, underline and strikethrough are on.
export function FontCard({ look, onOpen }) {
  const state = FLAGS.map(([key, , name]) => `${name} ${look[key] ? 'on' : 'off'}`).join(', ');
  return html`
    <div class="field">
      <span id="fontset">Font settings</span>
      <button type="button" class="fontcard" aria-labelledby="fontset" onClick=${onOpen}>
        <span class="grow"><b>${fontOf(look)}</b><span class="hint">${posOf(look)} position · ${sizeOf(look)}${look.captionColor ? ` · ${look.captionColor}` : ''}</span>
          <span class="fmts" role="img" aria-label=${state}>${FLAGS.map(([key, glyph, , tag]) => html`<span class=${'fmt fmt-' + tag + (look[key] ? ' on' : '')}>${glyph}</span>`)}</span></span>
        <span class="dim change">Edit</span>
      </button>
    </div>`;
}

// fonts: every family installed on this Mac (from /api/fonts). The listed ones come first; the search narrows both groups,
// and the font in use always stays in the menu.
export function FontDrawer({ look, set, onClose, fonts = [] }) {
  useEffect(() => { const on = (e) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', on); return () => window.removeEventListener('keydown', on); }, []);
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const shown = (f) => f === look.captionFont || !needle || f.toLowerCase().includes(needle);
  const listed = CAPTION_FONTS.filter((f) => f && shown(f));
  const others = fonts.filter((f) => !CAPTION_FONTS.includes(f) && shown(f));
  const current = fontOf(look);
  const sizes = look.captionSizePx && !CAPTION_PX.includes(look.captionSizePx) ? [...CAPTION_PX, look.captionSizePx].sort((a, b) => a - b) : CAPTION_PX;
  return html`
    <div class="backdrop" onClick=${onClose}></div>
    <aside class="drawer" role="dialog" aria-modal="true" aria-label="Font settings">
      <header><h3>Font settings</h3><button type="button" class="quiet" onClick=${onClose} aria-label="Close">Close</button></header>
      <div class="drawerbody">
        <p class=${'fsample ff-' + current.toLowerCase().replace(/\s+/g, '-') + (look.captionBold ? ' b' : '') + (look.captionItalic ? ' i' : '') + (look.captionUnderline ? ' u' : '') + (look.captionStrike ? ' s' : '')} style=${{ ...(CAPTION_FONTS.includes(current) ? {} : { fontFamily: `"${current}", sans-serif` }), ...(look.captionColor ? { color: look.captionColor } : {}) }} aria-hidden="true">Sample caption</p>
        ${fonts.length > 0 && html`<label class="field">Search fonts<input type="search" class="dsearch" placeholder=${`${fonts.length} fonts installed`} value=${q} onInput=${(e) => setQ(e.target.value)} /></label>`}
        <label class="field">Font<select value=${look.captionFont || ''} onChange=${(e) => set({ captionFont: e.target.value })}>
          <option value="">Style default</option>
          ${listed.length > 0 && html`<optgroup label="Popular for captions">${listed.map((f) => html`<option value=${f}>${f}</option>`)}</optgroup>`}
          ${others.length > 0 && html`<optgroup label="All installed fonts">${others.map((f) => html`<option value=${f}>${f}</option>`)}</optgroup>`}
        </select>${needle && listed.length + others.length === 0 && html`<span class="hint">No font matches "${q}".</span>`}</label>
        <div class="field"><span id="dpos">Position</span><div class="seg" role="group" aria-labelledby="dpos">${POSITIONS.map(([p, label]) => html`<label><input type="radio" name="dpos" checked=${look.captionPos === p} onChange=${() => set({ captionPos: p })} />${label}</label>`)}</div></div>
        <label class="field">Size<select value=${look.captionSizePx ? String(look.captionSizePx) : 'p' + look.captionSize} onChange=${(e) => { const v = e.target.value; set(v.startsWith('p') ? { captionSize: v.slice(1), captionSizePx: null } : { captionSizePx: +v }); }}>${[['S', 'Small'], ['M', 'Medium'], ['L', 'Large']].map(([s, n]) => html`<option value=${'p' + s}>${n}</option>`)}${sizes.map((n) => html`<option value=${n}>${n} px</option>`)}</select>
          <span class="hint">Small, Medium and Large follow the reel size. A pixel size gives finer control.</span></label>
        <div class="field"><span id="dfmt">Style</span>
          <div class="fmtbtns" role="group" aria-labelledby="dfmt">${FLAGS.map(([key, glyph, name, tag]) => html`<button type="button" class=${'fmtbtn fmt-' + tag} aria-pressed=${!!look[key]} aria-label=${name} title=${name} onClick=${() => set({ [key]: !look[key] })}>${glyph}</button>`)}</div></div>
        <div class=${['boxed', 'pill', 'lime_box'].includes(look.captionStyle) ? 'split' : 'field'}>
          <label class="field">
            <span class="rowline"><span>Font colour</span>${look.captionColor ? html`<button type="button" class="quiet" onClick=${() => set({ captionColor: '' })}>Reset</button>` : ''}</span>
            <input type="color" value=${look.captionColor || '#ffffff'} onInput=${(e) => set({ captionColor: e.target.value })} onChange=${(e) => set({ captionColor: e.target.value })} />
          </label>
          ${['boxed', 'pill', 'lime_box'].includes(look.captionStyle) && html`
            <label class="field">
              <span class="rowline"><span>Box colour</span>${look.captionBoxColor ? html`<button type="button" class="quiet" onClick=${() => set({ captionBoxColor: '' })}>Reset</button>` : ''}</span>
              <input type="color" value=${look.captionBoxColor || (look.captionStyle === 'lime_box' ? '#39ff14' : look.captionStyle === 'pill' ? '#141414' : '#000000')} onInput=${(e) => set({ captionBoxColor: e.target.value })} onChange=${(e) => set({ captionBoxColor: e.target.value })} />
            </label>
          `}
        </div>
      </div>
    </aside>`;
}
