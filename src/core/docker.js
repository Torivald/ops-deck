'use strict';
// Docker panel core: command builders, parsers of `docker ... --format json`,
// grouping by compose project, stats history and the safety policy.
// No I/O here: the app runs the commands (locally or over ssh) and feeds output in.

const READ = ['ps', 'stats', 'logs', 'inspect', 'images', 'volumes', 'networks', 'events', 'info', 'version'];
const FREE = READ.concat(['exec', 'start', 'stop', 'restart', 'pause', 'unpause']);
const CONFIRM = ['rm', 'prune', 'down', 'rmi', 'volume-rm', 'network-rm', 'kill'];

// shell-quote one argument for a POSIX shell (remote host side)
function q(s) { return "'" + String(s).replace(/'/g, "'\\''") + "'"; }

function validId(id) { return typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(id); }

function jsonLines(text) {
  const out = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t[0] !== '{') continue;
    try { out.push(JSON.parse(t)); } catch (e) { /* skip partial line */ }
  }
  return out;
}

function parseLabels(s) {
  const o = {};
  for (const kv of String(s || '').split(',')) {
    const i = kv.indexOf('=');
    if (i > 0) o[kv.slice(0, i)] = kv.slice(i + 1);
  }
  return o;
}

function stateOf(status, state) {
  const st = String(state || '').toLowerCase();
  if (st) return st;
  const s = String(status || '').toLowerCase();
  if (s.startsWith('up')) return s.includes('paused') ? 'paused' : 'running';
  if (s.startsWith('exited')) return 'exited';
  if (s.startsWith('created')) return 'created';
  if (s.startsWith('restarting')) return 'restarting';
  return s.split(' ')[0] || 'unknown';
}

function healthOf(status) {
  const m = /\((healthy|unhealthy|health: starting)\)/i.exec(String(status || ''));
  if (!m) return '';
  return m[1].toLowerCase().replace('health: ', '');
}

function parsePs(text) {
  return jsonLines(text).map(c => {
    const labels = parseLabels(c.Labels);
    return {
      id: c.ID, name: String(c.Names || '').split(',')[0], image: c.Image,
      state: stateOf(c.Status, c.State), status: c.Status, health: healthOf(c.Status),
      ports: c.Ports || '', created: c.CreatedAt || c.RunningFor || '',
      project: labels['com.docker.compose.project'] || '',
      service: labels['com.docker.compose.service'] || '',
      labels
    };
  });
}

function groupByProject(list) {
  const groups = new Map();
  for (const c of list) {
    const k = c.project || '';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(c);
  }
  return [...groups.entries()]
    .sort((a, b) => (a[0] === '' ? 1 : b[0] === '' ? -1 : a[0].localeCompare(b[0])))
    .map(([project, items]) => ({ project, items, running: items.filter(i => i.state === 'running').length }));
}

function filterContainers(list, opts) {
  const o = opts || {};
  const q2 = String(o.text || '').toLowerCase();
  return list.filter(c => {
    if (o.state && o.state !== 'all' && c.state !== o.state) return false;
    if (q2 && !(`${c.name} ${c.image} ${c.project} ${c.ports}`.toLowerCase().includes(q2))) return false;
    return true;
  });
}

// "12.5MiB / 1.9GiB" -> bytes; "1.2kB" -> bytes
function toBytes(s) {
  const m = /^\s*([\d.]+)\s*([KMGTP]?i?B)\s*$/i.exec(String(s || ''));
  if (!m) return 0;
  const n = parseFloat(m[1]);
  const u = m[2].toLowerCase();
  const pow = { b: 0, kb: 1, mb: 2, gb: 3, tb: 4, pb: 5, kib: 1, mib: 2, gib: 3, tib: 4, pib: 5 }[u] || 0;
  const base = u.includes('i') ? 1024 : 1000;
  return Math.round(n * Math.pow(base, pow));
}
function pair(s) { const [a, b] = String(s || '').split('/'); return [toBytes(a), toBytes(b)]; }
function pct(s) { return parseFloat(String(s || '0').replace('%', '')) || 0; }

