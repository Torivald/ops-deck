'use strict';
// Pure helpers: one read-only diagnostic command per host, parsing, problem flags, host-to-host comparison.
// Everything here only builds read-only shell text; the app runs it through the user's own ssh.

const MARK = '@@OPSDECK@@';
// One line of POSIX sh. Reads only: no writes, no sudo, no secrets (journal messages are masked by the caller).
const DIAG_CMD = [
  'echo "' + MARK + 'os"; (. /etc/os-release 2>/dev/null && echo "$PRETTY_NAME"); uname -r; uptime',
  'echo "' + MARK + 'cpu"; nproc 2>/dev/null; cat /proc/loadavg 2>/dev/null',
  'echo "' + MARK + 'mem"; free -m 2>/dev/null | sed -n "1,3p"',
  'echo "' + MARK + 'disk"; df -PT -x tmpfs -x devtmpfs -x squashfs -x overlay 2>/dev/null',
  'echo "' + MARK + 'inodes"; df -Pi -x tmpfs -x devtmpfs -x squashfs -x overlay 2>/dev/null',
  'echo "' + MARK + 'failed"; systemctl --failed --no-legend --plain 2>/dev/null | head -20',
  'echo "' + MARK + 'errors"; journalctl -p err -n 15 --no-pager -q 2>/dev/null | cut -c1-240',
  'echo "' + MARK + 'ports"; (ss -tlnH 2>/dev/null || netstat -tln 2>/dev/null) | head -40',
  'echo "' + MARK + 'docker"; docker ps --format "{{.Names}}\\t{{.Status}}" 2>/dev/null | head -30',
  'echo "' + MARK + 'end"',
].join('; ');

function sections(text) {
  const out = {}; let cur = null;
  for (const line of String(text || '').split(/\r?\n/)) {
    const i = line.indexOf(MARK);
    if (i >= 0) { cur = line.slice(i + MARK.length).trim(); if (cur !== 'end') out[cur] = []; else cur = null; continue; }
    if (cur) out[cur].push(line);
  }
  return out;
}
const num = (s) => { const n = parseFloat(String(s).replace(',', '.')); return Number.isFinite(n) ? n : 0; };

function parseDiag(text) {
  const s = sections(text); const r = { os: '', kernel: '', uptime: '', cores: 0, load: [0, 0, 0], memTotal: 0, memAvail: 0, swapUsed: 0, disks: [], inodes: [], failed: [], errors: [], ports: [], containers: [], ok: Object.keys(s).length > 0 };
  const os = (s.os || []).filter(Boolean); r.os = os[0] || ''; r.kernel = os[1] || ''; r.uptime = (os[2] || '').replace(/^\s*[\d:]+\s+up\s+/, '').replace(/,\s+\d+ users?.*$/, '');
  const cpu = (s.cpu || []).filter(Boolean); r.cores = parseInt(cpu[0], 10) || 0; if (cpu[1]) r.load = cpu[1].split(/\s+/).slice(0, 3).map(num);
  for (const l of s.mem || []) { const p = l.trim().split(/\s+/); if (/^Mem:/.test(l)) { r.memTotal = num(p[1]); r.memAvail = num(p[6] || p[3]); } if (/^Swap:/.test(l)) r.swapUsed = num(p[2]); }
  for (const l of (s.disk || []).slice(1)) { const p = l.trim().split(/\s+/); if (p.length >= 7) r.disks.push({ fs: p[0], type: p[1], size: num(p[2]) * 1024, usedPct: parseInt(p[5], 10) || 0, mount: p.slice(6).join(' ') }); }
  for (const l of (s.inodes || []).slice(1)) { const p = l.trim().split(/\s+/); if (p.length >= 6) r.inodes.push({ usedPct: parseInt(p[4], 10) || 0, mount: p.slice(5).join(' ') }); }
  r.failed = (s.failed || []).map((l) => l.trim().split(/\s+/)[0]).filter(Boolean);
  r.errors = (s.errors || []).filter((l) => l.trim());
  r.ports = (s.ports || []).map((l) => { const p = l.trim().split(/\s+/); return p.find((x) => /:\d+$/.test(x)) || ''; }).filter(Boolean);
  r.containers = (s.docker || []).filter(Boolean).map((l) => { const [name, ...st] = l.split('\t'); return { name, status: st.join(' ') }; });
  return r;
}

