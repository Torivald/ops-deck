'use strict';
// Ops Deck local-model delegate: a tiny MCP server (stdio, no dependencies). Lets AI agents hand cheap work
// (summaries, classification, log/doc triage) to a local or LAN model (Ollama or OpenAI-compatible:
// llama.cpp, LM Studio, vLLM, LiteLLM). Config: ~/.ops-deck/local/config.json (no API keys inside).
// Tokens are read on demand from ~/.ops-deck/secrets/<secretId>.(dpapi|token) and never printed.
const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const https = require('https');
const { execFile } = require('child_process');

const DIR = process.env.OPS_DECK_LOCAL_DIR || path.join(os.homedir(), '.ops-deck', 'local');
const SECRETS_DIR = process.env.OPS_DECK_SECRETS_DIR || path.join(os.homedir(), '.ops-deck', 'secrets');
const AUDIT_DIR = process.env.OPS_DECK_AUDIT_DIR || path.join(os.homedir(), '.ops-deck', 'audit');
const send = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const text = (t, isError) => ({ content: [{ type: 'text', text: t }], isError: !!isError });
const readCfg = () => { try { return JSON.parse(fs.readFileSync(path.join(DIR, 'config.json'), 'utf8')); } catch (e) { return {}; } };

const TOOLS = [{
  name: 'local_llm',
  description: 'Ask a local or LAN model (Ollama or OpenAI-compatible server configured in Ops Deck) to do a cheap text task: summarize, classify, extract, triage logs/docs. Free and private, verify anything important. task = "light" (fast), "heavy" (larger), "docs" (document/log analysis), or an exact model name. May be refused if local GPU VRAM guard is active and GPU is busy.',
  inputSchema: {
    type: 'object',
    properties: {
      prompt: { type: 'string' },
      system: { type: 'string' },
      task: { type: 'string', description: 'light | heavy | docs | model name (default light)' },
      profile: { type: 'string', description: 'Optional profile id or name from Ops Deck Local Models (default: active profile)' },
    },
    required: ['prompt'],
    additionalProperties: false,
  },
}];

