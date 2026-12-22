'use strict';
// Providers: where `claude` or `agy` (Antigravity CLI) sends its requests. Pure functions, no I/O.
// kind: 'official' (plain `claude`), 'endpoint' (Anthropic-compatible URL + token, env set per tab),
//       'agy' (Antigravity CLI with account OAuth), 'agy-api' (Antigravity CLI with GEMINI_API_KEY + per-tab --settings),
//       'launcher' (a user script that sets everything itself).
// Tokens never live in state: the app stores them encrypted (DPAPI on Windows, safeStorage/0600 elsewhere)
// and the generated launcher reads them at start, so the token is never typed into a terminal.

const AUTH_VARS = ['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY'];
const AGY_DEFAULT_BASE_URL = 'https://generativelanguage.googleapis.com';
const AGY_EFFORTS = ['', 'none', 'low', 'medium', 'high', 'xhigh', 'max'];
const CLAUDE_DEFAULT_MODELS = [
  { id: 'default', label: 'По умолчанию' },
  { id: 'sonnet', label: 'Claude Sonnet' },
  { id: 'opus', label: 'Claude Opus' },
  { id: 'haiku', label: 'Claude Haiku' },
  { id: 'opusplan', label: 'Opus Plan (Opus + Sonnet)' },
];
const AGY_API_DEFAULT_MODELS = [
  { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
  { id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash Lite' },
];

function slug(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9а-яё]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'prov'; }
function cliOf(p) {
  if (!p) return 'claude';
  if (p.kind === 'codex') return 'codex';
  if (p.kind === 'agy' || p.kind === 'agy-api') return 'agy';
  if (p.kind === 'opencode') return 'opencode';
  if (p.kind === 'launcher' && p.cli === 'agy') return 'agy';
  if (p.kind === 'launcher' && p.cli === 'opencode') return 'opencode';
  return 'claude';
}
function needsToken(p) { return !!(p && (p.kind === 'endpoint' || p.kind === 'agy-api' || (p.kind === 'opencode' && p.useApiKey))); }

function defaultProviders() {
  return {
    claude: { id: 'claude', name: 'Claude (официальный)', kind: 'official' },
    agy: { id: 'agy', name: 'Antigravity (аккаунт)', kind: 'agy' },
  };
}

function cleanExtraEnv(extraEnv, blocked = []) {
  const out = {};
  for (const [k, v] of Object.entries(extraEnv || {})) {
    if (/^[A-Z][A-Z0-9_]*$/.test(k) && !blocked.includes(k)) out[k] = String(v);
  }
  return out;
}

function normalize(p) {
  const kinds = ['official', 'endpoint', 'launcher', 'agy', 'agy-api', 'opencode', 'codex'];
  const o = { id: p.id || slug(p.name), name: String(p.name || '').trim(), kind: kinds.includes(p.kind) ? p.kind : 'endpoint' };
  if (o.kind === 'codex' && String(p.model || '').trim()) o.model = String(p.model).trim();
  if (o.kind === 'endpoint') {
    o.baseUrl = String(p.baseUrl || '').trim().replace(/\/+$/, '');
    o.authVar = AUTH_VARS.includes(p.authVar) ? p.authVar : 'ANTHROPIC_AUTH_TOKEN';
    for (const k of ['model', 'opus', 'sonnet', 'haiku', 'small']) if (p[k] && String(p[k]).trim()) o[k] = String(p[k]).trim();
    o.extraEnv = cleanExtraEnv(p.extraEnv, [...AUTH_VARS, 'ANTHROPIC_BASE_URL']);
  }
  if (o.kind === 'agy' || o.kind === 'agy-api') {
    if (o.kind === 'agy-api') o.baseUrl = String(p.baseUrl || '').trim().replace(/\/+$/, '');
    if (p.model && String(p.model).trim()) o.model = String(p.model).trim();
    if (p.effort && AGY_EFFORTS.includes(String(p.effort).trim())) o.effort = String(p.effort).trim();
    if (Array.isArray(p.extraModels)) {
      const m = [...new Set(p.extraModels.map((x) => String(x || '').trim()).filter(Boolean))];
      if (m.length) o.extraModels = m;
    }
    o.extraEnv = cleanExtraEnv(p.extraEnv, ['GEMINI_API_KEY', 'GOOGLE_GEMINI_BASE_URL']);
  }
  if (o.kind === 'opencode') {
    if (p.baseUrl && String(p.baseUrl).trim()) o.baseUrl = String(p.baseUrl).trim().replace(/\/+$/, '');
    if (p.providerKey && String(p.providerKey).trim()) o.providerKey = slug(p.providerKey);
    if (p.model && String(p.model).trim()) o.model = String(p.model).trim();
    if (p.useApiKey) o.useApiKey = true;
    if (Array.isArray(p.extraModels)) {
      const m = [...new Set(p.extraModels.map((x) => String(x || '').trim()).filter(Boolean))];
      if (m.length) o.extraModels = m;
    }
    o.extraEnv = cleanExtraEnv(p.extraEnv, ['OPENCODE_CONFIG', 'OPENCODE_OPSDECK_API_KEY']);
  }
  if (o.kind === 'launcher') {
    o.cmd = String(p.cmd || '').trim();
    if (p.cli === 'agy' || p.cli === 'opencode') o.cli = p.cli;
  }
  if (p.note) o.note = String(p.note);
  return o;
}

function validateUrl(url) {
  const e = [];
  if (!/^https?:\/\/[^\s/]+/i.test(url || '')) e.push('адрес должен начинаться с http:// или https://');
  if (/^http:\/\//i.test(url || '') && !/^http:\/\/(localhost|127\.|\[::1\])/i.test(url)) e.push('токен по http:// уйдёт открытым текстом, используйте https://');
  return e;
}

function validate(p) {
  const e = [];
  if (!p.name) e.push('нужно название');
  if (p.kind === 'endpoint') e.push(...validateUrl(p.baseUrl));
  if (p.kind === 'agy-api' && p.baseUrl) e.push(...validateUrl(p.baseUrl));
  if (p.kind === 'opencode' && p.baseUrl) {
    if (p.useApiKey) e.push(...validateUrl(p.baseUrl));
    else if (!/^https?:\/\/[^\s/]+/i.test(p.baseUrl)) e.push('адрес должен начинаться с http:// или https://');
  }
  if (p.kind === 'launcher' && !p.cmd) e.push('нужен путь к скрипту запуска');
  return e;
}

// Environment for one AI tab (token excluded).
function envFor(p) {
  if (!p) return {};
  if (p.kind === 'endpoint') {
    const env = { ANTHROPIC_BASE_URL: p.baseUrl };
    if (p.model) env.ANTHROPIC_MODEL = p.model;
    if (p.opus) env.ANTHROPIC_DEFAULT_OPUS_MODEL = p.opus;
    if (p.sonnet) env.ANTHROPIC_DEFAULT_SONNET_MODEL = p.sonnet;
    if (p.haiku) env.ANTHROPIC_DEFAULT_HAIKU_MODEL = p.haiku;
    if (p.small) env.ANTHROPIC_SMALL_FAST_MODEL = p.small;
    env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = '1';
    return { ...env, ...(p.extraEnv || {}) };
  }
  if (p.kind === 'agy-api') {
    const env = {};
    if (p.baseUrl) env.GOOGLE_GEMINI_BASE_URL = p.baseUrl;
    return { ...env, ...(p.extraEnv || {}) };
  }
  if (p.kind === 'agy') return { ...(p.extraEnv || {}) };
  if (p.kind === 'opencode') return { ...(p.extraEnv || {}) };
  return {};
}

// Per-tab opencode.json (passed via OPENCODE_CONFIG so the user's global ~/.config/opencode/opencode.json is untouched).
// Never embeds raw API keys: uses {env:OPENCODE_OPSDECK_API_KEY} populated by the per-tab launcher from the encrypted store.
function opencodeModelRef(p, modelOverride) {
  const m = String(modelOverride !== undefined ? modelOverride : (p && p.model) || '').trim();
  if (!m) return '';
  if (p && p.baseUrl) {
    const pk = p.providerKey || slug(p.id || p.name) || 'custom';
    return m.includes('/') && m.startsWith(pk + '/') ? m : pk + '/' + m;
  }
  return m;
}
function opencodeConfig(p, { modelOverride } = {}) {
  if (!p || p.kind !== 'opencode') return null;
  const obj = { $schema: 'https://opencode.ai/config.json' };
  const activeModel = String(modelOverride !== undefined ? modelOverride : (p.model || '')).trim();
  if (p.baseUrl) {
    const pk = p.providerKey || slug(p.id || p.name) || 'custom';
    const base = p.baseUrl.replace(/\/+$/, '');
    const baseURL = /\/v1$/i.test(base) ? base : base + '/v1';
    const stripPk = (x) => (x.startsWith(pk + '/') ? x.slice(pk.length + 1) : x);
    const modelIds = [...new Set([activeModel, p.model, ...(p.extraModels || [])].map((x) => stripPk(String(x || '').trim())).filter(Boolean))];
    const models = {};
    for (const id of modelIds) models[id] = { name: id };
    const options = { baseURL };
    if (p.useApiKey) options.apiKey = '{env:OPENCODE_OPSDECK_API_KEY}';
    obj.provider = {
      [pk]: {
        npm: '@ai-sdk/openai-compatible',
        name: p.name || pk,
        options,
        models,
      },
    };
    if (activeModel) obj.model = pk + '/' + stripPk(activeModel);
  } else if (activeModel) {
    obj.model = activeModel;
  }
  return JSON.stringify(obj, null, 2) + '\n';
}

// Per-session settings.json for `agy --settings <file>` (never modifies ~/.gemini/antigravity-cli/settings.json).
function agySettings(p, { modelOverride } = {}) {
  if (!p || p.kind !== 'agy-api') return null;
  const obj = { modelProvider: 'gemini' };
  const base = (p.baseUrl || AGY_DEFAULT_BASE_URL).replace(/\/+$/, '');
  const activeModel = modelOverride !== undefined ? modelOverride : p.model;
  const extras = [...new Set([...(p.extraModels || []), ...(p.baseUrl && activeModel ? [activeModel] : [])])];
  if (extras.length) {
    obj.customModelsConfig = {
      customModels: extras.map((m) => ({
        modelName: `gemini-api://${base}/models/${m}`,
        label: m,
      })),
    };
  }
  return JSON.stringify(obj, null, 2) + '\n';
}

const psq = (s) => "'" + String(s).replace(/'/g, "''") + "'";
const shq = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";

// sh: the token from <id>.once (written by the app from the encrypted store, deleted at once), else from the plain <id>.token.
function readTokenSh(v, secretPath) {
  const once = String(secretPath).replace(/.token$/, '') + '.once';
  return `if [ -f ${shq(once)} ]; then ${v}="$(cat ${shq(once)})"; rm -f ${shq(once)}; else ${v}="$(cat ${shq(secretPath)} 2>/dev/null)"; fi`;
}

// Script that sets the environment, reads the token and runs claude, agy or opencode with the given arguments.
function renderLauncher(p, { platform, secretPath, settingsPath, modelOverride, claudeCmd = 'claude', agyCmd = 'agy', opencodeCmd = 'opencode' }) {
  const env = envFor(p);
  if (p.kind === 'opencode') {
    const fixed = [];
    const modelRef = opencodeModelRef(p, modelOverride);
    if (modelRef) fixed.push('--model', modelRef);
    if (platform === 'win32') {
      const L = ["$ErrorActionPreference = 'Stop'"];
      if (p.useApiKey && secretPath) {
        L.push(`$sec = Get-Content -Raw -LiteralPath ${psq(secretPath)} | ConvertTo-SecureString`);
        L.push('$b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)');
        L.push('$env:OPENCODE_OPSDECK_API_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b)');
        L.push('[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b)');
      }
      if (settingsPath) L.push(`$env:OPENCODE_CONFIG = ${psq(settingsPath)}`);
      for (const [k, v] of Object.entries(env)) L.push(`$env:${k} = ${psq(v)}`);
      const fargs = fixed.map(psq).join(' ');
      L.push(`& ${psq(opencodeCmd)}${fargs ? ' ' + fargs : ''} @args`);
      L.push('exit $LASTEXITCODE');
      return L.join('\r\n') + '\r\n';
    }
    const L = ['#!/bin/sh'];
    if (p.useApiKey && secretPath) L.push(readTokenSh('OPENCODE_OPSDECK_API_KEY', secretPath) + '; export OPENCODE_OPSDECK_API_KEY');
    if (settingsPath) L.push(`OPENCODE_CONFIG=${shq(settingsPath)}; export OPENCODE_CONFIG`);
    for (const [k, v] of Object.entries(env)) L.push(`${k}=${shq(v)}; export ${k}`);
    const fargs = fixed.map(shq).join(' ');
    L.push(`exec ${shq(opencodeCmd)}${fargs ? ' ' + fargs : ''} "$@"`);
    return L.join('\n') + '\n';
  }
  if (p.kind === 'agy-api' || p.kind === 'agy') {
    const fixed = [];
    if (p.kind === 'agy-api' && settingsPath) fixed.push('--settings', settingsPath);
    const activeModel = modelOverride !== undefined ? modelOverride : p.model;
    if (activeModel) fixed.push('--model', activeModel);
    if (p.effort) fixed.push('--effort', p.effort);
    if (platform === 'win32') {
      const L = ["$ErrorActionPreference = 'Stop'"];
      if (p.kind === 'agy-api') {
        L.push(`$sec = Get-Content -Raw -LiteralPath ${psq(secretPath)} | ConvertTo-SecureString`);
        L.push('$b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)');
        L.push('$env:GEMINI_API_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b)');
        L.push('[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b)');
      }
      for (const [k, v] of Object.entries(env)) L.push(`$env:${k} = ${psq(v)}`);
      const fargs = fixed.map(psq).join(' ');
      L.push(`& ${psq(agyCmd)}${fargs ? ' ' + fargs : ''} @args`);
      L.push('exit $LASTEXITCODE');
      return L.join('\r\n') + '\r\n';
    }
    const L = ['#!/bin/sh'];
    if (p.kind === 'agy-api') L.push(readTokenSh('GEMINI_API_KEY', secretPath) + '; export GEMINI_API_KEY');
    for (const [k, v] of Object.entries(env)) L.push(`${k}=${shq(v)}; export ${k}`);
    const fargs = fixed.map(shq).join(' ');
    L.push(`exec ${shq(agyCmd)}${fargs ? ' ' + fargs : ''} "$@"`);
    return L.join('\n') + '\n';
  }
  const other = AUTH_VARS.find((v) => v !== p.authVar);
  if (platform === 'win32') {
    const L = ["$ErrorActionPreference = 'Stop'"];
    L.push(`$sec = Get-Content -Raw -LiteralPath ${psq(secretPath)} | ConvertTo-SecureString`);
    L.push('$b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)');
    L.push(`$env:${p.authVar} = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b)`);
    L.push('[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b)');
    L.push(`Remove-Item Env:${other} -ErrorAction SilentlyContinue`);
    for (const [k, v] of Object.entries(env)) L.push(`$env:${k} = ${psq(v)}`);
    L.push(`& ${psq(claudeCmd)} @args`);
    L.push('exit $LASTEXITCODE');
    return L.join('\r\n') + '\r\n';
  }
  const L = ['#!/bin/sh', readTokenSh(p.authVar, secretPath) + `; export ${p.authVar}`, `unset ${other}`];
  for (const [k, v] of Object.entries(env)) L.push(`${k}=${shq(v)}; export ${k}`);
  L.push(`exec ${shq(claudeCmd)} "$@"`);
  return L.join('\n') + '\n';
}

// Command (program + args) that starts a tab's claude or agy through the provider.
function launchSpec(p, { platform, scriptPath } = {}) {
  if (p && p.kind === 'codex') return { command: 'codex', prefix: [] };
  if (!p || p.kind === 'official') return { command: 'claude', prefix: [] };
  if (p.kind === 'agy') {
    if (scriptPath) {
      if (platform === 'win32') return { command: 'powershell', prefix: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath] };
      return { command: 'sh', prefix: [scriptPath] };
    }
    const prefix = [];
    if (p.model) prefix.push('--model', p.model);
    if (p.effort) prefix.push('--effort', p.effort);
    return { command: 'agy', prefix };
  }
  if (p.kind === 'opencode') {
    if (scriptPath) {
      if (platform === 'win32') return { command: 'powershell', prefix: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath] };
      return { command: 'sh', prefix: [scriptPath] };
    }
    const prefix = [];
    const modelRef = opencodeModelRef(p);
    if (modelRef) prefix.push('--model', modelRef);
    return { command: 'opencode', prefix };
  }
  if (p.kind === 'launcher') return { command: p.cmd || 'claude', prefix: [] };
  if (platform === 'win32') return { command: 'powershell', prefix: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath] };
  return { command: 'sh', prefix: [scriptPath] };
}