// Problems worth a look, most serious first.
function problems(d) {
  const P = [];
  if (!d.ok) return [{ level: 'error', text: 'Нет ответа диагностики (нет sh/доступа?)' }];
  for (const x of d.disks) if (x.usedPct >= 95) P.push({ level: 'error', text: 'Диск ' + x.mount + ' заполнен на ' + x.usedPct + '%' }); else if (x.usedPct >= 85) P.push({ level: 'warn', text: 'Диск ' + x.mount + ': ' + x.usedPct + '%' });
  for (const x of d.inodes) if (x.usedPct >= 90) P.push({ level: 'warn', text: 'inodes ' + x.mount + ': ' + x.usedPct + '%' });
  if (d.failed.length) P.push({ level: 'error', text: 'Упавшие юниты: ' + d.failed.slice(0, 6).join(', ') });
  if (d.cores && d.load[0] > d.cores * 1.5) P.push({ level: 'warn', text: 'Нагрузка ' + d.load[0] + ' при ' + d.cores + ' ядрах' });
  if (d.memTotal && d.memAvail / d.memTotal < 0.1) P.push({ level: 'warn', text: 'Свободной памяти ' + Math.round(100 * d.memAvail / d.memTotal) + '%' });
  if (d.swapUsed > 512) P.push({ level: 'warn', text: 'Используется swap: ' + d.swapUsed + ' МБ' });
  const bad = d.containers.filter((c) => /Exited|Restarting|unhealthy|Dead/i.test(c.status)); if (bad.length) P.push({ level: 'warn', text: 'Контейнеры не в порядке: ' + bad.map((c) => c.name).slice(0, 6).join(', ') });
  if (d.errors.length) P.push({ level: 'info', text: 'Ошибок в журнале (последние): ' + d.errors.length });
  return P.sort((a, b) => ({ error: 0, warn: 1, info: 2 }[a.level] - { error: 0, warn: 1, info: 2 }[b.level]));
}
function summary(d) {
  const L = [d.os + (d.kernel ? ' · ядро ' + d.kernel : ''), 'аптайм: ' + d.uptime, 'ядер: ' + d.cores + ', нагрузка ' + d.load.join(' / '), 'память: свободно ' + d.memAvail + ' из ' + d.memTotal + ' МБ'];
  for (const x of d.disks) L.push('диск ' + x.mount + ' ' + x.usedPct + '% (' + x.fs + ')');
  if (d.ports.length) L.push('порты: ' + [...new Set(d.ports)].slice(0, 20).join(', '));
  if (d.containers.length) L.push('контейнеры: ' + d.containers.map((c) => c.name).join(', '));
  return L;
}

// ---- 7. comparison ----------------------------------------------------------------------------
// Each item is a read-only command whose output is "key<TAB>value" lines (or plain lines for sets).
const ITEMS = {
  os: { label: 'ОС и ядро', cmd: '(. /etc/os-release 2>/dev/null && echo "os\t$PRETTY_NAME"); echo "kernel\t$(uname -r)"; echo "arch\t$(uname -m)"', kv: true },
  packages: { label: 'Пакеты (версии)', cmd: '(dpkg-query -W -f=\'${Package}\\t${Version}\\n\' 2>/dev/null || rpm -qa --qf "%{NAME}\\t%{VERSION}-%{RELEASE}\\n" 2>/dev/null) | sort', kv: true },
  services: { label: 'Службы (включены)', cmd: 'systemctl list-unit-files --type=service --state=enabled --no-legend --plain 2>/dev/null | cut -d" " -f1 | sort', kv: false },
  ports: { label: 'Слушающие порты', cmd: '(ss -tlnH 2>/dev/null || netstat -tln 2>/dev/null) | tr -s " " | cut -d" " -f4 | sed "s/.*://" | sort -un', kv: false },
  sysctl: { label: 'sysctl (net/vm/kernel)', cmd: 'sysctl -a 2>/dev/null | grep -E "^(net\\.ipv4|vm|kernel\\.(pid_max|shmmax|panic))" | sed "s/ = /\\t/" | sort', kv: true },
  users: { label: 'Пользователи (login shell)', cmd: 'grep -vE "(nologin|false)$" /etc/passwd | cut -d: -f1,7 | sed "s/:/\\t/" | sort', kv: true },
};
// Files are compared by hash first; paths come from the user and are checked by the caller against secret names.
const SAFE_PATH = /^\/[A-Za-z0-9._\/@%+=,:-]{1,200}$/;
// Paths that hold secrets on a host: never hashed, read or shown, whatever the user types.
const SECRET_PATH = /(^|\/)(shadow-?|gshadow-?|id_(rsa|dsa|ecdsa|ed25519)[^/]*|\.netrc|\.pgpass|\.git-credentials|\.?htpasswd[^/]*|master\.key|credentials?(\.[a-z]+)?|\.env[^/]*)$|\.(pem|key|p12|pfx|jks|kdbx|keystore|ppk)$|vault|secret|token|\/\.ssh\/(?!authorized_keys$|known_hosts$|config$)|\/etc\/(ssl|pki)\/private\//i;
const isSecretPath = (p) => SECRET_PATH.test(String(p || ''));
function fileHashCmd(paths) { const ok = (paths || []).filter((p) => SAFE_PATH.test(p) && !p.includes('..') && !isSecretPath(p)); return ok.length ? 'sha256sum ' + ok.map((p) => "'" + p + "'").join(' ') + ' 2>&1 | sed "s/  /\\t/"' : ''; }
function fileCatCmd(p) { return SAFE_PATH.test(p) && !p.includes('..') && !isSecretPath(p) ? "head -c 200000 '" + p + "' 2>&1" : ''; }

