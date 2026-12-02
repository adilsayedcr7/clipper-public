// 26 Hook Formulas for Reels & Short-Form Video, derived from instagram-agent-skill.
// Pure Node built-in module: no external dependencies.

export const HOOK_RULES = [
  'Write the spoken line and the on-screen line separately. On screen is shorter, six words or fewer, no unnecessary punctuation.',
  'No setup. The video starts at the sentence you would normally reach at second six.',
  "Say the number. 'A lot' is not a number and neither is 'so much time'.",
  'The first frame is a hook too. A static talking head at 0:00 with no motion and no text is three hooks wasted.',
  'If the hook would work for anyone else in your niche, it is not your hook. Put the specific thing only you can say in it.',
  'A hook promises something. Deliver it before the halfway mark or retention drops.'
];

export const HOOK_FORMULAS = [
  {
    id: 1,
    name: 'Cost Confession',
    template: '{Specific amount} is what {one mistake} cost me.',
    example: '$18,000 is what one missing clause cost me.',
    on_screen: '$18,000 MISTAKE',
    best_for: 'Trust, fast. Viewers finish videos where the creator shows their own mistake.',
    trap: "A fake cost. 'It cost me my peace of mind' is not a checkable figure.",
    match: /\\$\s?\d[\d,]*\s+(?:is|was) what\b|\bcost (?:me|us|him|her|them)\b|\blost\b[^.!?]{0,20}\$\s?\d/i
  },
  {
    id: 2,
    name: 'Negative Command',
    template: 'Stop {common action}. Do {alternative} instead.',
    example: 'Stop posting three times a day. Post twice and reply to every comment for an hour.',
    on_screen: 'STOP POSTING DAILY',
    best_for: 'Saves and debates. An imperative gets attention that a statement does not.',
    trap: 'Telling people to stop doing something nobody does. The habit must be recognizable.',
    match: /^\s*(?:stop|quit|never|don'?t|dont|please)\b[^.!?]{0,30}\b(?:do|be|make|buy|use|start|say|post|send|take|charge)?\b|\b(?:do not|don'?t|dont|never) (?:do|be|make|buy|use|start|say|post|take)\b|\bquit your\b/i
  },
  {
    id: 3,
    name: 'Nobody Tells You',
    template: 'Nobody tells you that {uncomfortable truth about the thing they want}.',
    example: 'Nobody tells you that your first 30 reels are supposed to flop.',
    on_screen: 'YOUR FIRST 30 WILL FLOP',
    best_for: 'New audiences. Positions you as the insider who says the quiet part out loud.',
    trap: 'Picking a cliché everybody already says. If comments agree instantly, it was not a secret.',
    match: /\b(?:nobody|no one|nobody ever)\s+(?:ever\s+)?(?:tells|told|talks|talked|says|said|mentions|teaches)\b|\bwhat (?:nobody|no one) (?:tells|says)\b/i
  },
  {
    id: 4,
    name: 'The Replacement',
    template: '{This thing} replaced {expensive thing} for {price}.',
    example: 'This $12 tool replaced the editor I was paying $2,000 a month.',
    on_screen: '$2,000 -> $12',
    best_for: 'Demos and tool reviews. The price contrast does the heavy lifting.',
    trap: 'Overstating the replacement. If it replaced 60% of the job, state 60%.',
    match: /\breplaced?\b[^.!?]*\$\s?\d|\$\s?\d[^.!?]*\breplaced?\b|\binstead of (?:paying|hiring)\b/i
  },
  {
    id: 5,
    name: 'Time Collapse',
    template: 'This used to take me {long time}. It now takes {short time}.',
    example: 'Proposals used to take me five hours. They take twenty minutes now.',
    on_screen: '5 HOURS -> 20 MIN',
    best_for: 'Process & workflow clips where the payoff is speed. Instant clarity on screen.',
    trap: 'A ratio nobody believes. 40 hours to 4 seconds gets flagged as exaggerated.',
    match: /\bused to take\b|\bnow (?:it )?(?:only )?takes?\b|\btakes? (?:me )?\d+\s*(?:sec|second|min|minute|hour|hr)/i
  },
  {
    id: 6,
    name: 'The Receipt',
    template: 'I {did thing} for {N days}. Here are the actual numbers.',
    example: 'I posted one reel a day for 60 days. Here is what it did to my DMs.',
    on_screen: '60 DAYS. REAL NUMBERS.',
    best_for: 'Empirical experiments. Pairs with real dashboard or screen evidence.',
    trap: 'No proof on screen. A numbers clip without on-screen data reads as a claim.',
    match: /\bi\s+\w+(?:ed)?\s+[^.!?]{0,30}\bfor\s+\d+\s+(?:days?|weeks?|months?|years?)\b|\bhere (?:are|is) (?:the|my)\b[^.!?]*\bnumbers\b|\bwe(?:'ll| will)? do \$\s?\d/i
  },
  {
    id: 7,
    name: 'Wrong Way, Right Way',
    template: 'You are doing {thing} wrong, and it is not your fault. {The fix}.',
    example: 'You are writing captions wrong, and it is not your fault. Instagram hides everything after line one.',
    on_screen: 'YOUR CAPTIONS ARE CUT',
    best_for: "Educational clips. The 'not your fault' absolution prevents defensive drop-off.",
    trap: "Skipping the absolution. Just saying 'You're doing it wrong' sounds antagonistic.",
    match: /\b(?:big(?:gest)?|common|the) mistake\b|\bmistake (?:that|people|i)\b|\byou'?(?:re| are) doing\b[^.!?]*\bwrong\b|\bdoing (?:it|this) wrong\b/i
  },
  {
    id: 8,
    name: 'Insider Leak',
    template: 'I spent {N years} {inside the thing}. Here is what we never said out loud.',
    example: 'I spent six years selling agency retainers. Here is what we never put in the proposal.',
    on_screen: '6 YEARS INSIDE',
    best_for: 'Authority without a credential resume. Works only if the tenure is real.',
    trap: 'Promising an inside secret but delivering public knowledge.',
    match: /\bi (?:spent|worked|ran|was|have been)\b[^.!?]*\b\d+\s*\+?\s*years?\b|\bwe never (?:told|said|showed)\b|\bnobody (?:puts|tells you about)\b|\bi (?:sell|sold|run)\b[^.!?]*\$\s?\d/i
  },
  {
    id: 9,
    name: 'The Steal',
    template: 'Steal this {artifact}. It took me {time} to get right.',
    example: 'Steal this four-line follow-up. It took me two years and a lot of dead leads.',
    on_screen: 'STEAL THIS',
    best_for: 'Saves and shares, the primary signals that trigger viral distribution algorithms.',
    trap: 'Artifact not visible on screen. If they cannot screenshot it, there is nothing to save.',
    match: /^\s*steal\b|\bsteal (?:this|these|my)\b|^\s*(?:here'?s|this is) (?:the|my) (?:exact|literal)\b/i
  },
  {
    id: 10,
    name: 'If This, Then Watch',
    template: 'If you {specific situation}, this {short time} fixes it.',
    example: 'If your reels get views and no followers, the next 40 seconds fix it.',
    on_screen: 'VIEWS BUT NO FOLLOWERS?',
    best_for: 'Audience qualification. Filters viewers down to the high-intent segment.',
    trap: "A condition so broad it qualifies no one ('If you want to succeed').",
    match: /^\s*if (?:you|i|we|your|my|they)\b/i
  },
  {
    id: 11,
    name: 'Numbered With A Favourite',
    template: '{N} {things} that {outcome}. Number {k} is the one nobody uses.',
    example: 'Five caption edits that double saves. Number four is the one nobody does.',
    on_screen: '5 EDITS. #4 IS THE ONE.',
    best_for: 'Mid-video retention: teasing a favourite keeps viewers past point three.',
    trap: 'Lists with N > 7. Dilutes attention and lowers completion rate.',
    match: /^\s*(?:here are\s+)?\d+\s+\w+|\bnumber \d+\b|\b(?:three|four|five|seven|ten)\s+\w+\s+(?:every|that|you)\b/i
  },
  {
    id: 12,
    name: 'The Objection',
    template: '"{Objection they actually say}." Fine. Here is the version that works anyway.',
    example: '"I don\'t want to be on camera." Fine. Here is the faceless version that still sells.',
    on_screen: '"I HATE BEING ON CAMERA"',
    best_for: 'Converting skeptics who previously hesitated.',
    trap: 'Inventing a synthetic objection rather than using verbatim words from real comments.',
    match: /^\s*["“'][^"”']{5,120}["”'][,.]?\s*(?:fine|ok|okay|sure|right|here)/i
  },
  {
    id: 13,
    name: 'Before And After',
    template: '{Show the old thing}. {Show the new thing}. {One sentence on the lever}.',
    example: 'This was my profile in March. This is it now. I changed the name field, nothing else.',
    on_screen: 'MARCH / NOW',
    best_for: 'Visual transformations. The quick juxtaposition is the hook.',
    trap: 'Listing multiple complex changes. Focus on one clear lever.',
    match: /\b(?:this|that) was\b[^.!?]*[.!?]\s*(?:this|that) is\b|\bbefore\b[^.!?]*\bafter\b|\bi (?:look|looked) back at\b/i
  },
  {
    id: 14,
    name: 'The Callout',
    template: '{Specific group}, this is the one you have been ignoring.',
    example: 'Photographers charging under $2,000: this is the pricing page you have been avoiding.',
    on_screen: 'PHOTOGRAPHERS UNDER $2K',
    best_for: 'Direct segmentation. Elevates send rate as viewers tag specific friends.',
    trap: "Targeting an overly broad group ('Entrepreneurs' or 'Gamers').",
    match: /^\s*(?:every|all|any)\s+\w+|^\s*[a-z][\w ]{2,28}(?:ers|ists|ors|ants)\b\s*[,:]|^\s*for (?:viewers|people|anyone|those|everyone)\b|^\s*(?:attention|listen up)\b/i
  },
  {
    id: 15,
    name: 'The Flop Record',
    template: 'My first {N} {attempts} did nothing. Here is what changed on {N+1}.',
    example: 'My first 47 reels averaged 300 views. Number 48 did 400,000. One thing was different.',
    on_screen: '47 FLOPS, THEN THIS',
    best_for: 'Relatability for beginners. High comment empathy and discussion.',
    trap: "Attributing the shift to random luck ('I just got lucky').",
    match: /\bmy first\s+\d+\b|\bfirst\s+\d+\s+(?:reels?|videos?|posts?|clients?|months?)\b/i
  },
  {
    id: 16,
    name: 'The Verbatim Question',
    template: '"{Question exactly as asked}" - I get this every week.',
    example: '"How do I post consistently without hating it?" I get this one every week.',
    on_screen: 'ASKED EVERY WEEK',
    best_for: 'Algorithm search discovery. Matches how real humans query the feed.',
    trap: 'Polishing out the natural conversational phrasing and typos.',
    match: /^\s*["“']?(?:how|what|what'?s|why|when|where|who|which|can|should|do|does|did|is|are|have you|would you)\b[^?]{3,110}\?/i
  },
  {
    id: 17,
    name: 'Head To Head',
    template: '{A} versus {B}. I ran both for {time} and one of them was not close.',
    example: 'Carousels versus reels. I ran both for 90 days and it was not close.',
    on_screen: 'CAROUSELS vs REELS',
    best_for: 'Comment debates. Viewers usually arrive with existing biases.',
    trap: 'Giving a wishy-washy non-answer. Make a clear, decisive pick.',
    match: /\b(?:vs\.?|versus)\b|\bdifferences? between\b|\b(?:a|the) or (?:b|the)\b/i
  },
  {
    id: 18,
    name: 'Cold Open Demo',
    template: '{Start mid-action, already doing the thing.} Watch what this does.',
    example: 'Watch what happens when I paste a competitor\'s caption into this.',
    on_screen: 'WATCH THIS',
    best_for: 'Visual or live stream gameplay. No intro speech; straight into action.',
    trap: 'A climax that takes more than 10 seconds to reveal. Show payoff quickly.',
    match: /^\s*watch (?:what|this|me)\b|^\s*(?:let me|lemme) show you\b|^\s*repeat after me\b/i
  },
  {
    id: 19,
    name: 'The Deadline',
    template: '{Thing} changes on {date}. Do {action} before then.',
    example: 'Your top nine grid crops change the second you post a reel. Fix the covers first.',
    on_screen: 'BEFORE YOU POST AGAIN',
    best_for: 'Genuine urgency around platform features, game updates, or events.',
    trap: 'Manufactured urgency. Destroys viewer trust on future calls.',
    match: /\bbefore (?:you|it|they|the)\b[^.!?]*\b(?:change|changes|end|ends|close|closes|expires|goes)\b|\bchanges on\b|\bby 20\d\d\b/i
  },
  {
    id: 20,
    name: 'Permission',
    template: 'You do not need {the thing everyone says you need}.',
    example: 'You do not need a niche. You need one person you can name.',
    on_screen: "YOU DON'T NEED A NICHE",
    best_for: 'Relief and affirmation. Drives massive save rates by removing friction.',
    trap: 'Removing a blocker without providing a practical replacement.',
    match: /\byou (?:do not|don'?t|dont) need\b|\bstop (?:trying to|worrying about)\b/i
  },
  {
    id: 21,
    name: 'Mid-Sentence Start',
    template: '{...and that is when {the turn}.}',
    example: '...and that is when the client asked for the money back. Three days after approving it.',
    on_screen: 'HE ASKED FOR A REFUND',
    best_for: 'Storytelling & stream highlights. Makes viewers feel they stepped into mid-drama.',
    trap: 'Never explaining the context. Deliver the foundation within 8 seconds.',
    match: /^\s*(?:\.\.\.|…)|^\s*(?:and (?:that'?s|that is|then) when|so (?:he|she|they) (?:said|asked))\b|^\s*(?:uh|um)\b/i
  },
  {
    id: 22,
    name: 'Contrarian Flip',
    template: '{Well-known saying, inverted.}',
    example: 'Nice guys finish first.',
    on_screen: 'NICE GUYS FINISH FIRST',
    best_for: 'Pattern interrupts. Forces the viewer to pause and re-read.',
    trap: 'Inverting a phrase that nobody uses or recognizes.',
    match: /^\s*[A-Za-z][\w' ]{2,34}\b(?:finish|finishes|win|wins|lose|loses|beats?|is|are)\s+(?:first|last|dead|wrong|right|better|overrated|underrated)\b/i
  },
  {
    id: 23,
    name: 'The Statistic',
    template: '{N}% of {group} {surprising fact}.',
    example: '33% of high school graduates never read another book.',
    on_screen: '33% NEVER READ AGAIN',
    best_for: 'High sendability. People love sharing startling metrics with friends.',
    trap: 'Unverifiable claims. State or imply the origin cleanly.',
    match: /^\s*\d[\d,.]*\s?%|\b\d[\d,.]*\s?%\s+of\b/i
  },
  {
    id: 24,
    name: 'The Reveal',
    template: 'This is the new {thing}.',
    example: 'This is the new Sony point and shoot, and it fixes the one thing I hated.',
    on_screen: 'THE NEW ONE',
    best_for: 'Hardware, new game map releases, or live leaks.',
    trap: 'Presenting the object without explaining why it changes the status quo.',
    match: /^\s*(?:so,?\s+)?(?:this|these|here) (?:is|are)\s+(?:the\s+)?(?:new|my new)\b|^\s*(?:so,?\s+)?this (?:new|tiny|little)\b|^\s*this \w+ has (?:the|a)\b/i
  },
  {
    id: 25,
    name: "Someone Else's Result",
    template: 'There was one {person} who {outcome} in {time}.',
    example: 'There was one creator who grew a million subscribers in a single month.',
    on_screen: '1M SUBS IN ONE MONTH',
    best_for: 'Case studies when the creator is demonstrating an external breakthrough.',
    trap: 'An anonymous rumor without specific names or verifiable events.',
    match: /\bthere (?:was|is) (?:one|a|this)\b|\b(?:one|a) (?:guy|girl|creator|student|founder|kid|client|friend) (?:i know |who |that )(?:\\w+ed|grew|made|built|went|took|got|hit)\b|\bwe had a new\b/i
  },
  {
    id: 26,
    name: 'The Superlative',
    template: 'The {fastest / biggest / only} {thing} is {the answer}.',
    example: 'The fastest way to get confident is to build evidence you cannot argue with.',
    on_screen: 'THE FASTEST WAY',
    best_for: 'Direct, high-conviction claims with strong payoff.',
    trap: 'Ending on a weak platitude (e.g. "consistency"). Must give a tangible tactic.',
    match: /^\s*(?:the\s+)?(?:fastest|quickest|best|worst|biggest|greatest|easiest|hardest|only|number one|#1|most important)\s+\w+|\bthe (?:fastest|best|worst|biggest|greatest|only) way to\b/i
  }
];

// Optimal classification order (most specific regexes tested first)
export const CLASSIFY_ORDER = [
  1, 23, 5, 4, 3, 15, 20, 7, 9, 26, 25, 24, 18, 17, 8, 6, 16, 12, 10, 2, 13, 19, 21, 22, 11, 14
];

const FORMULA_BY_ID = new Map(HOOK_FORMULAS.map(f => [f.id, f]));

/**
 * Classifies any hook text or first sentence into one of the 26 Hook Formulas.
 * @param {string} text - The hook text, title, or caption.
 * @returns {object} The matched formula object, or a default 'Standard Open' if no formula matched.
 */
export function classifyHook(text) {
  const clean = String(text || '').trim();
  if (!clean) {
    return {
      id: 0,
      name: 'Unspecified',
      template: 'None',
      on_screen: '',
      best_for: 'General clip',
      trap: 'No hook detected',
      matched: false
    };
  }

  // Get first line or sentence
  const firstLine = clean.split('\n')[0].trim();
  const firstSent = (firstLine.match(/[^.!?\n]+[.!?]*/) || [firstLine])[0].trim();
  const candidate = firstSent || firstLine;

  for (const id of CLASSIFY_ORDER) {
    const formula = FORMULA_BY_ID.get(id);
    if (formula && formula.match && formula.match.test(candidate)) {
      return {
        ...formula,
        matched: true,
        matched_text: candidate
      };
    }
  }

  return {
    id: 0,
    name: 'Direct Open',
    template: 'Direct statement or dialogue opener',
    on_screen: candidate.slice(0, 32).toUpperCase(),
    best_for: 'In-the-moment conversational gameplay or quick reaction',
    trap: 'Lacks a strong curiosity gap or tension marker',
    matched: false,
    matched_text: candidate
  };
}

export function getAllHookFormulas() {
  return HOOK_FORMULAS;
}