function parseStats(text) {
  return jsonLines(text).map(s => {
    const [mem, memLimit] = pair(s.MemUsage);
    const [netIn, netOut] = pair(s.NetIO);
    const [blkIn, blkOut] = pair(s.BlockIO);
    return { id: s.ID || s.Container, name: s.Name, cpu: pct(s.CPUPerc), mem, memLimit, memPct: pct(s.MemPerc), netIn, netOut, blkIn, blkOut, pids: parseInt(s.PIDs, 10) || 0 };
  });
}

// in-memory graph: last N seconds, nothing on disk
function pushStats(history, samples, now, windowMs) {
  const w = windowMs || 5 * 60 * 1000;
  for (const s of samples) {
    const key = s.name || s.id;
    const arr = history[key] || (history[key] = []);
    arr.push({ t: now, cpu: s.cpu, mem: s.mem, memPct: s.memPct, netIn: s.netIn, netOut: s.netOut });
    while (arr.length && now - arr[0].t > w) arr.shift();
  }
  return history;
}

function fmtBytes(n) {
  if (!n) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0, v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return (v >= 100 || i === 0 ? v.toFixed(0) : v.toFixed(1)) + ' ' + u[i];
}

// log lines: optional RFC3339 timestamp prefix (docker logs -t), level detection
function parseLogLine(line) {
  let ts = '', msg = String(line);
  const m = /^(\d{4}-\d\d-\d\dT[\d:.]+Z?)\s(.*)$/.exec(msg);
  if (m) { ts = m[1]; msg = m[2]; }
  let level = 'info';
  if (/\b(fatal|panic|critical|crit|error|err|exception|traceback)\b/i.test(msg)) level = 'error';
  else if (/\b(warn|warning)\b/i.test(msg)) level = 'warn';
  else if (/\bdebug|trace\b/i.test(msg)) level = 'debug';
  return { ts, msg, level };
}

function filterLogs(lines, opts) {
  const o = opts || {};
  const t = String(o.text || '').toLowerCase();
  const levels = o.levels || null; // e.g. ['error','warn']
  return lines.filter(l => {
    if (levels && !levels.includes(l.level)) return false;
    if (t && !l.msg.toLowerCase().includes(t)) return false;
    return true;
  });
}

// Build argv arrays. host side: argv is joined with q() for ssh.
function cmd(kind, a) {
  a = a || {};
  const id = a.id;
  if (id !== undefined && !validId(id)) throw new Error('bad container id');
  switch (kind) {
    case 'ps': return ['docker', 'ps', '-a', '--no-trunc', '--format', 'json'];
    case 'stats': return ['docker', 'stats', '--no-stream', '--format', 'json'].concat(a.ids || []);
    case 'statsLive': return ['docker', 'stats', '--format', 'json'];
    case 'logs': {
      const v = ['docker', 'logs'];
      if (a.timestamps !== false) v.push('-t');
      if (a.follow) v.push('-f');
      if (a.since) v.push('--since', String(a.since));
      v.push('--tail', String(a.tail || 500), id);
      return v;
    }
    case 'inspect': return ['docker', 'inspect', id];
    case 'start': case 'stop': case 'restart': case 'pause': case 'unpause': case 'kill':
      return ['docker', kind, id];
    case 'rm': return ['docker', 'rm'].concat(a.force ? ['-f'] : [], [id]);
    case 'exec': return ['docker', 'exec', '-it', id, a.shell || 'sh'];
    case 'execCmd': return ['docker', 'exec', id, 'sh', '-c', String(a.command || '')];
    case 'images': return ['docker', 'images', '--format', 'json'];
    case 'volumes': return ['docker', 'volume', 'ls', '--format', 'json'];
    case 'networks': return ['docker', 'network', 'ls', '--format', 'json'];
    case 'df': return ['docker', 'system', 'df', '--format', 'json'];
    case 'events': return ['docker', 'events', '--format', 'json', '--since', String(a.since || '10m'), '--until', '0s'];
    case 'eventsFor': return ['docker', 'events', '--format', 'json', '--since', String(a.since || '30m'), '--until', '0s', '--filter', 'container=' + id];
    case 'composePs': return ['docker', 'ps', '-a', '--no-trunc', '--filter', 'label=com.docker.compose.project=' + String(a.project || ''), '--format', 'json'];
    case 'prune': return ['docker', a.what === 'volumes' ? 'volume' : a.what === 'images' ? 'image' : 'system', 'prune', '-f'];
    case 'cp': return ['docker', 'cp', a.src, a.dst];
    case 'composeUp': return ['docker', 'compose', '-p', a.project, 'up', '-d'];
    case 'composeDown': return ['docker', 'compose', '-p', a.project, 'down'];
    case 'composePull': return ['docker', 'compose', '-p', a.project, 'pull'];
    case 'composeRestart': return ['docker', 'compose', '-p', a.project, 'restart'];
    default: throw new Error('unknown docker command: ' + kind);
  }
}

