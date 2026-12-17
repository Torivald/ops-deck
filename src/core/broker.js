'use strict';
// Host access broker (core rules). Claude never gets keys or an ssh-agent; it asks the broker to run a command
// on a host, and the broker decides from grants the USER created in the app UI.
// grant: { pattern: 'host or *.mask', mode: 'ro'|'rw', allow?: [regex strings], expires?: ms epoch, confirmEach?: bool }

const { globToRegExp } = require('./sshconfig');

// Read-only allow-list: command name -> optional pattern for the arguments that must match.
const READ_ONLY = [
  /^(ls|cat|head|tail|wc|stat|file|du|df|free|uptime|uname|hostname|whoami|id|date|pwd|env|printenv|ps|top -bn1|lsblk|lscpu|ip (a|addr|r|route|link)|ss|netstat|dmesg|lsof|which|type|getent|nproc|timedatectl|hostnamectl|lsmod|sysctl -a|mount|findmnt)( [^;&|`$<>\n]*)?$/,
  /^systemctl( --no-pager| -[a-z]+)* (status|is-active|is-enabled|is-failed|list-units|list-unit-files|list-timers|show|cat)( [^;&|`$<>\n]*)?$/,
  /^systemctl( --no-pager| -[a-z]+)* --failed( [^;&|`$<>\n]*)?$/,
  /^journalctl( [^;&|`$<>\n]*)?$/,
  /^docker (ps|images|logs|inspect|stats --no-stream|version|info|compose ps|compose logs)( [^;&|`$<>\n]*)?$/,
  /^(kubectl|oc) (get|describe|logs|top|version)( [^;&|`$<>\n]*)?$/,
  /^(grep|zgrep|egrep|find) [^;&|`$<>\n]*$/,
  /^(cat|ls|stat|head|tail) [^;&|`$<>\n]*$/,
  /^(nginx -t|nginx -T|apachectl -t|sshd -T|ansible --version|git (status|log|diff|show|branch|remote -v))( [^;&|`$<>\n]*)?$/,
];
const FILTERS = /^(grep|egrep|head|tail|wc|sort|uniq|cut|awk '[^'`$;&|<>]*'|sed -n '[^'`$;&|<>]*')( [^;&|`$<>\n]*)?$/;
// `find` options that execute or delete
const DANGEROUS_FIND = /\s-(exec|execdir|ok|okdir|delete|fprint|fprintf|fls)\b/;
// `cat`-style reads of obvious secrets are refused even in read-only mode
const SECRET_PATH = /(\/etc\/shadow|\/etc\/gshadow|id_rsa|id_ed25519|\.ssh\/|\.pem\b|\.key\b|\.kdbx|\.gnupg|\.env\b|secrets?\.ya?ml|vault.*pass|\.git-credentials|\.netrc|\/proc\/\d+\/environ)/i;

// Split `a | b | c` on single pipes only; other shell operators make the command invalid for ro mode.
function splitPipes(cmd) {
  if (/[;&`<>\n]|\$\(|\|\|/.test(cmd)) return null;
  return cmd.split('|').map((s) => s.trim());
}

function isReadOnly(cmd, extraAllow = []) {
  const c = String(cmd).trim();
  if (!c) return { ok: false, reason: 'пустая команда' };
  const parts = splitPipes(c);
  if (!parts) return { ok: false, reason: 'операторы оболочки (; & || ` $( > <) запрещены в режиме чтения' };
  if (SECRET_PATH.test(c)) return { ok: false, reason: 'похоже на чтение секретов' };
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (DANGEROUS_FIND.test(' ' + p)) return { ok: false, reason: 'find с выполнением/удалением' };
    const extra = extraAllow.some((r) => { try { return new RegExp(r).test(p); } catch (e) { return false; } });
    const ok = READ_ONLY.some((r) => r.test(p)) || (i > 0 && FILTERS.test(p)) || extra;
    if (!ok) return { ok: false, reason: 'команда не в списке разрешённых для чтения: ' + p.split(' ')[0] };
  }
  return { ok: true };
}

function findGrant(grants, alias, now = Date.now()) {
  const live = (grants || []).filter((g) => !g.expires || g.expires > now);
  // most specific first: exact alias, then longest mask
  const hits = live.filter((g) => globToRegExp(g.pattern).test(alias.toLowerCase()));
  hits.sort((a, b) => (a.pattern === alias ? -1 : b.pattern === alias ? 1 : b.pattern.length - a.pattern.length));
  return hits[0] || null;
}

/**
 * Decide what to do with a command Claude wants to run on `alias`.
 * Returns { action: 'deny'|'run'|'ask', reason }.
 * 'ask' = the user must confirm this exact command in the app (prod hosts, confirmEach grants, rw mode).
 */
function decide({ grants, alias, command, tags = [], now = Date.now() }) {
  const g = findGrant(grants, alias, now);
  if (!g) return { action: 'deny', reason: 'нет разрешения на этот хост: выдайте доступ в приложении' };
  const isProd = tags.includes('prod');
  if (g.mode === 'ro') {
    const r = isReadOnly(command, g.allow || []);
    if (!r.ok) return { action: 'deny', reason: r.reason };
    return isProd || g.confirmEach ? { action: 'ask', reason: isProd ? 'prod-хост: подтвердите команду' : 'подтверждение каждой команды' } : { action: 'run', reason: 'чтение разрешено' };
  }
  // read-write: everything is allowed in principle, but each command is shown to the user on prod or when confirmEach
  const alwaysAsk = isProd || g.confirmEach || !isReadOnly(command).ok;
  return alwaysAsk ? { action: 'ask', reason: isProd ? 'prod-хост: подтвердите команду' : 'команда меняет состояние: подтвердите' } : { action: 'run', reason: 'чтение разрешено' };
}

const CONFIRM_KEY_GUARD_MS = 700;

/**
 * Decide whether a keydown event on a confirmation modal should approve, deny, or be ignored.
 * Bare Esc / Space / Enter are always ignored. Only Ctrl/Cmd+Enter (approve) and Ctrl/Cmd+Backspace (deny)
 * are accepted, and only when the window is focused and at least CONFIRM_KEY_GUARD_MS have elapsed
 * since both modal opening and window focus.
 */
function confirmKeyAction(ev, { openedAt = 0, focusedAt = 0, now = Date.now(), hasFocus = true, inTextInput = false } = {}) {
  if (!ev || !hasFocus || ev.isComposing || ev.repeat) return null;
  if (now - Math.max(openedAt || 0, focusedAt || 0) < CONFIRM_KEY_GUARD_MS) return null;
  const mod = !!(ev.ctrlKey || ev.metaKey);
  if (!mod || ev.altKey || ev.shiftKey) return null;
  if (ev.key === 'Enter') return 'approve';
  if (ev.key === 'Backspace' && !inTextInput) return 'deny';
  return null;
}

function pluralCommands(n) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return n + ' команда ждёт подтверждения';
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return n + ' команды ждут подтверждения';
  return n + ' команд ждут подтверждения';
}

