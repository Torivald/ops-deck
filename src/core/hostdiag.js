'use strict';
// Pure helpers: one read-only diagnostic command per host, parsing, problem flags, host-to-host comparison.
// Everything here only builds read-only shell text; the app runs it through the user's own ssh.

const MARK = '@@OPSDECK@@';
// One line of POSIX sh. Reads only: no writes, no secrets (journal messages are masked by the caller).
// Uses passwordless `sudo -n` automatically when available so restricted journalctl/dmesg/docker reads succeed.
const DIAG_CMD = [
  'S=""; [ "$(id -u)" -ne 0 ] && sudo -n true 2>/dev/null && S="sudo -n"',
  'echo "' + MARK + 'os"; (. /etc/os-release 2>/dev/null && echo "$PRETTY_NAME"); uname -r; uptime',
  'echo "' + MARK + 'meta"; (. /etc/os-release 2>/dev/null && printf "id=%s\\nver=%s\\n" "$ID" "$VERSION_ID"); printf "arch=%s\\nhost=%s\\nvirt=%s\\nboot=%s\\nupsec=%s\\nreboot=%s\\nlogperm=%s\\n" "$(uname -m 2>/dev/null)" "$(hostname -f 2>/dev/null || hostname 2>/dev/null)" "$(systemd-detect-virt 2>/dev/null || echo none)" "$(uptime -s 2>/dev/null)" "$(cut -d. -f1 /proc/uptime 2>/dev/null)" "$([ -f /var/run/reboot-required ] && echo 1 || echo 0)" "$( ([ -n "$S" ] || [ "$(id -u)" -eq 0 ] || id -Gn 2>/dev/null | grep -qwE "adm|systemd-journal|wheel") && echo ok || echo restricted )"; printf "model=%s\\n" "$(sed -n "s/^model name[[:space:]]*:[[:space:]]*//p" /proc/cpuinfo 2>/dev/null | head -1)"; printf "latestk=%s\\n" "$(ls -1 /boot/vmlinuz-* 2>/dev/null | sed "s|.*/vmlinuz-||" | sort -V | tail -1)"',
  'echo "' + MARK + 'cpu"; nproc 2>/dev/null; cat /proc/loadavg 2>/dev/null',
  'echo "' + MARK + 'mem"; free -m 2>/dev/null | sed -n "1,3p"',
  'echo "' + MARK + 'disk"; df -PT -x tmpfs -x devtmpfs -x squashfs -x overlay 2>/dev/null',
  'echo "' + MARK + 'inodes"; df -Pi -x tmpfs -x devtmpfs -x squashfs -x overlay 2>/dev/null',
  'echo "' + MARK + 'net"; ip -o -4 addr show scope global 2>/dev/null | awk \'{print $2"\\t"$4}\'; ip route show default 2>/dev/null | awk \'/default/{print "GW\\t"$3; exit}\'',
  'echo "' + MARK + 'time"; timedatectl show -p Timezone -p NTPSynchronized -p NTP 2>/dev/null || { printf "Timezone=%s\\n" "$(date +%Z 2>/dev/null)"; if chronyc tracking 2>/dev/null | grep -qi "Leap status.*Normal"; then echo "NTPSynchronized=yes"; elif ntpstat 2>/dev/null | grep -qi "synchronised"; then echo "NTPSynchronized=yes"; else echo "NTPSynchronized=unknown"; fi; }',
  'echo "' + MARK + 'who"; who 2>/dev/null | head -10',
  'echo "' + MARK + 'topcpu"; ps -eo comm=,pcpu=,rss= --sort=-pcpu 2>/dev/null | head -6',
  'echo "' + MARK + 'topmem"; ps -eo comm=,rss= --sort=-rss 2>/dev/null | head -6',
  'echo "' + MARK + 'failed"; systemctl --failed --no-legend --plain 2>/dev/null | head -20',
  'echo "' + MARK + 'faillogs"; for u in $(systemctl --failed --no-legend --plain 2>/dev/null | awk \'{print $1}\' | head -3); do echo "UNIT\t$u"; $S journalctl -u "$u" -n 15 --no-pager -q 2>/dev/null | cut -c1-240; done',
  'echo "' + MARK + 'oom"; ($S dmesg -T 2>/dev/null || $S dmesg 2>/dev/null || dmesg 2>/dev/null) | grep -iE "out of memory|[k]illed process|oom-[k]iller" | tail -10 | cut -c1-260',
  'echo "' + MARK + 'syserr"; $S journalctl -p emerg..crit --since "24 hours ago" -n 15 --no-pager -q -o short-iso 2>/dev/null | cut -c1-260; ($S dmesg -T --level=emerg,alert,crit,err 2>/dev/null || $S dmesg --level=emerg,alert,crit,err 2>/dev/null) | grep -iE "oom|out of memory|i/o error|read-only file system|ext4-fs error|xfs.*error|call trace|segfault|no space left" | tail -10 | cut -c1-260',
  'echo "' + MARK + 'errors"; ($S journalctl -p err --since "24 hours ago" -n 25 --no-pager -q -o short-iso 2>/dev/null || $S journalctl -p err -n 20 --no-pager -q 2>/dev/null || $S grep -iE "crit|fatal|error|oom|segfault" /var/log/syslog /var/log/messages 2>/dev/null | tail -20) | cut -c1-260',
  'echo "' + MARK + 'ports"; (ss -tlnH 2>/dev/null || netstat -tln 2>/dev/null) | head -40',
  'echo "' + MARK + 'docker"; $S docker ps --format "{{.Names}}\\t{{.Status}}" 2>/dev/null | head -30',
  'echo "' + MARK + 'dockerstat"; $S docker ps -a -q 2>/dev/null | head -30 | xargs -r $S docker inspect --format "{{.Name}}|{{.State.Status}}|{{.State.OOMKilled}}|{{.RestartCount}}|{{.State.ExitCode}}|{{.State.StartedAt}}" 2>/dev/null',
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

const OS_EOL = {
  debian: { '8': '2020-06', '9': '2022-06', '10': '2024-06', '11': '2026-08', '12': '2028-06', '13': '2030-06' },
  ubuntu: { '16.04': '2021-04', '18.04': '2023-05', '20.04': '2025-05', '22.04': '2027-04', '24.04': '2029-04', '26.04': '2031-04' },
  centos: { '6': '2020-11', '7': '2024-06', '8': '2021-12' },
  rocky: { '8': '2029-05', '9': '2032-05', '10': '2035-05' },
  almalinux: { '8': '2029-05', '9': '2032-05', '10': '2035-05' },
  rhel: { '7': '2024-06', '8': '2029-05', '9': '2032-05', '10': '2035-05' },
  alpine: { '3.16': '2024-05', '3.17': '2024-11', '3.18': '2025-05', '3.19': '2025-11', '3.20': '2026-04', '3.21': '2026-11', '3.22': '2027-05' },
};
function checkOsEol(id, ver, now) {
  const k = String(id || '').toLowerCase().trim();
  const table = OS_EOL[k]; if (!table) return { eol: false, until: '' };
  const v = String(ver || '').trim();
  const until = table[v] || table[v.split('.')[0]] || '';
  if (!until) return { eol: false, until: '' };
  const d = new Date(now || Date.now());
  const ym = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
  return { eol: ym > until, until };
}

const CRIT_LOG_PATTERNS = [
  [/out of memory|oom-killer|killed process/i, 'OOM'],
  [/i\/o error|read-only file system|ext4-fs error|xfs.*error|blk_update_request/i, 'диск/ФС'],
  [/no space left on device/i, 'нет места'],
  [/kernel panic|call trace|segfault|general protection fault/i, 'ядро/segfault'],
  [/cannot allocate memory|too many open files/i, 'ресурсы'],
  [/\b(?:emerg|alert|crit|fatal|panic)\b|failed with result/i, 'критично'],
];
function extractLogUnit(line) {
  const s = String(line || '').trim();
  // short-iso: 2026-12-15T10:00:00+0000 host unit[123]: msg
  let m = /^\d{4}-\d{2}-\d{2}T\S+\s+\S+\s+([A-Za-z0-9_@.-]+?)(?:\[\d+\])?:\s*/.exec(s);
  if (m) return m[1];
  // classic syslog: Dec 15 10:00:00 host unit[123]: msg
  m = /^[A-Z][a-z]{2}\s+\d+\s+\d{2}:\d{2}:\d{2}\s+\S+\s+([A-Za-z0-9_@.-]+?)(?:\[\d+\])?:\s*/.exec(s);
  if (m) return m[1];
  // short: Dec 05 sshd: error
  m = /^[A-Z][a-z]{2}\s+\d+\s+([A-Za-z0-9_@.-]+?)(?:\[\d+\])?:\s*/.exec(s);
  if (m) return m[1];
  if (/^\[[^\]]+\]/.test(s)) return 'kernel';
  return 'system';
}
function matchCritReason(line) {
  for (const [re, label] of CRIT_LOG_PATTERNS) if (re.test(line)) return label;
  return '';
}

