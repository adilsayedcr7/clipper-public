// Where each piece of the picture goes. Pure functions with no imports: the server builds its ffmpeg filters from
// them and the screen draws its live preview from them, so the preview and the render cannot disagree.
// A layout is a list of layers { kind, src, dst, radius, border }: crop `src` (source pixels), scale it into `dst`
// (canvas pixels, may run past the canvas), round its corners by `radius`, draw a white `border` around it.

export const even = (n) => Math.round(n / 2) * 2;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const r = Math.round;

// Streamer panel on top, gameplay beside the streamer's column below, black border top and bottom.
export function stackGeometry(srcW, srcH, cam, W = 1080, H = 1920, fill = 0.75) {
  const c = { w: even(cam.w * srcW), h: even(cam.h * srcH), x: Math.floor(cam.x * srcW), y: Math.floor(cam.y * srcH) };
  const camOnRight = c.x + c.w / 2 > srcW / 2;
  const game = camOnRight ? { x: 0, w: c.x & ~1 } : { x: c.x + c.w, w: (srcW - c.x - c.w) & ~1 };
  const gameH = even((W * srcH) / game.w);
  // streamer panel takes what is left of the target height, but never more than the cam needs at full width
  const camH = even(Math.max(360, Math.min(H * fill - gameH, (W * c.h) / c.w)));
  return { cam: c, camH, game, gameH, top: Math.max(0, Math.floor((H - camH - gameH) / 2)) };
}

// The largest centred part of `box` that has the shape of a dw x dh target.
export function coverRect(box, dw, dh) {
  const a = dw / dh;
  let { x, y, w, h } = box;
  if (w / h > a) { const nw = h * a; x += (w - nw) / 2; w = nw; } else { const nh = w / a; y += (h - nh) / 2; h = nh; }
  return { x, y, w, h };
}

// The picture-in-picture crop: the largest part of the marked webcam box with the panel's shape, zoomed in by `zoom` (1 = the whole
// part) and slid up or down by `y` (0 top, 0.5 centre, 1 bottom). It stays inside the box: a zoom never reaches past its edges.
export function pipCrop(box, dw, dh, zoom = 1, y = 0.5) {
  const c = coverRect(box, dw, dh);
  const w = c.w / zoom, h = c.h / zoom;
  return { x: Math.round(c.x + (c.w - w) / 2), y: Math.round(c.y + (c.h - h) * y), w: Math.round(w), h: Math.round(h) };
}

// a 0..1 box -> source pixels, never smaller than 2 px or outside the frame
export const boxPx = (b, srcW, srcH) => {
  const w = clamp(r(b.w * srcW), 2, srcW), h = clamp(r(b.h * srcH), 2, srcH);
  return { x: clamp(r(b.x * srcW), 0, srcW - w), y: clamp(r(b.y * srcH), 0, srcH - h), w, h };
};

const card = (look, srcW, srcH, W, H, k) => {
  const pad = look.canvas.padding;
  const s = Math.min((W * (1 - 2 * pad) * look.zoom) / srcW, (H * (1 - 2 * pad)) / srcH);
  const w = even(srcW * s), h = even(srcH * s);
  return { kind: 'main', src: { x: 0, y: 0, w: srcW, h: srcH }, dst: { x: r((W - w) / 2), y: r((H - h) / 2), w, h }, radius: r(look.canvas.radius * k), border: 0 };
};

// ---- templates: a header on top, a rounded 16:9 card in the middle, captions beneath ----
export const TEMPLATE_BG = { x_light: '#ffffff', x_dark: '#000000', tiktok_hook: '#09090b', breaking_news: '#0a0e17', podcast_show: '#0f1117', quote: '#0c0c0f', linkedin: '#f3f2ef' };