// final shell line for a remote host (ssh alias) or local
function shellLine(argv) { return argv.map(q).join(' '); }
function sshLine(alias, argv) { return ['ssh', alias, shellLine(argv)]; }

// ---- safety ----
// kind: command kind. Returns {level:'free'|'confirm'|'strong', reason}
function policy(kind, host) {
  const prod = !!(host && Array.isArray(host.tags) && host.tags.includes('prod'));
  const k = kind === 'execCmd' ? 'exec' : kind;
  if (CONFIRM.includes(k) || /^compose(Down|Stop)$/.test(k) || k === 'composeDown') {
    return { level: prod ? 'strong' : 'confirm', reason: prod ? 'prod-destructive' : 'destructive' };
  }
  if (['stop', 'restart', 'exec', 'pause', 'composeRestart', 'composeUp'].includes(k) && prod) {
    return { level: 'confirm', reason: 'prod' };
  }
  if (FREE.includes(k) || /^compose/.test(k)) return { level: 'free', reason: '' };
  return { level: 'confirm', reason: 'unknown' };
}

// Claude access: reading is immediate on hosts where access is granted
function claudePolicy(kind, granted) {
  if (!granted) return { allow: false, ask: true, reason: 'no-access' };
  if (READ.includes(kind) || kind === 'df') return { allow: true, ask: false };
  if (kind === 'exec' || kind === 'execCmd' || CONFIRM.includes(kind) || /^compose(Down)$/.test(kind)) {
    return { allow: false, ask: true, rememberable: false, reason: 'always-ask' };
  }
  return { allow: false, ask: true, rememberable: true, reason: 'mutating' };
}

