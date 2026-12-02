// The one door to the AI. Which service answers is the owner's setting (cfg.ai):
//   claude       the local Claude command line
//   antigravity  Google's Gemini API, called directly (the agy command line was too slow and could hang)
//   groq         Groq's API
// Keys live in settings.json, never in code. Every caller already copes with a thrown error.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import os from 'node:os';
import { cfg } from './config.mjs';

const API_TIMEOUT_MS = 10000;

// The flags switch off the owner's plugins, skills, settings and unused tools: measured 68,900 -> 810 input
// tokens per call, and it keeps plugin notices out of the reply.
const viaClaude = (prompt, { model, cwd, tools }) =>
  new Promise((resolve, reject) => {
    const p = spawn('claude', ['-p', '--model', model, '--setting-sources', '', '--strict-mcp-config', '--disable-slash-commands',
      '--system-prompt', 'You are a precise assistant inside an automated video tool. Follow the format asked for exactly.',
      '--tools', tools.join(','), ...(tools.length ? ['--allowedTools', ...tools] : [])], { cwd, stdio: ['pipe', 'pipe', 'ignore'] });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.on('error', reject);
    p.on('exit', (code) => (code === 0 ? resolve(out) : reject(new Error('claude exited ' + code))));
    p.stdin.end(prompt);
  });

// POST JSON with a hard time limit; a slow service must never stall the render queue.
async function post(name, url, headers, body, timeoutMs = API_TIMEOUT_MS) {
  let res;
  try {
    res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    throw new Error(e.name === 'TimeoutError' ? `${name} did not answer in ${timeoutMs / 1000} s` : `${name} could not be reached: ${e.message}`);
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${name} answered ${res.status}: ${String(json.error?.message || '').slice(0, 200)}`);
  return json;
}
const jpeg = (file) => fs.readFileSync(file).toString('base64');

async function viaGemini(prompt, { image, images = [], audio = null, pdf = null, json = false }) {
  if (!cfg.geminiApiKey) throw new Error('No Gemini API key. Add one in Settings.');
  const allImages = [...(image ? [image] : []), ...(Array.isArray(images) ? images : [])];
  const parts = [
    { text: prompt },
    ...allImages.map((f) => ({ inlineData: { mimeType: 'image/jpeg', data: fs.readFileSync(f).toString('base64') } })),
    ...(audio ? [{ inlineData: { mimeType: 'audio/mp3', data: fs.readFileSync(audio).toString('base64') } }] : []),
    ...(pdf ? [{ inlineData: { mimeType: 'application/pdf', data: fs.readFileSync(pdf).toString('base64') } }] : []), // only Gemini takes a PDF
  ];
  // the key goes in a header, not the address, so it never lands in logs
  let out;
  const call = () => post('Gemini', `https://generativelanguage.googleapis.com/v1beta/models/${cfg.geminiModel}:generateContent`, { 'x-goog-api-key': cfg.geminiApiKey },
    { contents: [{ parts }], generationConfig: json ? { responseMimeType: 'application/json' } : {} }, 30000);
  try {
    out = await call();
  } catch (err) {
    if (err.message.includes('503') || err.message.includes('high demand') || err.message.includes('429')) {
      await new Promise((r) => setTimeout(r, 2000));
      out = await call();
    } else throw err;
  }
  const text = (out.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
  if (!text) throw new Error('Gemini gave an empty answer');
  return text;
}

// A short sound file (mp3) and a question -> the JSON object the model answers with. This sends the audio to Google: callers must be
// something the owner started by hand. 30 s limit (a sound file takes longer than a text question).
export async function askGeminiAudio(prompt, mp3, model = cfg.geminiAudioModel) {
  if (!cfg.geminiApiKey) throw new Error('No Gemini API key. Add one in Settings.');
  const out = await post('Gemini', `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { 'x-goog-api-key': cfg.geminiApiKey },
    { contents: [{ parts: [{ text: prompt }, { inlineData: { mimeType: 'audio/mp3', data: fs.readFileSync(mp3).toString('base64') } }] }], generationConfig: { responseMimeType: 'application/json', temperature: 0 } }, 30000);
  const text = (out.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
  if (!text) throw new Error('Gemini gave an empty answer');
  return JSON.parse(text);
}

async function viaGroq(prompt, { image, json }) {
  if (!cfg.groqApiKey) throw new Error('No Groq API key. Add one in Settings.');
  const content = image ? [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + jpeg(image) } }] : prompt;
  const out = await post('Groq', 'https://api.groq.com/openai/v1/chat/completions', { Authorization: 'Bearer ' + cfg.groqApiKey },
    { model: image ? cfg.groqVisionModel : cfg.groqModel, messages: [{ role: 'user', content }], ...(json ? { response_format: { type: 'json_object' } } : {}) });
  const text = out.choices?.[0]?.message?.content;
  if (!text) throw new Error('Groq gave an empty answer');
  return text;
}

// prompt -> reply text. image: path of a JPEG the AI should look at. json: the reply must be one JSON object.
// For Claude the image is read from cwd with its Read tool, so pass cwd and tools as well.
// ai: use this service for one call instead of the owner's setting.
export const askClaude = (prompt, { model = cfg.claudeModel, cwd = os.tmpdir(), tools = [], image = null, images = [], audio = null, pdf = null, json = false, ai = cfg.ai } = {}) =>
  ai === 'antigravity' ? viaGemini(prompt, { image, images, audio, pdf, json })
    : ai === 'groq' ? viaGroq(prompt, { image: image || images[0] || null, json })
      : viaClaude(prompt, { model, cwd, tools });

// The first {...} block in a model reply, parsed. Throws when there is none.
export const jsonFrom = (reply) => JSON.parse(reply.slice(reply.indexOf('{'), reply.lastIndexOf('}') + 1));
