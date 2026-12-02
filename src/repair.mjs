// Hands a broken chat reader to the AI chosen in Settings (Claude or Antigravity). Both follow REPAIR_RULES.md.
// A backup of src/chat.mjs is kept, and the change is undone unless the unit tests still pass.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { root, cfg } from './config.mjs';
import { run } from './recorder.mjs';
import { log } from './log.mjs';

const chatFile = path.join(root, 'src', 'chat.mjs');
const backup = path.join(root, 'logs', 'chat.mjs.before-repair');
const LIMIT_MS = 10 * 60 * 1000;

// Command line for each AI. Both may edit files and run a short list of named commands, nothing else.
// Antigravity cannot ask for permission when run unattended, so every command it may use is listed up front.
const AGY_COMMANDS = ['curl', 'node', 'ls', 'cat', 'grep', 'head', 'tail', 'wc', 'jq', 'echo'];
const commands = {
  claude: (prompt) => ({ cmd: 'claude', stdin: prompt, args: ['-p', '--model', cfg.smartModel, '--setting-sources', '', '--strict-mcp-config', '--disable-slash-commands',
    '--tools', 'Read,Edit,Bash,WebFetch', '--allowedTools', 'Read', 'Edit', 'WebFetch', 'Bash(curl:*)', 'Bash(node clipper.mjs chatcheck:*)', 'Bash(node --test:*)'] }),
  antigravity: (prompt) => ({ cmd: 'agy', stdin: null, args: ['-p', `${prompt}\n## Commands you may run\n\nOnly these: ${AGY_COMMANDS.join(', ')}. Any other command is refused and ends the repair. Run one command at a time: no pipes, no &&, no redirects. Read and edit files with your file tools, not with shell commands.\n`,
    '--model', cfg.agyModel, '--mode', 'accept-edits', '--print-timeout', '600s',
    '--settings', JSON.stringify({ permissions: { allow: AGY_COMMANDS.map((c) => `command(${c})`) } })] }),
};

export async function repairChat(platform, problem) {
  const ai = commands[cfg.ai] ? cfg.ai : 'claude';
  const name = ai === 'antigravity' ? 'Antigravity' : 'Claude';
  fs.mkdirSync(path.dirname(backup), { recursive: true });
  fs.copyFileSync(chatFile, backup);
  const prompt = `${fs.readFileSync(path.join(root, 'REPAIR_RULES.md'), 'utf8')}\n\n## This repair\n\nBroken platform: ${platform}\nReported problem: ${problem}\n`;
  const { cmd, args, stdin } = commands[ai](prompt);
  log(`Repair started for ${platform} chat, using ${name}`);
  const reply = await new Promise((resolve) => {
    const p = spawn(cmd, args, { cwd: root, stdio: [stdin === null ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    const timer = setTimeout(() => p.kill(), LIMIT_MS);
    p.on('error', (e) => { clearTimeout(timer); resolve(`${name} could not be started: ${e.message}`); });
    p.on('exit', () => { clearTimeout(timer); resolve(out.trim()); });
    if (stdin !== null) p.stdin.end(stdin);
  });
  const changed = fs.readFileSync(chatFile, 'utf8') !== fs.readFileSync(backup, 'utf8');
  let testsPass = true;
  try { await run('node', ['--test', ...fs.readdirSync(path.join(root, 'test')).map((f) => path.join('test', f))], { cwd: root }); } catch { testsPass = false; }
  if (changed && !testsPass) {
    fs.copyFileSync(backup, chatFile);
    log('Repair undone: the tests failed after the change');
    return { ok: false, ai: name, summary: `${name} changed the chat reader but the tests then failed, so the change was undone.` };
  }
  const tail = reply.split('\n').filter((l) => l.trim() && !/^\[agy\]|AGY_ERROR|^error:/.test(l)).slice(-3).join(' ').slice(0, 500);
  const summary = /permission that headless mode cannot prompt for/.test(reply) && !changed ? `${name} tried a command it is not allowed to run, so nothing was changed. Press Repair again, or switch the AI in Settings.`
    : /limit|quota/i.test(reply) && !changed ? `${name} is at its usage limit, so nothing was changed. Try again after it resets, or switch the AI in Settings.`
    : (changed ? 'Fixed. Stop and start the watch to use it. ' : 'No change made. ') + (tail || `${name} gave no answer.`);
  log(`Repair finished with ${name} (${changed ? 'chat reader changed' : 'no change made'})`);
  return { ok: changed, ai: name, summary };
}
