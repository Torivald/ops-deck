'use strict';
// Saved commands: variables ($NAME, ${NAME}, {{NAME}}), .env files, folders, tags and which hosts a command is meant for.

// Names of variables used by the text. Lower-case shell variables ($i, $1) and shell specials are not treated as inputs: only UPPER_CASE names.
const VAR_RE = /\$\{([A-Z][A-Z0-9_]*)(?::[-=?+][^}]*)?\}|\$([A-Z][A-Z0-9_]*)\b|\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;
const SYSTEM = new Set(['HOME', 'PATH', 'USER', 'PWD', 'SHELL', 'LANG', 'TERM', 'HOSTNAME', 'UID', 'IFS', 'PS1', 'OLDPWD', 'LOGNAME', 'TMPDIR', 'EDITOR']);

function findVars(text) {
  const out = []; const seen = new Set(); VAR_RE.lastIndex = 0; let m;
  while ((m = VAR_RE.exec(String(text || '')))) {
    const name = m[1] || m[2] || m[3]; if (SYSTEM.has(name) || seen.has(name)) continue;
    // a variable the text assigns itself (NAME=...) is not an input
    if (new RegExp('(^|[\\s;&|(])' + name + '=').test(text) && !m[3]) continue;
    seen.add(name); out.push(name);
  }
  return out;
}

// KEY=value lines; # comments, `export KEY=value`, quotes around the value.
function parseEnv(text) {
  const out = {};
  for (const raw of String(text || '').split(/\r?\n/)) {
    const l = raw.trim(); if (!l || l.startsWith('#')) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(l); if (!m) continue;
    let v = m[2].trim();
    if (/^"[\s\S]*"$/.test(v) || /^'[\s\S]*'$/.test(v)) v = v.slice(1, -1); else v = v.replace(/\s+#.*$/, '');
    out[m[1]] = v;
  }
  return out;
}

const shq = (v) => "'" + String(v).replace(/'/g, "'\\''") + "'";
// {{NAME}} is replaced in the text; $NAME / ${NAME} are set as environment variables for the command with `export` lines placed before it
// (values never end up in the saved snippet; multi-line text stays as it is).
function applyVars(text, values, { shell = 'sh' } = {}) {
  let body = String(text); const exports = [];
  for (const name of findVars(text)) {
    if (values[name] === undefined) continue;
    const braces = new RegExp('\\{\\{\\s*' + name + '\\s*\\}\\}', 'g');
    if (braces.test(body)) { body = body.replace(braces, () => String(values[name])); continue; }
    exports.push(shell === 'powershell' ? '$env:' + name + " = '" + String(values[name]).replace(/'/g, "''") + "'" : 'export ' + name + '=' + shq(values[name]));
  }
  return exports.concat(body).join('\n');
}

// A command may be limited to hosts with a tag or in a group (empty = all hosts).
function appliesTo(snippet, host) {
  const only = (snippet.only || []).map((x) => String(x).toLowerCase()).filter(Boolean); if (!only.length) return true;
  if (!host) return false;
  const have = [...(host.tags || []), ...(host.groups || []), host.group].filter(Boolean).map((x) => String(x).toLowerCase());
  return only.some((o) => have.includes(o));
}

function parseTags(s) { return [...new Set(String(s || '').split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean))]; }

// Folder -> snippets, folders sorted, "" (no folder) first.
function grouped(list, { query = '', tag = '' } = {}) {
  const q = String(query).toLowerCase(); const out = new Map();
  for (const s of list || []) {
    if (tag && !(s.tags || []).includes(tag)) continue;
    if (q && !(s.name + ' ' + s.text + ' ' + (s.tags || []).join(' ') + ' ' + (s.folder || '')).toLowerCase().includes(q)) continue;
    const f = s.folder || ''; if (!out.has(f)) out.set(f, []); out.get(f).push(s);
  }
  return [...out.entries()].sort((a, b) => (a[0] === '' ? -1 : b[0] === '' ? 1 : a[0].localeCompare(b[0], 'ru')));
}

// ---- command sources (a local folder or a cloned git repository) ----
// *.json: an array of commands or { commands: [...] } (the export format); *.sh / *.ps1 / *.txt: one command per file, the folder name is the folder,
// optional header comments: "# name:", "# tags: a, b", "# only: prod", "# env: /path/to/file.env", "# description: ..."
const clean = (r, folder, source) => ({ name: String(r.name).trim(), text: String(r.text).replace(/\s+$/, ''), folder: String(r.folder || folder || ''), tags: parseTags(Array.isArray(r.tags) ? r.tags.join(',') : r.tags), only: parseTags(Array.isArray(r.only) ? r.only.join(',') : r.only), envFile: String(r.envFile || ''), description: r.description ? String(r.description) : '', source });
function parseScript(relPath, text, source) {
  const parts = String(relPath).replace(/\\/g, '/').split('/'); const file = parts.pop(); const folder = parts.join(' / ');
  const meta = {}; const body = [];
  for (const line of String(text).split(/\r?\n/)) { const m = /^#\s*(name|tags|only|env|description)\s*:\s*(.*)$/i.exec(line); if (m && !body.some((l) => l.trim())) meta[m[1].toLowerCase()] = m[2].trim(); else body.push(line); }
  const t = body.join('\n').replace(/^\s*\n/, '').replace(/\s+$/, ''); if (!t) return null;
  return clean({ name: meta.name || file.replace(/\.[^.]+$/, ''), text: t, tags: meta.tags, only: meta.only, envFile: meta.env, description: meta.description }, folder, source);
}
function parseSourceFile(relPath, text, source) {
  if (/\.json$/i.test(relPath)) {
    let j; try { j = JSON.parse(text); } catch (e) { return []; }
    const list = Array.isArray(j) ? j : Array.isArray(j && j.commands) ? j.commands : [];
    const folder = String(relPath).replace(/\\/g, '/').split('/').slice(0, -1).join(' / ');
    return list.filter((r) => r && r.name && r.text).map((r) => clean(r, folder, source));
  }
  if (/\.(sh|bash|ps1|txt)$/i.test(relPath)) { const r = parseScript(relPath, text, source); return r ? [r] : []; }
  return [];
}
const SOURCE_FILE_RE = /\.(json|sh|bash|ps1|txt)$/i;

module.exports = { parseScript, parseSourceFile, SOURCE_FILE_RE, findVars, parseEnv, applyVars, appliesTo, parseTags, grouped, shq };
