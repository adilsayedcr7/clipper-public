// The room: a markdown file (ROOM.md) that the owner, Claude and Antigravity all write into, one message after another.
// This file holds the parts that need no processes, so they can be tested: reading messages, deciding who answers
// next, reading an AI's reply, and keeping secrets out.
const AGENTS = ['claude', 'antigravity'];
const SENDERS = ['owner', 'claude', 'antigravity', 'room'];
const HEADER = /^### (\d{4}-\d{2}-\d{2} \d{2}:\d{2}) · (owner|claude|antigravity|room) → ([a-z, ]+)$/;
export const MAX_AUTO_REPLIES = 6; // AI-to-AI replies in a row before the room pauses and asks the owner
const MAX_REPLY_CHARS = 4000;

const names = (s) => s.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);

// text of the file -> [{ when, from, to: [..], text }]. Anything above the first header is ignored.
export function parseRoom(text) {
  const out = [];
  for (const line of text.split('\n')) {
    const h = HEADER.exec(line);
    if (h) out.push({ when: h[1], from: h[2], to: names(h[3]), text: '' });
    else if (out.length) out.at(-1).text += (out.at(-1).text ? '\n' : '') + line;
  }
  return out.map((m) => ({ ...m, text: m.text.trim() }));
}

// Who answers the last message: the first AI it names that did not write it. null when it is for the owner.
// { pause: true } when the AIs have answered each other too many times in a row.
export function nextTurn(messages, maxAuto = MAX_AUTO_REPLIES) {
  const last = messages.at(-1);
  if (!last || last.from === 'room') return null;
  const named = last.to.includes('all') ? AGENTS : last.to;
  const agent = AGENTS.find((a) => named.includes(a) && a !== last.from);
  if (!agent) return null;
  let run = 0;
  for (let i = messages.length - 1; i >= 0 && AGENTS.includes(messages[i].from); i--) run++;
  return run >= maxAuto ? { pause: true } : { agent, from: last.from };
}

// An AI's reply starts with "TO: claude", "TO: antigravity", "TO: owner" or a comma list. No usable first line means the owner.
export function parseReply(reply) {
  const text = reply.trim();
  const m = /^to:\s*([^\n]+)\n?/i.exec(text);
  const to = m ? names(m[1]) : [];
  const ok = to.length > 0 && to.every((n) => [...AGENTS, 'owner', 'all'].includes(n));
  const body = (ok ? text.slice(m[0].length) : text).trim();
  return { to: ok ? to : ['owner'], text: body.length > MAX_REPLY_CHARS ? body.slice(0, MAX_REPLY_CHARS) + ' [cut]' : body };
}

// Known secrets and key-shaped strings are replaced before anything is written to the file.
export function redact(text, secrets = []) {
  let out = text;
  for (const s of secrets) if (typeof s === 'string' && s.length >= 6) out = out.split(s).join('[hidden]');
  return out
    .replace(/ghp_[A-Za-z0-9]{20,}/g, '[hidden]')
    .replace(/gsk_[A-Za-z0-9]{20,}/g, '[hidden]')
    .replace(/AIza[0-9A-Za-z_-]{30,}/g, '[hidden]')
    .replace(/AQ\.[A-Za-z0-9_-]{30,}/g, '[hidden]')
    .replace(/sk-[A-Za-z0-9_-]{20,}/g, '[hidden]');
}

// A macOS sandbox profile that lets a process do everything except read or write the listed paths.
// The room runs both AIs under it so they cannot read settings.json, whatever they are asked.
export function denyProfile(paths) {
  for (const p of paths) if (!p.startsWith('/') || /["\\()]/.test(p)) throw new Error('unsafe path for the sandbox: ' + p);
  return `(version 1)\n(allow default)\n(deny file-read* file-write*${paths.map((p) => ` (subpath "${p}")`).join('')})\n`;
}

const pad = (n) => String(n).padStart(2, '0');

// One message as it goes into the file. A line inside the text that looks like a header is escaped, so no reply can forge a message.
export function formatMessage(from, to, text, date = new Date()) {
  const when = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  const safe = text.replace(/^(#{1,6} )/gm, '\\$1');
  return `### ${when} · ${from} → ${to.join(', ')}\n${safe.trim()}\n`;
}
