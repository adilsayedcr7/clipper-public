// What kind of moment a chat burst was, and a title for it, with no AI and no network. The chat itself says what happened:
// people spam certain emotes and words when something is funny, a win, a fail, scary or sweet. A few languages are covered.
// Used only as a fallback when the AI cannot write the titles (src/copy.mjs).

// word: tests each word of a message (lower case, letters and digits only). mark: tests the raw text, for emoji that words cannot hold.
const MOODS = {
  funny: { word: /^(?:l+o+l+|lm+a+o+|lmfao|rofl|lul+|kekw+|omegalul|pepelaugh|(?:ha){2,}h?|(?:ja){2,}j?|k{3,}|xd+|mdr|ptdr|icant|dead)$/u, mark: /[😂🤣💀草]/u },
  hype: { word: /^(?:pog\w*|lets?go+|lesgo+|insane|sheesh+|hype+|clutch|goated|clipit|golazo|vamos|gg+|w+|increible|incroyable|krass|geil|crazy)$/u, mark: null },
  fail: { word: /^(?:f+|rip|oof+|unlucky|throw(?:ing)?|sadge|no{3,}|pain|copium|bruh)$/u, mark: null },
  scary: { word: /^(?:omg+|wtf+|monka\w*|scary|jumpscare|yikes|nope|wha{2,}t)$/u, mark: null },
  wholesome: { word: /^(?:aww+|cute|wholesome|lovely|love|sweet|hugs?|ily)$/u, mark: /[❤🥰]|<3/u },
};

export const TITLES = {
  funny: ["{name} can't stop laughing", 'This had the whole chat crying', "{name}'s chat lost it"],
  hype: ['Chat went insane', '{name} just did THAT', 'The play of the stream'],
  fail: ['That did not go to plan', '{name} takes the L', 'Not the ending {name} wanted'],
  scary: ['{name} was not ready for this', 'Chat could not believe it', 'That scared everyone'],
  wholesome: ["The nicest moment on {name}'s stream", 'Chat shows some love', 'A wholesome moment with {name}'],
  other: ["A moment from {name}'s stream", '{name} and chat', 'This moment from {name}'],
};

export const MOOD_TAGS = { funny: ['#funny', '#lol'], hype: ['#hype', '#clutch'], fail: ['#fail', '#rip'], scary: ['#scary', '#jumpscare'], wholesome: ['#wholesome'], other: [] };

// lines: the chat messages around the spike (strings). Returns { mood, count } for the mood most messages carry, or null.
// A mood needs at least 3 messages and 15 percent of the chat. Ties go to the order above.
export function detectMood(lines) {
  const texts = (lines || []).filter((t) => typeof t === 'string' && t.trim());
  const counts = Object.fromEntries(Object.keys(MOODS).map((k) => [k, 0]));
  for (const text of texts) {
    const words = text.toLowerCase().split(/[^\p{L}\p{N}']+/u).filter(Boolean);
    for (const [mood, { word, mark }] of Object.entries(MOODS)) if (words.some((w) => word.test(w)) || mark?.test(text)) counts[mood]++;
  }
  let best = null;
  for (const [mood, count] of Object.entries(counts)) if (count > (best?.count ?? 0)) best = { mood, count };
  return best && best.count >= 3 && best.count >= texts.length * 0.15 ? best : null;
}

// Is this one chat message a hype message (pog, let's go, clutch...)? Used by the spike detector to rank hype bursts higher.
export function isHype(text) {
  const words = String(text || '').toLowerCase().split(/[^\p{L}\p{N}']+/u).filter(Boolean);
  return words.some((w) => MOODS.hype.word.test(w));
}

// A title for the mood (or the plain one when there is none). The same input always gives the same title: the pick is by the name and the first chat line.
export function moodTitle(mood, name, seed = '') {
  const list = TITLES[mood] || TITLES.other;
  const pick = [...(name + seed)].reduce((a, c) => a + c.charCodeAt(0), 0) % list.length;
  return list[pick].replaceAll('{name}', name);
}
