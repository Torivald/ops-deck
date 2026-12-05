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

// Files older than `days` (by name date or mtime) are removable. entries: [{ name, mtimeMs }]
function expired(entries, days, now = Date.now()) {
  if (!(days > 0)) return [];
  return (entries || []).filter((e) => /\.log$/.test(e.name) && now - e.mtimeMs > days * 864e5).map((e) => e.name);
}

module.exports = { clean, mask, prepare, expired };
