// A template reel's header, burned into the video as subtitle events. The shapes come from ui/templatestyle.mjs, the same ones
// the Studio's preview draws. The header stays up for the whole reel (it fades in over the first 0.2 s).
import { templatePrims, templateCaption } from '../ui/templatestyle.mjs';

const bgr = (hex) => { const h = String(hex).replace('#', ''); return (h.slice(4, 6) + h.slice(2, 4) + h.slice(0, 2)).toUpperCase(); }; // #rrggbb -> BBGGRR, the subtitle colour order
const stamp = (s) => { const cs = Math.round(Math.max(0, s) * 100); return `${Math.floor(cs / 360000)}:${String(Math.floor(cs / 6000) % 60).padStart(2, '0')}:${String(Math.floor(cs / 100) % 60).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`; };
const K = 0.5523; // the bezier handle length of a quarter circle
const n = (v) => Math.round(v);

// Drawing paths (the subtitle format's vector commands: m move, l line, b cubic curve), drawn from the shape's top-left corner.
export function rectPath(w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  if (r <= 0) return `m 0 0 l ${n(w)} 0 l ${n(w)} ${n(h)} l 0 ${n(h)}`;
  const k = r * K;
  return `m ${n(r)} 0 l ${n(w - r)} 0 b ${n(w - r + k)} 0 ${n(w)} ${n(r - k)} ${n(w)} ${n(r)} l ${n(w)} ${n(h - r)} b ${n(w)} ${n(h - r + k)} ${n(w - r + k)} ${n(h)} ${n(w - r)} ${n(h)} l ${n(r)} ${n(h)} b ${n(r - k)} ${n(h)} 0 ${n(h - r + k)} 0 ${n(h - r)} l 0 ${n(r)} b 0 ${n(r - k)} ${n(r - k)} 0 ${n(r)} 0`;
}
export function circlePath(r) {
  const k = r * K, d = 2 * r;
  return `m ${n(r)} 0 b ${n(r + k)} 0 ${n(d)} ${n(r - k)} ${n(d)} ${n(r)} b ${n(d)} ${n(r + k)} ${n(r + k)} ${n(d)} ${n(r)} ${n(d)} b ${n(r - k)} ${n(d)} 0 ${n(r + k)} 0 ${n(r)} b 0 ${n(r - k)} ${n(r - k)} 0 ${n(r)} 0`;
}

const clean = (t) => String(t).replace(/[\u0000-\u001f\u007f{}\\]/g, ' ').replace(/\s+/g, ' ').trim();

// Dialogue lines for the template of `look` in a W x H reel lasting `duration` seconds ('' when there is no template).
export function templateEvents(look, { W = 1080, H = 1920, duration = 10 } = {}) {
  const tp = templatePrims(look, W, H);
  if (!tp) return '';
  const end = stamp(duration), fade = '\\fad(200,0)';
  const shape = (x, y, fill, path) => `Dialogue: 2,${stamp(0)},${end},Cap,{\\an7\\pos(${n(x)},${n(y)})\\p1\\bord0\\shad0\\1c&H${bgr(fill)}&${fade}}${path}{\\p0}`;
  return tp.prims.map((p) => {
    if (p.t === 'rect') return shape(p.x, p.y, p.fill, rectPath(p.w, p.h, p.r));
    if (p.t === 'circle') return shape(p.cx - p.r, p.cy - p.r, p.fill, circlePath(p.r));
    if (p.t === 'poly') {
      const x0 = Math.min(...p.pts.map((q) => q[0])), y0 = Math.min(...p.pts.map((q) => q[1]));
      return shape(x0, y0, p.fill, 'm ' + p.pts.map(([x, y], i) => `${i ? 'l ' : ''}${x - x0} ${y - y0}`).join(' '));
    }
    return `Dialogue: 3,${stamp(0)},${end},Cap,{\\an4\\pos(${n(p.x)},${n(p.cy)})\\fnArial\\b${p.bold ? 1 : 0}\\fs${n(p.size)}\\1c&H${bgr(p.fill)}&\\bord0\\shad0${fade}}${clean(p.text)}`;
  }).join('\n');
}

// What the template changes about the captions: the ink, outline and highlight colours, and whether boxed looks fall back to plain text.
export function captionOverride(look) {
  const c = templateCaption(look?.template);
  return c ? { ink: c.ink, stroke: c.stroke, hl: c.hl, plainBoxes: c.light } : {};
}
