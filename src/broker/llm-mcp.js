'use strict';
// Ops Deck local-model delegate: a tiny MCP server (stdio, no dependencies). Lets Claude hand cheap work
// (summaries, classification, log triage) to a local Ollama model. Config: ~/.ops-deck/local/config.json
// {baseUrl, light, heavy, minFreeMB}. Refuses heavy work while the GPU is busy (e.g. a game is running).
const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const https = require('https');
const { execFile } = require('child_process');

const DIR = process.env.OPS_DECK_LOCAL_DIR || path.join(os.homedir(), '.ops-deck', 'local');
const send = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const text = (t, isError) => ({ content: [{ type: 'text', text: t }], isError: !!isError });
const cfg = () => { try { return JSON.parse(fs.readFileSync(path.join(DIR, 'config.json'), 'utf8')); } catch (e) { return {}; } };

const TOOLS = [{
  name: 'local_llm',
  description: 'Ask a local model (Ollama on the user\'s machine) to do a cheap text task: summarize, classify, extract, triage logs. Free and private but weaker than you: verify anything important. task = "light" (small, fast) or "heavy" (larger) or an exact model name. Refused while the GPU is busy.',
  inputSchema: { type: 'object', properties: { prompt: { type: 'string' }, system: { type: 'string' }, task: { type: 'string', description: 'light | heavy | model name (default light)' } }, required: ['prompt'], additionalProperties: false },
}];

function freeVramMB() {
  return new Promise((resolve) => {
    execFile('nvidia-smi', ['--query-gpu=memory.total,memory.used', '--format=csv,noheader,nounits'], { timeout: 5000 }, (err, out) => {
      if (err) return resolve(null);
      const free = String(out).split(/\r?\n/).map((l) => l.split(',').map((x) => parseInt(x, 10))).filter((p) => p.length >= 2 && !isNaN(p[0])).map((p) => p[0] - p[1]);
      resolve(free.length ? Math.max(...free) : null);
    });
  });
}
function post(url, body) {
  return new Promise((resolve, reject) => {
    const u = new URL(url); const lib = u.protocol === 'https:' ? https : http;
    const req = lib.request(u, { method: 'POST', headers: { 'content-type': 'application/json' }, timeout: 600000 }, (res) => {
      let d = ''; res.setEncoding('utf8'); res.on('data', (c) => { d += c; }); res.on('end', () => resolve({ status: res.statusCode, body: d }));
    });
    req.on('error', reject); req.on('timeout', () => req.destroy(new Error('timeout')));
    req.end(JSON.stringify(body));
  });
}
async function ask(args) {
  const c = cfg();
  const prompt = String((args && args.prompt) || '');
  if (!prompt) return text('prompt is required', true);
  const t = String((args && args.task) || 'light');
  const model = t === 'light' || t === 'heavy' ? (c[t] || c.heavy || c.light) : t;
  if (!model) return text('No local model configured. Choose models in Ops Deck → Локальные модели.', true);
  if (t !== 'light' && c.minFreeMB) {
    const free = await freeVramMB();
    if (free !== null && free < c.minFreeMB) return text('refused: GPU busy (free VRAM ' + free + ' MB < ' + c.minFreeMB + ' MB). Do this yourself or retry later.', true);
  }
  const base = String(c.baseUrl || 'http://localhost:11434').replace(/\/+$/, '');
  try {
    const r = await post(base + '/api/chat', { model, stream: false, messages: [...(args.system ? [{ role: 'system', content: String(args.system) }] : []), { role: 'user', content: prompt }] });
    if (r.status !== 200) return text('ollama HTTP ' + r.status + ': ' + r.body.slice(0, 300), true);
    const j = JSON.parse(r.body);
    return text('[' + model + ']\n' + ((j.message && j.message.content) || ''));
  } catch (e) { return text('ollama unreachable: ' + e.message, true); }
}

async function handle(m) {
  const { id, method, params } = m;
  if (method === 'initialize') return send({ jsonrpc: '2.0', id, result: { protocolVersion: (params && params.protocolVersion) || '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'ops-deck-local', version: '0.1.0' } } });
  if (method === 'tools/list') return send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
  if (method === 'tools/call') return send({ jsonrpc: '2.0', id, result: params && params.name === 'local_llm' ? await ask(params.arguments) : text('unknown tool', true) });
  if (id !== undefined && id !== null) send({ jsonrpc: '2.0', id, error: { code: -32601, message: 'method not found' } });
}
let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => {
  buf += d; let i;
  while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!line) continue; let m; try { m = JSON.parse(line); } catch (e) { continue; } handle(m).catch((e) => { if (m.id != null) send({ jsonrpc: '2.0', id: m.id, error: { code: -32603, message: String(e.message) } }); }); }
});
process.stdin.on('end', () => process.exit(0));
