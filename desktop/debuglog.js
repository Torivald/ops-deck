'use strict';
// Debug log for the «Ops Deck Debug» build: every action of the page, every command the app runs with its output,
// terminals (what was started, what they printed, when they ended), menus, errors. One file per start in
// ~/.ops-deck/debug/. Secrets never get in: passwords and tokens are masked, what is typed into terminals is logged
// only as a length, contents of secret files are not logged. No Electron imports: testable with plain node.
const fs = require('fs');
const os = require('os');
const path = require('path');

const MAX_TEXT = 4000;
const ANSI = /\x1b\[[0-9;?]*[ -\/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][A-Za-z0-9]|\x1b[=>]/g;

// Values that must never reach the log.
const SECRET_ARG = /^(?:-{1,2}(?:password|passwd|pass|token|secret|api-?key|private-?token)(?:=.*)?)$/i;
function maskText(s) {
  return String(s == null ? '' : s)
    .replace(/(authorization\s*:\s*)(bearer|basic|token)?\s*[^\s"',;]+/gi, (m, a, b) => a + (b ? b + ' ' : '') + '***')
    .replace(/((?:private-token|x-api-key|x-csrf-token|api[_-]?key|access[_-]?token|client[_-]?token|session[_-]?key|token|password|passwd|secret|cookie|ansible_become_password|ansible_password)["']?\s*[:=]\s*)(["']?)[^\s"',;&}]+/gi, '$1$2***')
    .replace(/(https?:\/\/[^\s:@\/]+:)[^\s@\/]+@/gi, '$1***@')
    .replace(/(-----BEGIN [A-Z ]*PRIVATE KEY-----)[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----)/g, '$1 *** $2');
}
function maskArgs(args) {
  const out = []; let hide = false;
  for (const a of args || []) {
    const s = String(a);
    if (hide) { out.push('***'); hide = false; continue; }
    if (SECRET_ARG.test(s)) { if (s.includes('=')) out.push(s.split('=')[0] + '=***'); else { out.push(s); hide = true; } continue; }
    out.push(maskText(s));
  }
  return out;
}
// Commands whose output is a secret (Windows DPAPI decrypt of a stored password or token, Vault/DVLS secrets).
function secretCommand(cmd, args) {
  const all = [cmd].concat(args || []).join(' ');
  return /SecureStringToBSTR|ConvertFrom-SecureString|ConvertTo-SecureString|security\s+find-generic-password|secret-tool\s+lookup|\bvault(?:\.exe)?\s+login\b|\/v1\/database\/creds\/|\/v1\/[^/\s]+\/data\/|\/sensitive-data\b/i.test(all);
}
// Files whose content is a secret (passwords for vault/sudo, stored tokens, keys).
function secretPath(p) { return /[\\/]secrets[\\/]|\.opsdeck-(vault|become)-|[\\/]\.ssh[\\/]id_|\.(pem|key|ppk|token)$|state\.json$/i.test(String(p || '')); }

function clip(s, n) { s = String(s == null ? '' : s); const m = n || MAX_TEXT; return s.length > m ? s.slice(0, m) + ' …[+' + (s.length - m) + ' символов]' : s; }
function clean(s) { return String(s == null ? '' : s).replace(ANSI, '').replace(/\r(?!\n)/g, ''); }
function stamp(d) { const p = (n, w) => String(n).padStart(w || 2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()) + '.' + p(d.getMilliseconds(), 3); }

function createLogger(opts) {
  const o = opts || {};
  const dir = o.dir || path.join(os.homedir(), '.ops-deck', 'debug');
  fs.mkdirSync(dir, { recursive: true });
  const now = o.now || (() => new Date());
  const t0 = now();
  const file = path.join(dir, 'opsdeck-debug-' + stamp(t0).replace(/[: ]/g, '-').replace(/\.\d+$/, '') + '.log');
  // keep the last 20 logs
  try { const old = fs.readdirSync(dir).filter((n) => /^opsdeck-debug-.*\.log$/.test(n)).sort(); for (const n of old.slice(0, Math.max(0, old.length - 19))) fs.rmSync(path.join(dir, n), { force: true }); } catch (e) { /* ignore */ }
  const fd = fs.openSync(file, 'a');
  const write = (kind, msg, extra) => {
    let line = stamp(now()) + '  ' + String(kind).padEnd(10) + ' ' + maskText(clean(msg));
    if (extra !== undefined && extra !== null && extra !== '') line += '\n' + String(extra).split('\n').map((l) => '             | ' + maskText(clean(l))).join('\n');
    try { fs.writeSync(fd, line + '\n'); } catch (e) { /* disk full or closed */ }
  };
  return { file, dir, write, clip, close: () => { try { fs.closeSync(fd); } catch (e) { /* already */ } } };
}

module.exports = { createLogger, maskText, maskArgs, secretCommand, secretPath, clip, clean };