/**
 * Build a single grouped notification payload for all pending broker asks.
 * Returns null when there are no pending asks.
 */
function formatAskNotification(items) {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) return null;
  if (list.length === 1) {
    const it = list[0];
    const desc = String(it.description || '').replace(/\s+/g, ' ').trim();
    const shortDesc = desc.length > 120 ? desc.slice(0, 119) + '…' : desc;
    const base = it.host ? 'Ждёт подтверждения (' + it.host + ')' : String(it.title || 'Ждёт подтверждения');
    return {
      title: 'Ops Deck',
      body: shortDesc ? base + ': ' + shortDesc : base,
      request: it.id || '',
      action: it.id ? { type: 'request', id: it.id, act: 'open' } : { type: 'attention' },
      count: 1,
    };
  }
  const hosts = [...new Set(list.map((x) => x.host).filter(Boolean))];
  const suffix = hosts.length ? ' (' + hosts.slice(0, 3).join(', ') + (hosts.length > 3 ? ', …' : '') + ')' : '';
  return {
    title: 'Ops Deck',
    body: pluralCommands(list.length) + suffix,
    request: '',
    action: { type: 'attention' },
    count: list.length,
  };
}

module.exports = { isReadOnly, findGrant, decide, CONFIRM_KEY_GUARD_MS, confirmKeyAction, formatAskNotification };
