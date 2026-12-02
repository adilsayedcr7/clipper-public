// The styles the Generate tab offers, and the sentence its speaker buttons say. Pure: no imports, so the screen and the server tests share one list.
// A test keeps this in step with STYLES and VOICES in src/generate.mjs.
export const GEN_STYLES = [
  ['auto', 'Let AI decide'],
  ['neon_cyber', 'Kinetic Neon'], ['kinetic_type', 'Minimalist Pill'], ['retro_terminal', 'Retro Terminal'], ['documentary', 'Cinematic Dark'],
  ['whiteboard', 'Whiteboard'], ['chalkboard', 'Chalkboard'], ['blueprint', 'Blueprint'], ['pop_art', 'Pop Art'], ['risograph', 'Risograph'],
  ['swiss_motion', 'Swiss Graphic'], ['art_deco', 'Art Deco'], ['newsreel', '1920s Newsreel'], ['neon_tubes', 'Neon Tubes'], ['oscilloscope', 'Oscilloscope'],
  ['thermal', 'Thermal Camera'], ['hologram', 'Hologram HUD'], ['keynote_dark', 'Dark Keynote'], ['sunset', 'Sunset Glow'],
];
export const GEN_SAMPLE_TEXT = 'Did you know your brain tricks you every day? Here is how this voice sounds in your short.'; // what the speaker buttons say
export const GEN_HINTS = {
  auto: 'The AI picks the look that fits your topic.',
  neon_cyber: 'A purple and blue moving gradient with a glowing headline and yellow highlighted words.',
  kinetic_type: 'A calm blue gradient with a white headline and words in a rounded pill.',
  retro_terminal: 'Green scanlines and noise, a typewriter headline, amber highlighted words.',
  documentary: 'A dark grain with a vignette and black bars, plain white words.',
  whiteboard: 'Ruled white board in an aluminium frame, marker-blue headline, red marker highlights.',
  chalkboard: 'Dark green slate with a wooden frame, chalk lettering, yellow chalk highlights.',
  blueprint: 'White lines on drawing-office blue with a fine grid.',
  pop_art: 'Yellow with red halftone dots, an Impact headline with a heavy outline.',
  risograph: 'Cream paper with pink and teal ink blocks and print grain.',
  swiss_motion: 'Off-white, one red disc, a black rule and a clean grotesque headline.',
  art_deco: 'Black with a double gold frame, fine gold lines and a gold serif headline.',
  newsreel: 'Sepia grain, flicker and film scratches with a serif title card.',
  neon_tubes: 'Glowing pink and cyan neon frames on black, with a flickering glow.',
  oscilloscope: 'A green phosphor grid with the voice drawn as a live waveform.',
  thermal: 'A drifting heat-map gradient from deep purple through red to yellow.',
  hologram: 'Cyan grid and scanlines on dark blue with corner brackets.',
  keynote_dark: 'Near-black with a soft light drift, a bold white headline and pill captions.',
  sunset: 'Orange through crimson to deep violet, slowly drifting.',
};
