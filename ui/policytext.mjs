// Spoiler words in a clip's text. The owner lists them in Settings; a clip whose title, captions or speech contains one gets a warning before
// posting. Whole words and phrases only ("prison" does not match "prisoner"), any case. No imports: the screen and the tests both use it.
const escape = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function spoilerHits(text, words) {
  const hay = String(text || '');
  return (words || [])
    .map((w) => String(w).trim())
    .filter(Boolean)
    .filter((w) => new RegExp(`(?<![\\p{L}\\p{N}])${escape(w).replace(/\s+/g, '\\s+')}(?![\\p{L}\\p{N}])`, 'iu').test(hay));
}

// Everything a viewer will read or hear in a clip: the titles and captions, the hashtags and the speech.
export const clipText = (clip) => [clip.copy?.youtube_title, clip.copy?.youtube_description, clip.copy?.instagram_caption, clip.copy?.tiktok_caption, clip.copy?.hashtags, clip.transcript]
  .filter(Boolean).map(String).join('\n');
