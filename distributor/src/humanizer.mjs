// Advanced Humanizer & AI Watermark Stripper for Clipper & Clipper Distro.
// Derived from instagram-agent-skill humanize.py & slop.json.
// Zero external dependencies; Node built-in pure module.

const URL_RE = /https?:\/\/\S+|www\.\S+|\S+@\S+\.\S+/g;

// Invisible Unicode characters used for watermarking, tracking or machine generation
const INVISIBLE_DELETE = [
  /\u200B/g, // Zero-width space
  /\u200C/g, // Zero-width non-joiner
  /\u200D/g, // Zero-width joiner
  /\u2060/g, // Word joiner
  /\uFEFF/g, // Zero-width no-break space / BOM
  /\u00AD/g, // Soft hyphen
  /\u180E/g, // Mongolian vowel separator
  /\u061C/g, // Arabic letter mark
  /\u200E/g, // Left-to-right mark
  /\u200F/g, // Right-to-left mark
  /\u2063/g, // Invisible separator
  /[\u{E0000}-\u{E007F}]/gu // Tag characters (invisible ASCII smuggling)
];

const INVISIBLE_TO_SPACE = [
  /\u00A0/g, // No-break space
  /\u202F/g, // Narrow no-break space
  /\u2009/g, // Thin space
  /\u2007/g, // Figure space
  /\u2003/g, // Em space
  /\u2002/g  // En space
];

// Typographic normalizers
const TYPOGRAPHIC_SWAPS = [
  [/\s*—\s*/g, ', '],       // Em dash
  [/\s*–\s*/g, '-'],        // En dash
  [/[‘’′]/g, "'"],          // Smart single quotes & prime
  [/[“”]/g, '"'],           // Smart double quotes
  [/…/g, '...'],            // Ellipsis
  [/[•·]/g, '-'],           // Bullets
  [/→/g, '->']              // Rightward arrow
];

