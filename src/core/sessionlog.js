'use strict';
// Terminal output on its way to the session log: colours removed, strings that look like secrets masked.
// Masking is a best-effort filter, not a guarantee: a password typed at a prompt is not echoed, but one printed by a command can still slip through.

const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][A-Za-z0-9]/g;
const RULES = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, '[приватный ключ скрыт]'],
  [/\b(glpat-|ghp_|gho_|ghs_|github_pat_|xox[bpoa]-|sk-ant-|sk-|AKIA|AIza)[A-Za-z0-9_\-]{12,}/g, '[токен скрыт]'],
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+\/=-]{12,}/gi, '$1 [скрыто]'],
  [/\b((?:pass(?:word|wd)?|secret|token|api[_-]?key|private[_-]?token)\s*[=:]\s*)(?:"[^"]*"|'[^']*'|[^\s"']+)/gi, '$1[скрыто]'],
  [/(:\/\/[^\s:@\/]+:)[^\s@\/]+@/g, '$1[скрыто]@'],
];

function clean(text) {
  return String(text).replace(ANSI, '').replace(/\r(?!\n)/g, '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
}
function mask(text) { let t = String(text); for (const [re, to] of RULES) t = t.replace(re, to); return t; }
const prepare = (text, { maskSecrets = true } = {}) => { const c = clean(text); return maskSecrets ? mask(c) : c; };

// Files older than `days` (by mtime) are removable. entries: [{ name, mtimeMs }]
function expired(entries, days, now = Date.now()) {
  if (!(days > 0)) return [];
  return (entries || []).filter((e) => /\.log$/.test(e.name) && now - e.mtimeMs > days * 864e5).map((e) => e.name);
}

/* ---------- Layout: <folder>/<project>/<project>-<host>-<YYMMDD-hhmm>.log ---------- */
// The time in the name is the time of the last write: the file is renamed when a write lands in a new minute.
const DEFAULT_DAYS = 183; // half a year
const NO_PROJECT = 'без-проекта';

// A name part that is safe on Windows, Linux and macOS: no path separators, reserved characters or trailing dots.
function safePart(s) {
  let t = String(s == null ? '' : s).replace(/[\x5c/:*?"<>|\x00-\x1f]+/g, '_').replace(/\s+/g, '_').replace(/^[.\s_]+|[.\s]+$/g, '');
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(t)) t = '_' + t;
  return t.slice(0, 80) || '_';
}
const pad = (n) => String(n).padStart(2, '0');
function stamp(ms) { const d = new Date(ms); return pad(d.getFullYear() % 100) + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()); }
// n > 1 marks a second session to the same host within the same minute.
function fileName(project, host, ms, n) { return safePart(project || NO_PROJECT) + '-' + safePart(host) + '-' + stamp(ms) + (n > 1 ? '-' + n : '') + '.log'; }

// Back from a file name: { host, stamp, time } (time in ms, local). Old-style names (<host>-YYYY-MM-DD.log) come back with stamp ''.
function parseName(name, project) {
  const m = /^(.+)-(\d{6})-(\d{4})(?:-\d+)?\.log$/.exec(name);
  if (m) {
    let host = m[1]; const pre = safePart(project || NO_PROJECT) + '-'; if (project !== undefined && host.startsWith(pre)) host = host.slice(pre.length);
    const y = 2000 + +m[2].slice(0, 2), mo = +m[2].slice(2, 4) - 1, d = +m[2].slice(4, 6), h = +m[3].slice(0, 2), mi = +m[3].slice(2, 4);
    return { host, stamp: m[2] + '-' + m[3], time: new Date(y, mo, d, h, mi).getTime() };
  }
  const o = /^(.+)-(\d{4})-(\d{2})-(\d{2})\.log$/.exec(name);
  if (o) return { host: o[1], stamp: '', time: new Date(+o[2], +o[3] - 1, +o[4]).getTime() };
  return { host: name.replace(/\.log$/, ''), stamp: '', time: 0 };
}

// Project of a host: the top-level folder of the host tree it sits in (first one in tree order), else NO_PROJECT.
function projectOf(state, alias) {
  const folders = (state && state.folders) || {};
  const holds = (id, seen = new Set()) => {
    const f = folders[id]; if (!f || seen.has(id)) return false; seen.add(id);
    return (f.items || []).some((i) => (i.t === 'f' ? holds(i.id, seen) : i.alias === alias || i.id === alias || i === alias));
  };
  for (const id of (state && state.root) || []) if (folders[id] && holds(id)) return folders[id].name || NO_PROJECT;
  return NO_PROJECT;
}

// Which log files to remove: older than `days` (0 = keep forever), then the oldest until the total fits `maxBytes`
// (0 = no limit). Files in `keep` (logs of open sessions) are never removed. entries: [{ path, size, mtimeMs }]
function prunePlan(entries, { days = DEFAULT_DAYS, maxBytes = 0, now = Date.now(), keep = [] } = {}) {
  const busy = new Set(keep); const out = new Set();
  const logs = (entries || []).filter((e) => /\.log$/i.test(e.path));
  if (days > 0) for (const e of logs) if (!busy.has(e.path) && now - e.mtimeMs > days * 864e5) out.add(e.path);
  if (maxBytes > 0) {
    let total = logs.filter((e) => !out.has(e.path)).reduce((a, e) => a + (e.size || 0), 0);
    for (const e of logs.filter((x) => !out.has(x.path) && !busy.has(x.path)).sort((a, b) => a.mtimeMs - b.mtimeMs)) {
      if (total <= maxBytes) break; out.add(e.path); total -= e.size || 0;
    }
  }
  return [...out];
}

// OSC 52 clipboard write (\x1b]52;c;<base64>\x07): used by Claude Code, tmux, vim and other TUI apps to copy text.
// Read queries ('?') are intentionally ignored so a remote host can never read the user's clipboard.
const MAX_OSC52_B64 = 2 * 1024 * 1024;
function parseOsc52(data) {
  const s = String(data || '');
  const sep = s.indexOf(';');
  if (sep < 0) return null;
  const target = s.slice(0, sep);
  if (target && !/^[cps0-7]+$/.test(target)) return null;
  const raw = s.slice(sep + 1).replace(/\s+/g, '');
  if (!raw || raw === '?' || raw.length > MAX_OSC52_B64 || !/^[A-Za-z0-9+/=]+$/.test(raw)) return null;
  try {
    let bytes;
    if (typeof Buffer !== 'undefined') {
      bytes = Uint8Array.from(Buffer.from(raw, 'base64'));
    } else {
      const bin = atob(raw);
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    }
    const text = new TextDecoder('utf-8').decode(bytes);
    return text || null;
  } catch (e) {
    return null;
  }
}

module.exports = { clean, mask, prepare, expired, DEFAULT_DAYS, NO_PROJECT, safePart, stamp, fileName, parseName, projectOf, prunePlan, parseOsc52 };
