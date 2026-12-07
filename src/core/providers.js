'use strict';
// Providers: where `claude` sends its requests. Pure functions, no I/O.
// kind: 'official' (plain `claude`), 'endpoint' (Anthropic-compatible URL + token, env set per tab),
//       'launcher' (a user script that sets everything itself).
// Tokens never live in state: the app stores them encrypted (DPAPI on Windows, 0600 file elsewhere)
// and the generated launcher reads them at start, so the token is never typed into a terminal.

const AUTH_VARS = ['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY'];

function slug(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9а-яё]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'prov'; }

function defaultProviders() {
  return {
    claude: { id: 'claude', name: 'Claude (официальный)', kind: 'official' },
  };
}

function normalize(p) {
  const o = { id: p.id || slug(p.name), name: String(p.name || '').trim(), kind: ['official', 'endpoint', 'launcher'].includes(p.kind) ? p.kind : 'endpoint' };
  if (o.kind === 'endpoint') {
    o.baseUrl = String(p.baseUrl || '').trim().replace(/\/+$/, '');
    o.authVar = AUTH_VARS.includes(p.authVar) ? p.authVar : 'ANTHROPIC_AUTH_TOKEN';
    for (const k of ['model', 'opus', 'sonnet', 'haiku', 'small']) if (p[k] && String(p[k]).trim()) o[k] = String(p[k]).trim();
    o.extraEnv = {};
    for (const [k, v] of Object.entries(p.extraEnv || {})) if (/^[A-Z][A-Z0-9_]*$/.test(k) && !AUTH_VARS.includes(k) && k !== 'ANTHROPIC_BASE_URL') o.extraEnv[k] = String(v);
  }
  if (o.kind === 'launcher') o.cmd = String(p.cmd || '').trim();
  if (p.note) o.note = String(p.note);
  return o;
}

