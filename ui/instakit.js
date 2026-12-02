// The Instagram kit on a clip: a viral-potential score, a caption with its hook above the fold, a pinned comment, a DM keyword.
// It receives the app's helpers as props, so this file has no imports besides Preact and the shared text helpers.
import { html, useState } from '/vendor/preact-htm.js';
import { captionFold, humanize, FOLD } from '/instatext.mjs';

// The score as a coloured dot, the number and what it means. small: just the dot and the number, for the clip list.
export const ScoreBadge = ({ score, small }) => score && html`
  <span class=${'score tone-' + score.tone + (small ? ' sm' : '')} title=${score.text}><i class="dot" aria-hidden="true"></i><b class="num">${score.overall}</b>${small ? '' : html`<span class="of">/100</span><span class="what">${score.text}</span>`}</span>`;

const Bar = ({ label, value, max }) => html`
  <div class="bar"><span class="lab">${label}</span><span class="track" role="img" aria-label=${`${label} ${value} of ${max}`}><i style=${'width:' + Math.round((value / max) * 100) + '%'}></i></span><span class="num dim">${value}/${max}</span></div>`;

function Copy({ label, text }) {
  const [done, setDone] = useState(false);
  const go = async () => { try { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1600); } catch { /* the page may not be allowed to use the clipboard */ } };
  return html`
    <div class="copyblock">
      <header><h3>${label}</h3><button class="quiet" onClick=${go} aria-label=${'Copy ' + label}>${done ? 'Copied' : 'Copy'}</button></header>
      <p>${text}</p>
    </div>`;
}

export function InstaKit({ clip, api, Icon, toast, refresh }) {
  const [busy, setBusy] = useState(false);
  const [clean, setClean] = useState(false); // the humanize toggle: shows and copies the wording without AI phrases and dashes
  const insta = clip.insta || {};
  const score = insta.score;
  const fix = (t) => (clean ? humanize(t) : t);
  const caption = fix(insta.caption || clip.copy?.instagram_caption || '');
  const fold = captionFold(caption);
  const kit = insta.kit;
  const build = async () => {
    setBusy(true);
    try { await api('/api/insta', { clip: clip.name }); await refresh(); toast('Instagram kit ready'); }
    catch (e) { toast(e.message); }
    setBusy(false);
  };
  return html`
    <details class="section instakit">
      <summary>Instagram kit${score ? html` <${ScoreBadge} score=${score} />` : ''}</summary>
      <div class="stack tight mt2">
        ${score && html`
          <div class="scorecard">
            <${Bar} label="Hook" value=${score.hook} max=${35} />
            <${Bar} label="Retention" value=${score.retention} max=${35} />
            <${Bar} label="Shareability" value=${score.share} max=${30} />
            <ul class="tips">${score.tips.map((t) => html`<li>${t}</li>`)}</ul>
            <p class="hint">A rough guide from the hook, pacing and wording of this clip. It does not predict views.${score.ai === false ? ' This is the plain score; build the kit below for an AI review.' : ''}</p>
          </div>`}
        <label class="check"><input type="checkbox" checked=${clean} onChange=${(e) => setClean(e.target.checked)} />Humanize the wording (removes AI phrases and dashes)</label>
        ${caption && html`
          <div class="copyblock">
            <header><h3>Caption, as it shows</h3><span class=${'num ' + (fold.cut ? 'dim' : 'ok')}>${Math.min(caption.length, FOLD)} of ${FOLD} before "more"</span></header>
            <p class="fold"><span class="shown">${fold.shown}</span>${fold.cut ? html`<span class="more"> … more</span>` : ''}</p>
            ${fold.cut && html`<p class="fold behind"><span class="lab">Behind "more"</span>${fold.hidden}</p>`}
            <button class="quiet" onClick=${() => navigator.clipboard.writeText(caption).then(() => toast('Caption copied')).catch(() => {})}>Copy caption</button>
          </div>`}
        ${kit && html`
          <${Copy} label="Pinned comment" text=${fix(kit.pinned_comment)} />
          <${Copy} label="DM keyword" text=${kit.dm_keyword} />
          <${Copy} label="Comment trigger line" text=${fix(kit.dm_trigger_line)} />
          <${Copy} label="DM reply" text=${fix(kit.dm_reply)} />`}
        <div><button disabled=${busy} onClick=${build}><${Icon} name="spark" />${busy ? 'Working' : kit ? 'Build it again' : 'Build the Instagram kit'}</button></div>
        ${!kit && html`<p class="hint">Asks the AI for a caption with its hook above the fold, a pinned comment and a DM keyword. Nothing is posted: you copy what you want.</p>`}
      </div>
    </details>`;
}
