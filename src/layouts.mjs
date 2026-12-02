// look + source size -> the ffmpeg filter graph that draws one reel. Positions come from ui/geometry.mjs (the same
// numbers the screen's live preview draws). Pure: it builds strings and a list of corner masks, runs nothing.
import { layoutOf, even } from '../ui/geometry.mjs';
import { zoomExpr } from './punch.mjs';

const hex = (c) => '0x' + c.slice(1);
const f = (n) => +Number(n).toFixed(3);

// A corner mask is a small grey picture: white inside a rounded rectangle, black outside. alphamerge turns it into transparency.
export const maskName = (m) => `mask-${m.w}x${m.h}-r${m.radius}.png`;
export function maskArgs(m, file) {
  const R = Math.max(1, Math.min(m.radius, Math.floor(Math.min(m.w, m.h) / 2)));
  const expr = `clip(255*(${R}+0.5-hypot(max(abs(X+0.5-${m.w}/2)-(${m.w}/2-${R}),0),max(abs(Y+0.5-${m.h}/2)-(${m.h}/2-${R}),0))),0,255)`;
  return ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `color=c=black:s=${m.w}x${m.h}`, '-vf', `format=gray,geq=lum='${expr}'`, '-frames:v', '1', file];
}

// The kept ranges of the clip as one stream: each range is trimmed, its clock restarted, and the pieces joined. The audio gets a
// 30 ms fade at every join so nothing clicks. Returns { filter, v, a }: the labels the picture and the sound then read instead of 0:v and 0:a.
export function buildCut(keep, hasAudio) {
  const n = keep.length, fade = 0.03, parts = [`[0:v]split=${n}${keep.map((_, i) => `[sv${i}]`).join('')}`];
  if (hasAudio) parts.push(`[0:a]asplit=${n}${keep.map((_, i) => `[sa${i}]`).join('')}`);
  const joined = [];
  keep.forEach(([a, b], i) => {
    parts.push(`[sv${i}]trim=start=${f(a)}:end=${f(b)},setpts=PTS-STARTPTS[cv${i}]`);
    if (hasAudio) {
      const fades = [i > 0 ? `afade=t=in:st=0:d=${fade}` : '', i < n - 1 ? `afade=t=out:st=${f(Math.max(0, b - a - fade))}:d=${fade}` : ''].filter(Boolean);
      parts.push(`[sa${i}]atrim=start=${f(a)}:end=${f(b)},asetpts=PTS-STARTPTS${fades.length ? ',' + fades.join(',') : ''}[ca${i}]`);
    }
    joined.push(`[cv${i}]${hasAudio ? `[ca${i}]` : ''}`);
  });
  parts.push(`${joined.join('')}concat=n=${n}:v=1:a=${hasAudio ? 1 : 0}[cv]${hasAudio ? '[ca]' : ''}`);
  return { filter: parts.join(';'), v: 'cv', a: hasAudio ? 'ca' : null };
}