function parseDiag(text, now) {
  const s = sections(text);
  const r = {
    os: '', osId: '', osVersion: '', osEol: { eol: false, until: '' },
    kernel: '', latestKernel: '', rebootRequired: false, arch: '', hostname: '', virt: '',
    uptime: '', uptimeSec: 0, bootAt: '',
    cores: 0, cpuModel: '', load: [0, 0, 0],
    memTotal: 0, memUsed: 0, memAvail: 0, memUsedPct: 0,
    swapTotal: 0, swapUsed: 0, swapUsedPct: 0,
    disks: [], inodes: [], ifaces: [], gateway: '',
    tz: '', ntpSynced: null, ntpService: '',
    sessions: [], topCpu: [], topMem: [], oomEvents: [],
    logsRestricted: false,
    failed: [], failLogs: [], sysErrors: [], critLogs: [], svcErrors: [], errors: [], ports: [], containers: [],
    ok: Object.keys(s).length > 0,
  };
  const os = (s.os || []).filter(Boolean); r.os = os[0] || ''; r.kernel = os[1] || ''; r.uptime = (os[2] || '').replace(/^\s*[\d:]+\s+up\s+/, '').replace(/,\s+\d+ users?.*$/, '');
  const meta = {};
  for (const l of s.meta || []) { const eq = l.indexOf('='); if (eq > 0) meta[l.slice(0, eq).trim()] = l.slice(eq + 1).trim(); }
  r.osId = meta.id || ''; r.osVersion = meta.ver || '';
  r.osEol = checkOsEol(r.osId, r.osVersion, now);
  r.arch = meta.arch || ''; r.hostname = meta.host || ''; r.virt = meta.virt && meta.virt !== 'none' ? meta.virt : '';
  r.bootAt = meta.boot || ''; r.uptimeSec = parseInt(meta.upsec, 10) || 0;
  r.cpuModel = meta.model || ''; r.rebootRequired = meta.reboot === '1'; r.latestKernel = meta.latestk || ''; r.logsRestricted = meta.logperm === 'restricted';
  const cpu = (s.cpu || []).filter(Boolean); r.cores = parseInt(cpu[0], 10) || 0; if (cpu[1]) r.load = cpu[1].split(/\s+/).slice(0, 3).map(num);
  for (const l of s.mem || []) {
    const p = l.trim().split(/\s+/);
    if (/^Mem:/.test(l)) { r.memTotal = num(p[1]); r.memUsed = num(p[2]); r.memAvail = num(p[6] || p[3]); r.memUsedPct = r.memTotal ? Math.round(100 * (r.memTotal - r.memAvail) / r.memTotal) : 0; }
    if (/^Swap:/.test(l)) { r.swapTotal = num(p[1]); r.swapUsed = num(p[2]); r.swapUsedPct = r.swapTotal ? Math.round(100 * r.swapUsed / r.swapTotal) : 0; }
  }
  for (const l of (s.disk || []).slice(1)) {
    const p = l.trim().split(/\s+/);
    if (p.length >= 7) r.disks.push({ fs: p[0], type: p[1], size: num(p[2]) * 1024, used: num(p[3]) * 1024, avail: num(p[4]) * 1024, usedPct: parseInt(p[5], 10) || 0, mount: p.slice(6).join(' ') });
  }
  for (const l of (s.inodes || []).slice(1)) { const p = l.trim().split(/\s+/); if (p.length >= 6) r.inodes.push({ usedPct: parseInt(p[4], 10) || 0, mount: p.slice(5).join(' ') }); }
  for (const l of s.net || []) {
    const p = l.trim().split('\t'); if (p.length < 2) continue;
    if (p[0] === 'GW') r.gateway = p[1]; else r.ifaces.push({ name: p[0], addr: p[1] });
  }
  for (const l of s.time || []) {
    const eq = l.indexOf('='); if (eq < 0) continue;
    const k = l.slice(0, eq).trim(), v = l.slice(eq + 1).trim();
    if (k === 'Timezone') r.tz = v;
    else if (k === 'NTPSynchronized') r.ntpSynced = v === 'yes' ? true : v === 'no' ? false : null;
    else if (k === 'NTP') r.ntpService = v;
  }
  for (const l of s.who || []) {
    const p = l.trim().split(/\s+/); if (!p[0]) continue;
    const fromM = /\(([^)]+)\)/.exec(l);
    r.sessions.push({ user: p[0], from: fromM ? fromM[1] : '' });
  }
  for (const l of s.topcpu || []) {
    const m = /^(\S+)\s+([\d.,]+)(?:\s+(\d+))?$/.exec(l.trim());
    if (m) {
      const cpuPct = num(m[2]);
      const rssMb = m[3] ? Math.round(parseInt(m[3], 10) / 1024) : 0;
      if (cpuPct > 0 || rssMb > 0) r.topCpu.push({ name: m[1], cpuPct, rssMb });
    }
  }
  for (const l of s.topmem || []) {
    const m = /^(\S+)\s+(\d+)(?:\s+[\d.,]+)?$/.exec(l.trim());
    if (m) {
      const mb = Math.round(parseInt(m[2], 10) / 1024);
      if (mb > 0) r.topMem.push({ name: m[1], rssMb: mb });
    }
  }
  r.oomEvents = (s.oom || []).map((l) => l.trim()).filter(Boolean);
  r.failed = (s.failed || []).map((l) => l.trim().split(/\s+/)[0]).filter(Boolean);
  let curFail = null;
  for (const l of s.faillogs || []) {
    if (l.startsWith('UNIT\t')) { curFail = { unit: l.slice(5).trim(), lines: [] }; r.failLogs.push(curFail); }
    else if (curFail && l.trim()) curFail.lines.push(l.trim());
  }
  r.failLogs = r.failLogs.filter((x) => x.lines.length);
  r.sysErrors = (s.syserr || []).map((l) => l.trim()).filter(Boolean);
  r.errors = (s.errors || []).map((l) => l.trim()).filter(Boolean);
  const seenCrit = new Set();
  const svcMap = new Map();
  const addSvc = (unit, isCrit, line) => {
    const o = svcMap.get(unit) || { unit, count: 0, crit: 0, sample: line };
    o.count++; if (isCrit) { o.crit++; o.sample = line; }
    svcMap.set(unit, o);
  };
  for (const line of r.oomEvents) {
    const unit = extractLogUnit(line);
    if (!seenCrit.has(line)) { seenCrit.add(line); r.critLogs.push({ unit, reason: 'OOM', line }); }
    addSvc(unit, true, line);
  }
  for (const line of r.sysErrors) {
    const unit = extractLogUnit(line);
    const reason = matchCritReason(line) || 'система';
    if (!seenCrit.has(line)) { seenCrit.add(line); r.critLogs.push({ unit, reason, line }); }
    addSvc(unit, true, line);
  }
  for (const line of r.errors) {
    const unit = extractLogUnit(line);
    const reason = matchCritReason(line);
    if (reason && !seenCrit.has(line)) { seenCrit.add(line); r.critLogs.push({ unit, reason, line }); }
    addSvc(unit, !!reason, line);
  }
  r.svcErrors = [...svcMap.values()].sort((a, b) => b.crit - a.crit || b.count - a.count);
  r.ports = (s.ports || []).map((l) => { const p = l.trim().split(/\s+/); return p.find((x) => /:\d+$/.test(x)) || ''; }).filter(Boolean);
  r.containers = (s.docker || []).filter(Boolean).map((l) => { const [name, ...st] = l.split('\t'); return { name, status: st.join(' '), oomKilled: false, restarts: 0, exitCode: 0, startedAt: '' }; });
  const byName = new Map(r.containers.map((c) => [c.name, c]));
  for (const l of s.dockerstat || []) {
    const p = l.trim().split('|'); if (p.length < 5) continue;
    const name = p[0].replace(/^\//, '');
    const st = p[1] || ''; const oom = p[2] === 'true'; const restarts = parseInt(p[3], 10) || 0; const exitCode = parseInt(p[4], 10) || 0; const startedAt = p[5] || '';
    const existing = byName.get(name);
    if (existing) { existing.oomKilled = oom; existing.restarts = restarts; existing.exitCode = exitCode; existing.startedAt = startedAt; }
    else if (oom || restarts > 0 || (st === 'exited' && exitCode !== 0) || /restarting|dead/i.test(st)) {
      const c = { name, status: st + (exitCode ? ' (' + exitCode + ')' : ''), oomKilled: oom, restarts, exitCode, startedAt };
      r.containers.push(c); byName.set(name, c);
    }
  }
  return r;
}

