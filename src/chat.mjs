// Read-only live chat. connectChat(source, onMessage) calls onMessage({ t, user, text }) with t in epoch seconds
// and returns stop(). Twitch has an open chat server. Kick and YouTube do not, so those two read the same
// feeds their own web pages use: unofficial, and they can change without notice.
import { log } from './log.mjs';

const UA = { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', 'Accept-Language': 'en-US,en' };
const now = () => Date.now() / 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function twitch(channel, onMessage, onProblem) {
  let ws;
  let closed = false;
  const open = () => {
    ws = new WebSocket('wss://irc-ws.chat.twitch.tv:443');
    ws.onopen = () => {
      ws.send('NICK justinfan' + Math.floor(10000 + Math.random() * 80000));
      ws.send('JOIN #' + channel);
      onProblem(null);
    };
    ws.onmessage = (ev) => {
      for (const line of String(ev.data).split('\r\n')) {
        if (line.startsWith('PING')) ws.send('PONG :tmi.twitch.tv');
        const m = line.match(/^:(\w+)!\S+ PRIVMSG #\w+ :(.*)$/);
        if (m) onMessage({ t: now(), user: m[1], text: m[2] });
      }
    };
    ws.onclose = () => { if (!closed) setTimeout(open, 5000); };
    ws.onerror = () => { if (!closed) onProblem('Twitch chat: could not connect'); };
  };
  open();
  return () => { closed = true; ws.close(); };
}

// Kick's page loads recent chat from this endpoint (25 newest messages). Polling it every 2 s gives live chat.
// shortcut: a burst above 25 messages per poll is undercounted, switch to their realtime socket if that matters.
function kick(channel, onMessage, onProblem) {
  let closed = false;
  (async () => {
    const headers = { ...UA, Accept: 'application/json' };
    const seen = new Set();
    let id = null;
    let first = true; // the first reply is chat history, not live messages
    while (!closed) {
      try {
        if (!id) {
          const res = await fetch('https://kick.com/api/v2/channels/' + channel, { headers });
          if (!res.ok) throw new Error('channel lookup answered ' + res.status);
          id = (await res.json()).id;
        }
        const res = await fetch(`https://web.kick.com/api/v1/chat/${id}/history`, { headers });
        if (!res.ok) throw new Error('chat answered ' + res.status);
        const fresh = ((await res.json()).data?.messages || []).filter((m) => !seen.has(m.id)).sort((x, y) => (x.created_at < y.created_at ? -1 : 1));
        for (const m of fresh) {
          seen.add(m.id);
          if (!first && !closed) onMessage({ t: Date.parse(m.created_at) / 1000 || now(), user: m.sender?.username || '', text: m.content || '' });
        }
        if (seen.size > 2000) for (const old of [...seen].slice(0, 1000)) seen.delete(old);
        first = false;
        onProblem(null);
        await sleep(2000);
      } catch (e) {
        if (closed) return;
        log('Kick chat: ' + e.message + '. Retrying in 15s.');
        onProblem('Kick chat: ' + e.message);
        await sleep(15000);
      }
    }
  })();
  return () => { closed = true; };
}

// Text of one YouTube chat message: plain runs plus emoji shortcodes.
export const ytText = (message) => (message?.runs || []).map((r) => r.text ?? r.emoji?.shortcuts?.[0] ?? '').join('');

function youtube(source, onMessage, onProblem) {
  let closed = false;
  (async () => {
    while (!closed) {
      try {
        let id = source.id;
        if (!id) { // a channel handle: its /live page names the video that is on air
          const page = await (await fetch(source.url, { headers: UA })).text();
          id = (page.match(/rel="canonical" href="https:\/\/www\.youtube\.com\/watch\?v=([\w-]{11})"/) || [])[1];
          if (!id) throw new Error('that YouTube channel is not live right now');
        }
        const chatPage = await (await fetch('https://www.youtube.com/live_chat?is_popout=1&v=' + id, { headers: UA })).text();
        const key = (chatPage.match(/"INNERTUBE_API_KEY":"([^"]+)"/) || [])[1];
        const clientVersion = (chatPage.match(/"clientVersion":"([^"]+)"/) || [])[1];
        let continuation = (chatPage.match(/"continuation":"([^"]+)"/) || [])[1];
        if (!key || !continuation) throw new Error('this stream has no live chat (it may be off or members-only)');
        let first = true; // the first reply is chat history, not live messages
        while (!closed && continuation) {
          const res = await fetch('https://www.youtube.com/youtubei/v1/live_chat/get_live_chat?key=' + key, { method: 'POST', headers: { ...UA, 'Content-Type': 'application/json' }, body: JSON.stringify({ context: { client: { clientName: 'WEB', clientVersion } }, continuation }) });
          if (!res.ok) throw new Error('YouTube chat answered ' + res.status);
          const live = (await res.json()).continuationContents?.liveChatContinuation;
          const c = live?.continuations?.[0] || {};
          const next = c.invalidationContinuationData || c.timedContinuationData || c.reloadContinuationData;
          if (!first) for (const a of live?.actions || []) {
            const msg = a.addChatItemAction?.item?.liveChatTextMessageRenderer;
            if (msg) onMessage({ t: now(), user: msg.authorName?.simpleText || '', text: ytText(msg.message) });
          }
          first = false;
          onProblem(null);
          continuation = next?.continuation;
          await sleep(Math.min(Math.max(next?.timeoutMs || 2000, 1000), 3000)); // short polls keep 5-second bursts visible
        }
        if (!closed) throw new Error('YouTube chat ended');
      } catch (e) {
        if (closed) return;
        log('YouTube chat: ' + e.message + '. Retrying in 15s.');
        onProblem('YouTube chat: ' + e.message);
        await sleep(15000);
      }
    }
  })();
  return () => { closed = true; };
}

// onProblem(text) reports a broken feed; onProblem(null) says it is healthy again.
export function connectChat(source, onMessage, onProblem = () => {}) {
  if (source.platform === 'kick') return kick(source.id, onMessage, onProblem);
  if (source.platform === 'youtube') return youtube(source, onMessage, onProblem);
  return twitch(source.id, onMessage, onProblem);
}
