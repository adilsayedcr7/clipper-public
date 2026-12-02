// What a chat spike was about, judged from its own messages. A raid, a sub train or a ban makes chat busy without anything
// happening in the game, so such a clip is marked for review. It is a hint only: the clip is never dropped or hidden.
const KINDS = [
  ['raid', /\braid(?:ers?|ed|ing)?\b/i],
  ['subtrain', /sub ?train|hype ?train|gift(?:ed|ing|sub)|\bresub|sub ?hype|just subscribed/i],
  ['ban', /\bban(?:ned|s)?\b|ban ?hammer|timed? ?out|\bunban/i],
];

// messages: the chat lines (strings) around the spike. Returns 'raid', 'subtrain', 'ban' or null.
// shortcut: keyword match only, so a raid-boss game ("raid" in every line) is flagged too; fine for a review hint.
export function flagSpike(messages) {
  const texts = (messages || []).filter((t) => typeof t === 'string');
  let best = null;
  let top = 0;
  for (const [kind, re] of KINDS) {
    const n = texts.filter((t) => re.test(t)).length;
    if (n > top) { best = kind; top = n; }
  }
  return top >= 4 && top >= texts.length * 0.15 ? best : null;
}