// Lexical slop dictionary (phrases first, then single words)
const PHRASE_SWAPS = [
  [/\bin today'?s fast[- ]paced world,?\s*/gi, ''],
  [/\bin today'?s digital age,?\s*/gi, 'today '],
  [/\bbuckle up[,!.]?\s*/gi, ''],
  [/\bfollow (?:me |us )?for more[^.!\n]*[.!]?/gi, ''],
  [/\ba testament to\b/gi, 'proof of'],
  [/\btestament to\b/gi, 'proof of'],
  [/\bdelve(?:s)? into\b/gi, 'look at'],
  [/\bdive deep into\b/gi, 'get into'],
  [/\bdeep dive\b/gi, 'breakdown'],
  [/\bembark on\b/gi, 'start'],
  [/\bgame[- ]chang(?:er|ing)\b/gi, 'huge'],
  [/\bseamlessly integrate(?:s)?\b/gi, 'connects'],
  [/\bunlock(?:ing)? (?:the )?potential\b/gi, 'getting better'],
  [/\bdouble down\b/gi, 'focus'],
  [/\btake it to the next level\b/gi, 'improve it'],
  [/\bat the end of the day\b/gi, 'ultimately'],
  [/\bit'?s not just (?:about )?([^,]+), it'?s (?:about )?([^.]+)/gi, '$1 and $2']
];

const WORD_SWAPS = [
  [/\bleverage\b/gi, 'use'],
  [/\bleveraging\b/gi, 'using'],
  [/\butilize\b/gi, 'use'],
  [/\butilizing\b/gi, 'using'],
  [/\bdelve\b/gi, 'look'],
  [/\bdelved\b/gi, 'looked'],
  [/\bharness\b/gi, 'use'],
  [/\bharnessing\b/gi, 'using'],
  [/\bfoster\b/gi, 'build'],
  [/\bfostering\b/gi, 'building'],
  [/\bfacilitate\b/gi, 'help'],
  [/\bshowcase\b/gi, 'show'],
  [/\bshowcasing\b/gi, 'showing'],
  [/\bunlock\b/gi, 'get'],
  [/\bunlocks\b/gi, 'gets'],
  [/\bunlocking\b/gi, 'getting'],
  [/\bunlocked\b/gi, 'got'],
  [/\belevate\b/gi, 'improve'],
  [/\belevating\b/gi, 'improving'],
  [/\bstreamline\b/gi, 'simplify'],
  [/\bstreamlining\b/gi, 'simplifying'],
  [/\bspearhead\b/gi, 'lead'],
  [/\bspearheading\b/gi, 'leading'],
  [/\bunderscore\b/gi, 'show'],
  [/\bunderscores\b/gi, 'shows'],
  [/\bcultivate\b/gi, 'build'],
  [/\bcultivating\b/gi, 'building'],
  [/\bamplify\b/gi, 'boost'],
  [/\bamplifying\b/gi, 'boosting'],
  [/\bcurate\b/gi, 'pick'],
  [/\bcurated\b/gi, 'picked'],
  [/\bempower\b/gi, 'let'],
  [/\bempowering\b/gi, 'letting'],
  [/\brevolutionize\b/gi, 'change'],
  [/\btransformative\b/gi, 'major'],
  [/\bpivotal\b/gi, 'key']
];

// Instagram filler hashtags that algorithms flag or ignore
export const FILLER_HASHTAGS = new Set([
  '#viral', '#fyp', '#explore', '#explorepage', '#foryou', '#foryoupage',
  '#trending', '#instagood', '#love', '#follow', '#like4like', '#reels',
  '#reelsinstagram', '#viralreels', '#instadaily'
]);

/**
 * Protects URLs from being altered by token replacements.
 */
function protectUrls(text) {
  const urls = [];
  const masked = text.replace(URL_RE, match => {
    urls.push(match);
    return `\x00URL_${urls.length - 1}\x00`;
  });
  return { masked, urls };
}

function restoreUrls(text, urls) {
  let restored = text;
  urls.forEach((url, i) => {
    restored = restored.replace(`\x00URL_${i}\x00`, url);
  });
  return restored;
}

/**
 * Strips invisible AI watermarks, normalizes typography, and cleans AI slop words.
 * @param {string} text - Raw input string (caption, title, transcript).
 * @returns {string} Clean, natural humanized text.
 */
export function humanizeText(text) {
  if (!text) return '';
  let str = String(text);

  // 1. Pass: Invisible character & watermark removal
  for (const re of INVISIBLE_DELETE) {
    str = str.replace(re, '');
  }
  for (const re of INVISIBLE_TO_SPACE) {
    str = str.replace(re, ' ');
  }

  // 2. Pass: Typographic normalization
  for (const [re, replacement] of TYPOGRAPHIC_SWAPS) {
    str = str.replace(re, replacement);
  }

  // 3. Pass: Lexical Slop replacement with URL protection
  const { masked, urls } = protectUrls(str);
  let cleanMasked = masked;

  for (const [re, replacement] of PHRASE_SWAPS) {
    cleanMasked = cleanMasked.replace(re, replacement);
  }
  for (const [re, replacement] of WORD_SWAPS) {
    cleanMasked = cleanMasked.replace(re, replacement);
  }

  str = restoreUrls(cleanMasked, urls);

  // Whitespace & capitalization polish
  return str
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ +([,.!?])/g, '$1')
    .replace(/(^|[.!?]\s+|\n)([a-z])/g, (m, a, b) => a + b.toUpperCase())
    .split('\n')
    .map(line => line.trim())
    .join('\n')
    .trim();
}

/**
 * Evaluates the human-vs-AI score of a text draft (0 to 100).
 * Checks for invisible characters, em dashes, stock vocabulary, and hashtag walls.
 * @param {string} text - The caption or draft text to test.
 * @returns {object} { humanScore: 0-100, isClean: boolean, tells: string[], suggestions: string[] }
 */
export function detectSlop(text) {
  const str = String(text || '');
  if (!str.trim()) {
    return { humanScore: 100, isClean: true, tells: [], suggestions: [] };
  }

  const tells = [];
  const suggestions = [];
  let penalty = 0;

  // Check invisible marks
  let invisibleHits = 0;
  for (const re of INVISIBLE_DELETE) {
    const m = str.match(re);
    if (m) invisibleHits += m.length;
  }
  if (invisibleHits > 0) {
    tells.push(`${invisibleHits} invisible zero-width or tracking watermark character(s)`);
    suggestions.push('Strip zero-width characters to avoid mechanical AI filtering.');
    penalty += Math.min(40, invisibleHits * 15);
  }

  // Check typographic tells (em-dash, ellipsis)
  const emDashCount = (str.match(/—/g) || []).length;
  if (emDashCount > 0) {
    tells.push(`${emDashCount} em-dash (—) tell(s)`);
    suggestions.push('Replace em-dashes with simple commas or hyphens.');
    penalty += emDashCount * 12;
  }

  // Check lexical slop
  const slopWordsFound = [];
  for (const [re] of [...PHRASE_SWAPS, ...WORD_SWAPS]) {
    const matches = str.match(re);
    if (matches) {
      matches.forEach(m => slopWordsFound.push(m.trim()));
    }
  }
  if (slopWordsFound.length > 0) {
    const uniqueSlop = [...new Set(slopWordsFound)];
    tells.push(`AI stock vocabulary: "${uniqueSlop.slice(0, 4).join('", "')}"`);
    suggestions.push('Use concrete plain verbs (e.g. "use" instead of "leverage", "look" instead of "delve").');
    penalty += uniqueSlop.length * 15;
  }

  // Check Instagram Hashtag compliance (Meta Dec 2025 rule: <= 5 targeted hashtags)
  const hashtags = (str.match(/#[A-Za-z0-9_]+/g) || []);
  if (hashtags.length > 5) {
    tells.push(`Too many hashtags (${hashtags.length} found, Meta cap is 5)`);
    suggestions.push("Limit to 3-5 high-relevance hashtags. Meta's official @Creators guidance limits discovery past 5.");
    penalty += (hashtags.length - 5) * 5;
  }

  const fillerHits = hashtags.filter(h => FILLER_HASHTAGS.has(h.toLowerCase()));
  if (fillerHits.length > 0) {
    tells.push(`Generic filler hashtag(s): ${fillerHits.join(', ')}`);
    suggestions.push('Remove generic tags like #viral or #fyp; replace with creator or game-specific tags.');
    penalty += fillerHits.length * 8;
  }

  const humanScore = Math.max(0, Math.min(100, Math.round(100 - penalty)));
  const isClean = humanScore >= 80 && tells.length === 0;

  return {
    humanScore,
    isClean,
    tells,
    suggestions,
    hashtagCount: hashtags.length
  };
}

/**
 * 125-Character Instagram Feed Fold Simulator.
 * Shows exactly what viewers see before tapping "... more".
 */
export function getCaptionFold(caption) {
  const text = String(caption || '').trim();
  const FOLD_LIMIT = 125;

  if (text.length <= FOLD_LIMIT) {
    return {
      visible: text,
      hidden: '',
      isTruncated: false,
      visibleLength: text.length
    };
  }

  return {
    visible: text.slice(0, FOLD_LIMIT),
    hidden: text.slice(FOLD_LIMIT),
    isTruncated: true,
    visibleLength: FOLD_LIMIT
  };
}

/**
 * Generates high-velocity pinned comment conversation starters
 * to ignite Instagram's 30-minute ranking algorithm.
 */
export function generatePinnedCommentStarters({ creator = '', topic = '', game = '' } = {}) {
  const subject = creator || game || topic || 'this clip';
  return [
    {
      type: 'The Debate / Disagreement',
      comment: `Did ${subject} play this completely wrong or was there literally no other choice?`,
      intent: 'Drives comment argument velocity'
    },
    {
      type: 'The Receipt / Real Question',
      comment: `Be honest: what would you have done here if this happened to you?`,
      intent: 'Encourages personal story sharing'
    },
    {
      type: 'The One-Liner / Speculation',
      comment: `Drop a 1 if this is a massive W, 2 if bro threw the whole bag.`,
      intent: 'Lowest-friction 1-tap comment response'
    }
  ];
}
