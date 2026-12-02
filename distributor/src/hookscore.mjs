// 5-Heuristic Hook Scoring System for Short-Form Video (Reels, TikTok, Shorts).
// Derived from instagram-agent-skill hookscore.py.
// Zero external dependencies; Node built-in pure module.

const WORD_RE = /[A-Za-z0-9$%'’-]+/g;
const NUMBER_RE = /\$\s?\d[\d,]*(?:\.\d+)?|\b\d[\d,]*(?:\.\d+)?\s?(?:%|k\b|x\b|hrs?\b|hours?\b|mins?\b|minutes?\b|days?\b|weeks?\b|months?\b|years?\b)?/gi;
const PROPER_RE = /(?<!^)\b[A-Z][a-z]{2,}\b/g;
const HASHTAG_RE = /(?:^|\s)#\w+/;
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

const SPOKEN_NUMBERS = new Set([
  'zero', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
  'ten', 'eleven', 'twelve', 'fifteen', 'twenty', 'thirty', 'forty', 'fifty',
  'sixty', 'seventy', 'eighty', 'ninety', 'hundred', 'thousand', 'million',
  'billion', 'dozen', 'half', 'twice', 'triple'
]);

const MONEY_WORDS = new Set([
  'dollars', 'dollar', 'bucks', 'grand', 'percent', 'cents',
  'millionaire', 'billionaire', 'revenue', 'profit', 'salary', 'rent'
]);

const STAKES = new Set([
  'stop', 'never', 'wrong', 'mistake', 'mistakes', 'lost', 'lose', 'losing',
  'cost', 'costs', 'broke', 'broken', 'failed', 'failure', 'fail', 'nobody',
  'no', 'not', "don't", 'dont', "doesn't", "didn't", "can't", "won't",
  'quit', 'quitting', 'fired', 'deleted', 'delete', 'killed', 'kills', 'kill',
  'replaced', 'replaces', 'cut', 'beat', 'free', 'paid', 'charged', 'hired',
  'saved', 'first', 'banned', 'illegal', 'worst', 'hate', 'hated', 'wasted',
  'waste', 'scam', 'lie', 'lied', 'lying', 'truth', 'secret', 'hidden',
  'stole', 'stolen', 'before', 'until', 'instead', 'but', 'except', 'unless',
  'problem', 'risk', 'danger', 'warning', 'regret', 'wish', 'should',
  "shouldn't", 'still', 'already', 'only', 'without', 'versus', 'vs', 'actually'
]);

const WEAK_OPENERS = [
  'so', 'ok', 'okay', 'hey', 'hi', 'hello', 'guys', 'yo', 'alright',
  'welcome', 'today', 'basically', 'honestly', 'look', 'listen', 'um',
  'just', 'let', 'lets', "let's", 'i wanted', 'i want', 'one of',
  'have you', 'did you', 'do you', 'are you', 'in this', 'in today',
  'the thing', 'a lot', 'there is', 'there are', 'this is', 'it is',
  'as a', 'when it', "if you've", 'you know'
];

const IMPERATIVES = new Set([
  'stop', 'steal', 'copy', 'delete', 'try', 'watch', 'read', 'save',
  'use', 'build', 'make', 'write', 'send', 'take', 'start', 'quit',
  'never', 'always', "don't", 'dont', 'do', 'put', 'run', 'check'
]);

const DEALBREAKERS = [
  {
    regex: /^\s*(?:stop scrolling|don'?t scroll)/i,
    msg: 'Opens with "stop scrolling". Asking for attention proves you have not earned it.'
  },
  {
    regex: /\b(?:in (?:this|today'?s) (?:video|reel)|i'?m going to show you|i'?ll show you how)\b/i,
    msg: 'Video preamble detected. Delete setup and open directly on the punchline/payoff.'
  },
  {
    regex: /^\s*(?:hey |hi |what'?s up |welcome )/i,
    msg: 'Greeting detected. Viewers in the feed scroll past greetings immediately.'
  },
  {
    regex: HASHTAG_RE,
    msg: 'Hashtag in the hook. Hashtags belong at the very bottom of the caption.'
  },
  {
    regex: EMOJI_RE,
    msg: 'Emoji in hook line. On-screen text at hook size has room for words or an emoji, not both.'
  }
];

function clamp(n, min = 0, max = 100) {
  return Math.max(min, Math.min(max, n));
}

function extractWords(text) {
  // Normalize commas in numbers ($18,000 -> $18000)
  const norm = String(text || '').replace(/(?<=\d),(?=\d)/g, '');
  return norm.match(WORD_RE) || [];
}

export function checkLength(text) {
  const w = extractWords(text);
  const n = w.length;
  const secs = (n / 2.75).toFixed(1); // ~165 words per minute
  const chars = text.trim().length;

  let score = 100;
  if (n >= 5 && n <= 12) {
    score = 100;
  } else if (n < 5) {
    score = clamp(100 - (5 - n) * 20);
  } else {
    score = clamp(100 - (n - 12) * 11);
  }

  if (chars > 60) {
    score -= 12;
  }

  return {
    score: clamp(score),
    words: n,
    chars,
    seconds: parseFloat(secs),
    detail: `${n} words, ${chars} chars, ~${secs}s spoken (optimal: 5-12 words)`
  };
}

export function checkSpecificity(text) {
  const nums = (text.match(NUMBER_RE) || []).map(s => s.trim()).filter(Boolean);
  const propers = new Set(text.match(PROPER_RE) || []);
  const low = extractWords(text).map(w => w.toLowerCase().replace(/['’]/g, ''));
  const spoken = low.filter(w => SPOKEN_NUMBERS.has(w) || MONEY_WORDS.has(w));

  const hits = nums.length + propers.size + spoken.length;
  const score = hits === 0 ? 15 : clamp(45 + hits * 30);
  const found = [...nums.slice(0, 2), ...[...propers].slice(0, 2), ...spoken.slice(0, 2)].join(', ');

  return {
    score: clamp(score),
    hits,
    markers: found,
    detail: hits > 0 ? `${hits} concrete marker(s): ${found}` : 'No number, no name, nothing checkable'
  };
}

export function checkStakes(text) {
  const w = extractWords(text).map(x => x.toLowerCase().replace(/['’]/g, ''));
  const hits = w.filter(x => STAKES.has(x));
  const markers = Array.from(new Set(hits));
  if (/\$\s?\d/.test(text)) markers.push('a price');

  const n = markers.length;
  const score = n === 0 ? 20 : n === 1 ? 70 : 100;
  const detail = n > 0 ? `${n} tension marker(s): ${markers.slice(0, 4).join(', ')}` : 'Nothing is at stake in this line';

  return {
    score: clamp(score),
    count: n,
    markers,
    detail
  };
}

export function checkFrontload(text) {
  const w = extractWords(text);
  if (!w.length) return { score: 0, detail: 'Empty hook' };

  const low = w.map(x => x.toLowerCase().replace(/['’]/g, ''));
  const opener = low.slice(0, 2).join(' ');
  let penalty = 0;
  let hitOpener = null;

  for (const weak of WEAK_OPENERS) {
    if (opener.startsWith(weak) || low[0] === weak) {
      penalty = 30;
      hitOpener = weak;
      break;
    }
  }

  let payload = null;
  for (let i = 0; i < low.length; i++) {
    const token = low[i];
    if (
      STAKES.has(token) ||
      SPOKEN_NUMBERS.has(token) ||
      MONEY_WORDS.has(token) ||
      NUMBER_RE.test(w[i]) ||
      (i > 0 && PROPER_RE.test(w[i]))
    ) {
      payload = i;
      break;
    }
  }

  let base = 30;
  let where = 'no payload word anywhere in line';
  if (payload !== null) {
    if (payload <= 2) { // 0, 1, 2 (first 3 words)
      base = 100;
      where = `payload at word ${payload + 1}`;
    } else if (payload <= 5) {
      base = 70;
      where = `payload at word ${payload + 1}, could move forward`;
    } else {
      base = 40;
      where = `payload at word ${payload + 1}, too late`;
    }
  }

  const detail = where + (hitOpener ? `; weak opener "${hitOpener}"` : '');
  return {
    score: clamp(base - penalty),
    payloadWordIndex: payload,
    hitOpener,
    detail
  };
}

export function checkAddress(text) {
  const low = text.toLowerCase();
  const w = extractWords(text).map(x => x.toLowerCase().replace(/['’]/g, ''));

  if (/\b(you|your|you're|youre|yourself)\b/.test(low)) {
    return { score: 100, detail: 'Speaks directly to the viewer (second person)' };
  }
  if (w.length && IMPERATIVES.has(w[0])) {
    return { score: 90, detail: `Imperative action opener ("${w[0]}")` };
  }
  if (/\b(i|my|me|we|our)\b/.test(low)) {
    return { score: 70, detail: 'First person, no viewer named' };
  }
  return { score: 35, detail: 'Third person, abstract statement' };
}

/**
 * Runs the full 5-heuristic panel and dealbreaker audit on any hook line.
 * @param {string} text - First line or hook of the video/clip.
 * @returns {object} { score, verdict, breakdown, flags, details }
 */
export function scoreHook(text) {
  const line = String(text || '').trim().split('\n')[0].trim();
  if (!line) {
    return {
      score: 0,
      verdict: 'WEAK',
      breakdown: { length: 0, specificity: 0, stakes: 0, frontload: 0, address: 0 },
      flags: ['Empty hook text'],
      details: {}
    };
  }

  const lengthRes = checkLength(line);
  const specRes = checkSpecificity(line);
  const stakesRes = checkStakes(line);
  const frontloadRes = checkFrontload(line);
  const addressRes = checkAddress(line);

  const scores = [
    lengthRes.score,
    specRes.score,
    stakesRes.score,
    frontloadRes.score,
    addressRes.score
  ];

  const flags = DEALBREAKERS.filter(d => d.regex.test(line)).map(d => d.msg);

  // Mean * 0.6 + min * 0.4 - flags * 15 (identical to hookscore.py)
  const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
  const min = Math.min(...scores);
  const penalty = flags.length * 15;
  const overall = clamp(Math.round(mean * 0.6 + min * 0.4 - penalty));

  const verdict = overall >= 70 && min >= 50 && flags.length === 0
    ? 'STRONG'
    : overall >= 50
    ? 'OK'
    : 'WEAK';

  return {
    score: overall,
    verdict,
    breakdown: {
      length: lengthRes.score,
      specificity: specRes.score,
      stakes: stakesRes.score,
      frontload: frontloadRes.score,
      address: addressRes.score
    },
    flags,
    details: {
      length: lengthRes.detail,
      specificity: specRes.detail,
      stakes: stakesRes.detail,
      frontload: frontloadRes.detail,
      address: addressRes.detail
    }
  };
}
