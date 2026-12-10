'use strict';
// Claude Code configuration helpers: MCP list, skills, plugins, CLAUDE.md diff. Pure functions.

// `claude mcp list` prints "name: target - ✓ Connected" (or ✗ Failed / ! Needs authentication).
function parseMcpList(out) {
  const res = [];
  for (const raw of String(out || '').split(/\r?\n/)) {
    const line = raw.trim();
    const m = /^([^\s:][^:]*?):\s+(.*?)(?:\s+-\s+([✓✗!⚠].*|.*(?:Connected|Failed|authentication).*))?$/.exec(line);
    if (!m || /^(checking|no mcp)/i.test(line)) continue;
    const st = m[3] || '';
    res.push({ name: m[1].trim(), target: m[2].trim(), status: /connected/i.test(st) && !/not/i.test(st) ? 'ok' : /authentic/i.test(st) ? 'auth' : st ? 'fail' : 'unknown', raw: st });
  }
  return res;
}

function parseFrontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(String(text || ''));
  const o = {};
  if (!m) return o;
  let key = null;
  for (const ln of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z_-]+):\s*(.*)$/.exec(ln);
    if (kv) { key = kv[1]; o[key] = kv[2].replace(/^["']|["']$/g, '').replace(/^[>|]-?$/, ''); }
    else if (key && /^\s+\S/.test(ln)) o[key] = (o[key] + ' ' + ln.trim()).trim();
  }
  return o;
}
function skillInfo(dirName, skillMd) {
  const f = parseFrontmatter(skillMd);
  return { id: dirName, name: f.name || dirName, description: (f.description || '').slice(0, 300) };
}

// ~/.claude/settings.json -> enabled plugins and a few risk flags.
function parseSettings(text) {
  let j; try { j = JSON.parse(text); } catch (e) { return { ok: false, plugins: [], mcpAllow: [], hooks: 0, error: e.message }; }
  const plugins = Object.entries(j.enabledPlugins || {}).map(([id, on]) => ({ id, enabled: !!on }));
  const hooks = Object.values(j.hooks || {}).reduce((n, a) => n + (Array.isArray(a) ? a.length : 0), 0);
  return { ok: true, plugins, hooks, deny: (j.permissions && j.permissions.deny) || [], allow: (j.permissions && j.permissions.allow) || [], model: j.model || '' };
}
function setPluginEnabled(text, id, on) {
  const j = JSON.parse(text);
  j.enabledPlugins = j.enabledPlugins || {};
  j.enabledPlugins[id] = !!on;
  return JSON.stringify(j, null, 2) + '\n';
}

// `claude mcp add` arguments. transport: stdio | http | sse
function mcpAddArgs({ name, transport = 'stdio', target, scope = 'user', env = {}, headers = {} }) {
  if (!/^[A-Za-z0-9_.-]+$/.test(name || '')) throw new Error('имя: только латиница, цифры, _ . -');
  if (!target) throw new Error('нужна команда или URL');
  const a = ['mcp', 'add', '--scope', scope];
  if (transport !== 'stdio') a.push('--transport', transport);
  for (const [k, v] of Object.entries(env)) a.push('-e', k + '=' + v);
  for (const [k, v] of Object.entries(headers)) a.push('-H', k + ': ' + v);
  a.push(name);
  if (transport === 'stdio') { a.push('--'); a.push(...String(target).trim().split(/\s+/)); } else a.push(target);
  return a;
}

// `agy mcp add` arguments: flags must come before <name>. transport: stdio | http
function agyMcpAddArgs({ name, transport = 'stdio', target, env = {}, headers = {} }) {
  if (!/^[A-Za-z0-9_.-]+$/.test(name || '')) throw new Error('имя: только латиница, цифры, _ . -');
  if (!target) throw new Error('нужна команда или URL');
  const a = ['mcp', 'add'];
  if (transport && transport !== 'stdio') a.push('--type', transport === 'sse' ? 'http' : transport);
  for (const [k, v] of Object.entries(env)) a.push('-e', k + '=' + v);
  for (const [k, v] of Object.entries(headers)) a.push('-H', k + ': ' + v);
  a.push(name);
  if (transport === 'stdio') { a.push('--'); a.push(...String(target).trim().split(/\s+/)); } else a.push(target);
  return a;
}

// Line diff (LCS) -> [{t:' '|'+'|'-', s}], plus counts.
function lineDiff(a, b) {
  const x = String(a).split('\n'), y = String(b).split('\n');
  const n = x.length, m = y.length;
  const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = []; let i = 0, j = 0;
  while (i < n && j < m) {
    if (x[i] === y[j]) { out.push({ t: ' ', s: x[i] }); i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) out.push({ t: '-', s: x[i++] });
    else out.push({ t: '+', s: y[j++] });
  }
  while (i < n) out.push({ t: '-', s: x[i++] });
  while (j < m) out.push({ t: '+', s: y[j++] });
  return { lines: out, added: out.filter((o) => o.t === '+').length, removed: out.filter((o) => o.t === '-').length };
}
// Keep only changed lines with `ctx` lines of context.
function foldDiff(d, ctx = 2) {
  const keep = new Array(d.lines.length).fill(false);
  d.lines.forEach((l, i) => { if (l.t !== ' ') for (let k = Math.max(0, i - ctx); k <= Math.min(d.lines.length - 1, i + ctx); k++) keep[k] = true; });
  const out = []; let gap = false;
  d.lines.forEach((l, i) => { if (keep[i]) { out.push(l); gap = false; } else if (!gap) { out.push({ t: '…', s: '' }); gap = true; } });
  return out;
}

module.exports = { parseMcpList, parseFrontmatter, skillInfo, parseSettings, setPluginEnabled, mcpAddArgs, agyMcpAddArgs, lineDiff, foldDiff };
