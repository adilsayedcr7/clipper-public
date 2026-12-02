// The pre-post checks for one clip folder, printed. Read-only: nothing is written to the clip.
// Usage: node tools/policy-check.mjs out/<clip> [--words "Lucia,prison"]   (the words default to the list in settings.json)
import fs from 'node:fs';
import path from 'node:path';
import { detectLetterbox } from '../src/policy.mjs';
import { probe } from '../src/reel.mjs';
import { spoilerHits, clipText } from '../ui/policytext.mjs';
import { cleanWordList } from '../src/settings.mjs';

const argv = process.argv.slice(2);
const dir = argv.find((a, i) => !a.startsWith('--') && argv[i - 1] !== '--words');
if (!dir || !fs.existsSync(path.join(dir, 'meta.json'))) { console.error('Usage: node tools/policy-check.mjs <clip folder> [--words "a,b"]'); process.exit(2); }
const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
const wi = argv.indexOf('--words');
const words = wi >= 0 ? cleanWordList(argv[wi + 1], []) : cleanWordList(JSON.parse(fs.existsSync('settings.json') ? fs.readFileSync('settings.json', 'utf8') : '{}').spoilerWords, []);
const video = path.join(dir, 'source.mp4');
let letter = 'no footage kept, not checked';
if (fs.existsSync(video)) { const src = await probe(video); const r = await detectLetterbox(video, src); letter = r ? `BLACK BARS ${r.ratio}:1 (like a cutscene)` : 'no black bars'; }
const hits = spoilerHits(clipText(meta), words);
console.log(`${path.basename(dir)}`);
console.log(`  letterbox : ${letter}`);
console.log(`  spoilers  : ${hits.length ? 'WARN ' + hits.join(', ') : 'none'} (checked ${words.length} words)`);