function sanitizeErr(msg, token) {
  let s = String(msg || '');
  if (token) s = s.split(token).join('[hidden]');
  return s.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{6,}/gi, '$1 [hidden]')
    .replace(/((?:^|[\s,;'"`])(?:[A-Za-z0-9_.-]*(?:password|passwd|pwd|secret|token|api[_-]?key))\s*[:=]\s*)([^\s'"`,;]+)/gi, '$1[hidden]')
    .slice(0, 600);
}

function writeAudit(entry, token) {
  try {
    const ts = Date.now();
    const d = new Date(ts);
    const pad = (n) => String(n).padStart(2, '0');
    const file = path.join(AUDIT_DIR, 'audit-' + d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + '.jsonl');
    fs.mkdirSync(AUDIT_DIR, { recursive: true });
    const rec = {
      id: ts + '-' + Math.random().toString(36).slice(2, 8),
      ts,
      broker: 'ops-deck-local',
      provider: process.env.OPS_DECK_PROVIDER || 'local-llm',
      session: process.env.OPS_DECK_SESSION || process.cwd(),
      category: 'local_llm',
      target: String(entry.target || '').slice(0, 160),
      action: 'local_llm:' + String(entry.task || 'light').slice(0, 40),
      verdict: entry.verdict || 'run',
      status: entry.status || 'ok',
      command: sanitizeErr(entry.command || '', token),
      detail: sanitizeErr(entry.detail || '', token),
      result: sanitizeErr(entry.result || '', token),
      durationMs: Math.max(0, Math.round(Number(entry.durationMs) || 0)),
    };
    fs.appendFileSync(file, JSON.stringify(rec) + '\n', 'utf8');
  } catch (e) { /* never fail tool call on audit write error */ }
}

function resolveProfile(c, wantProfile) {
  if (Array.isArray(c.profiles) && c.profiles.length) {
    if (wantProfile) {
      const w = String(wantProfile).trim().toLowerCase();
      const hit = c.profiles.find((p) => String(p.id || '').toLowerCase() === w || String(p.name || '').toLowerCase() === w);
      if (hit) return hit;
    }
    const active = c.profiles.find((p) => p.id === c.activeId);
    if (active) return active;
    return c.profiles[0];
  }
  return c;
}

function readSecretToken(secretId) {
  return new Promise((resolve) => {
    const sid = String(secretId || '').replace(/[^a-z0-9._-]/gi, '');
    if (!sid) return resolve('');
    if (process.platform === 'win32') {
      const dp = path.join(SECRETS_DIR, sid + '.dpapi');
      if (fs.existsSync(dp)) {
        const ps = "$s=Get-Content -LiteralPath '" + dp.replace(/'/g, "''") + "' | ConvertTo-SecureString; $b=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($s); try { [Runtime.InteropServices.Marshal]::PtrToStringAuto($b) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }";
        return execFile('powershell', ['-NoProfile', '-Command', ps], { timeout: 8000 }, (err, out) => {
          resolve(err ? '' : String(out || '').replace(/\r?\n$/, '').trim());
        });
      }
    }
    const tf = path.join(SECRETS_DIR, sid + '.token');
    try {
      if (fs.existsSync(tf)) return resolve(fs.readFileSync(tf, 'utf8').trim());
    } catch (e) { /* ignore */ }
    resolve('');
  });
}

function freeVramMB() {
  return new Promise((resolve) => {
    execFile('nvidia-smi', ['--query-gpu=memory.total,memory.used', '--format=csv,noheader,nounits'], { timeout: 5000 }, (err, out) => {
      if (err) return resolve(null);
      const free = String(out).split(/\r?\n/).map((l) => l.split(',').map((x) => parseInt(x, 10))).filter((p) => p.length >= 2 && !isNaN(p[0])).map((p) => p[0] - p[1]);
      resolve(free.length ? Math.max(...free) : null);
    });
  });
}

function post(url, body, headers, timeoutMs) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.request(u, { method: 'POST', headers: { 'content-type': 'application/json', ...(headers || {}) }, timeout: timeoutMs || 180000 }, (res) => {
      let d = ''; res.setEncoding('utf8'); res.on('data', (c) => { d += c; }); res.on('end', () => resolve({ status: res.statusCode, body: d }));
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.end(JSON.stringify(body));
  });
}

function pickModelForTask(p, task) {
  const t = String(task || 'light').trim();
  if (t === 'light') return p.light || p.heavy || p.docs || '';
  if (t === 'heavy') return p.heavy || p.light || p.docs || '';
  if (t === 'docs') return p.docs || p.heavy || p.light || '';
  return t || p.light || p.heavy || p.docs || '';
}

async function ask(args) {
  const started = Date.now();
  const c = readCfg();
  const p = resolveProfile(c, args && args.profile);
  const prompt = String((args && args.prompt) || '');
  if (!prompt) return text('prompt is required', true);
  const t = String((args && args.task) || 'light').trim();
  const model = pickModelForTask(p, t);
  const targetName = (p.name || p.id || 'local') + (model ? ' / ' + model : '');
  if (!model) {
    writeAudit({ target: targetName, task: t, verdict: 'deny', status: 'error', command: prompt.slice(0, 200), detail: 'no model configured', durationMs: Date.now() - started });
    return text('No local model configured. Choose models in Ops Deck → Локальные модели.', true);
  }

  const vramGuard = p.vramGuard !== undefined ? !!p.vramGuard : Number(p.minFreeMB || 0) > 0;
  const minFreeMB = Number(p.minFreeMB || 0);
  if (t !== 'light' && vramGuard && minFreeMB > 0) {
    const free = await freeVramMB();
    if (free !== null && free < minFreeMB) {
      const msg = 'refused: GPU busy (free VRAM ' + free + ' MB < ' + minFreeMB + ' MB). Do this yourself or retry later.';
      writeAudit({ target: targetName, task: t, verdict: 'deny', status: 'denied', command: prompt.slice(0, 200), detail: msg, durationMs: Date.now() - started });
      return text(msg, true);
    }
  }

  const kind = p.kind === 'openai' ? 'openai' : 'ollama';
  const base = String(p.baseUrl || (kind === 'openai' ? 'http://localhost:8080' : 'http://localhost:11434')).replace(/\/+$/, '');
  const url = kind === 'openai'
    ? (/\/v1$/i.test(base) ? base + '/chat/completions' : base + '/v1/chat/completions')
    : base + '/api/chat';
  const messages = [
    ...(args && args.system ? [{ role: 'system', content: String(args.system) }] : []),
    { role: 'user', content: prompt },
  ];
  const temperature = typeof p.temperature === 'number' && Number.isFinite(p.temperature) ? p.temperature : undefined;
  const maxTokens = typeof p.maxTokens === 'number' && p.maxTokens > 0 ? p.maxTokens : undefined;
  const numCtx = typeof p.numCtx === 'number' && p.numCtx > 0 ? p.numCtx : undefined;
  const timeoutMs = (typeof p.timeoutSec === 'number' && p.timeoutSec > 0 ? p.timeoutSec : 180) * 1000;

  let body;
  if (kind === 'openai') {
    body = { model, stream: false, messages };
    if (temperature !== undefined) body.temperature = temperature;
    if (maxTokens !== undefined) body.max_tokens = maxTokens;
  } else {
    body = { model, stream: false, messages };
    const options = {};
    if (temperature !== undefined) options.temperature = temperature;
    if (maxTokens !== undefined) options.num_predict = maxTokens;
    if (numCtx !== undefined) options.num_ctx = numCtx;
    if (Object.keys(options).length) body.options = options;
  }

  let token = '';
  const sid = p.secretId || (p.id ? 'local-' + p.id : '');
  if (kind === 'openai' && sid) token = await readSecretToken(sid);
  const headers = token ? { Authorization: 'Bearer ' + token } : {};

  try {
    const r = await post(url, body, headers, timeoutMs);
    if (r.status !== 200) {
      const errMsg = kind + ' HTTP ' + r.status + ': ' + sanitizeErr(r.body, token);
      writeAudit({ target: targetName, task: t, verdict: 'run', status: 'error', command: prompt.slice(0, 300), detail: kind + ' ' + base, result: errMsg, durationMs: Date.now() - started }, token);
      return text(errMsg, true);
    }
    const j = JSON.parse(r.body);
    let reply = '';
    if (kind === 'openai') {
      const ch = Array.isArray(j.choices) ? j.choices[0] : null;
      reply = (ch && ch.message && ch.message.content) || (ch && ch.text) || '';
    } else {
      reply = (j.message && j.message.content) || '';
    }
    writeAudit({ target: targetName, task: t, verdict: 'run', status: 'ok', command: prompt.slice(0, 300), detail: kind + ' ' + base, result: String(reply).slice(0, 500), durationMs: Date.now() - started }, token);
    return text('[' + model + ']\n' + reply);
  } catch (e) {
    const errMsg = kind + ' unreachable: ' + sanitizeErr(e.message, token);
    writeAudit({ target: targetName, task: t, verdict: 'run', status: 'error', command: prompt.slice(0, 300), detail: kind + ' ' + base, result: errMsg, durationMs: Date.now() - started }, token);
    return text(errMsg, true);
  }
}

async function handle(m) {
  const { id, method, params } = m;
  if (method === 'initialize') return send({ jsonrpc: '2.0', id, result: { protocolVersion: (params && params.protocolVersion) || '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'ops-deck-local', version: '0.2.0' } } });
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
