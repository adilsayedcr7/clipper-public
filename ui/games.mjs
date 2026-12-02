// Game and niche awareness: which game a clip is from, what moments to look for, which hook words and hashtags fit.
// Pure: no imports, so the server (copy prompts) and the browser (hook suggestions) share one table.
// The hashtags are fixed, commonly used tags for each game: nothing here looks up what is trending today.

export const GAMES = [
  { id: 'gta', name: 'GTA', match: /\bgta\b|grand theft auto/i,
    moments: ['a stunt or jump', 'a police chase', 'a death or fail', 'a glitch', 'a jump scare'],
    hooks: ['1000 IQ ESCAPE', 'HE GOT ME', 'PHYSICS MOMENT', 'THE CHASE', 'NO WAY'],
    tags: ['#gta', '#gta5', '#gtaonline', '#gtavi', '#gtaclips', '#gaming'] },
  { id: 'cs2', name: 'Counter-Strike', match: /counter[- ]?strike|\bcs ?2\b|\bcs:? ?go\b|\bcsgo\b/i,
    moments: ['a 1vX clutch', 'an ace', 'an eco-round win', 'a flick shot', 'a defuse'],
    hooks: ['1 VS 3', 'THE FLICK', 'INSANE DEFUSE', 'CLUTCH', 'ACE'],
    tags: ['#cs2', '#counterstrike', '#csgo', '#cs2clips', '#clutch', '#ace'] },
  { id: 'valorant', name: 'Valorant', match: /valorant/i,
    moments: ['a 1vX clutch', 'an ace', 'an eco-round win', 'a flick shot', 'a defuse'],
    hooks: ['1 VS 3', 'THE SHOT', 'CLUTCH', 'ACE', 'THE FLICK'],
    tags: ['#valorant', '#valorantclips', '#valorantfunny', '#clutch', '#ace', '#fps'] },
  { id: 'fortnite', name: 'Fortnite and battle royale', match: /fortnite|battle royale|apex legends|warzone|pubg/i,
    moments: ['a snipe', 'a victory', 'a build battle', 'a last-circle win'],
    hooks: ['NO SCOPE', 'LAST GUY', 'CLUTCH WIN', 'BUILD BATTLE', 'THE SNIPE'],
    tags: ['#fortnite', '#fortniteclips', '#battleroyale', '#victoryroyale', '#snipe', '#gaming'] },
  { id: 'minecraft', name: 'Minecraft', match: /minecraft/i,
    moments: ['a clever trap', 'a close call', 'a big build', 'a speedrun split'],
    hooks: ['THE TRAP', 'TOO CLOSE', 'NO WAY', 'WAIT FOR IT'],
    tags: ['#minecraft', '#minecraftclips', '#minecraftmemes', '#minecraftbuilds', '#gaming'] },
  { id: 'eldenring', name: 'Elden Ring', match: /elden ring|dark souls|sekiro|bloodborne|souls-?like/i,
    moments: ['a boss kill', 'a no-hit run', 'a rage moment', 'a hidden secret'],
    hooks: ['FIRST TRY', 'BOSS DOWN', 'NO HIT', 'THE ROLL'],
    tags: ['#eldenring', '#fromsoftware', '#soulslike', '#bossfight', '#gaming'] },
  { id: 'podcast', name: 'Podcast and IRL', match: /podcast|just chatting|\birl\b|interview|talk show|debate/i,
    moments: ['a debate', 'a shocking statement', 'a revelation', 'a heated disagreement'],
    hooks: ['HE SAID WHAT?!', 'THE HARSH TRUTH', 'WAIT WHAT', 'LISTEN TO THIS'],
    tags: ['#podcast', '#podcastclips', '#justchatting', '#interview', '#viral'] },
];

export const GENERIC_HOOKS = ['WAIT FOR IT', 'THIS WAS NOT PLANNED', 'NO WAY THIS HAPPENED', 'POV: YOU GOT 5 STARS', 'WATCH TILL THE END'];

// The first game whose pattern appears in any of the texts (a stream title, a topic, a transcript...), or null.
export function detectGame(...texts) {
  const t = texts.filter((x) => typeof x === 'string' && x).join(' ');
  return t ? GAMES.find((g) => g.match.test(t)) || null : null;
}

// Hook banner suggestions for the Studio: the game's own words first, then generic ones, 2 to 3 words each, no repeats.
export const hookSuggestions = (game, max = 6) => [...new Set([...(game?.hooks || []), ...GENERIC_HOOKS])].slice(0, max);

// A paragraph for the copy prompt that tells the AI what matters in this game.
export const gameNote = (game) => (game
  ? `This is ${game.name} footage. Moments that matter here: ${game.moments.join(', ')}. When the clip shows one, name it plainly. Hook words that fit this scene: ${game.hooks.join(', ')}.`
  : '');

// Hashtags with the game's own tags added (at most `max` in all). The AI's tags keep their order; new ones are added after the first few.
export function mergeTags(hashtags, game, max = 12) {
  const have = String(hashtags || '').split(/\s+/).filter(Boolean);
  if (!game) return have.join(' ');
  const seen = new Set(have.map((t) => t.toLowerCase()));
  const extra = game.tags.filter((t) => !seen.has(t.toLowerCase())).slice(0, 4);
  const room = Math.max(0, max - extra.length);
  return [...have.slice(0, room), ...extra].slice(0, max).join(' ');
}
