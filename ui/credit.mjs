// The line that credits the streamer in a post. Import-free: the screen and the copy file both use it.
// Returns '' when the clip has no streamer (a file the owner made a reel from, or a generated short).
const PLATFORMS = { twitch: ['Twitch', (c) => 'https://twitch.tv/' + c], kick: ['Kick', (c) => 'https://kick.com/' + c], youtube: ['YouTube', () => ''] };

export function creditLine({ channel, platform } = {}) {
  const c = String(channel ?? '').trim();
  if (!/^[\w.-]{1,40}$/.test(c)) return '';
  const [name, link] = PLATFORMS[platform] || ['', () => ''];
  const url = link(c);
  return `Clip from ${c}${name ? ' on ' + name : ''}${url ? ': ' + url : ''}`;
}
