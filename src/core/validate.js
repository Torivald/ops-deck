'use strict';
// Config checks before saving (no external parser: fast structural checks), and git blame parsing.

function check(name, text) {
  const n = String(name || '').toLowerCase(); const issues = [];
  const add = (line, msg, level) => issues.push({ line, msg, level: level || 'error' });
  const lines = String(text).split('\n');
  if (/\.json$/.test(n)) { try { JSON.parse(text); } catch (e) { const m = /position (\d+)/.exec(e.message); const line = m ? text.slice(0, +m[1]).split('\n').length : 1; add(line, 'JSON: ' + e.message); } return issues; }
  if (/\.ya?ml$/.test(n)) return yaml(lines, add, issues);
  if (/\.(conf|cfg|ini)$/.test(n) && /nginx|\.conf$/.test(n)) nginx(text, add);
  if (/\.j2$/.test(n) || /\.ya?ml$/.test(n)) jinja(lines, add);
  return issues;
}
function jinja(lines, add) {
  const joined = lines.join('\n');
  for (const [o, c, label] of [['{{', '}}', '{{ }}'], ['{%', '%}', '{% %}'], ['{#', '#}', '{# #}']]) {
    const a = joined.split(o).length - 1, b = joined.split(c).length - 1;
    if (a !== b) { const idx = joined.lastIndexOf(a > b ? o : c); add(joined.slice(0, idx).split('\n').length, 'Jinja: не закрыто или лишнее ' + label); }
  }
}
function yaml(lines, add, issues) {
  const seen = []; // per indent: set of keys
  let flow = 0; let block = null;
  lines.forEach((raw, i) => {
    const ln = i + 1; const line = raw.replace(/\s+#.*$/, '');
    if (block !== null) { if (raw.trim() === '' || /^\s/.test(raw) && raw.search(/\S/) > block) return; block = null; }
    if (/^\t| \t/.test(raw.match(/^\s*/)[0])) add(ln, 'YAML: табуляция в отступе (нужны пробелы)');
    if (!line.trim() || line.trim()[0] === '#') return;
    if (/^---|^\.\.\.$/.test(line)) { seen.length = 0; return; }
    const ind = raw.search(/\S/); const m = /^(\s*)(?:- )?(?:- )?([^\s:#'"\[\]{}][^:]*?|"[^"]*"|'[^']*'):(\s|$)/.exec(line);
    if (/:\s*[|>][+-]?\d*\s*$/.test(line)) block = ind;
    if (m) { const key = m[2]; const level = m[1].length + (/^\s*- /.test(line) ? 2 : 0); seen.length = Math.max(0, level + 1); const set = seen[level] || (seen[level] = new Set()); if (set.has(key) && !/^\s*- /.test(line)) add(ln, 'YAML: ключ «' + key + '» повторяется на этом уровне', 'warn'); set.add(key); }
    if (/^\s*- /.test(line)) { for (let k = ind + 1; k < seen.length; k++) seen[k] = undefined; }
    for (const ch of line.replace(/"[^"]*"|'[^']*'/g, '')) { if (ch === '[' || ch === '{') flow++; else if (ch === ']' || ch === '}') flow--; }
    if (flow < 0) { add(ln, 'YAML: лишняя закрывающая скобка'); flow = 0; }
    if (/^\s*[^#\s-][^:]*[^:\s]\s*$/.test(line) && ind === 0 && !/^[\w"'\[\{-]/.test(line)) add(ln, 'YAML: строка без «:»', 'warn');
  });
  if (flow > 0) add(lines.length, 'YAML: не закрыта скобка [ или {');
  jinja(lines, add);
  return issues;
}
function nginx(text, add) {
  let depth = 0; text.split('\n').forEach((l, i) => { const s = l.replace(/#.*/, '').replace(/"[^"]*"|'[^']*'/g, ''); for (const c of s) { if (c === '{') depth++; else if (c === '}') { depth--; if (depth < 0) { add(i + 1, 'nginx: лишняя }'); depth = 0; } } } if (/^\s*[a-z_]+\s+[^;{}]*$/i.test(s) && s.trim() && !/[;{}]\s*$/.test(s) && !/^\s*(\}|include)/.test(s) && /^\s*(listen|server_name|root|proxy_pass|return|location)\b/.test(s) && !/\{\s*$/.test(s)) add(i + 1, 'nginx: возможно нет «;» в конце', 'warn'); });
  if (depth > 0) add(text.split('\n').length, 'nginx: не закрыта {');
}

// `git blame --porcelain` -> [{line, hash, author, time, summary}]
function parseBlame(text) {
  const out = []; const info = {}; let cur = null;
  for (const l of String(text || '').split('\n')) {
    const h = /^([0-9a-f]{40}) \d+ (\d+)/.exec(l);
    if (h) { cur = { hash: h[1], line: +h[2] }; info[h[1]] = info[h[1]] || {}; continue; }
    if (!cur) continue;
    if (l[0] === '\t') { const i = info[cur.hash]; out.push({ line: cur.line, hash: cur.hash.slice(0, 8), author: i.author || '', time: i.time || 0, summary: i.summary || '', text: l.slice(1) }); cur = null; continue; }
    const m = /^(author|author-time|summary) (.*)$/.exec(l); if (m) { const i = info[cur.hash]; if (m[1] === 'author') i.author = m[2]; else if (m[1] === 'author-time') i.time = +m[2] * 1000; else i.summary = m[2]; }
  }
  return out;
}
module.exports = { check, parseBlame };
