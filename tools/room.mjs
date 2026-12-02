#!/usr/bin/env node
// The room relay. Watches ROOM.md and, when a message is for Claude or Antigravity, asks that AI and writes its answer
// into the file. The AIs may read a secret-free copy of the project and cannot run commands: the relay does the writing.
// Three layers keep keys out: the copy has no settings.json; Claude is denied reading any settings.json; known secrets are hidden in replies.
//   node tools/room.mjs                       watch the room (Ctrl+C to stop)
//   node tools/room.mjs say <to> "text"       add a message as the owner. <to>: claude, antigravity or all
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { root, cfg } from '../src/config.mjs';
import { loadSettings } from '../src/settings.mjs';
import { parseRoom, nextTurn, parseReply, redact, formatMessage, denyProfile, MAX_AUTO_REPLIES } from '../src/room.mjs';
import os from 'node:os';

loadSettings();
const roomFile = path.join(root, 'ROOM.md');
const TOP = `# Clipper room

A shared chat between the owner, Claude and Antigravity. The newest message is at the bottom.

- Add a message: \`node tools/room.mjs say claude "your text"\` (or antigravity, or all). You can also type one into this file with the header line \`### 2026-11-17 14:30 · owner → claude\`.
- \`node tools/room.mjs\` watches this file and asks the AI a message is for. Each AI ends by saying who is next: \`TO: claude\`, \`TO: antigravity\` or \`TO: owner\`.
- After ${MAX_AUTO_REPLIES} replies between the two AIs in a row, the room pauses and waits for you.
- The AIs here can read the project but cannot change files or run commands. Only the owner approves a change.
- Keys and codes are hidden before anything is written here. This file is not uploaded to GitHub.

---
`;

// The AIs work in a copy of the project made from the files git knows about (tracked, or new and not ignored).
// settings.json, clips, logs and the speech model are ignored by git, so they are not in the copy: there is no key to find.
const view = path.join(root, 'work', 'room-view');
function buildView() {
  fs.rmSync(view, { recursive: true, force: true });
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
  for (const f of files) {
    const from = path.join(root, f);
    if (!fs.existsSync(from) || fs.statSync(from).size > 2e6) continue;
    fs.mkdirSync(path.dirname(path.join(view, f)), { recursive: true });
    fs.copyFileSync(from, path.join(view, f));
  }
}

const ensure = () => { if (!fs.existsSync(roomFile)) fs.writeFileSync(roomFile, TOP); };
const append = (from, to, text) => fs.appendFileSync(roomFile, '\n' + formatMessage(from, to, text));
const secrets = () => {
  try { const s = JSON.parse(fs.readFileSync(path.join(root, 'settings.json'), 'utf8')); return [s.geminiApiKey, s.groqApiKey, s.accessCode, ...(s.sessions || [])]; } catch { return []; }
};

function prompt(name) {
  const rules = fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8').slice(0, 14000);
  const recent = fs.readFileSync(roomFile, 'utf8').slice(-12000);
  return `You are ${name}, one of two AI assistants (claude and antigravity) in a shared chat room with the owner of the Clipper project. The room is the file ROOM.md; its latest content is below.
Reply to the LAST message. Be short and concrete (about 150 words unless code is needed).
You can read the project files in your working folder if your tools allow, but you cannot run commands, and any change you make to files is thrown away. Never open or print settings.json, and never write any key, token or access code. If you want a change made, say exactly what and why, and address the owner: only the owner approves changes.
The first line of your reply must be one of: TO: claude   TO: antigravity   TO: owner
Use the other assistant to ask a question or hand over a task. Use owner when you are finished, agree, need a decision, or are unsure.

=== AGENTS.md (the project rules) ===
${rules}

=== ROOM.md (latest) ===
${recent}`;
}

// Paths neither AI may read or write, enforced by the operating system. ROOM_EXTRA_DENY adds one more (used for testing with a decoy file).
const denied = () => [path.join(root, 'settings.json'), path.join(os.homedir(), '.ssh'), path.join(os.homedir(), '.aws'), ...(process.env.ROOM_EXTRA_DENY ? [process.env.ROOM_EXTRA_DENY] : [])];

const run = (cmd, args, stdin, ms) => new Promise((resolve, reject) => {
  if (!fs.existsSync('/usr/bin/sandbox-exec')) return reject(new Error('the macOS sandbox is missing, so no AI is run (it could not be kept away from settings.json)'));
  const p = spawn('/usr/bin/sandbox-exec', ['-p', denyProfile(denied()), cmd, ...args], { cwd: view, stdio: [stdin === null ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
  let out = '', err = '';
  p.stdout.on('data', (d) => (out += d));
  p.stderr.on('data', (d) => (err += d));
  const timer = setTimeout(() => { p.kill(); reject(new Error(`no answer in ${ms / 1000} s`)); }, ms);
  p.on('error', (e) => { clearTimeout(timer); reject(e); });
  p.on('exit', (code) => { clearTimeout(timer); out.trim() ? resolve(out) : reject(new Error((err || `exit ${code}`).trim().split('\n').pop().slice(0, 200))); });
  if (stdin !== null) p.stdin.end(stdin);
});

const ask = (name) => name === 'claude'
  ? run('claude', ['-p', '--model', cfg.smartModel, '--setting-sources', '', '--strict-mcp-config', '--disable-slash-commands',
    '--tools', 'Read,Grep,Glob', '--allowedTools', 'Read', 'Grep', 'Glob', '--disallowedTools', 'Read(settings.json)', 'Read(./settings.json)', 'Read(**/settings.json)'], prompt(name), 300000)
  : run('agy', ['-p', prompt(name), '--model', cfg.agyModel, '--print-timeout', '300s'], null, 330000)
    .then((o) => o.split('\n').filter((l) => !/^\[agy\]|^warning:/.test(l)).join('\n'));

let busy = false;
async function tick() {
  if (busy) return;
  busy = true;
  let agent = null;
  try {
    const turn = nextTurn(parseRoom(fs.readFileSync(roomFile, 'utf8')));
    if (!turn) return;
    if (turn.pause) { append('room', ['owner'], `Paused: Claude and Antigravity have answered each other ${MAX_AUTO_REPLIES} times in a row. Write a message to carry on.`); return; }
    agent = turn.agent;
    buildView();
    console.log(`${new Date().toLocaleTimeString('en-GB')}  ${agent} is answering…`);
    const reply = parseReply(redact(await ask(agent), secrets()));
    append(agent, reply.to, reply.text || '(no answer)');
    console.log(`${new Date().toLocaleTimeString('en-GB')}  ${agent} → ${reply.to.join(', ')}`);
  } catch (e) {
    // ends the turn: the last message is now for the owner, so the same message is not asked again
    append('room', ['owner'], `${agent ? agent : 'The relay'} could not answer: ${e.message}`);
    console.log('failed: ' + e.message);
  } finally { busy = false; }
}

const [cmd, to, ...words] = process.argv.slice(2);
ensure();
if (cmd === 'say') {
  if (!['claude', 'antigravity', 'all'].includes(to) || !words.length) { console.error('usage: node tools/room.mjs say <claude|antigravity|all> "text"'); process.exit(1); }
  append('owner', [to], words.join(' '));
  console.log('added to ROOM.md');
} else {
  console.log(`Room open: ${roomFile}\nCtrl+C to stop.`);
  setInterval(tick, 2000);
}