// Unified CLI argument builder for `claude`, `agy` and `opencode`.
function cliArgs(p, { resumeId, extraDirs = [], sessionId, prompt, print = false, model } = {}) {
  const cli = cliOf(p);
  const a = [];
  if (cli === 'codex') {
    if (print) a.push('exec', '--skip-git-repo-check');
    if (model || p.model) a.push('--model', model || p.model);
    for (const dir of extraDirs || []) if (dir) a.push('--add-dir', dir);
    if (resumeId) a.push('resume', resumeId);
    if (prompt) a.push('--', prompt);
    return a;
  }
  if (cli === 'opencode') {
    if (print) a.push('run');
    if (model) a.push('--model', opencodeModelRef(p, model));
    if (resumeId) a.push('--session', resumeId);
    if (prompt) {
      if (print) a.push(prompt);
      else a.push('--prompt', prompt);
    }
    return a;
  }
  if (model) a.push('--model', model);
  if (resumeId) a.push('--resume', resumeId);
  for (const d of extraDirs || []) if (d) a.push('--add-dir', d);
  if (sessionId && cli === 'claude' && (!p || p.kind !== 'launcher')) a.push('--session-id', sessionId);
  if (prompt) {
    if (print) a.push('-p', prompt);
    else if (cli === 'agy') a.push('-i', prompt);
    else a.push(prompt);
  }
  return a;
}