// Problems worth a look, most serious first.
function problems(d) {
  const P = [];
  if (!d.ok) return [{ level: 'error', text: 'Нет ответа диагностики (нет sh/доступа?)' }];
  if (d.failed.length) P.push({ level: 'error', text: 'Упавшие юниты: ' + d.failed.slice(0, 6).join(', ') });
  const oomAll = [...(d.oomEvents || []), ...((d.critLogs || []).filter((x) => x.reason === 'OOM').map((x) => x.line))];
  const oomUniq = [...new Set(oomAll)];
  if (oomUniq.length) P.push({ level: 'error', code: 'oom', text: 'События OOM (Out of memory / Killed process): ' + oomUniq.length });
  if (d.critLogs && d.critLogs.length) {
    const units = [...new Set(d.critLogs.map((x) => x.unit))].slice(0, 4).join(', ');
    P.push({ level: 'error', text: 'Критичные ошибки в логах (' + d.critLogs.length + '): ' + units });
  }
  for (const x of d.disks) if (x.usedPct >= 90) P.push({ level: 'error', text: 'Диск ' + x.mount + ' заполнен на ' + x.usedPct + '%' }); else if (x.usedPct >= 80) P.push({ level: 'warn', text: 'Диск ' + x.mount + ': ' + x.usedPct + '%' });
  for (const x of d.inodes) if (x.usedPct >= 90) P.push({ level: 'warn', text: 'inodes ' + x.mount + ': ' + x.usedPct + '%' });
  if (d.osEol && d.osEol.eol) P.push({ level: 'warn', text: 'ОС без поддержки обновлений безопасности: ' + d.os });
  if (d.ntpSynced === false) P.push({ level: 'warn', code: 'ntp', text: 'Системное время не синхронизировано (NTP)' });
  if (d.cores && d.load[0] > d.cores * 1.5) P.push({ level: 'warn', text: 'Нагрузка ' + d.load[0] + ' при ' + d.cores + ' ядрах' });
  if (d.memTotal && d.memAvail / d.memTotal < 0.1) P.push({ level: 'warn', text: 'Свободной памяти ' + Math.round(100 * d.memAvail / d.memTotal) + '%' });
  if (d.swapUsed > 512) P.push({ level: 'warn', text: 'Используется swap: ' + d.swapUsed + ' МБ' });
  const oomC = d.containers.filter((c) => c.oomKilled || c.exitCode === 137);
  if (oomC.length) P.push({ level: 'error', text: 'Docker OOM (нехватка памяти): ' + oomC.map((c) => c.name).slice(0, 6).join(', ') });
  const rstC = d.containers.filter((c) => c.restarts > 0);
  if (rstC.length) P.push({ level: 'warn', text: 'Перезапуски Docker: ' + rstC.map((c) => c.name + ' (' + c.restarts + ')').slice(0, 6).join(', ') });
  const bad = d.containers.filter((c) => /Exited|Restarting|unhealthy|Dead/i.test(c.status)); if (bad.length) P.push({ level: 'warn', text: 'Контейнеры не в порядке: ' + bad.map((c) => c.name).slice(0, 6).join(', ') });
  if (d.latestKernel && d.kernel && d.latestKernel !== d.kernel) P.push({ level: 'info', text: 'Установлено новое ядро (' + d.latestKernel + '), требуется перезагрузка' });
  else if (d.rebootRequired) P.push({ level: 'info', text: 'Требуется перезагрузка системы' });
  if (d.errors.length) P.push({ level: 'info', text: 'Ошибок в журнале (последние): ' + d.errors.length });
  return P.sort((a, b) => ({ error: 0, warn: 1, info: 2 }[a.level] - { error: 0, warn: 1, info: 2 }[b.level]));
}
function summary(d) {
  const L = [d.os + (d.kernel ? ' · ядро ' + d.kernel : '') + (d.arch ? ' · ' + d.arch : '') + (d.virt ? ' · ' + d.virt : ''), 'аптайм: ' + d.uptime + (d.bootAt ? ' (с ' + d.bootAt + ')' : ''), 'ядер: ' + d.cores + (d.cpuModel ? ' (' + d.cpuModel + ')' : '') + ', нагрузка ' + d.load.join(' / '), 'память: свободно ' + d.memAvail + ' из ' + d.memTotal + ' МБ' + (d.swapTotal ? ', swap ' + d.swapUsed + '/' + d.swapTotal + ' МБ' : '')];
  for (const x of d.disks) L.push('диск ' + x.mount + ' ' + x.usedPct + '% (' + x.fs + ')');
  if (d.ifaces && d.ifaces.length) L.push('сеть: ' + d.ifaces.map((i) => i.name + ' ' + i.addr).join(', ') + (d.gateway ? ' · gw ' + d.gateway : ''));
  if (d.tz || d.ntpSynced !== null) L.push('время: ' + (d.tz || 'n/a') + ' · NTP ' + (d.ntpSynced === true ? 'ok' : d.ntpSynced === false ? 'не синхронизировано' : 'n/a'));
  if (d.topCpu && d.topCpu.length) L.push('топ CPU: ' + d.topCpu.slice(0, 5).map((p) => p.name + ' ' + p.cpuPct + '%').join(', '));
  if (d.topMem && d.topMem.length) L.push('топ памяти: ' + d.topMem.slice(0, 5).map((p) => p.name + ' ' + p.rssMb + ' МБ').join(', '));
  if (d.oomEvents && d.oomEvents.length) L.push('OOM-события ядра: ' + d.oomEvents.length);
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
    .replace(/((?:\b|_)(?:pass(?:word|wd)?|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|auth(?:orization)?|credential)s?\b["']?\s*[=:]\s*)(?:(?:Bearer|Basic)\s+)?("[^"]*"|'[^']*'|\S+)/gi, '$1***')
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+\/=-]{8,}/g, '$1 ***')
    .replace(/(:\/\/[^\s:@\/]+:)[^\s@\/]+@/g, '$1***@')
    .replace(/\b(?=[A-Za-z0-9_-]*[A-Za-z])(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{32,}\b/g, (m) => (/^[a-f0-9]{64}$/.test(m) ? m : '***'));
}

// Unified Markdown RCA bundle for AI investigation (host diag, container diag, GitLab failed job, monitoring alert).
// Always passes every dynamic section through maskText so secrets never leave the app unmasked.
function buildRcaBundle({ kind = 'host', title = '', host = '', isProd = false, problems: probs = [], summaryLines = [], logs = '', extraSections = [], alerts = [] } = {}) {
  const safe = (s) => maskText(String(s || ''));
  const kindTitle = kind === 'container' ? 'Контейнер Docker' : kind === 'gitlab-job' ? 'Упавшая джоба GitLab CI' : kind === 'alert' ? 'Алерт мониторинга' : 'Диагностика хоста';
  const out = [];
  out.push('# Расследование инцидента (RCA): ' + safe(title || host || kindTitle));
  out.push('');
  out.push('**Источник:** ' + kindTitle + (host ? ' · **Хост:** `' + safe(host) + '`' : '') + (isProd ? ' · **ОКРУЖЕНИЕ: PROD**' : ''));
  out.push('**Данные:** собраны read-only, секреты и переменные окружения замаскированы.');
  out.push('');
  if (isProd) {
    out.push('> ВНИМАНИЕ: хост помечен как `prod`. Любые изменения предлагай только как безопасный пошаговый план с предварительной read-only проверкой и планом отката. Не выполняй опасные действия без явного подтверждения.');
    out.push('');
  }
  out.push('## Задача для AI');
  out.push('1. Определи наиболее вероятную первопричину (root cause) и 1-2 альтернативные гипотезы.');
  out.push('2. Укажи, какие точечные read-only проверки подтвердят или опровергнут гипотезу.');
  out.push('3. Предложи безопасный пошаговый план исправления (с командами и проверкой результата).');
  out.push('');
  if (alerts && alerts.length) {
    out.push('## Активные алерты мониторинга');
    for (const a of alerts) out.push('- [' + safe(a.severity || a.level || 'warn') + '] ' + safe(a.name || a.title || '') + (a.summary ? ': ' + safe(a.summary) : ''));
    out.push('');
  }
  if (probs && probs.length) {
    out.push('## Выявленные проблемы');
    for (const p of probs) out.push('- [' + safe(p.level || 'info') + '] ' + safe(p.text || p));
    out.push('');
  }
  if (summaryLines && summaryLines.length) {
    out.push('## Сводка');
    for (const l of summaryLines) out.push('- ' + safe(l));
    out.push('');
  }
  for (const sec of extraSections || []) {
    if (!sec || !sec.body) continue;
    out.push('## ' + safe(sec.title || 'Детали'));
    out.push(safe(sec.body).slice(0, 20000));
    out.push('');
  }
  if (logs && String(logs).trim()) {
    out.push('## Логи');
    out.push('```');
    out.push(safe(logs).slice(0, 35000));
    out.push('```');
    out.push('');
  }
  return out.join('\n');
}

module.exports = { isSecretPath, maskText, MARK, DIAG_CMD, OS_EOL, checkOsEol, parseDiag, problems, summary, buildRcaBundle, ITEMS, fileHashCmd, fileCatCmd, SAFE_PATH, parseKv, diffMaps, lineDiff, diffHunks };