// Where the pieces of a template reel sit in a W x H canvas. u scales sizes drawn for a 1080-wide reel.
export function templateFrame(W, H) {
  const u = W / 1080;
  const cw = even(W - 2 * r(60 * u)), ch = even((cw * 9) / 16);
  const y = even(H * 0.415);
  return {
    u, card: { x: r((W - cw) / 2), y, w: cw, h: ch },
    headerTop: r(H * 0.075), headerBottom: y - r(30 * u),
    captionTop: Math.max(r(H * 0.76), y + ch + r(50 * u)), // under the card, never over it
  };
}

const top = (pos, H, auto) => (pos === 'top' ? r(H * 0.1) : pos === 'middle' ? r(H * 0.42) : pos === 'bottom' ? r(H * 0.72) : auto);

// look + source size + output size -> { layers, bg: { mode, color }, captionTop, layout }
// layout is the one actually used: a layout that needs a webcam box falls back to 'fit' when there is none.
export function layoutOf(look, srcW, srcH, W, H) {
  const k = Math.min(W, H) / 1080; // sizes are drawn for a 1080-wide reel
  const cam = look.cam && boxPx(look.cam, srcW, srcH);
  const guest = look.guestCam && boxPx(look.guestCam, srcW, srcH);
  const third = look.thirdCam && boxPx(look.thirdCam, srcW, srcH);
  const portrait = H > W;
  let layout = look.layout;
  if (!portrait && layout !== 'crop') layout = 'fit'; // 16:9 has no room to stack, split or pick-in-picture
  if ((layout === 'stack' || layout === 'pip') && !cam) layout = 'fit';
  if (layout === 'split' && !(cam && guest)) layout = 'fit';
  if (layout === 'trio' && !(cam && guest && third)) layout = 'fit';
  if (look.template && look.template !== 'none' && TEMPLATE_BG[look.template] && portrait) {
    // a template replaces the layout: the whole picture in a centred 16:9 card (cropped to that shape), on the template's colour
    const f = templateFrame(W, H);
    const s = coverRect({ x: 0, y: 0, w: srcW, h: srcH }, f.card.w, f.card.h);
    const w = clamp(r(s.w), 2, srcW), h = clamp(r(s.h), 2, srcH);
    const src = { x: clamp(r(s.x), 0, srcW - w), y: clamp(r(s.y), 0, srcH - h), w, h };
    return { layout: 'template', layers: [{ kind: 'main', src, dst: f.card, radius: r(24 * f.u), border: 0 }], bg: { mode: 'color', color: TEMPLATE_BG[look.template] }, captionTop: f.captionTop };
  }
  let layers, auto;
  if (layout === 'stack') {
    const g = stackGeometry(srcW, srcH, look.cam, W, H, look.stackFill);
    const s = Math.min(W / g.cam.w, g.camH / g.cam.h);
    const cw = even(g.cam.w * s), ch = even(g.cam.h * s);
    layers = [
      { kind: 'cam', src: g.cam, dst: { x: r((W - cw) / 2), y: g.top + r((g.camH - ch) / 2), w: cw, h: ch }, radius: 0, border: 0 },
      { kind: 'main', src: { x: g.game.x, y: 0, w: g.game.w, h: srcH }, dst: { x: 0, y: g.top + g.camH, w: W, h: g.gameH }, radius: 0, border: 0 },
    ];
    auto = g.top + g.camH - 60 * k; // captions sit on the seam between the two panels
  } else if (layout === 'split') {
    const h2 = even(H / 2);
    layers = [
      { kind: 'cam', src: coverRect(cam, W, h2), dst: { x: 0, y: 0, w: W, h: h2 }, radius: 0, border: 0 },
      { kind: 'guest', src: coverRect(guest, W, H - h2), dst: { x: 0, y: h2, w: W, h: H - h2 }, radius: 0, border: 0 },
    ];
    auto = h2 - 60 * k;
  } else if (layout === 'trio') { // three speakers, one above the other, a third of the reel each
    const h3 = even(H / 3);
    layers = [
      { kind: 'cam', src: coverRect(cam, W, h3), dst: { x: 0, y: 0, w: W, h: h3 }, radius: 0, border: 0 },
      { kind: 'guest', src: coverRect(guest, W, h3), dst: { x: 0, y: h3, w: W, h: h3 }, radius: 0, border: 0 },
      { kind: 'third', src: coverRect(third, W, H - 2 * h3), dst: { x: 0, y: 2 * h3, w: W, h: H - 2 * h3 }, radius: 0, border: 0 },
    ];
    auto = 2 * h3 - 60 * k; // captions sit on the lower seam
  } else if (layout === 'pip') {
    const main = card(look, srcW, srcH, W, H, k);
    const pw = even(360 * k), ph = even(480 * k), b = r(4 * k);
    layers = [main, { kind: 'cam', src: pipCrop(cam, pw, ph, look.pipZoom ?? 1, look.pipY ?? 0.5), dst: { x: r(40 * k) - b, y: H - ph - r(60 * k) - b, w: pw + 2 * b, h: ph + 2 * b }, radius: r((look.canvas.radius || 24) * k), border: b }];
    auto = main.dst.y + main.dst.h - 100 * k;
  } else if (layout === 'crop') {
    const a = W / H;
    let sw = srcW, sh = srcH;
    if (srcW / srcH > a) sw = srcH * a; else sh = srcW / a;
    sw = r(clamp(sw / look.zoom, 2, srcW)); sh = r(clamp(sh / look.zoom, 2, srcH)); // whole pixels first, so x + w can never pass the edge
    layers = [{ kind: 'main', src: { x: r((srcW - sw) * look.cropX), y: r((srcH - sh) / 2), w: sw, h: sh }, dst: { x: 0, y: 0, w: W, h: H }, radius: 0, border: 0 }];
    auto = H * 0.62;
  } else {
    layout = 'fit';
    const main = card(look, srcW, srcH, W, H, k);
    layers = [main];
    auto = Math.min(H - 200 * k, H / 2 + main.dst.h / 2 + 100 * k); // below the picture, or over its lower edge when it fills the frame
  }
  const mode = look.canvas.mode || (layout === 'fit' || layout === 'pip' ? 'blur' : 'color');
  return { layout, layers, bg: { mode, color: look.canvas.color || '#000000' }, captionTop: top(look.captionPos, H, r(auto)) };
}

