'use strict';
// «Что нового»: the CHANGELOG sections a user has not seen yet, shown once after an update.
// Only numbered sections («## 1.2.0 (08.12)») count; «Следующая версия», «Дизайн» and the like are never shown.

function parseChangelog(md) {
  const out = []; let cur = null;
  for (const line of String(md || '').replace(/\r\n/g, '\n').split('\n')) {
    const m = /^## (\d+\.\d+\.\d+)\s*(?:\(([^)]*)\))?/.exec(line);
    if (m) { cur = { version: m[1], date: m[2] || '', body: [] }; out.push(cur); continue; }
    if (/^## /.test(line)) { cur = null; continue; }
    if (cur) cur.body.push(line);
  }
  return out.map((s) => ({ version: s.version, date: s.date, body: s.body.join('\n').trim() }));
}

const parts = (v) => (/^\d+\.\d+\.\d+/.test(String(v || '')) ? String(v).split(/[.-]/).slice(0, 3).map(Number) : null);
function cmp(a, b) {
  const x = parts(a), y = parts(b); if (!x || !y) return null;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

/**
 * Sections to show at start, newest first.
 * seen: the version that ran last time (state.ui.lastSeenVersion); existing: the app was used before (wizard done).
 * First install: nothing. Same version: nothing. Unknown previous version of an existing user (before this was recorded): the current one only.
 */
function unseen(sections, seen, current, existing) {
  if (!parts(current)) return [];
  if (!seen) return existing ? sections.filter((s) => cmp(s.version, current) === 0) : [];
  const c = cmp(current, seen); if (c === null || c <= 0) return [];
  return sections.filter((s) => cmp(s.version, seen) > 0 && cmp(s.version, current) <= 0).slice(0, 8);
}

// One CHANGELOG body as blocks for the window: headings, bullet items, plain lines. Inline `code` is kept as text pieces.
function blocks(body) {
  const out = [];
  for (const raw of String(body || '').split('\n')) {
    const l = raw.trimEnd(); if (!l.trim()) continue;
    const h = /^#{3,}\s+(.*)$/.exec(l); if (h) { out.push({ kind: 'h', text: h[1] }); continue; }
    const b = /^\s*[-*]\s+(.*)$/.exec(l); if (b) { out.push({ kind: 'li', text: b[1] }); continue; }
    if (out.length && out[out.length - 1].kind === 'li' && /^\s{2,}/.test(raw)) { out[out.length - 1].text += ' ' + l.trim(); continue; }
    out.push({ kind: 'p', text: l.trim() });
  }
  return out;
}
// "a `b` c" -> [{code:false,text:'a '},{code:true,text:'b'},{code:false,text:' c'}]
function inline(text) {
  const out = []; const re = /`([^`]+)`/g; let last = 0, m;
  while ((m = re.exec(text))) { if (m.index > last) out.push({ code: false, text: text.slice(last, m.index) }); out.push({ code: true, text: m[1] }); last = re.lastIndex; }
  if (last < text.length) out.push({ code: false, text: text.slice(last) });
  return out;
}

module.exports = { parseChangelog, cmp, unseen, blocks, inline };