function validate(p) {
  const e = [];
  if (!p.name) e.push('нужно название');
  if (p.kind === 'endpoint') {
    if (!/^https?:\/\/[^\s/]+/i.test(p.baseUrl || '')) e.push('адрес должен начинаться с http:// или https://');
    if (/^http:\/\//i.test(p.baseUrl || '') && !/^http:\/\/(localhost|127\.|\[::1\])/i.test(p.baseUrl)) e.push('токен по http:// уйдёт открытым текстом, используйте https://');
  }
  if (p.kind === 'launcher' && !p.cmd) e.push('нужен путь к скрипту запуска');
  return e;
}

// Environment for one claude tab (token excluded).
function envFor(p) {
  if (p.kind !== 'endpoint') return {};
  const env = { ANTHROPIC_BASE_URL: p.baseUrl };
  if (p.model) env.ANTHROPIC_MODEL = p.model;
  if (p.opus) env.ANTHROPIC_DEFAULT_OPUS_MODEL = p.opus;
  if (p.sonnet) env.ANTHROPIC_DEFAULT_SONNET_MODEL = p.sonnet;
  if (p.haiku) env.ANTHROPIC_DEFAULT_HAIKU_MODEL = p.haiku;
  if (p.small) env.ANTHROPIC_SMALL_FAST_MODEL = p.small;
  env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = '1';
  return { ...env, ...(p.extraEnv || {}) };
}

const psq = (s) => "'" + String(s).replace(/'/g, "''") + "'";
const shq = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";

// sh: the token from <id>.once (written by the app from the encrypted store, deleted at once), else from the plain <id>.token.
function readTokenSh(v, secretPath) {
  const once = String(secretPath).replace(/.token$/, '') + '.once';
  return `if [ -f ${shq(once)} ]; then ${v}="$(cat ${shq(once)})"; rm -f ${shq(once)}; else ${v}="$(cat ${shq(secretPath)} 2>/dev/null)"; fi`;
}
// Script that sets the environment, reads the token and runs claude with the given arguments.
function renderLauncher(p, { platform, secretPath, claudeCmd = 'claude' }) {
  const env = envFor(p);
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

// Command (program + args) that starts a tab's claude through the provider.
function launchSpec(p, { platform, scriptPath }) {
  if (!p || p.kind === 'official') return { command: 'claude', prefix: [] };
  if (p.kind === 'launcher') return { command: p.cmd || 'claude', prefix: [] };
  if (platform === 'win32') return { command: 'powershell', prefix: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath] };
  return { command: 'sh', prefix: [scriptPath] };
}

function testBody(p) {
  return JSON.stringify({ model: p.model || p.sonnet || 'claude-sonnet-4-5', max_tokens: 1, messages: [{ role: 'user', content: 'ping' }] });
}

// Script printing "HTTP <code>" and the start of the reply for POST /v1/messages.
function renderTest(p, { platform, secretPath }) {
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

// Human verdict for the output of renderTest.
function interpretTest(out) {
  const text = String(out || '');
  const m = /HTTP\s+(\d{3})/.exec(text);
  if (!m) return { ok: false, text: 'Нет ответа: ' + text.trim().slice(0, 200) };
  const code = +m[1];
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

/* ---------- "continue on another provider": brief built from a session file ---------- */

function textOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter((c) => c && c.type === 'text' && typeof c.text === 'string').map((c) => c.text).join('\n');
}
const noise = (t) => !t.trim() || /^<(system-reminder|command-|local-command|ide_)/.test(t.trim()) || /^\[Request interrupted/.test(t.trim());
const clip = (t, n) => { t = t.replace(/\s+\n/g, '\n').trim(); return t.length > n ? t.slice(0, n) + '…' : t; };

function handoffBrief(jsonl, { turns = 10, perTurn = 700, maxChars = 12000, title = '' } = {}) {
  const msgs = []; const files = []; let aiTitle = title;
  for (const line of String(jsonl).split('\n')) {
    if (!line.trim()) continue;
    let r; try { r = JSON.parse(line); } catch (e) { continue; }
    if (r.type === 'ai-title' && r.aiTitle) aiTitle = r.aiTitle;
    const role = r.type === 'user' || r.type === 'assistant' ? r.type : null;
    if (!role || !r.message) continue;
    const c = r.message.content;
    if (Array.isArray(c)) for (const part of c) {
      if (part && part.type === 'tool_use' && part.input) { const f = part.input.file_path || part.input.path; if (f && /^(Edit|Write|MultiEdit|NotebookEdit)$/.test(part.name || '')) files.push(f); }
    }
    const t = textOf(c);
    if (noise(t)) continue;
    msgs.push({ role, text: t });
  }
  const firstUser = msgs.find((m) => m.role === 'user');
  const tail = msgs.slice(-turns);
  let out = '# Передача контекста между провайдерами\n\n';
  out += 'Это краткая выжимка предыдущей сессии Claude Code. Прочитай её и продолжи работу с того места, где она остановилась. Если чего-то не хватает, уточни у пользователя, не додумывай.\n\n';
  if (aiTitle) out += '**О чём сессия:** ' + aiTitle + '\n\n';
  if (firstUser) out += '## Исходная задача\n\n' + clip(firstUser.text, 1500) + '\n\n';
  const uniq = [...new Set(files.reverse())].slice(0, 20);
  if (uniq.length) out += '## Недавно изменённые файлы\n\n' + uniq.map((f) => '- ' + f).join('\n') + '\n\n';
  out += '## Последние сообщения\n\n';
  for (const m of tail) out += (m.role === 'user' ? '**Пользователь:** ' : '**Claude:** ') + clip(m.text, perTurn) + '\n\n';
  if (out.length > maxChars) out = out.slice(0, maxChars) + '\n…(обрезано)\n';
  return out;
}

module.exports = { AUTH_VARS, slug, defaultProviders, normalize, validate, envFor, renderLauncher, launchSpec, renderTest, interpretTest, handoffBrief };