// ---- drawing a box on a frozen frame ----
// All boxes are fractions (0..1) of the frame. lock is the pixel shape the box must keep (width / height, or null for free);
// frameAspect is the frame's pixel width / height, needed to turn that pixel shape into fractions.

// A box being drawn or resized: the corner (ax, ay) stays put and the opposite corner follows the pointer (px, py).
export function boxFromCorners(ax, ay, px, py, lock = null, frameAspect = 16 / 9) {
  const cl = (v) => Math.min(1, Math.max(0, v));
  px = cl(px); py = cl(py);
  const sx = px >= ax ? 1 : -1, sy = py >= ay ? 1 : -1;
  let w = Math.abs(px - ax), h = Math.abs(py - ay);
  if (lock) {
    h = (w * frameAspect) / lock;
    const roomY = sy > 0 ? 1 - ay : ay;
    if (h > roomY) { h = roomY; w = (h * lock) / frameAspect; }
  }
  return { x: sx > 0 ? ax : ax - w, y: sy > 0 ? ay : ay - h, w, h };
}

// The same box moved by (dx, dy), kept inside the frame.
export function moveBox(b, dx, dy) {
  return { ...b, x: Math.min(1 - b.w, Math.max(0, b.x + dx)), y: Math.min(1 - b.h, Math.max(0, b.y + dy)) };
}

// A box reshaped to a locked pixel shape, keeping its top-left corner and as much of its width as fits.
export function lockBox(b, lock, frameAspect = 16 / 9) {
  if (!lock) return b;
  let w = b.w, h = (w * frameAspect) / lock;
  if (b.y + h > 1) { h = 1 - b.y; w = (h * lock) / frameAspect; }
  if (b.x + w > 1) { w = 1 - b.x; h = (w * frameAspect) / lock; }
  return { x: b.x, y: b.y, w, h };
}
