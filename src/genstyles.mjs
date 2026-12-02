// The looks of the Generate tab: each one is a recipe for ffmpeg's own generators (no stock footage), plus the colours of its headline
// and captions. Original designs in the same families as the lemo-opuscar film styles (boards, print, graphic, film, light,
// instruments): the names are common art terms, nothing is copied from that project's style prompts.
// Add a style here, add its label and hint to ui/genchoices.mjs: a test checks the two lists match.

export const W = 1080, H = 1920, FPS = 30;
const f3 = (n) => +Number(n).toFixed(3);
const bgr = (hex) => (hex.slice(5, 7) + hex.slice(3, 5) + hex.slice(1, 3)).toUpperCase(); // #rrggbb -> BBGGRR, the subtitle colour order

// The override tags of a headline: font, ink, outline, thickness, shadow, blur.
const ttl = ({ font = 'Arial Black', bold, ink = '#ffffff', outline = '#000000', bord = 6, shad = 0, blur = 0 }) =>
  `\\fn${font}${bold === undefined ? '' : `\\b${bold ? 1 : 0}`}\\1c&H${bgr(ink)}&\\3c&H${bgr(outline)}&\\bord${bord}\\shad${shad}${blur ? `\\blur${blur}` : ''}`;

// A pattern drawn once and held: geq is slow, so it works on one frame and tpad repeats that frame for the whole video.
const still = (base, geq, D) => `color=c=${base}:s=${W}x${H}:r=${FPS}:d=0.04,format=gbrp,geq=${geq},tpad=stop_mode=clone:stop_duration=${D}`;
const flat = (base, D) => `color=c=${base}:s=${W}x${H}:d=${D}:r=${FPS}`;
// A gradient on a larger canvas, panned slowly across (the Ken Burns move)
const grad = (cols, speed, D) => `gradients=s=1296x2304:${cols.map((c, i) => `c${i}=${c}`).join(':')}:nb_colors=${cols.length}:speed=${speed}:d=${D}:r=${FPS}`;
const pan = (D) => `crop=${W}:${H}:x='(in_w-out_w)*t/${D}':y='(in_h-out_h)/2'`;
const corners = (c, len = 130, t = 6) => [[60, 120], [W - 60 - len, 120], [60, H - 126], [W - 60 - len, H - 126]]
  .flatMap(([x, y], i) => [`drawbox=x=${x}:y=${y}:w=${len}:h=${t}:c=${c}:t=fill`, `drawbox=x=${i % 2 ? x + len - t : x}:y=${i < 2 ? y : y - len + t}:w=${t}:h=${len}:c=${c}:t=fill`]).join(',');

