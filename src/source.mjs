// Turns what the owner typed (a name or a link) into one stream source.
// key becomes a folder name that later gets deleted, so only [a-z0-9_-] may reach it.
export function parseSource(text) {
  const raw = String(text).trim();
  const t = raw.replace(/^https?:\/\//i, '').replace(/^(www\.|m\.)/i, '').replace(/[/?#]+$/, '');
  let m;
  let s;
  if ((m = /^kick\.com\/([A-Za-z0-9_-]{1,40})$/.exec(t))) s = { platform: 'kick', id: m[1].toLowerCase(), name: m[1].toLowerCase(), url: 'https://kick.com/' + m[1].toLowerCase() };
  else if ((m = /^(?:youtube\.com\/(?:watch\?v=|live\/)|youtu\.be\/)([\w-]{11})(?:[?&].*)?$/.exec(t))) s = { platform: 'youtube', id: m[1], name: m[1], url: 'https://www.youtube.com/watch?v=' + m[1] };
  else if ((m = /^youtube\.com\/@([\w.-]{1,40})(?:\/live|\/streams)?$/.exec(t))) s = { platform: 'youtube', handle: m[1], name: m[1], url: `https://www.youtube.com/@${m[1]}/live` };
  else if ((m = /^(?:twitch\.tv\/)?([A-Za-z0-9_]{1,25})$/.exec(t))) s = { platform: 'twitch', id: m[1].toLowerCase(), name: m[1].toLowerCase(), url: 'https://twitch.tv/' + m[1].toLowerCase() };
  else throw new Error('not a Twitch name or a Twitch, Kick or YouTube link: ' + raw);
  const safe = s.name.toLowerCase().replace(/[^a-z0-9_-]/g, '_');
  s.key = s.platform === 'twitch' ? safe : `${s.platform}-${safe}`;
  if (!/^[a-z0-9_-]{1,50}$/.test(s.key)) throw new Error('unusable channel name: ' + raw);
  return s;
}