// Only the script path is typed into the terminal. The native CLI receives
// the developer instructions as configuration, outside the conversation.
function codexPersonaLauncher(command, args, instructions, platform) {
  const text = String(instructions).replace(/'/g, '’').replace(/"/g, '”').replace(/\s+/gu, ' ').trim();
  const argv = ['-c', "developer_instructions='" + text + "'", ...args];
  if (platform === 'win32') {
    return '\uFEFF& ' + [command, ...argv].map(psq).join(' ') + '\r\nexit $LASTEXITCODE\r\n';
  }
  return '#!/bin/sh\nexec ' + [command, ...argv].map(shq).join(' ') + '\n';
}

function testBody(p) {
  return JSON.stringify({ model: p.model || p.sonnet || 'claude-sonnet-4-5', max_tokens: 1, messages: [{ role: 'user', content: 'ping' }] });
}

// Script printing "HTTP <code>" and the start of the reply for connection testing.
function renderTest(p, { platform, secretPath }) {
  if (p.kind === 'agy-api') {
    const url = (p.baseUrl || AGY_DEFAULT_BASE_URL).replace(/\/+$/, '') + '/v1beta/models';
    if (platform === 'win32') {
      return [
        "$ErrorActionPreference = 'Stop'",
        `$sec = Get-Content -Raw -LiteralPath ${psq(secretPath)} | ConvertTo-SecureString`,
        '$b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)',
        '$tok = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b)',
        '[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b)',
        "$h = @{ 'x-goog-api-key' = $tok }",
        'try {',
        `  $r = Invoke-WebRequest -UseBasicParsing -Method Get -Uri ${psq(url)} -Headers $h -TimeoutSec 30`,
        '  "HTTP " + $r.StatusCode; $r.Content.Substring(0, [Math]::Min(300, $r.Content.Length))',
        '} catch {',
        '  $res = $_.Exception.Response',
        '  if ($res) { "HTTP " + [int]$res.StatusCode; try { $t = (New-Object IO.StreamReader($res.GetResponseStream())).ReadToEnd(); $t.Substring(0, [Math]::Min(300, $t.Length)) } catch {} }',
        '  else { "ERR " + $_.Exception.Message }',
        '}',
      ].join('\r\n') + '\r\n';
    }
    return [
      '#!/bin/sh',
      readTokenSh('TOK', secretPath),
      `curl -sS -m 30 -w '\\nHTTP %{http_code}\\n' -K - ${shq(url)} <<EOF`,
      'header = "x-goog-api-key: $TOK"',
      'EOF',
    ].join('\n') + '\n';
  }
  const url = p.baseUrl + '/v1/messages';
  const hdr = p.authVar === 'ANTHROPIC_API_KEY' ? 'x-api-key' : 'Authorization';
  const pre = p.authVar === 'ANTHROPIC_API_KEY' ? '' : 'Bearer ';
  if (platform === 'win32') {
    return [
      "$ErrorActionPreference = 'Stop'",
      `$sec = Get-Content -Raw -LiteralPath ${psq(secretPath)} | ConvertTo-SecureString`,
      '$b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)',
      '$tok = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b)',
      '[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b)',
      `$h = @{ ${psq(hdr)} = ${psq(pre)} + $tok; 'anthropic-version' = '2023-06-01'; 'content-type' = 'application/json' }`,
      `$body = ${psq(testBody(p))}`,
      'try {',
      `  $r = Invoke-WebRequest -UseBasicParsing -Method Post -Uri ${psq(url)} -Headers $h -Body $body -TimeoutSec 30`,
      '  "HTTP " + $r.StatusCode; $r.Content.Substring(0, [Math]::Min(300, $r.Content.Length))',
      '} catch {',
      '  $res = $_.Exception.Response',
      '  if ($res) { "HTTP " + [int]$res.StatusCode; try { $t = (New-Object IO.StreamReader($res.GetResponseStream())).ReadToEnd(); $t.Substring(0, [Math]::Min(300, $t.Length)) } catch {} }',
      '  else { "ERR " + $_.Exception.Message }',
      '}',
    ].join('\r\n') + '\r\n';
  }
  return [
    '#!/bin/sh',
    readTokenSh('TOK', secretPath),
    `curl -sS -m 30 -w '\\nHTTP %{http_code}\\n' -K - ${shq(url)} <<EOF`,
    `header = "${hdr}: ${pre}$TOK"`,
    'header = "anthropic-version: 2023-06-01"',
    'header = "content-type: application/json"',
    `data = ${JSON.stringify(testBody(p)).replace(/\$/g, '\\$')}`,
    'EOF',
  ].join('\n') + '\n';
}

// Script that fetches the full JSON list of available models for API-key providers without leaking the token.
function renderModelsFetch(p, { platform, secretPath }) {
  const isAgy = p.kind === 'agy-api';
  const url = isAgy
    ? (p.baseUrl || AGY_DEFAULT_BASE_URL).replace(/\/+$/, '') + '/v1beta/models?pageSize=100'
    : p.baseUrl.replace(/\/+$/, '') + '/v1/models';
  const hdr = isAgy ? 'x-goog-api-key' : (p.authVar === 'ANTHROPIC_API_KEY' ? 'x-api-key' : 'Authorization');
  const pre = isAgy || p.authVar === 'ANTHROPIC_API_KEY' ? '' : 'Bearer ';
  if (platform === 'win32') {
    const extraHdr = isAgy ? '' : "; 'anthropic-version' = '2023-06-01'";
    return [
      "$ErrorActionPreference = 'Stop'",
      `$sec = Get-Content -Raw -LiteralPath ${psq(secretPath)} | ConvertTo-SecureString`,
      '$b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)',
      '$tok = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b)',
      '[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b)',
      `$h = @{ ${psq(hdr)} = ${psq(pre)} + $tok${extraHdr} }`,
      `$r = Invoke-WebRequest -UseBasicParsing -Method Get -Uri ${psq(url)} -Headers $h -TimeoutSec 20`,
      '$r.Content',
    ].join('\r\n') + '\r\n';
  }
  return [
    '#!/bin/sh',
    readTokenSh('TOK', secretPath),
    `curl -sS -m 20 -K - ${shq(url)} <<EOF`,
    `header = "${hdr}: ${pre}$TOK"`,
    ...(isAgy ? [] : ['header = "anthropic-version: 2023-06-01"']),
    'EOF',
  ].join('\n') + '\n';
}

// Human verdict for the output of renderTest.
function interpretTest(out) {
  const text = String(out || '');
  const m = /HTTP\s+(\d{3})/.exec(text);
  if (!m) return { ok: false, text: 'Нет ответа: ' + text.trim().slice(0, 200) };
  const code = +m[1];
  if (code === 400 && /API_KEY_INVALID|API key not valid/i.test(text)) {
    return { ok: false, code, text: 'Ключ API не принят (400). Проверьте GEMINI_API_KEY.' };
  }
  const hint = {
    200: 'Работает: endpoint отвечает и токен принят.',
    400: 'Endpoint отвечает, но запрос отклонён, проверьте название модели.',
    401: 'Токен не принят (401). Проверьте токен и тип заголовка.',
    403: 'Доступ запрещён (403): токен без прав или endpoint ограничен.',
    404: 'Адрес не найден (404): проверьте базовый URL (часто нужен путь вроде /api/anthropic).',
    429: 'Лимит запросов (429), endpoint и токен рабочие.',
  }[code] || (code >= 500 ? 'Ошибка на стороне провайдера (' + code + ').' : 'Ответ ' + code + '.');
  return { ok: code === 200 || code === 429, code, text: hint };
}

/* ---------- model discovery and switching helpers ---------- */

// `agy models` outputs tab-separated lines: "<slug>\t<Display Name>".
function parseAgyModels(out) {
  const res = []; const seen = new Set();
  for (const raw of String(out || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || /^fetching\b/i.test(line)) continue;
    const m = /^([a-z0-9][a-z0-9._:/-]*)\s+(.+)$/i.exec(line);
    if (!m) continue;
    const id = m[1].trim(), label = m[2].trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    res.push({ id, label });
  }
  return res;
}

// Gemini GET /v1beta/models JSON -> [{ id, label }]
function parseGeminiModelsJson(text) {
  let j; try { j = JSON.parse(String(text || '')); } catch (e) { return []; }
  const arr = Array.isArray(j && j.models) ? j.models : [];
  const res = []; const seen = new Set();
  for (const m of arr) {
    if (!m || !m.name) continue;
    const methods = m.supportedGenerationMethods || [];
    if (methods.length && !methods.includes('generateContent')) continue;
    const id = String(m.name).replace(/^models\//, '').trim();
    if (!id || /embedding|aqa|imagen|veo|tts/i.test(id) || seen.has(id)) continue;
    seen.add(id);
    res.push({ id, label: m.displayName ? String(m.displayName).trim() : id });
  }
  return res;
}

// Anthropic / OpenAI-compatible GET /v1/models JSON -> [{ id, label }]
function parseEndpointModelsJson(text) {
  let j; try { j = JSON.parse(String(text || '')); } catch (e) { return []; }
  const arr = Array.isArray(j && j.data) ? j.data : (Array.isArray(j && j.models) ? j.models : []);
  const res = []; const seen = new Set();
  for (const m of arr) {
    const id = String((m && (m.id || m.name)) || '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    res.push({ id, label: (m && (m.display_name || m.displayName)) ? String(m.display_name || m.displayName).trim() : id });
  }
  return res;
}

// `opencode models` outputs lines like "provider/model-id"
function parseOpencodeModels(out) {
  const res = []; const seen = new Set();
  for (const raw of String(out || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || /\s/.test(line) || !line.includes('/')) continue;
    if (seen.has(line)) continue;
    seen.add(line);
    res.push({ id: line, label: line });
  }
  return res;
}

// Merge provider-configured models, fetched models and built-in presets into one deduplicated list.
function modelsForProvider(p, fetched = []) {
  const out = []; const seen = new Set();
  const add = (id, label, group) => {
    id = String(id || '').trim();
    if (!id || seen.has(id)) return;
    seen.add(id);
    out.push({ id, label: label || id, group: group || '' });
  };
  const cli = cliOf(p);
  if (cli === 'codex') {
    if (p.model) add(p.model, p.model, 'Codex');
    return out;
  }
  if (cli === 'opencode') {
    if (p && p.model) add(p.model, p.model + ' (по умолчанию)', 'Провайдер');
    for (const m of (p && p.extraModels) || []) add(m, m, 'Провайдер');
    for (const m of fetched || []) add(m.id, m.label, 'OpenCode');
    return out;
  }
  if (p && p.kind === 'endpoint') {
    for (const [k, tag] of [['model', 'основная'], ['opus', 'opus'], ['sonnet', 'sonnet'], ['haiku', 'haiku'], ['small', 'быстрая']]) {
      if (p[k]) add(p[k], p[k] + ' (' + tag + ')', 'Провайдер');
    }
    for (const m of fetched || []) add(m.id, m.label, 'Доступные на endpoint');
    for (const m of CLAUDE_DEFAULT_MODELS) add(m.id, m.label, 'Псевдонимы Claude');
    return out;
  }
  if (p && p.kind === 'agy-api') {
    if (p.model) add(p.model, p.model + ' (по умолчанию)', 'Провайдер');
    for (const m of p.extraModels || []) add(m, m, 'Провайдер');
    for (const m of fetched || []) add(m.id, m.label, 'Gemini API');
    if (!(fetched && fetched.length)) for (const m of AGY_API_DEFAULT_MODELS) add(m.id, m.label, 'Gemini API');
    return out;
  }
  if (cli === 'agy') {
    if (p && p.model) add(p.model, p.model + ' (по умолчанию)', 'Провайдер');
    for (const m of fetched || []) add(m.id, m.label, 'Antigravity');
    return out;
  }
  if (p && p.model) add(p.model, p.model, 'Настройки');
  for (const m of fetched || []) add(m.id, m.label, 'Доступные');
  for (const m of CLAUDE_DEFAULT_MODELS) add(m.id, m.label, 'Claude');
  return out;
}

/* ---------- "continue on another provider / cross-CLI handoff": brief + full history ---------- */

function textOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter((c) => c && c.type === 'text' && typeof c.text === 'string').map((c) => c.text).join('\n');
}
const noise = (t) => !t.trim() || /^<(system-reminder|command-|local-command|ide_)/.test(t.trim()) || /^\[Request interrupted/.test(t.trim());
const clip = (t, n) => { t = String(t || '').replace(/\s+\n/g, '\n').trim(); return t.length > n ? t.slice(0, n) + '…' : t; };

function cleanAgyUserText(raw) {
  let s = String(raw || '');
  const m = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i.exec(s);
  if (m) s = m[1];
  s = s.replace(/<(?:ADDITIONAL_METADATA|USER_SETTINGS_CHANGE)>[\s\S]*?<\/(?:ADDITIONAL_METADATA|USER_SETTINGS_CHANGE)>/gi, '');
  return s.trim();
}
function unquoteToolArg(v) {
  const s = String(v || '').trim();
  if (!s) return '';
  if (s.startsWith('"') && s.endsWith('"')) { try { return JSON.parse(s); } catch (e) { return s.slice(1, -1); } }
  return s;
}

function parseClaudeMessages(jsonl, title = '') {
  const msgs = []; const files = []; let aiTitle = title; let cwd = '';
  for (const line of String(jsonl || '').split('\n')) {
    if (!line.trim()) continue;
    let r; try { r = JSON.parse(line); } catch (e) { continue; }
    if (r.cwd && !cwd) cwd = r.cwd;
    if (r.type === 'ai-title' && r.aiTitle) aiTitle = r.aiTitle;
    const role = r.type === 'user' || r.type === 'assistant' ? r.type : null;
    if (!role || !r.message) continue;
    const c = r.message.content;
    if (Array.isArray(c)) for (const part of c) {
      if (part && part.type === 'tool_use' && part.input) {
        const f = part.input.file_path || part.input.path;
        if (f && /^(Edit|Write|MultiEdit|NotebookEdit)$/.test(part.name || '')) files.push(f);
      }
    }
    const t = textOf(c);
    if (noise(t)) continue;
    msgs.push({ role, text: t });
  }
  return { msgs, files: [...new Set(files.reverse())], title: aiTitle, cwd };
}

function parseAgyMessages(jsonl, title = '') {
  const msgs = []; const files = []; let cwd = ''; let lastModel = '';
  for (const line of String(jsonl || '').split('\n')) {
    if (!line.trim()) continue;
    let r; try { r = JSON.parse(line); } catch (e) { continue; }
    if (r.type === 'USER_INPUT' && r.content) {
      const t = cleanAgyUserText(r.content);
      if (t) msgs.push({ role: 'user', text: t });
    } else if (r.type === 'PLANNER_RESPONSE') {
      if (r.model) lastModel = r.model;
      if (Array.isArray(r.tool_calls)) {
        for (const tc of r.tool_calls) {
          if (!tc || !tc.args) continue;
          const p = unquoteToolArg(tc.args.Path || tc.args.path || tc.args.file_path || '');
          if (p && /^(edit_file|write_file|replace_file_content|multi_replace_file_content|write_to_file)$/i.test(tc.name || '')) {
            files.push(p);
          }
        }
      }
      if (typeof r.content === 'string' && r.content.trim()) {
        msgs.push({ role: 'assistant', text: r.content.trim() });
      }
    }
  }
  return { msgs, files: [...new Set(files.reverse())], title, cwd, model: lastModel };
}

function parseOpencodeMessages(raw, title = '') {
  const msgs = []; const files = []; let cwd = ''; let aiTitle = title; let lastModel = '';
  let j; try { j = JSON.parse(String(raw || '')); } catch (e) { return { msgs, files, title: aiTitle, cwd, model: lastModel }; }
  const info = j.info || j.session || {};
  if (info.title && !aiTitle) aiTitle = String(info.title);
  if (info.directory || info.cwd) cwd = String(info.directory || info.cwd);
  const arr = Array.isArray(j.messages) ? j.messages : [];
  for (const m of arr) {
    if (!m) continue;
    const mi = m.info || m;
    const role = mi.role === 'user' || mi.role === 'assistant' ? mi.role : null;
    if (mi.modelID || mi.model) lastModel = String(mi.modelID || mi.model);
    if (!role) continue;
    const parts = Array.isArray(m.parts) ? m.parts : (typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : []);
    const texts = [];
    for (const part of parts) {
      if (!part) continue;
      if (part.type === 'text' && typeof part.text === 'string' && part.text.trim()) texts.push(part.text.trim());
      if (part.type === 'tool' && part.state && part.state.input) {
        const fp = part.state.input.filePath || part.state.input.file_path || part.state.input.path;
        if (fp && /edit|write|patch/i.test(String(part.tool || ''))) files.push(String(fp));
      }
    }
    const joined = texts.join('\n').trim();
    if (joined) msgs.push({ role, text: joined });
  }
  return { msgs, files: [...new Set(files.reverse())], title: aiTitle, cwd, model: lastModel };
}

// Rich handoff package: brief (fits cleanly in initial prompt reading) + optional full history file.
function handoffBundle(jsonl, { cli = 'claude', title = '', cwd = '', branch = '', sessionId = '', fullPath = '', artifacts = [], turns = 20, perTurn = 1400, maxChars = 28000 } = {}) {
  const parsed = cli === 'agy' ? parseAgyMessages(jsonl, title) : cli === 'opencode' ? parseOpencodeMessages(jsonl, title) : parseClaudeMessages(jsonl, title);
  const srcLabel = cli === 'agy' ? 'Antigravity CLI' : cli === 'opencode' ? 'OpenCode' : 'Claude Code';
  const asstLabel = cli === 'agy' ? 'Antigravity' : cli === 'opencode' ? 'OpenCode' : 'Claude';
  const firstUser = parsed.msgs.find((m) => m.role === 'user');
  const tail = parsed.msgs.slice(-turns);
  const truncated = parsed.msgs.length > turns || parsed.msgs.some((m) => m.text.length > perTurn);

  let out = '# Передача контекста между сессиями\n\n';
  out += `Это контекст предыдущей сессии ${srcLabel}. Прочитай его и продолжи работу с того места, где она остановилась. Если чего-то не хватает, уточни у пользователя, не додумывай.\n\n`;
  if (parsed.title || title) out += '**О чём сессия:** ' + (parsed.title || title) + '\n';
  out += '**Источник:** ' + srcLabel + (sessionId ? ' (' + sessionId + ')' : '') + '\n';
  if (cwd || parsed.cwd) out += '**Рабочая папка:** ' + (cwd || parsed.cwd) + '\n';
  if (branch) out += '**Ветка git:** ' + branch + '\n';
  if (fullPath && truncated) out += '**Полная история диалога:** ' + fullPath + ' (прочитай при необходимости)\n';
  out += '\n';
  if (firstUser) out += '## Исходная задача\n\n' + clip(firstUser.text, 2000) + '\n\n';
  const uniq = parsed.files.slice(0, 40);
  if (uniq.length) out += '## Изменённые файлы\n\n' + uniq.map((f) => '- ' + f).join('\n') + '\n\n';
  if (artifacts && artifacts.length) out += '## Артефакты предыдущей сессии\n\n' + artifacts.slice(0, 20).map((f) => '- ' + f).join('\n') + '\n\n';
  out += `## Последние сообщения (${tail.length} из ${parsed.msgs.length})\n\n`;
  for (const m of tail) out += (m.role === 'user' ? '**Пользователь:** ' : `**${asstLabel}:** `) + clip(m.text, perTurn) + '\n\n';
  if (out.length > maxChars) out = out.slice(0, maxChars) + '\n…(обрезано; полная история доступна в файле выше)\n';

  let full = `# Полная история сессии (${srcLabel})\n\n`;
  if (parsed.title || title) full += '**Сессия:** ' + (parsed.title || title) + '\n';
  if (cwd || parsed.cwd) full += '**Папка:** ' + (cwd || parsed.cwd) + '\n';
  full += '\n';
  parsed.msgs.forEach((m, i) => {
    full += `### ${i + 1}. ${m.role === 'user' ? 'Пользователь' : asstLabel}\n\n${m.text}\n\n`;
  });

  return { brief: out, full, truncated, turnsCount: parsed.msgs.length, filesCount: parsed.files.length };
}

function handoffBrief(jsonl, { turns = 10, perTurn = 700, maxChars = 12000, title = '', cli = 'claude' } = {}) {
  const parsed = cli === 'agy' ? parseAgyMessages(jsonl, title) : cli === 'opencode' ? parseOpencodeMessages(jsonl, title) : parseClaudeMessages(jsonl, title);
  const asstLabel = cli === 'agy' ? 'Antigravity' : cli === 'opencode' ? 'OpenCode' : 'Claude';
  const firstUser = parsed.msgs.find((m) => m.role === 'user');
  const tail = parsed.msgs.slice(-turns);
  let out = '# Передача контекста между провайдерами\n\n';
  out += 'Это краткая выжимка предыдущей сессии ' + (cli === 'agy' ? 'Antigravity CLI' : cli === 'opencode' ? 'OpenCode' : 'Claude Code') + '. Прочитай её и продолжи работу с того места, где она остановилась. Если чего-то не хватает, уточни у пользователя, не додумывай.\n\n';
  if (parsed.title) out += '**О чём сессия:** ' + parsed.title + '\n\n';
  if (firstUser) out += '## Исходная задача\n\n' + clip(firstUser.text, 1500) + '\n\n';
  const uniq = parsed.files.slice(0, 20);
  if (uniq.length) out += '## Недавно изменённые файлы\n\n' + uniq.map((f) => '- ' + f).join('\n') + '\n\n';
  out += '## Последние сообщения\n\n';
  for (const m of tail) out += (m.role === 'user' ? '**Пользователь:** ' : `**${asstLabel}:** `) + clip(m.text, perTurn) + '\n\n';
  if (out.length > maxChars) out = out.slice(0, maxChars) + '\n…(обрезано)\n';
  return out;
}

module.exports = {
  AUTH_VARS, AGY_DEFAULT_BASE_URL, AGY_EFFORTS, CLAUDE_DEFAULT_MODELS, AGY_API_DEFAULT_MODELS,
  slug, cliOf, needsToken, defaultProviders, normalize, validate, envFor, agySettings, opencodeModelRef, opencodeConfig,
  renderLauncher, launchSpec, cliArgs, codexPersonaLauncher, renderTest, renderModelsFetch, interpretTest,
  parseAgyModels, parseOpencodeModels, parseGeminiModelsJson, parseEndpointModelsJson, modelsForProvider,
  cleanAgyUserText, parseClaudeMessages, parseAgyMessages, parseOpencodeMessages, handoffBrief, handoffBundle,
};