// Images, volumes, networks and events as a table: chosen columns with Russian headers instead of every raw field joined.
const LIST_COLS = {
  images: [['Репозиторий', 'Repository'], ['Тег', 'Tag'], ['ID', 'ID'], ['Размер', 'Size'], ['Создан', 'CreatedSince'], ['Контейнеров', 'Containers']],
  volumes: [['Имя', 'Name'], ['Драйвер', 'Driver'], ['Область', 'Scope'], ['Размер', 'Size'], ['Путь', 'Mountpoint']],
  networks: [['Имя', 'Name'], ['Драйвер', 'Driver'], ['Область', 'Scope'], ['ID', 'ID'], ['Внутренняя', 'Internal'], ['IPv6', 'IPv6']],
};
const pad2 = (n) => String(n).padStart(2, '0');
function listTable(what, rows) {
  rows = rows || [];
  if (what === 'events') {
    const head = ['Время', 'Тип', 'Действие', 'Объект'];
    return { head, rows: rows.map((e) => {
      const t = e.time ? new Date(e.time * 1000) : null; const a = e.Actor || {}; const at = a.Attributes || {};
      return [t ? pad2(t.getHours()) + ':' + pad2(t.getMinutes()) + ':' + pad2(t.getSeconds()) : '', e.Type || '', String(e.Action || e.status || '').slice(0, 80), at.name || at.image || String(a.ID || e.id || '').slice(0, 12)];
    }) };
  }
  const cols = LIST_COLS[what]; if (!cols) return { head: [], rows: [] };
  // a column every row leaves empty or N/A (Size of volumes on most engines) is dropped
  const val = (r, k) => { const v = r[k]; return v === undefined || v === null || v === 'N/A' || v === '<none>' && k !== 'Tag' && k !== 'Repository' ? '' : k === 'Internal' || k === 'IPv6' ? (v === 'true' || v === true ? 'да' : 'нет') : String(v); };
  const used = cols.filter(([, k]) => rows.some((r) => val(r, k) !== ''));
  return { head: used.map(([h]) => h), rows: rows.map((r) => used.map(([, k]) => val(r, k))) };
}

function isDaemonDown(err) {
  return /cannot connect to the docker daemon|is the docker daemon running|dockerDesktopLinuxEngine|pipe\/docker|error during connect|docker\.sock.*(?:no such file|connection refused)/i.test(String(err || ''));
}

/* ---------- container diagnostics (read-only, Config.Env stripped, secrets masked) ---------- */
const SECRET_LABEL_RE = /(?:pass(?:word|wd)?|secret|token|api[_-]?key|private[_-]?key|auth|credential|pwd)/i;