// build(D, tail): { source, filter }. filter runs from [0:v] to [v]; tail adds the captions. wave: the filter also reads [wv], a copy of the voice.
export const STYLE_DEFS = {
  neon_cyber: { label: 'Kinetic Neon', hint: 'A purple and blue moving gradient with a glowing headline and yellow highlighted words.', caption: 'hormozi',
    title: ttl({ ink: '#ffffff', outline: '#00e5ff', bord: 7 }),
    build: (D, tail) => ({ source: grad(['0x14083a', '0x6a1ab8', '0x0a4a9a'], 0.02, D), filter: `[0:v]${pan(D)},hue=h='25*sin(2*PI*t/7)',eq=brightness='0.03*sin(2*PI*t*0.8)':eval=frame,vignette=PI/5,${tail}` }) },
  kinetic_type: { label: 'Minimalist Pill', hint: 'A calm blue gradient with a white headline and words in a rounded pill.', caption: 'pill',
    title: ttl({ ink: '#ffffff', outline: '#000000', bord: 6, shad: 3 }),
    build: (D, tail) => ({ source: grad(['0x111a2e', '0x3a5a96'], 0.01, D), filter: `[0:v]${pan(D)},eq=brightness='0.02*sin(2*PI*t*0.6)':eval=frame,vignette=PI/5,${tail}` }) },
  retro_terminal: { label: 'Retro Terminal', hint: 'Green scanlines and noise, a typewriter headline, amber highlighted words.', caption: 'highlight', typewriter: true,
    title: ttl({ font: 'Courier New', bold: true, ink: '#3cff7a', outline: '#0a2a0a', bord: 4 }),
    build: (D, tail) => ({ source: flat('0x07381c', D), filter: `[0:v]noise=alls=24:allf=t,eq=brightness='0.02*sin(2*PI*t*11)':eval=frame,format=gray,format=rgb24,colorchannelmixer=rr=0.2:gg=0.9:bb=0.2,drawgrid=w=iw:h=6:t=2:c=black@0.35,vignette=PI/4,${tail}` }) },
  documentary: { label: 'Cinematic Dark', hint: 'A dark grain with a vignette and black bars, plain white words.', caption: 'clean',
    title: ttl({ font: 'Arial', bold: true, ink: '#ffffff', outline: '#000000', bord: 3, shad: 2 }),
    build: (D, tail) => ({ source: flat('0x1a1a20', D), filter: `[0:v]noise=alls=26:allf=t+u,eq=brightness='0.015*sin(2*PI*t*0.3)':eval=frame,vignette=PI/3.2,drawbox=x=0:y=0:w=iw:h=260:c=black:t=fill,drawbox=x=0:y=ih-260:w=iw:h=260:c=black:t=fill,${tail}` }) },

  whiteboard: { label: 'Whiteboard', hint: 'Ruled white board in an aluminium frame, marker-blue headline, red marker highlights.', caption: 'highlight', titleScale: 0.85,
    colors: { ink: '#111827', stroke: '#ffffff', hl: '#e11d48' }, title: ttl({ font: 'Marker Felt', ink: '#1b3a8a', outline: '#ffffff', bord: 3 }),
    build: (D, tail) => ({ source: flat('0xf4f4ef', D), filter: `[0:v]drawgrid=w=iw:h=96:t=2:c=0x8fb8e8@0.45,noise=alls=7:allf=t+u,drawbox=x=0:y=0:w=iw:h=ih:c=0xb8bcc2:t=26,vignette=PI/7,${tail}` }) },
  chalkboard: { label: 'Chalkboard', hint: 'Dark green slate with a wooden frame, chalk lettering, yellow chalk highlights.', caption: 'highlight', titleScale: 0.8,
    colors: { ink: '#f5f5f0', stroke: '#101613', hl: '#fde047' }, title: ttl({ font: 'Chalkduster', ink: '#f5f5f0', outline: '#101613', bord: 3 }),
    build: (D, tail) => ({ source: flat('0x1d2b26', D), filter: `[0:v]noise=alls=20:allf=t,eq=contrast=1.05,drawbox=x=0:y=0:w=iw:h=ih:c=0x6b4a2b:t=30,vignette=PI/4,${tail}` }) },
  blueprint: { label: 'Blueprint', hint: 'White lines on drawing-office blue with a fine grid.', caption: 'highlight',
    colors: { ink: '#e0f2fe', stroke: '#062a63', hl: '#fde68a' }, title: ttl({ font: 'Courier New', bold: true, ink: '#e0f2fe', outline: '#062a63', bord: 4 }),
    build: (D, tail) => ({ source: flat('0x0b3a82', D), filter: `[0:v]drawgrid=w=24:h=24:t=1:c=0xffffff@0.07,drawgrid=w=120:h=120:t=2:c=0xffffff@0.22,noise=alls=6:allf=t,vignette=PI/4.5,${tail}` }) },
  pop_art: { label: 'Pop Art', hint: 'Yellow with red halftone dots, an Impact headline with a heavy outline.', caption: 'hormozi',
    title: ttl({ font: 'Impact', ink: '#ffffff', outline: '#000000', bord: 10, shad: 6 }),
    build: (D, tail) => {
      const d = 'hypot(mod(X,48)-24,mod(Y,48)-24)';
      return { source: still('0xffd400', `r='if(lt(${d},9),235,255)':g='if(lt(${d},9),30,213)':b='if(lt(${d},9),70,0)'`, D), filter: `[0:v]eq=brightness='0.02*sin(2*PI*t*1.3)':eval=frame,${tail}` };
    } },
  risograph: { label: 'Risograph', hint: 'Cream paper with pink and teal ink blocks and print grain.', caption: 'highlight',
    colors: { ink: '#1f2937', stroke: '#f0e8d6', hl: '#e11d74' }, title: ttl({ ink: '#1b1464', outline: '#f0e8d6', bord: 5 }),
    build: (D, tail) => ({ source: flat('0xf0e8d6', D), filter: `[0:v]drawbox=x=80:y=180:w=760:h=700:c=0xff6aa2@0.75:t=fill,drawbox=x=300:y=520:w=700:h=800:c=0x1ab5b5@0.55:t=fill,noise=alls=16:allf=t+u,eq=contrast=1.04,${tail}` }) },
  swiss_motion: { label: 'Swiss Graphic', hint: 'Off-white, one red disc, a black rule and a clean grotesque headline.', caption: 'highlight',
    colors: { ink: '#111111', stroke: '#f3f3f1', hl: '#e11d1d' }, title: ttl({ font: 'Helvetica Neue', bold: true, ink: '#111111', outline: '#f3f3f1', bord: 2 }),
    build: (D, tail) => {
      const d = 'hypot(X-810,Y-230)';
      return { source: still('0xf3f3f1', `r='if(lt(${d},250),226,243)':g='if(lt(${d},250),38,243)':b='if(lt(${d},250),38,241)'`, D), filter: `[0:v]drawbox=x=64:y=760:w=952:h=10:c=black:t=fill,noise=alls=4:allf=t,${tail}` };
    } },
  art_deco: { label: 'Art Deco', hint: 'Black with a double gold frame, fine gold lines and a gold serif headline.', caption: 'highlight',
    colors: { ink: '#f3e9c6', stroke: '#000000', hl: '#d4af37' }, title: ttl({ font: 'Didot', bold: true, ink: '#d4af37', outline: '#000000', bord: 3 }),
    build: (D, tail) => ({ source: flat('0x0a0a0b', D), filter: `[0:v]drawbox=x=40:y=40:w=iw-80:h=ih-80:c=0xc9a227:t=6,drawbox=x=64:y=64:w=iw-128:h=ih-128:c=0xc9a227:t=2,drawgrid=w=540:h=320:t=1:c=0xc9a227@0.10,vignette=PI/5,eq=brightness='0.015*sin(2*PI*t*0.5)':eval=frame,${tail}` }) },
  newsreel: { label: '1920s Newsreel', hint: 'Sepia grain, flicker and film scratches with a serif title card.', caption: 'clean',
    title: ttl({ font: 'Times New Roman', bold: true, ink: '#f5ebd0', outline: '#1a140a', bord: 4 },),
    build: (D, tail) => ({ source: flat('0x2e271c', D), filter: `[0:v]noise=alls=38:allf=t+u,eq=brightness='0.05*sin(2*PI*t*19)+0.03*sin(2*PI*t*7.3)':contrast=1.15:eval=frame,format=gray,format=rgb24,colorchannelmixer=rr=1:gg=0:bb=0:gr=0.75:br=0.5,drawbox=x=310:y=0:w=2:h=ih:c=white@0.28:t=fill,drawbox=x=770:y=0:w=1:h=ih:c=white@0.2:t=fill,vignette=PI/3,${tail}` }) },
  neon_tubes: { label: 'Neon Tubes', hint: 'Glowing pink and cyan neon frames on black, with a flickering glow.', caption: 'hormozi',
    title: ttl({ ink: '#ffffff', outline: '#ff2bd6', bord: 8, blur: 3 }),
    build: (D, tail) => ({ source: flat('0x05020a', D), filter: `[0:v]drawbox=x=96:y=420:w=888:h=1080:c=0xff2bd6:t=10,drawbox=x=140:y=464:w=800:h=992:c=0x22d3ee:t=6,format=gbrp,split[a][b];[b]gblur=sigma=22[g];[a][g]blend=all_mode=screen,eq=brightness='0.04*sin(2*PI*t*11)*sin(2*PI*t*3.3)':eval=frame,${tail}` }) },
  oscilloscope: { label: 'Oscilloscope', hint: 'A green phosphor grid with the voice drawn as a live waveform.', caption: 'highlight', wave: true,
    title: ttl({ font: 'Menlo', bold: true, ink: '#39ff14', outline: '#021008', bord: 4 }),
    build: (D, tail) => ({ source: flat('0x021008', D), filter: `[0:v]drawgrid=w=108:h=108:t=1:c=0x39ff14@0.12,drawgrid=w=540:h=540:t=2:c=0x39ff14@0.25,noise=alls=10:allf=t[bg];[wv]showwaves=s=${W}x700:mode=cline:rate=${FPS}:colors=0x39ff14,format=yuva420p,gblur=sigma=2[w];[bg][w]overlay=0:560,vignette=PI/4,${tail}` }) },
  thermal: { label: 'Thermal Camera', hint: 'A drifting heat-map gradient from deep purple through red to yellow.', caption: 'hormozi',
    title: ttl({ font: 'Menlo', bold: true, ink: '#ffffff', outline: '#000000', bord: 5 }),
    build: (D, tail) => ({ source: grad(['0x000010', '0x5b0a91', '0xe11d48', '0xfb923c', '0xfde047'], 0.03, D), filter: `[0:v]${pan(D)},boxblur=30:3,noise=alls=10:allf=t,eq=saturation=1.2,vignette=PI/5,${tail}` }) },
  hologram: { label: 'Hologram HUD', hint: 'Cyan grid and scanlines on dark blue with corner brackets.', caption: 'highlight',
    colors: { ink: '#cffafe', stroke: '#04121f', hl: '#22d3ee' }, title: ttl({ font: 'Menlo', bold: true, ink: '#67e8f9', outline: '#04121f', bord: 4 }),
    build: (D, tail) => ({ source: flat('0x04121f', D), filter: `[0:v]noise=alls=12:allf=t,drawgrid=w=90:h=90:t=1:c=0x22d3ee@0.14,drawgrid=w=iw:h=4:t=1:c=0x22d3ee@0.10,${corners('0x22d3ee')},eq=brightness='0.03*sin(2*PI*t*9)':eval=frame,vignette=PI/4,${tail}` }) },
  keynote_dark: { label: 'Dark Keynote', hint: 'Near-black with a soft light drift, a bold white headline and pill captions.', caption: 'pill',
    title: ttl({ font: 'Helvetica Neue', bold: true, ink: '#ffffff', outline: '#000000', bord: 2 }),
    build: (D, tail) => ({ source: grad(['0x050505', '0x16161d', '0x0a0a0f'], 0.01, D), filter: `[0:v]${pan(D)},vignette=PI/6,${tail}` }) },
  sunset: { label: 'Sunset Glow', hint: 'Orange through crimson to deep violet, slowly drifting.', caption: 'hormozi',
    title: ttl({ ink: '#ffffff', outline: '#2a0845', bord: 7 }),
    build: (D, tail) => ({ source: grad(['0xff7a18', '0xaf002d', '0x2a0845'], 0.02, D), filter: `[0:v]${pan(D)},eq=brightness='0.02*sin(2*PI*t*0.5)':eval=frame,vignette=PI/6,${tail}` }) },
};

export const STYLE_IDS = Object.keys(STYLE_DEFS);
export const durationText = (D) => String(f3(D));