// The picture. Returns { filter, masks, layout, captionTop }; masks are the corner masks the filter reads as inputs 1, 2, ...
// cut (from buildCut): the picture is read from the joined ranges instead of the whole input.
// punch: times (seconds, reel time) of loud moments; the webcam panel then pushes in a little at each (see src/punch.mjs). Other layers never move.
// endCard: { seconds, blend, image } puts the campaign's end card over the last `seconds` of the reel (see endCardParts). The card is the
// ffmpeg input that comes right after the corner masks, so its index is known once the masks are.
export function buildVideo({ look, srcW, srcH, W, H, fps, duration, captions = 'caps.ass', cut, punch = null, endCard = null }) {
  const lay = layoutOf(look, srcW, srcH, W, H);
  const d = f(duration), r = Math.min(60, Math.max(1, Math.round(fps || 30)));
  const masks = [];
  const maskIndex = (m) => { const key = maskName(m); let i = masks.findIndex((x) => maskName(x) === key); if (i < 0) { masks.push(m); i = masks.length - 1; } return 1 + i; };
  const blur = lay.bg.mode === 'blur' && ['fit', 'pip', 'stack'].includes(lay.layout);
  const n = lay.layers.length + (blur ? 1 : 0);
  const parts = [...(cut ? [cut.filter] : []), `${cut ? `[${cut.v}]` : '[0:v]'}split=${n}${lay.layers.map((_, i) => `[s${i}]`).join('')}${blur ? '[sb]' : ''}`];
  if (blur) parts.push(`[sb]scale=${W / 4}:${even(H / 4)}:force_original_aspect_ratio=increase,crop=${W / 4}:${even(H / 4)},boxblur=8,scale=${W}:${H},setsar=1[bg]`);
  else if (lay.bg.mode === 'gradient') parts.push(`gradients=s=${W}x${H}:r=${r}:d=${d}:c0=${hex(lay.bg.color)}:c1=0x000000:x0=0:y0=0:x1=0:y1=${H}[bg]`);
  else parts.push(`color=c=${hex(lay.bg.mode === 'color' ? lay.bg.color : '#000000')}:s=${W}x${H}:r=${r}:d=${d}[bg]`);
  let last = 'bg';
  lay.layers.forEach((L, i) => {
    const b = L.border, iw = L.dst.w - 2 * b, ih = L.dst.h - 2 * b;
    const zoom = L.kind === 'cam' ? zoomExpr(punch) : null;
    // pushed in on a frame twice the size, so the zoom does not step from pixel to pixel
    let chain = zoom
      ? `[s${i}]crop=${L.src.w}:${L.src.h}:${L.src.x}:${L.src.y},scale=${iw * 2}:${ih * 2},zoompan=z='${zoom}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=${iw}x${ih}:fps=${r},setsar=1`
      : `[s${i}]crop=${L.src.w}:${L.src.h}:${L.src.x}:${L.src.y},scale=${iw}:${ih},setsar=1`;
    if (b && L.radius > 0) {
      // the white rim is a rounded box of its own and the picture inside is rounded by the inner radius, so no square corner shows through
      const mi = maskIndex({ w: iw, h: ih, radius: Math.max(1, L.radius - b) }), mo = maskIndex({ w: L.dst.w, h: L.dst.h, radius: L.radius });
      parts.push(`${chain},format=yuva420p[pa${i}]`, `[${mi}:v]format=gray[pm${i}]`, `[pa${i}][pm${i}]alphamerge[pic${i}]`,
        `color=c=white:s=${L.dst.w}x${L.dst.h}:r=${r}:d=${d},format=yuva420p[wb${i}]`, `[${mo}:v]format=gray[wm${i}]`, `[wb${i}][wm${i}]alphamerge[wf${i}]`,
        `[wf${i}][pic${i}]overlay=${b}:${b}:format=auto[L${i}]`);
    } else {
      if (b) chain += `,pad=${L.dst.w}:${L.dst.h}:${b}:${b}:white`;
      if (L.radius > 0) {
        const mi = maskIndex({ w: L.dst.w, h: L.dst.h, radius: L.radius });
        parts.push(`${chain},format=yuva420p[la${i}]`, `[${mi}:v]format=gray[ma${i}]`, `[la${i}][ma${i}]alphamerge[L${i}]`);
      } else parts.push(`${chain}[L${i}]`);
    }
    parts.push(`[${last}][L${i}]overlay=${L.dst.x}:${L.dst.y}[o${i}]`);
    last = `o${i}`;
  });
  if (endCard) {
    parts.push(`[${last}]format=yuv420p,subtitles=${captions}[vs]`, ...endCardParts({ input: 1 + masks.length, W, H, r, duration, ...endCard }));
  } else parts.push(`[${last}]format=yuv420p,subtitles=${captions}[v]`);
  return { filter: parts.join(';'), masks, layout: lay.layout, captionTop: lay.captionTop, endCard: endCard ? endCardWindow(duration, endCard.seconds) : null };
}

// The campaign end card: how many seconds of it fit, and where it starts, in reel time.
export const END_CARD_BLENDS = ['screen', 'normal', 'add', 'lighten'];
const BLEND_NAME = { add: 'addition' }; // ffmpeg's name for the Add mode
export function endCardWindow(duration, seconds) {
  const s = Math.min(Math.max(0.5, Number(seconds) || 3), Math.max(0.5, duration));
  return { seconds: f(s), from: f(Math.max(0, duration - s)) };
}
// Filter lines that lay the card over [vs] and give [v]. The card is scaled to fill the frame (cropped, not stretched), put on the
// reel's frame rate and cut to its seconds. The blend filter works on each colour plane, and a Screen on the grey chroma planes of
// yuv420p tints the whole picture, so the blend runs in gbrp. The first blend input is the reel (a disabled blend passes it through,
// and 'normal' returns the first input), the card is padded with black before its start: black is neutral for screen, add and lighten.
// 'normal' is a plain overlay (a png with transparency keeps it). The card's own sound is never mapped.
export function endCardParts({ input, W, H, r, duration, seconds, blend }) {
  const w = endCardWindow(duration, seconds);
  const mode = END_CARD_BLENDS.includes(blend) ? blend : 'screen';
  const fit = `[${input}:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1,fps=${r},trim=duration=${w.seconds},setpts=PTS-STARTPTS`;
  const on = `enable='gte(t,${w.from})'`;
  if (mode === 'normal') return [`${fit},setpts=PTS+${w.from}/TB,format=yuva420p[ec]`, `[vs][ec]overlay=0:0:${on}:eof_action=pass,format=yuv420p[v]`];
  return [`${fit},tpad=start_duration=${w.from}:color=black,format=gbrp[ec]`, `[vs]format=gbrp[vb]`, `[vb][ec]blend=all_mode=${BLEND_NAME[mode] || mode}:${on},format=yuv420p[v]`];
}