function parseKv(text) { const m = new Map(); for (const l of String(text || '').split(/\r?\n/)) { if (!l.trim()) continue; const i = l.indexOf('\t'); if (i < 0) m.set(l.trim(), ''); else m.set(l.slice(0, i), l.slice(i + 1)); } return m; }
// -> {onlyA:[k], onlyB:[k], differ:[{k,a,b}], same:n}
function diffMaps(a, b) {
  const r = { onlyA: [], onlyB: [], differ: [], same: 0 };
  for (const [k, v] of a) { if (!b.has(k)) r.onlyA.push(k); else if (b.get(k) !== v) r.differ.push({ k, a: v, b: b.get(k) }); else r.same++; }
  for (const k of b.keys()) if (!a.has(k)) r.onlyB.push(k);
  return r;
}

// Line diff (LCS) for two texts, limited in size; returns lines prefixed '  ', '- ', '+ '.
function lineDiff(a, b, max) {
  const A = String(a).split('\n'); const B = String(b).split('\n'); const lim = max || 1500;
  if (A.length > lim || B.length > lim) return null;
  const n = A.length; const m = B.length; const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = []; let i = 0; let j = 0;
  while (i < n && j < m) { if (A[i] === B[j]) { out.push('  ' + A[i]); i++; j++; } else if (L[i + 1][j] >= L[i][j + 1]) out.push('- ' + A[i++]); else out.push('+ ' + B[j++]); }
  while (i < n) out.push('- ' + A[i++]); while (j < m) out.push('+ ' + B[j++]);
  return out;
}
// Only changed lines with 2 lines of context.
function diffHunks(lines, ctx) {
  const c = ctx === undefined ? 2 : ctx; const keep = new Set();
  lines.forEach((l, i) => { if (l[0] !== ' ') for (let k = Math.max(0, i - c); k <= Math.min(lines.length - 1, i + c); k++) keep.add(k); });
  const out = []; let last = -2;
  lines.forEach((l, i) => { if (!keep.has(i)) return; if (i !== last + 1) out.push('…'); out.push(l); last = i; });
  return out;
}

// Free-text masking for log lines and file bodies that come from hosts: values after password/token/key words,
// Bearer/Basic credentials, URL passwords, private key blocks and long mixed tokens. Keeps the line readable.
function maskText(t) {
  return String(t)
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, '<приватный ключ скрыт>')
    .replace(/(\b(?:pass(?:word|wd)?|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|auth(?:orization)?|credential)s?\b["']?\s*[=:]\s*)(?:(?:Bearer|Basic)\s+)?("[^"]*"|'[^']*'|\S+)/gi, '$1***')
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+\/=-]{8,}/g, '$1 ***')
    .replace(/(:\/\/[^\s:@\/]+:)[^\s@\/]+@/g, '$1***@')
    .replace(/\b(?=[A-Za-z0-9_-]*[A-Za-z])(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{32,}\b/g, (m) => (/^[a-f0-9]{64}$/.test(m) ? m : '***'));
}

module.exports = { isSecretPath, maskText, MARK, DIAG_CMD, parseDiag, problems, summary, ITEMS, fileHashCmd, fileCatCmd, SAFE_PATH, parseKv, diffMaps, lineDiff, diffHunks };
