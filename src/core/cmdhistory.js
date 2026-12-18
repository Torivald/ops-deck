'use strict';
// Smart local command history (Atuin-style index in ~/.ops-deck/history/index.json).
// Pure logic, no I/O: line tracker with password-prompt suppression, secret masking,
// noise filtering, deduplication/rotation, fuzzy search, and read-only Atuin import parsing.

const DEFAULT_MAX_ENTRIES = 5000;
const DEFAULT_MAX_DAYS = 180;

const PASSWORD_PROMPT_RE = /(?:password|passphrase|pin\s*code|verification\s*code|otp|token|secret|sudo.*password|пароль)[^:\r\n]{0,40}:\s*$/i;
const TRIVIAL_CMDS = new Set(['ls', 'll', 'la', 'cd', 'cd ..', 'pwd', 'clear', 'cls', 'exit', 'logout', 'history', 'y', 'n', 'yes', 'no', 'q']);

function isPasswordPrompt(tail) {
  const s = String(tail || '').replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '');
  const last = s.split(/\r?\n/).pop() || '';
  return PASSWORD_PROMPT_RE.test(last);
}

function shouldSkipCommand(raw) {
  const s = String(raw || '');
  if (!s.trim()) return true;
  // Respect leading space (shell HISTCONTROL=ignorespace convention for sensitive one-offs)
  if (/^\s/.test(s)) return true;
  const t = s.trim();
  if (t.length < 3) return true;
  if (TRIVIAL_CMDS.has(t.toLowerCase())) return true;
  // Skip control-only or pure punctuation/noise
  if (/^[\s;,.!?\-_=+~`'"]+$/.test(t)) return true;
  return false;
}

// Tracks keystrokes from xterm.onData and emits completed command lines on Enter,
// skipping lines typed after a password prompt (no-echo input).
function createLineTracker({ onCommand, isSuppressed } = {}) {
  let buf = '';
  let dirty = false;
  let suppressed = false;

  const reset = () => { buf = ''; dirty = false; suppressed = false; };

  const feed = (chunk) => {
    const s = String(chunk || '');
    if (!s) return;
    if (typeof isSuppressed === 'function' && isSuppressed()) suppressed = true;
    // Strip bracketed paste markers but keep pasted text
    const clean = s.replace(/\x1b\[20[01]~/g, '');
    let i = 0;
    while (i < clean.length) {
      const ch = clean[i];
      // Escape sequence (arrows, Home/End, F-keys): marks buffer dirty if cursor moved
      if (ch === '\x1b') {
        const rest = clean.slice(i);
        const m = /^\x1b(?:\[[0-9;?]*[ -/]*[@-~]|O[A-Za-z]|.)/.exec(rest);
        if (m) {
          if (/^\x1b\[[ABCDHF]/.test(m[0])) dirty = true;
          i += m[0].length;
          continue;
        }
        i++; continue;
      }
      if (ch === '\r' || ch === '\n') {
        const line = buf;
        const wasSuppressed = suppressed || (typeof isSuppressed === 'function' && isSuppressed());
        const wasDirty = dirty;
        reset();
        if (!wasSuppressed && !wasDirty && typeof onCommand === 'function' && !shouldSkipCommand(line)) {
          onCommand(line.trim());
        }
        i++; continue;
      }
      if (ch === '\x03' || ch === '\x15') { // Ctrl+C / Ctrl+U
        reset();
        i++; continue;
      }
      if (ch === '\x7f' || ch === '\b') { // Backspace
        buf = buf.slice(0, -1);
        i++; continue;
      }
      if (ch === '\x17') { // Ctrl+W delete last word
        buf = buf.replace(/\s*\S+\s*$/, '');
        i++; continue;
      }
      if (ch === '\t') { // Tab completion alters remote line in ways we cannot see reliably
        dirty = true;
        i++; continue;
      }
      if (ch >= ' ' || ch > '\x7f') {
        if (buf.length < 4000) buf += ch;
      }
      i++;
    }
  };

  return { feed, reset, markSuppressed: () => { suppressed = true; }, current: () => buf };
}

function makeId(cmd, host) {
  let h = 2166136261;
  const s = String(host || '') + '\0' + String(cmd || '');
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return 'h' + (h >>> 0).toString(36);
}

function pruneEntries(entries, { maxEntries = DEFAULT_MAX_ENTRIES, maxDays = DEFAULT_MAX_DAYS, now = Date.now() } = {}) {
  let out = Array.isArray(entries) ? entries.filter((e) => e && e.cmd) : [];
  if (maxDays > 0) {
    const cutoff = now - maxDays * 86400e3;
    out = out.filter((e) => !e.ts || e.ts >= cutoff);
  }
  if (maxEntries > 0 && out.length > maxEntries) {
    out = out.slice().sort((a, b) => (b.ts || 0) - (a.ts || 0)).slice(0, maxEntries);
  }
  return out;
}

function addEntry(entries, rec, { maxEntries = DEFAULT_MAX_ENTRIES, maxDays = DEFAULT_MAX_DAYS, maskFn, now = Date.now() } = {}) {
  const list = Array.isArray(entries) ? entries.slice() : [];
  const raw = String((rec && rec.cmd) || '');
  if (shouldSkipCommand(raw)) return pruneEntries(list, { maxEntries, maxDays, now });
  const masked = (typeof maskFn === 'function' ? maskFn(raw) : raw).trim();
  if (!masked || masked.length < 3) return pruneEntries(list, { maxEntries, maxDays, now });
  const host = String((rec && rec.host) || 'local').trim() || 'local';
  const project = String((rec && rec.project) || '').trim();
  const cwd = String((rec && rec.cwd) || '').trim();
  const ts = Number(rec && rec.ts) || now;
  const source = String((rec && rec.source) || 'opsdeck');
  const id = makeId(masked, host);
  const idx = list.findIndex((e) => e.id === id || (e.cmd === masked && e.host === host));
  if (idx >= 0) {
    const prev = list[idx];
    list[idx] = {
      ...prev,
      id,
      cmd: masked,
      host,
      project: project || prev.project || '',
      cwd: cwd || prev.cwd || '',
      ts: Math.max(prev.ts || 0, ts),
      count: (prev.count || 1) + (Number(rec && rec.count) || 1),
      source: prev.source || source,
    };
  } else {
    list.push({ id, cmd: masked, host, project, cwd, ts, count: Number(rec && rec.count) || 1, source });
  }
  return pruneEntries(list, { maxEntries, maxDays, now });
}

function removeEntry(entries, id) {
  return (Array.isArray(entries) ? entries : []).filter((e) => e && e.id !== id);
}

// Fuzzy match score (0 = no match, higher = better). Supports space-separated multi-token queries + subsequence.
function fuzzyScore(query, text) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return 1;
  const t = String(text || '').toLowerCase();
  if (!t) return 0;
  const tokens = q.split(/\s+/).filter(Boolean);
  let total = 0;
  for (const tok of tokens) {
    const direct = t.indexOf(tok);
    if (direct >= 0) {
      total += 50 + (direct === 0 ? 25 : (/[\s\/._-]/.test(t[direct - 1]) ? 12 : 0)) + Math.min(20, tok.length * 2);
      continue;
    }
    // Subsequence fallback
    let ti = 0, score = 0, streak = 0;
    for (let qi = 0; qi < tok.length; qi++) {
      const idx = t.indexOf(tok[qi], ti);
      if (idx < 0) return 0;
      streak = idx === ti ? streak + 1 : 1;
      score += 4 + streak * 2 + (idx === 0 || /[\s\/._-]/.test(t[idx - 1]) ? 4 : 0);
      ti = idx + 1;
    }
    total += score;
  }
  return total;
}

function searchEntries(entries, { q = '', scope = 'all', host = '', project = '', sort = 'relevance', limit = 150, now = Date.now() } = {}) {
  const h = String(host || '').trim().toLowerCase();
  const pr = String(project || '').trim().toLowerCase();
  const scored = [];
  for (const e of entries || []) {
    if (!e || !e.cmd) continue;
    const eh = String(e.host || '').toLowerCase();
    const ep = String(e.project || '').toLowerCase();
    if (scope === 'host' && h && eh !== h) continue;
    if (scope === 'project' && pr && ep !== pr) continue;
    const hay = e.cmd + ' ' + eh + ' ' + ep + ' ' + String(e.cwd || '').toLowerCase();
    const f = fuzzyScore(q, hay);
    if (f <= 0) continue;
    const ageHours = Math.max(0, (now - (e.ts || 0)) / 3600e3);
    const recency = 30 / (1 + ageHours / 48);
    const freq = Math.min(35, Math.log2((e.count || 1) + 1) * 10);
    const hostBoost = h && eh === h ? 18 : 0;
    const projBoost = pr && ep === pr ? 8 : 0;
    scored.push({ entry: e, score: f + recency + freq + hostBoost + projBoost });
  }
  if (sort === 'recent') scored.sort((a, b) => (b.entry.ts || 0) - (a.entry.ts || 0) || b.score - a.score);
  else scored.sort((a, b) => b.score - a.score || (b.entry.ts || 0) - (a.entry.ts || 0));
  return scored.slice(0, limit).map((x) => x.entry);
}

// Parse TSV output from `atuin search --format "{time}\t{host}\t{directory}\t{command}"` or sqlite export.
function parseAtuinTsv(text) {
  const out = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const parts = line.split('\t');
    if (parts.length < 4) continue;
    const rawTs = parts[0].trim();
    let ts = 0;
    if (/^\d{15,}$/.test(rawTs)) ts = Math.floor(Number(rawTs) / 1e6); // nanoseconds (atuin sqlite)
    else if (/^\d{12,14}$/.test(rawTs)) ts = Number(rawTs);
    else if (/^\d{9,11}$/.test(rawTs)) ts = Number(rawTs) * 1000;
    else ts = Date.parse(rawTs) || 0;
    const host = (parts[1] || '').split(':')[0].trim() || 'local';
    const cwd = (parts[2] || '').trim();
    const cmd = parts.slice(3).join('\t').trim();
    if (!cmd || shouldSkipCommand(cmd)) continue;
    out.push({ cmd, host, cwd, ts, source: 'atuin', count: 1 });
  }
  return out;
}

function mergeImported(entries, imported, opts = {}) {
  let list = Array.isArray(entries) ? entries.slice() : [];
  let added = 0;
  const existing = new Set(list.map((e) => e.id));
  for (const r of imported || []) {
    const before = list.length;
    list = addEntry(list, r, opts);
    if (list.length > before) added++;
  }
  return { entries: list, added, total: list.length, hadExisting: existing.size };
}

module.exports = {
  DEFAULT_MAX_ENTRIES, DEFAULT_MAX_DAYS,
  isPasswordPrompt, shouldSkipCommand, createLineTracker,
  makeId, pruneEntries, addEntry, removeEntry, fuzzyScore, searchEntries,
  parseAtuinTsv, mergeImported,
};