// The sound. Without a riser the original audio passes through untouched (no filter at all).
// A riser is a rising tone (a sine sweeping from 200 to 1200 Hz) that fades in over the last riserDur seconds and is mixed UNDER the original audio.
// Even volume on every finished reel: about -14 LUFS, true peak -1.5 dB, loudness range 11 (the targets peakcut uses). One pass (dynamic mode),
// because renders run once; a two-pass measure would double the audio decode. loudnorm resamples to 192 kHz, so it is brought back to 48 kHz.
export const LOUDNORM = 'loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000';

// normalize: add loudnorm as the last step of the audio chain (off here so callers that do not pass it are unchanged; reel.mjs passes the setting).
export function buildAudio({ look, duration, hasAudio, cut, normalize = false }) {
  if (!hasAudio) return { filter: '', map: null };
  if (normalize) {
    const a = buildAudio({ look, duration, hasAudio, cut });
    if (a.filter) return { filter: a.filter.replace(/\[aout\]$/, `,${LOUDNORM}[aout]`), map: '[aout]' };
    return { filter: `${cut?.a ? `[${cut.a}]` : '[0:a]'}${LOUDNORM}[aout]`, map: '[aout]' };
  }
  const vol = look.audio.volume ?? 1;
  const ain = cut?.a ? `[${cut.a}]` : '[0:a]'; // the joined ranges, or the whole input
  if (!look.audio.riser) return vol === 1 ? { filter: '', map: cut?.a ? `[${cut.a}]` : '0:a?' } : { filter: `${ain}volume=${f(vol)}[aout]`, map: '[aout]' };
  const R = Math.min(look.audio.riserDur, duration), amp = f(0.4 * look.audio.riserPeak), delay = Math.max(0, Math.round((duration - R) * 1000));
  const sweep = `sin(2*PI*(200*t+(1200-200)/(2*${f(R)})*t*t))`;
  return {
    filter: `aevalsrc='${amp}*${sweep}*t/${f(R)}':d=${f(R)}:s=48000:c=stereo,adelay=${delay}|${delay}[ris];${ain}volume=${f(vol)}[a0];[a0][ris]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[aout]`,
    map: '[aout]',
  };
}

// Every ffmpeg argument for one render. Cwd must be the folder holding caps.ass and the masks.
// keep: the ranges of the clip to keep ([[start, end], ...], clip time), or null for the whole clip. The reel is then as long as they are together.
export function renderArgs({ source, out, look, srcW, srcH, W, H, fps, hasAudio, duration, start = 0, hardware = true, captions = 'caps.ass', keep = null, punch = null, normalize = false, endCard = null }) {
  const cut = keep ? buildCut(keep, hasAudio) : undefined;
  const outDur = keep ? keep.reduce((n, [x, y]) => n + (y - x), 0) : duration;
  const card = endCard?.file ? { seconds: endCard.seconds, blend: endCard.blend, image: /\.png$/i.test(endCard.file) } : null;
  const v = buildVideo({ look, srcW, srcH, W, H, fps, duration: outDur, captions, cut, punch, endCard: card });
  const a = buildAudio({ look, duration: outDur, hasAudio, cut, normalize });
  const inputs = ['-ss', String(f(start)), '-t', String(f(duration)), '-i', source];
  for (const m of v.masks) inputs.push('-loop', '1', '-framerate', String(Math.round(fps || 30)), '-t', String(f(outDur)), '-i', maskName(m));
  if (card) { // after the masks: the card is input 1 + masks.length. Looped, then cut to its seconds; its audio is not mapped.
    const secs = String(v.endCard.seconds);
    inputs.push(...(card.image ? ['-loop', '1', '-framerate', String(Math.round(fps || 30))] : ['-stream_loop', '-1']), '-t', secs, '-i', endCard.file);
  }
  const filter = a.filter ? `${v.filter};${a.filter}` : v.filter;
  const encode = hardware ? ['-c:v', 'h264_videotoolbox', '-a53cc', '0', '-b:v', '8M'] : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20'];
  return {
    args: ['-y', '-loglevel', 'error', ...inputs, '-filter_complex', filter, '-map', '[v]', ...(a.map ? ['-map', a.map] : []), '-t', String(f(outDur)),
      ...encode, '-pix_fmt', 'yuv420p', ...(hasAudio ? ['-c:a', 'aac', '-b:a', '160k'] : []), '-movflags', '+faststart', out],
    masks: v.masks, layout: v.layout, captionTop: v.captionTop,
  };
}