function sanitizeInspect(raw, maskFn) {
  const mask = typeof maskFn === 'function' ? maskFn : (s) => String(s || '');
  let obj = raw;
  if (typeof raw === 'string') {
    try { const j = JSON.parse(raw); obj = Array.isArray(j) ? j[0] : j; } catch (e) { return null; }
  } else if (Array.isArray(raw)) {
    obj = raw[0];
  }
  if (!obj || typeof obj !== 'object') return null;
  const st = obj.State || {};
  const hc = obj.HostConfig || {};
  const cfg = obj.Config || {};
  const labels = {};
  for (const [k, v] of Object.entries(cfg.Labels || {})) {
    labels[k] = SECRET_LABEL_RE.test(k) ? '***' : mask(String(v || ''));
  }
  const healthObj = st.Health || null;
  const healthLogs = healthObj && Array.isArray(healthObj.Log)
    ? healthObj.Log.slice(-5).map((x) => ({
      start: x.Start || '',
      end: x.End || '',
      exitCode: Number(x.ExitCode) || 0,
      output: mask(String(x.Output || '').trim()).slice(0, 400),
    }))
    : [];
  const mounts = Array.isArray(obj.Mounts)
    ? obj.Mounts.map((m) => ({
      type: m.Type || '',
      source: m.Source || m.Name || '',
      destination: m.Destination || '',
      rw: m.RW !== false,
    }))
    : [];
  const nets = (obj.NetworkSettings && obj.NetworkSettings.Networks) || {};
  const networks = Object.entries(nets).map(([name, n]) => ({
    name,
    ip: (n && n.IPAddress) || '',
    gateway: (n && n.Gateway) || '',
    aliases: Array.isArray(n && n.Aliases) ? n.Aliases.slice(0, 6) : [],
  }));
  const nanoCpus = Number(hc.NanoCpus) || 0;
  const cpuQuota = Number(hc.CpuQuota) || 0;
  const cpuPeriod = Number(hc.CpuPeriod) || 100000;
  const cpuLimit = nanoCpus > 0 ? Math.round((nanoCpus / 1e9) * 100) / 100 : (cpuQuota > 0 ? Math.round((cpuQuota / cpuPeriod) * 100) / 100 : 0);
  // Config.Env is intentionally omitted so environment secrets never enter diagnostics or AI bundles.
  return {
    id: String(obj.Id || '').slice(0, 12),
    name: String(obj.Name || '').replace(/^\//, ''),
    image: String(cfg.Image || obj.Image || ''),
    created: String(obj.Created || ''),
    status: String(st.Status || '').toLowerCase(),
    running: !!st.Running,
    exitCode: Number(st.ExitCode) || 0,
    oomKilled: !!st.OOMKilled,
    error: mask(String(st.Error || '').trim()),
    startedAt: String(st.StartedAt || ''),
    finishedAt: String(st.FinishedAt || ''),
    restartCount: Number(obj.RestartCount) || 0,
    restartPolicy: (hc.RestartPolicy && hc.RestartPolicy.Name) || '',
    health: healthObj ? String(healthObj.Status || '').toLowerCase() : '',
    healthLogs,
    memLimit: Number(hc.Memory) || 0,
    cpuLimit,
    mounts,
    networks,
    project: labels['com.docker.compose.project'] || '',
    service: labels['com.docker.compose.service'] || '',
    envStripped: Array.isArray(cfg.Env) ? cfg.Env.length : 0,
  };
}

function parseContainerDiag({ inspectRaw = '', logsRaw = '', eventsRaw = '', statsRaw = '', siblingsRaw = '' } = {}, maskFn) {
  const mask = typeof maskFn === 'function' ? maskFn : (s) => String(s || '');
  const info = sanitizeInspect(inspectRaw, mask);
  const statsList = parseStats(statsRaw);
  const stat = statsList[0] || null;
  const events = jsonLines(eventsRaw).map((e) => {
    const a = e.Actor || {};
    const at = a.Attributes || {};
    return {
      time: e.time ? new Date(e.time * 1000).toISOString() : '',
      action: String(e.Action || e.status || ''),
      exitCode: at.exitCode !== undefined ? String(at.exitCode) : '',
      signal: at.signal !== undefined ? String(at.signal) : '',
    };
  });
  const logs = String(logsRaw || '').split(/\r?\n/).filter(Boolean).slice(-200).map((l) => mask(l));
  const siblings = parsePs(siblingsRaw).filter((c) => !info || c.name !== info.name);
  const memLimit = (info && info.memLimit) || (stat && stat.memLimit) || 0;
  const memUsage = stat ? stat.mem : 0;
  const memPct = stat && stat.memPct ? stat.memPct : (memLimit > 0 && memUsage > 0 ? Math.round((1000 * memUsage) / memLimit) / 10 : 0);
  return {
    ok: !!info,
    info,
    stat,
    memUsage,
    memLimit,
    memPct,
    cpuPct: stat ? stat.cpu : 0,
    logs,
    events,
    siblings,
  };
}

function containerProblems(cd) {
  const P = [];
  if (!cd || !cd.ok || !cd.info) return [{ level: 'error', text: 'Не удалось прочитать docker inspect контейнера' }];
  const i = cd.info;
  if (i.oomKilled || i.exitCode === 137) P.push({ level: 'error', code: 'oom', text: 'Контейнер убит по OOM (OOMKilled / ExitCode ' + i.exitCode + ')' });
  if (i.status === 'restarting' || i.restartCount >= 5) P.push({ level: 'error', code: 'crashloop', text: 'Возможный crash loop: статус ' + i.status + ', перезапусков ' + i.restartCount });
  else if (i.restartCount >= 2) P.push({ level: 'warn', code: 'restarts', text: 'Повышенное число перезапусков: ' + i.restartCount });
  if (i.health === 'unhealthy') P.push({ level: 'error', code: 'unhealthy', text: 'Healthcheck в состоянии unhealthy' });
  if (i.status === 'exited' && i.exitCode !== 0 && i.exitCode !== 137) P.push({ level: 'error', code: 'exit', text: 'Завершён с кодом ошибки ExitCode ' + i.exitCode + (i.error ? ' (' + i.error + ')' : '') });
  if (i.memLimit > 0 && cd.memPct >= 95) P.push({ level: 'error', code: 'memlimit', text: 'Упёрся в лимит памяти: ' + fmtBytes(cd.memUsage) + ' / ' + fmtBytes(i.memLimit) + ' (' + cd.memPct + '%)' });
  else if (i.memLimit > 0 && cd.memPct >= 85) P.push({ level: 'warn', code: 'memlimit', text: 'Высокое потребление памяти: ' + fmtBytes(cd.memUsage) + ' / ' + fmtBytes(i.memLimit) + ' (' + cd.memPct + '%)' });
  const badSibs = (cd.siblings || []).filter((s) => s.state !== 'running' || s.health === 'unhealthy');
  if (badSibs.length) P.push({ level: 'warn', code: 'siblings', text: 'Проблемы у соседних контейнеров compose (' + i.project + '): ' + badSibs.map((s) => s.name + ' [' + s.state + (s.health ? '/' + s.health : '') + ']').slice(0, 6).join(', ') });
  const oomEv = (cd.events || []).filter((e) => /oom|die|kill/i.test(e.action));
  if (oomEv.length && !i.oomKilled) P.push({ level: 'warn', code: 'events', text: 'События за 30 мин: ' + oomEv.map((e) => e.action + (e.exitCode ? '(' + e.exitCode + ')' : '')).slice(-6).join(', ') });
  return P.sort((a, b) => ({ error: 0, warn: 1, info: 2 }[a.level] - { error: 0, warn: 1, info: 2 }[b.level]));
}

function containerSummary(cd) {
  if (!cd || !cd.info) return [];
  const i = cd.info;
  const L = [
    'контейнер: ' + i.name + ' · образ ' + i.image + (i.project ? ' · compose ' + i.project + (i.service ? '/' + i.service : '') : ''),
    'состояние: ' + i.status + ', ExitCode=' + i.exitCode + ', OOMKilled=' + i.oomKilled + ', RestartCount=' + i.restartCount + (i.restartPolicy ? ' (' + i.restartPolicy + ')' : ''),
  ];
  if (i.health) L.push('healthcheck: ' + i.health + (i.healthLogs.length ? ' (последний код ' + i.healthLogs[i.healthLogs.length - 1].exitCode + ')' : ''));
  if (cd.stat || i.memLimit || i.cpuLimit) {
    L.push('ресурсы: CPU ' + (cd.stat ? cd.cpuPct + '%' : 'n/a') + (i.cpuLimit ? ' / лимит ' + i.cpuLimit + ' CPU' : '') + ', RAM ' + (cd.stat ? fmtBytes(cd.memUsage) : 'n/a') + (i.memLimit ? ' / лимит ' + fmtBytes(i.memLimit) + ' (' + cd.memPct + '%)' : ' (без лимита)'));
  }
  if (i.mounts.length) L.push('mounts: ' + i.mounts.slice(0, 8).map((m) => (m.source || m.type) + ' -> ' + m.destination + (m.rw ? '' : ':ro')).join(', '));
  if (i.networks.length) L.push('сети: ' + i.networks.map((n) => n.name + (n.ip ? ' (' + n.ip + ')' : '')).join(', '));
  if (cd.siblings && cd.siblings.length) L.push('соседи compose: ' + cd.siblings.map((s) => s.name + '=' + s.state + (s.health ? '/' + s.health : '')).join(', '));
  L.push('Config.Env вырезан (' + i.envStripped + ' переменных скрыто)');
  return L;
}

module.exports = {
  READ, FREE, CONFIRM, q, validId, jsonLines, parseLabels, parsePs, groupByProject, filterContainers,
  toBytes, parseStats, pushStats, fmtBytes, parseLogLine, filterLogs, cmd, shellLine, sshLine, policy, claudePolicy, listTable, isDaemonDown,
  sanitizeInspect, parseContainerDiag, containerProblems, containerSummary,
};
