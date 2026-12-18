'use strict';
// Built-in Monitoring & 100-VM Fleet Diagnostics core (pure logic, no I/O):
// - Prometheus exposition text parser (node_exporter + cAdvisor) + counter rate calculator
// - Prometheus / Alertmanager HTTP API query builders & response parsers + PromQL presets
// - Virtualization read-only API adapters (Proxmox VE, VMware vSphere/vCenter, Generic JSON)
// - 24h sliding history ring buffer
// - Local threshold rules engine (5 built-in rules, overrides, for/cooldown flapping guard, silences)
// - 2-stage fleet sweep (~100 VMs): Stage 1 fast SSH auto-discovery of roles/systemd/docker,
//   Stage 2 targeted deep dive on problematic VMs (logs + earliest error time + safe config checks)
// - Self-contained tabbed HTML artifact report (Stats / Problematic / All by Group / Alerts)
// - Shareable masked memory.md infrastructure snapshot export
// - Theme-aware responsive SVG charts & sparklines

const enc = encodeURIComponent;
const SECRET_PATH = /(\/etc\/shadow|\/etc\/gshadow|id_rsa|id_ed25519|\.ssh\/|\.pem\b|\.key\b|\.kdbx|\.gnupg|\.env\b|secrets?\.ya?ml|vault.*pass|\.git-credentials|\.netrc|\/proc\/\d+\/environ)/i;

function escHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function normUrl(u) {
  const s = String(u || '').trim().replace(/\/+$/, '');
  if (!s) return '';
  return /^https?:\/\//i.test(s) ? s : 'https://' + s;
}

function fmtBytes(b) {
  const n = Number(b) || 0;
  if (n >= 1099511627776) return (n / 1099511627776).toFixed(1) + ' ТБ';
  if (n >= 1073741824) return (n / 1073741824).toFixed(1) + ' ГБ';
  if (n >= 1048576) return (n / 1048576).toFixed(1) + ' МБ';
  if (n >= 1024) return Math.round(n / 1024) + ' КБ';
  return Math.round(n) + ' Б';
}

function fmtRate(bps) {
  return fmtBytes(bps) + '/с';
}

/* ---------- 1. Prometheus Exposition Text Format Parser (node_exporter + cAdvisor) ---------- */
function parseLabels(raw) {
  const out = {};
  if (!raw) return out;
  const re = /([A-Za-z_][A-Za-z0-9_]*)\s*=\s*"((?:[^"\\]|\\.)*)"/g;
  let m;
  while ((m = re.exec(raw))) {
    out[m[1]] = m[2].replace(/\\"/g, '"').replace(/\\\\/g, '\\').replace(/\\n/g, '\n');
  }
  return out;
}

function parseExposition(text) {
  const samples = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^([A-Za-z_:][A-Za-z0-9_:]*)(?:\{([^}]*)\})?\s+([-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?|[+-]?Inf|NaN)/.exec(line);
    if (!m) continue;
    const val = Number(m[3]);
    if (!Number.isFinite(val)) continue;
    samples.push({ name: m[1], labels: parseLabels(m[2]), value: val });
  }
  return samples;
}

function extractNodeSnapshot(samples, prevCounters, dtSec) {
  const list = Array.isArray(samples) ? samples : [];
  const dt = Number(dtSec) > 0 ? Number(dtSec) : 0;
  const prev = prevCounters || {};
  const nextCounters = {};

  let cpuTotal = 0; let cpuIdle = 0; let cpuIowait = 0;
  let memTotal = 0; let memAvail = 0; let memFree = 0; let memBuf = 0; let memCache = 0;
  let swapTotal = 0; let swapFree = 0;
  let load1 = null; let load5 = null; let load15 = null;
  let diskRead = 0; let diskWrite = 0;
  let netRx = 0; let netTx = 0;
  const fsSize = new Map();
  const fsAvail = new Map();
  const ignoreFs = new Set(['tmpfs', 'devtmpfs', 'squashfs', 'overlay', 'proc', 'sysfs', 'cgroup', 'cgroup2', 'ramfs', 'nsfs', 'fuse.lxcfs']);

  for (const s of list) {
    const n = s.name; const lb = s.labels || {}; const v = s.value;
    if (n === 'node_cpu_seconds_total') {
      cpuTotal += v;
      if (lb.mode === 'idle') cpuIdle += v;
      if (lb.mode === 'iowait') cpuIowait += v;
    } else if (n === 'node_memory_MemTotal_bytes') memTotal = v;
    else if (n === 'node_memory_MemAvailable_bytes') memAvail = v;
    else if (n === 'node_memory_MemFree_bytes') memFree = v;
    else if (n === 'node_memory_Buffers_bytes') memBuf = v;
    else if (n === 'node_memory_Cached_bytes') memCache = v;
    else if (n === 'node_memory_SwapTotal_bytes') swapTotal = v;
    else if (n === 'node_memory_SwapFree_bytes') swapFree = v;
    else if (n === 'node_load1') load1 = v;
    else if (n === 'node_load5') load5 = v;
    else if (n === 'node_load15') load15 = v;
    else if (n === 'node_filesystem_size_bytes' && lb.mountpoint && !ignoreFs.has(lb.fstype)) fsSize.set(lb.mountpoint, v);
    else if (n === 'node_filesystem_avail_bytes' && lb.mountpoint && !ignoreFs.has(lb.fstype)) fsAvail.set(lb.mountpoint, v);
    else if (n === 'node_disk_read_bytes_total') diskRead += v;
    else if (n === 'node_disk_written_bytes_total') diskWrite += v;
    else if (n === 'node_network_receive_bytes_total' && lb.device && lb.device !== 'lo') netRx += v;
    else if (n === 'node_network_transmit_bytes_total' && lb.device && lb.device !== 'lo') netTx += v;
  }

  nextCounters.cpuTotal = cpuTotal;
  nextCounters.cpuIdle = cpuIdle;
  nextCounters.cpuIowait = cpuIowait;
  nextCounters.diskRead = diskRead;
  nextCounters.diskWrite = diskWrite;
  nextCounters.netRx = netRx;
  nextCounters.netTx = netTx;

  let cpuPct = null;
  let iowaitPct = null;
  if (prev.cpuTotal !== undefined && cpuTotal > prev.cpuTotal) {
    const dTot = cpuTotal - prev.cpuTotal;
    const dIdle = Math.max(0, cpuIdle - (prev.cpuIdle || 0));
    const dIo = Math.max(0, cpuIowait - (prev.cpuIowait || 0));
    cpuPct = Math.max(0, Math.min(100, +((1 - dIdle / dTot) * 100).toFixed(1)));
    iowaitPct = Math.max(0, Math.min(100, +((dIo / dTot) * 100).toFixed(1)));
  }

  const effAvail = memAvail || (memFree + memBuf + memCache);
  const memUsed = memTotal > 0 ? Math.max(0, memTotal - effAvail) : 0;
  const ramPct = memTotal > 0 ? +((memUsed / memTotal) * 100).toFixed(1) : null;
  const swapUsed = swapTotal > 0 ? Math.max(0, swapTotal - swapFree) : 0;
  const swapPct = swapTotal > 0 ? +((swapUsed / swapTotal) * 100).toFixed(1) : 0;

  const disks = [];
  for (const [mount, size] of fsSize.entries()) {
    if (size <= 0) continue;
    const avail = fsAvail.get(mount) ?? size;
    const used = Math.max(0, size - avail);
    disks.push({ mount, sizeBytes: size, usedBytes: used, availBytes: avail, usedPct: +((used / size) * 100).toFixed(1) });
  }
  disks.sort((a, b) => b.usedPct - a.usedPct);
  const diskMax = disks.length ? disks[0].usedPct : null;

  const rate = (cur, old) => (dt > 0 && old !== undefined && cur >= old ? (cur - old) / dt : 0);

  return {
    up: list.length > 0,
    cpuPct,
    iowaitPct,
    ramPct,
    memTotalBytes: memTotal,
    memUsedBytes: memUsed,
    swapPct,
    swapTotalBytes: swapTotal,
    swapUsedBytes: swapUsed,
    load1,
    load5,
    load15,
    disks,
    diskMax,
    diskReadBps: rate(diskRead, prev.diskRead),
    diskWriteBps: rate(diskWrite, prev.diskWrite),
    netRxBps: rate(netRx, prev.netRx),
    netTxBps: rate(netTx, prev.netTx),
    counters: nextCounters,
  };
}

function extractCadvisorContainers(samples, prevCounters, dtSec) {
  const byName = new Map();
  const prev = prevCounters || {};
  const nextCounters = {};
  const dt = Number(dtSec) > 0 ? Number(dtSec) : 0;

  for (const s of (samples || [])) {
    const lb = s.labels || {};
    const name = lb.name || lb.container_label_com_docker_compose_service || '';
    if (!name || name === '/' || lb.id === '/') continue;
    if (!byName.has(name)) {
      byName.set(name, {
        name,
        image: lb.image || '',
        cpuSec: 0,
        memBytes: 0,
        memLimitBytes: 0,
        netRx: 0,
        netTx: 0,
        oomEvents: 0,
      });
    }
    const c = byName.get(name);
    if (!c.image && lb.image) c.image = lb.image;
    if (s.name === 'container_cpu_usage_seconds_total') c.cpuSec = Math.max(c.cpuSec, s.value);
    else if (s.name === 'container_memory_working_set_bytes' || s.name === 'container_memory_usage_bytes') c.memBytes = Math.max(c.memBytes, s.value);
    else if (s.name === 'container_spec_memory_limit_bytes' && s.value > 0 && s.value < 1e15) c.memLimitBytes = s.value;
    else if (s.name === 'container_network_receive_bytes_total') c.netRx += s.value;
    else if (s.name === 'container_network_transmit_bytes_total') c.netTx += s.value;
    else if (s.name === 'container_oom_events_total') c.oomEvents = Math.max(c.oomEvents, s.value);
  }

  const containers = [];
  for (const c of byName.values()) {
    const p = prev[c.name] || {};
    nextCounters[c.name] = { cpuSec: c.cpuSec, netRx: c.netRx, netTx: c.netTx };
    const cpuPct = dt > 0 && p.cpuSec !== undefined && c.cpuSec >= p.cpuSec ? +(((c.cpuSec - p.cpuSec) / dt) * 100).toFixed(1) : 0;
    const memPct = c.memLimitBytes > 0 ? +((c.memBytes / c.memLimitBytes) * 100).toFixed(1) : null;
    const netRxBps = dt > 0 && p.netRx !== undefined && c.netRx >= p.netRx ? (c.netRx - p.netRx) / dt : 0;
    const netTxBps = dt > 0 && p.netTx !== undefined && c.netTx >= p.netTx ? (c.netTx - p.netTx) / dt : 0;
    containers.push({
      name: c.name,
      image: c.image,
      cpuPct,
      memBytes: c.memBytes,
      memLimitBytes: c.memLimitBytes,
      memPct,
      netRxBps,
      netTxBps,
      oomEvents: c.oomEvents,
      problem: (c.oomEvents > 0) || (memPct !== null && memPct >= 90),
    });
  }
  containers.sort((a, b) => (b.problem - a.problem) || (b.cpuPct - a.cpuPct) || (b.memBytes - a.memBytes));
  return { containers, counters: nextCounters };
}

/* ---------- 2. Prometheus / Alertmanager API builders & parsers ---------- */
function promQueryUrl(base, query, timeSec) {
  const b = normUrl(base);
  return b + '/api/v1/query?query=' + enc(String(query || '')) + (timeSec ? '&time=' + enc(String(timeSec)) : '');
}

function promRangeUrl(base, query, startSec, endSec, stepSec) {
  const b = normUrl(base);
  return b + '/api/v1/query_range?query=' + enc(String(query || ''))
    + '&start=' + enc(String(Math.floor(startSec)))
    + '&end=' + enc(String(Math.floor(endSec)))
    + '&step=' + enc(String(Math.max(15, Math.floor(stepSec || 60))));
}

function promAlertsUrl(base) { return normUrl(base) + '/api/v1/alerts'; }
function amAlertsUrl(base) { return normUrl(base) + '/api/v2/alerts?active=true&silenced=false'; }

const PROMQL_PRESETS = [
  { id: 'down', title: 'Недоступные таргеты (up == 0)', query: 'up == 0' },
  { id: 'top_cpu', title: 'Топ хостов по CPU (%)', query: 'topk(15, 100 - (avg by (instance) (rate(node_cpu_seconds_total{mode="idle"}[5m])) * 100))' },
  { id: 'high_disk', title: 'Диски > 85%', query: '(1 - (node_filesystem_avail_bytes{fstype!~"tmpfs|overlay|squashfs"} / node_filesystem_size_bytes{fstype!~"tmpfs|overlay|squashfs"})) * 100 > 85' },
  { id: 'high_ram', title: 'RAM > 85%', query: '(1 - (node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes)) * 100 > 85' },
  { id: 'net_err', title: 'Ошибки сети (rate 5m)', query: 'topk(15, sum by (instance, device) (rate(node_network_receive_errs_total[5m]) + rate(node_network_transmit_errs_total[5m])) > 0)' },
  { id: 'cadvisor_mem', title: 'Контейнеры близко к лимиту RAM', query: 'topk(15, (container_memory_working_set_bytes{name!=""} / container_spec_memory_limit_bytes{name!=""} > 0.75) * 100)' },
];

function hostPromQueries(instance) {
  const inst = String(instance || '').replace(/"/g, '\\"');
  return {
    cpu: '100 - (avg(rate(node_cpu_seconds_total{instance="' + inst + '",mode="idle"}[5m])) * 100)',
    ram: '(1 - (node_memory_MemAvailable_bytes{instance="' + inst + '"} / node_memory_MemTotal_bytes{instance="' + inst + '"})) * 100',
    swap: '(1 - (node_memory_SwapFree_bytes{instance="' + inst + '"} / clamp_min(node_memory_SwapTotal_bytes{instance="' + inst + '"}, 1))) * 100',
    diskRead: 'sum(rate(node_disk_read_bytes_total{instance="' + inst + '"}[5m]))',
    diskWrite: 'sum(rate(node_disk_written_bytes_total{instance="' + inst + '"}[5m]))',
    netRx: 'sum(rate(node_network_receive_bytes_total{instance="' + inst + '",device!="lo"}[5m]))',
    netTx: 'sum(rate(node_network_transmit_bytes_total{instance="' + inst + '",device!="lo"}[5m]))',
  };
}

function parsePromVector(json) {
  if (!json || json.status !== 'success' || !json.data || !Array.isArray(json.data.result)) return [];
  return json.data.result.map((r) => ({
    metric: r.metric || {},
    ts: Array.isArray(r.value) ? Number(r.value[0]) * 1000 : Date.now(),
    value: Array.isArray(r.value) ? Number(r.value[1]) : NaN,
  })).filter((x) => Number.isFinite(x.value));
}

function parsePromMatrix(json) {
  if (!json || json.status !== 'success' || !json.data || !Array.isArray(json.data.result)) return [];
  return json.data.result.map((r) => ({
    metric: r.metric || {},
    points: (r.values || []).map(([t, v]) => ({ ts: Number(t) * 1000, value: Number(v) })).filter((p) => Number.isFinite(p.value)),
  }));
}

function parsePromAlerts(json, sourceName) {
  const arr = (json && json.data && Array.isArray(json.data.alerts)) ? json.data.alerts : [];
  return arr.filter((a) => a.state === 'firing').map((a) => {
    const lb = a.labels || {};
    const an = a.annotations || {};
    return {
      id: 'prom:' + (sourceName || '') + ':' + (lb.alertname || 'alert') + ':' + (lb.instance || ''),
      source: 'prometheus',
      sourceName: sourceName || 'Prometheus',
      name: String(lb.alertname || 'Alert'),
      severity: String(lb.severity || 'warning').toLowerCase(),
      instance: String(lb.instance || lb.host || lb.nodename || ''),
      summary: String(an.summary || an.description || lb.alertname || ''),
      startedAt: a.activeAt ? Date.parse(a.activeAt) || Date.now() : Date.now(),
      labels: lb,
    };
  });
}

function parseAlertmanagerAlerts(json, sourceName) {
  const arr = Array.isArray(json) ? json : [];
  return arr.filter((a) => !a.status || a.status.state === 'active').map((a) => {
    const lb = a.labels || {};
    const an = a.annotations || {};
    return {
      id: 'am:' + (a.fingerprint || ((lb.alertname || 'alert') + ':' + (lb.instance || ''))),
      source: 'alertmanager',
      sourceName: sourceName || 'Alertmanager',
      name: String(lb.alertname || 'Alert'),
      severity: String(lb.severity || 'warning').toLowerCase(),
      instance: String(lb.instance || lb.host || lb.nodename || ''),
      summary: String(an.summary || an.description || lb.alertname || ''),
      startedAt: a.startsAt ? Date.parse(a.startsAt) || Date.now() : Date.now(),
      labels: lb,
    };
  });
}

function stripPort(inst) {
  return String(inst || '').trim().toLowerCase().replace(/:\d+$/, '');
}

function matchHostInstance(hostAlias, hostRecord, instances) {
  const h = hostRecord || {};
  const list = (instances || []).map((x) => (typeof x === 'string' ? { instance: x, nodename: '' } : x));
  const want = [h.promInstance, hostAlias, h.hostName, h.ip].map((x) => stripPort(x)).filter(Boolean);
  for (const w of want) {
    const exact = list.find((it) => String(it.instance || '').toLowerCase() === w || stripPort(it.instance) === w || stripPort(it.nodename) === w);
    if (exact) return exact.instance;
  }
  const shortAlias = stripPort(hostAlias).split('.')[0];
  if (shortAlias && shortAlias.length >= 3) {
    const shortHit = list.find((it) => stripPort(it.instance).split('.')[0] === shortAlias || stripPort(it.nodename).split('.')[0] === shortAlias);
    if (shortHit) return shortHit.instance;
  }
  return '';
}

/* ---------- 3. Virtualization Read-Only API Adapters (Proxmox VE / vSphere / Generic) ---------- */
const VIRT_KINDS = {
  proxmox: { id: 'proxmox', title: 'Proxmox VE API' },
  vsphere: { id: 'vsphere', title: 'VMware vSphere / vCenter REST' },
  generic: { id: 'generic', title: 'Универсальный HTTP/JSON API' },
};

function virtListReq(src, token) {
  const base = normUrl(src && src.url);
  if (!base) throw new Error('не задан URL API виртуализации');
  if (src.kind === 'proxmox') {
    return {
      method: 'GET',
      url: base + '/api2/json/cluster/resources?type=vm',
      headers: token ? { Authorization: token.startsWith('PVEAPIToken=') ? token : ('PVEAPIToken=' + token) } : {},
    };
  }
  if (src.kind === 'vsphere') {
    return {
      method: 'GET',
      url: base + '/api/vcenter/vm',
      headers: token ? { 'vmware-api-session-id': token } : {},
    };
  }
  return {
    method: 'GET',
    url: base,
    headers: token ? { Authorization: 'Bearer ' + token } : {},
  };
}

function parseVirtVms(kind, json) {
  const arr = kind === 'proxmox'
    ? (Array.isArray(json && json.data) ? json.data : [])
    : (Array.isArray(json) ? json : (Array.isArray(json && json.value) ? json.value : (Array.isArray(json && json.vms) ? json.vms : [])));
  return arr.map((v) => {
    if (kind === 'proxmox') {
      return {
        id: String(v.vmid || v.id || ''),
        name: String(v.name || ''),
        status: String(v.status || ''),
        node: String(v.node || ''),
        vcpu: Number(v.maxcpu || 0),
        cpuPct: v.cpu !== undefined ? +(Number(v.cpu) * 100).toFixed(1) : null,
        memBytes: Number(v.mem || 0),
        maxMemBytes: Number(v.maxmem || 0),
        uptimeSec: Number(v.uptime || 0),
      };
    }
    if (kind === 'vsphere') {
      return {
        id: String(v.vm || v.id || ''),
        name: String(v.name || ''),
        status: String(v.power_state || '').toLowerCase(),
        node: String(v.host || ''),
        vcpu: Number(v.cpu_count || 0),
        cpuPct: null,
        memBytes: 0,
        maxMemBytes: Number(v.memory_size_MiB || 0) * 1048576,
        uptimeSec: 0,
      };
    }
    return {
      id: String(v.id || v.name || ''),
      name: String(v.name || v.hostname || ''),
      status: String(v.status || v.state || ''),
      node: String(v.node || v.hypervisor || v.host || ''),
      vcpu: Number(v.vcpu || v.cpus || 0),
      cpuPct: v.cpuPct !== undefined ? Number(v.cpuPct) : null,
      memBytes: Number(v.memBytes || 0),
      maxMemBytes: Number(v.maxMemBytes || 0),
      uptimeSec: Number(v.uptimeSec || 0),
    };
  }).filter((x) => x.name || x.id);
}

function findVirtVm(vms, hostAlias, hostRec) {
  const h = hostRec || {};
  const want = [hostAlias, h.hostName, h.ip].map((x) => String(x || '').trim().toLowerCase()).filter(Boolean);
  const short = want.map((x) => x.split('.')[0]).filter((x) => x.length >= 3);
  for (const w of want) {
    const hit = (vms || []).find((v) => v.name.toLowerCase() === w);
    if (hit) return hit;
  }
  for (const s of short) {
    const hit = (vms || []).find((v) => v.name.toLowerCase().split('.')[0] === s);
    if (hit) return hit;
  }
  return null;
}

/* ---------- 4. 24h Sliding History Ring Buffer ---------- */
const MAX_HISTORY_MS = 24 * 3600e3;
const MAX_POINTS_PER_HOST = 1440;

function pushHistory(store, host, sample, now) {
  const t = Number(now) || Date.now();
  const s = store || {};
  const arr = (s[host] = Array.isArray(s[host]) ? s[host] : []);
  arr.push({
    ts: Number(sample.ts) || t,
    cpu: sample.cpuPct ?? sample.cpu ?? null,
    ram: sample.ramPct ?? sample.ram ?? null,
    swap: sample.swapPct ?? sample.swap ?? null,
    diskMax: sample.diskMax ?? null,
    load1: sample.load1 ?? null,
    diskReadBps: sample.diskReadBps || 0,
    diskWriteBps: sample.diskWriteBps || 0,
    netRxBps: sample.netRxBps || 0,
    netTxBps: sample.netTxBps || 0,
  });
  const cutoff = t - MAX_HISTORY_MS;
  while (arr.length > MAX_POINTS_PER_HOST || (arr.length && arr[0].ts < cutoff)) arr.shift();
  return s;
}

function sliceHistory(store, host, rangeMinutes, now) {
  const arr = (store && store[host]) || [];
  const cutoff = (Number(now) || Date.now()) - (Number(rangeMinutes) || 60) * 60000;
  return arr.filter((p) => p.ts >= cutoff);
}

/* ---------- 5. Local Alert Rules & Deduplication / Silencing ---------- */
const DEFAULT_RULES = [
  { id: 'host_down', name: 'Хост недоступен', metric: 'down', threshold: 1, forMin: 2, severity: 'critical', enabled: true, notifyProd: true, notifyNonProd: true, cooldownMin: 15, overrides: [] },
  { id: 'disk_warn', name: 'Заполнение диска > 85%', metric: 'diskMax', threshold: 85, forMin: 0, severity: 'warning', enabled: true, notifyProd: true, notifyNonProd: false, cooldownMin: 30, overrides: [] },
  { id: 'disk_crit', name: 'Заполнение диска > 95%', metric: 'diskMax', threshold: 95, forMin: 0, severity: 'critical', enabled: true, notifyProd: true, notifyNonProd: true, cooldownMin: 15, overrides: [] },
  { id: 'ram_high', name: 'Использование RAM > 90%', metric: 'ramPct', threshold: 90, forMin: 5, severity: 'warning', enabled: true, notifyProd: true, notifyNonProd: false, cooldownMin: 20, overrides: [] },
  { id: 'cpu_high', name: 'Загрузка CPU > 90%', metric: 'cpuPct', threshold: 90, forMin: 5, severity: 'warning', enabled: true, notifyProd: true, notifyNonProd: false, cooldownMin: 20, overrides: [] },
  { id: 'container_issue', name: 'Проблема контейнера (OOM/unhealthy/restarting)', metric: 'container', threshold: 1, forMin: 0, severity: 'critical', enabled: true, notifyProd: true, notifyNonProd: true, cooldownMin: 15, overrides: [] },
];

function effectiveRuleForHost(rule, hostAlias, groups) {
  if (!rule) return null;
  let out = Object.assign({}, rule);
  const ovs = Array.isArray(rule.overrides) ? rule.overrides : [];
  const gSet = new Set((groups || []).map((g) => String(g).toLowerCase()));
  for (const ov of ovs) {
    const sc = String(ov.scope || '').toLowerCase();
    if (sc && (sc === String(hostAlias || '').toLowerCase() || gSet.has(sc))) {
      if (ov.enabled !== undefined) out.enabled = !!ov.enabled;
      if (ov.threshold !== undefined && !isNaN(Number(ov.threshold))) out.threshold = Number(ov.threshold);
      if (ov.forMin !== undefined && !isNaN(Number(ov.forMin))) out.forMin = Number(ov.forMin);
    }
  }
  return out;
}

function isSilenced(alertKey, silences, now) {
  const t = Number(now) || Date.now();
  return (silences || []).some((s) => s && s.key === alertKey && (!s.until || s.until > t));
}

function evaluateRules({ hostSnapshots, rules, prevState, silences, now }) {
  const t = Number(now) || Date.now();
  const nextState = Object.assign({}, prevState || {});
  const active = [];
  const toNotify = [];
  const ruleList = Array.isArray(rules) && rules.length ? rules : DEFAULT_RULES;

  for (const snap of (hostSnapshots || [])) {
    const host = snap.host;
    const isProd = !!snap.isProd;
    for (const baseRule of ruleList) {
      const rule = effectiveRuleForHost(baseRule, host, snap.groups);
      if (!rule || !rule.enabled) continue;
      let breached = false;
      let detail = '';
      if (rule.metric === 'down') {
        breached = snap.up === false;
        detail = snap.error || 'Хост не отвечает';
      } else if (rule.metric === 'diskMax') {
        breached = snap.diskMax !== null && snap.diskMax !== undefined && snap.diskMax >= rule.threshold;
        const topD = (snap.disks || [])[0];
        detail = 'Диск ' + (topD ? topD.mount + ' ' : '') + snap.diskMax + '% (порог ' + rule.threshold + '%)';
      } else if (rule.metric === 'ramPct') {
        breached = snap.ramPct !== null && snap.ramPct !== undefined && snap.ramPct >= rule.threshold;
        detail = 'RAM ' + snap.ramPct + '% (порог ' + rule.threshold + '%)';
      } else if (rule.metric === 'cpuPct') {
        breached = snap.cpuPct !== null && snap.cpuPct !== undefined && snap.cpuPct >= rule.threshold;
        detail = 'CPU ' + snap.cpuPct + '% (порог ' + rule.threshold + '%)';
      } else if (rule.metric === 'container') {
        const bad = (snap.badContainers || []);
        breached = bad.length > 0;
        detail = bad.slice(0, 3).map((c) => c.name + ' (' + c.reason + ')').join(', ');
      }

      const key = rule.id + ':' + host;
      const st = nextState[key] || { pendingSince: 0, lastNotified: 0 };
      if (!breached) {
        delete nextState[key];
        continue;
      }
      if (!st.pendingSince) st.pendingSince = t;
      nextState[key] = st;
      const forMs = Math.max(0, Number(rule.forMin) || 0) * 60000;
      if (t - st.pendingSince < forMs) continue;

      const silenced = isSilenced(key, silences, t);
      const alert = {
        id: key,
        ruleId: rule.id,
        source: 'local',
        host,
        isProd,
        name: rule.name,
        severity: rule.severity,
        summary: detail,
        startedAt: st.pendingSince,
        silenced,
      };
      active.push(alert);

      const wantNotify = isProd ? rule.notifyProd !== false : (rule.notifyNonProd === true || rule.severity === 'critical');
      const coolMs = Math.max(1, Number(rule.cooldownMin) || 15) * 60000;
      if (!silenced && wantNotify && (!st.lastNotified || t - st.lastNotified >= coolMs)) {
        st.lastNotified = t;
        toNotify.push(alert);
      }
    }
  }
  return { active, toNotify, nextState };
}

/* ---------- 6. 2-Stage Fleet Sweep (~100 VMs) + Service Auto-Discovery ---------- */
// Stage 1: single fast read-only SSH command collecting resources, failed systemd units,
// running services/processes, and Docker containers with status/OOM/restarts.
const SWEEP_STAGE1_CMD = [
  'echo "===OS==="; (grep -E "^(PRETTY_NAME)=" /etc/os-release 2>/dev/null | head -n1 | cut -d= -f2- | tr -d \'"\' || uname -sr); uname -r; nproc 2>/dev/null || echo 1',
  'echo "===UP==="; cat /proc/uptime 2>/dev/null; cat /proc/loadavg 2>/dev/null',
  'echo "===CPU==="; top -bn1 2>/dev/null | grep -i "cpu(s)" | head -n1',
  'echo "===MEM==="; free -b 2>/dev/null',
  'echo "===DF==="; df -P -B1 2>/dev/null | awk \'NR>1 && $1 !~ /^(tmpfs|devtmpfs|overlay|squashfs|udev)/ {print $6 "|" $2 "|" $3 "|" $5}\'',
  'echo "===NTP==="; (timedatectl show -p NTPSynchronized --value 2>/dev/null || (chronyc tracking 2>/dev/null | grep -qi "Normal" && echo yes) || echo unknown)',
  'echo "===OOM==="; (dmesg -T 2>/dev/null | grep -iE "Out of memory|[k]illed process|oom-[k]iller" | tail -n 3)',
  'echo "===FAILED==="; systemctl --failed --no-pager --no-legend --plain 2>/dev/null | awk \'{print $1 "|" $3 "|" $4}\' | head -n 15',
  'echo "===ACTIVE==="; systemctl list-units --type=service --state=running --no-pager --no-legend --plain 2>/dev/null | awk \'{print $1}\' | head -n 45',
  'echo "===PROCS==="; ps -eo comm=,pcpu=,pmem= --sort=-pcpu 2>/dev/null | head -n 12',
  'echo "===DOCKER==="; (command -v docker >/dev/null 2>&1 && docker ps -a --format "{{.Names}}|{{.Image}}|{{.State}}|{{.Status}}" 2>/dev/null | head -n 60) || true',
].join('; ');

const ROLE_PATTERNS = [
  { role: 'nginx', re: /\bnginx\b/i },
  { role: 'apache', re: /\b(apache2?|httpd)\b/i },
  { role: 'postgresql', re: /\b(postgres|postgresql|patroni)\b/i },
  { role: 'mysql', re: /\b(mysql|mariadb)\b/i },
  { role: 'redis', re: /\bredis\b/i },
  { role: 'clickhouse', re: /\bclickhouse\b/i },
  { role: 'rabbitmq', re: /\brabbitmq\b/i },
  { role: 'kafka', re: /\bkafka\b/i },
  { role: 'prometheus', re: /\b(prometheus|alertmanager|grafana|node_exporter)\b/i },
  { role: 'gitlab-runner', re: /\bgitlab-runner\b/i },
  { role: 'kubernetes', re: /\b(kubelet|k3s|kube-apiserver|containerd)\b/i },
  { role: 'haproxy', re: /\bhaproxy\b/i },
  { role: 'vault', re: /\bvault\b/i },
  { role: 'java', re: /\bjava\b/i },
  { role: 'node', re: /\bnode(js)?\b/i },
  { role: 'python', re: /\b(gunicorn|uvicorn|celery|python3?)\b/i },
];

function detectRoles({ activeUnits, containers, procs }) {
  const hay = [...(activeUnits || []), ...(containers || []).map((c) => c.name + ' ' + c.image), ...(procs || []).map((p) => p.name)].join('\n');
  const roles = [];
  if ((containers || []).length) roles.push('docker');
  for (const r of ROLE_PATTERNS) if (r.re.test(hay)) roles.push(r.role);
  return [...new Set(roles)];
}

function parseStage1(stdout, alias, meta) {
  const m = meta || {};
  const sections = {};
  let cur = '';
  for (const raw of String(stdout || '').split(/\r?\n/)) {
    const sm = /^===([A-Z]+)===$/.exec(raw.trim());
    if (sm) { cur = sm[1]; sections[cur] = []; continue; }
    if (cur) sections[cur].push(raw);
  }
  const hasOutput = !!(sections.OS || sections.MEM || sections.UP);
  if (!hasOutput) {
    return {
      host: alias,
      group: m.group || 'Без группы',
      isProd: !!m.isProd,
      up: false,
      status: 'down',
      error: m.error || 'Нет ответа по SSH',
      os: '', kernel: '', cpus: 0, uptimeSec: 0,
      cpuPct: null, ramPct: null, swapPct: null, load1: null, diskMax: null,
      disks: [], failedUnits: [], activeUnits: [], containers: [], badContainers: [],
      oomLines: [], ntpSynced: null, roles: [], problems: [{ level: 'error', text: m.error || 'Хост недоступен по SSH' }],
      stage2: null, virt: null, checkedAt: Date.now(),
    };
  }

  const osLines = (sections.OS || []).map((x) => x.trim()).filter(Boolean);
  const os = osLines[0] || '';
  const kernel = osLines[1] || '';
  const cpus = parseInt(osLines[2] || '1', 10) || 1;

  const upLines = (sections.UP || []).map((x) => x.trim()).filter(Boolean);
  const uptimeSec = upLines[0] ? Math.floor(parseFloat(upLines[0].split(/\s+/)[0]) || 0) : 0;
  const loadParts = upLines[1] ? upLines[1].split(/\s+/).map(Number) : [];
  const load1 = Number.isFinite(loadParts[0]) ? loadParts[0] : null;

  let cpuPct = null;
  const cpuLine = (sections.CPU || []).join(' ');
  const idM = /(\d+(?:[.,]\d+)?)\s*%?\s*id/i.exec(cpuLine);
  if (idM) cpuPct = Math.max(0, Math.min(100, +(100 - parseFloat(idM[1].replace(',', '.'))).toFixed(1)));

  let memTotal = 0; let memUsed = 0; let memAvail = 0; let swapTotal = 0; let swapUsed = 0;
  for (const l of (sections.MEM || [])) {
    const p = l.trim().split(/\s+/);
    if (/^Mem:/i.test(p[0])) { memTotal = Number(p[1]) || 0; memUsed = Number(p[2]) || 0; memAvail = Number(p[6]) || 0; }
    else if (/^Swap:/i.test(p[0])) { swapTotal = Number(p[1]) || 0; swapUsed = Number(p[2]) || 0; }
  }
  const effUsed = memAvail ? Math.max(0, memTotal - memAvail) : memUsed;
  const ramPct = memTotal > 0 ? +((effUsed / memTotal) * 100).toFixed(1) : null;
  const swapPct = swapTotal > 0 ? +((swapUsed / swapTotal) * 100).toFixed(1) : 0;

  const disks = [];
  for (const l of (sections.DF || [])) {
    const [mount, sz, used, pct] = l.trim().split('|');
    if (!mount) continue;
    const usedPct = parseFloat(String(pct || '').replace('%', ''));
    if (Number.isFinite(usedPct)) disks.push({ mount, sizeBytes: Number(sz) || 0, usedBytes: Number(used) || 0, usedPct });
  }
  disks.sort((a, b) => b.usedPct - a.usedPct);
  const diskMax = disks.length ? disks[0].usedPct : null;

  const ntpRaw = (sections.NTP || []).join(' ').trim().toLowerCase();
  const ntpSynced = ntpRaw === 'yes' ? true : ntpRaw === 'no' ? false : null;
  const oomLines = (sections.OOM || []).map((x) => x.trim()).filter(Boolean);

  const failedUnits = (sections.FAILED || []).map((l) => {
    const [unit, active, sub] = l.trim().split('|');
    return unit ? { unit, active: active || 'failed', sub: sub || 'failed' } : null;
  }).filter(Boolean);

  const activeUnits = (sections.ACTIVE || []).map((x) => x.trim()).filter(Boolean);
  const procs = (sections.PROCS || []).map((l) => {
    const p = l.trim().split(/\s+/);
    return p.length >= 2 ? { name: p[0], cpu: parseFloat(p[1]) || 0, mem: parseFloat(p[2]) || 0 } : null;
  }).filter(Boolean);

  const containers = [];
  const badContainers = [];
  for (const l of (sections.DOCKER || [])) {
    const [name, image, state, statusStr] = l.trim().split('|');
    if (!name) continue;
    const st = String(state || '').toLowerCase();
    const stText = String(statusStr || '');
    const unhealthy = /unhealthy/i.test(stText);
    const restarting = st === 'restarting' || /restarting/i.test(stText);
    const exitedErr = (st === 'exited' || st === 'dead') && !/Exited \(0\)/i.test(stText);
    const oom = /oom/i.test(stText);
    const reason = oom ? 'OOM' : restarting ? 'restarting' : unhealthy ? 'unhealthy' : exitedErr ? stText : '';
    const item = { name, image: image || '', state: st, status: stText, reason };
    containers.push(item);
    if (reason) badContainers.push(item);
  }

  const roles = detectRoles({ activeUnits, containers, procs });
  const problems = [];
  if (diskMax !== null && diskMax >= 95) problems.push({ level: 'error', text: 'Критически заполнен диск ' + disks[0].mount + ' (' + diskMax + '%)' });
  else if (diskMax !== null && diskMax >= 85) problems.push({ level: 'warn', text: 'Мало места на диске ' + disks[0].mount + ' (' + diskMax + '%)' });
  if (ramPct !== null && ramPct >= 92) problems.push({ level: 'error', text: 'Высокое потребление RAM (' + ramPct + '%)' });
  else if (ramPct !== null && ramPct >= 85) problems.push({ level: 'warn', text: 'Повышенное потребление RAM (' + ramPct + '%)' });
  if (cpuPct !== null && cpuPct >= 90) problems.push({ level: 'warn', text: 'Высокая загрузка CPU (' + cpuPct + '%)' });
  if (load1 !== null && load1 > cpus * 2) problems.push({ level: 'warn', text: 'Высокий Load Average (' + load1 + ' на ' + cpus + ' CPU)' });
  if (oomLines.length) problems.push({ level: 'error', text: 'Обнаружены OOM-события ядра (' + oomLines.length + ')' });
  if (ntpSynced === false) problems.push({ level: 'warn', text: 'Рассинхронизация времени (NTP не синхронизирован)' });
  for (const u of failedUnits) problems.push({ level: 'error', text: 'Упал systemd-сервис: ' + u.unit });
  for (const c of badContainers) problems.push({ level: 'error', text: 'Проблема контейнера ' + c.name + ': ' + c.reason });

  const hasCrit = problems.some((p) => p.level === 'error');
  const hasWarn = problems.some((p) => p.level === 'warn');
  const status = hasCrit ? 'critical' : hasWarn ? 'warning' : 'ok';

  return {
    host: alias,
    group: m.group || 'Без группы',
    isProd: !!m.isProd,
    up: true,
    status,
    os, kernel, cpus, uptimeSec,
    cpuPct, ramPct, memTotalBytes: memTotal, memUsedBytes: effUsed,
    swapPct, load1, disks, diskMax,
    failedUnits, activeUnits, procs, containers, badContainers,
    oomLines, ntpSynced, roles, problems,
    stage2: null, virt: null, checkedAt: Date.now(),
  };
}

function shQ(s) { return "'" + String(s).replace(/'/g, "'\\''") + "'"; }

// Stage 2: targeted read-only deep dive run ONLY on problematic hosts (logs + first error time + config validation).
function buildStage2Cmd(s1) {
  const parts = [];
  const failed = (s1 && s1.failedUnits ? s1.failedUnits : []).slice(0, 3);
  for (const u of failed) {
    if (!/^[A-Za-z0-9@._:-]+$/.test(u.unit)) continue;
    parts.push('echo "===UNITLOG:' + u.unit + '==="; journalctl -u ' + shQ(u.unit) + ' -n 30 --no-pager -o short-iso 2>/dev/null');
    parts.push('echo "===UNITCAT:' + u.unit + '==="; systemctl cat ' + shQ(u.unit) + ' --no-pager 2>/dev/null | head -n 45');
  }
  const badC = (s1 && s1.badContainers ? s1.badContainers : []).slice(0, 4);
  for (const c of badC) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(c.name)) continue;
    parts.push('echo "===DOCKERLOG:' + c.name + '==="; docker logs --timestamps --tail 50 ' + shQ(c.name) + ' 2>&1');
  }
  if ((s1 && s1.roles || []).includes('nginx')) {
    parts.push('echo "===CFG:nginx==="; nginx -t 2>&1 || sudo -n nginx -t 2>&1 || true');
  }
  parts.push('echo "===SYSERR==="; journalctl -p err -n 25 --no-pager -o short-iso 2>/dev/null || tail -n 25 /var/log/syslog 2>/dev/null || true');
  return parts.join('; ');
}

function parseStage2(stdout, maskFn) {
  const mask = typeof maskFn === 'function' ? maskFn : (x) => String(x || '');
  const sections = [];
  let cur = null;
  for (const raw of String(stdout || '').split(/\r?\n/)) {
    const m = /^===([A-Z]+(?::[^=]+)?)===$/.exec(raw.trim());
    if (m) {
      cur = { key: m[1], lines: [] };
      sections.push(cur);
      continue;
    }
    if (cur && raw.trim() && !SECRET_PATH.test(raw)) cur.lines.push(mask(raw));
  }
  // Find earliest timestamp on an error-like line
  let firstErrorAt = '';
  const tsRe = /\b(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[+-]\d{2}:?\d{2}|Z)?)\b/;
  for (const sec of sections) {
    if (!/^(UNITLOG|DOCKERLOG|SYSERR)/.test(sec.key)) continue;
    for (const ln of sec.lines) {
      if (/\b(err|error|fail|fatal|crit|oom|exception|panic|emerg)\b/i.test(ln)) {
        const tm = tsRe.exec(ln);
        if (tm && (!firstErrorAt || tm[1] < firstErrorAt)) firstErrorAt = tm[1];
      }
    }
  }
  return {
    firstErrorAt,
    sections: sections.filter((s) => s.lines.length > 0).map((s) => ({ key: s.key, text: s.lines.slice(-40).join('\n') })),
  };
}

/* ---------- 7. Tabbed HTML Artifact Report (~100 VMs) ---------- */
function renderFleetHtmlReport({ title, results, alerts, createdAt, maskFn }) {
  const mask = typeof maskFn === 'function' ? maskFn : (x) => String(x || '');
  const list = Array.isArray(results) ? results : [];
  const when = new Date(Number(createdAt) || Date.now()).toISOString().replace('T', ' ').slice(0, 19);
  const counts = { total: list.length, down: 0, critical: 0, warning: 0, ok: 0 };
  const byGroup = new Map();
  for (const r of list) {
    counts[r.status] = (counts[r.status] || 0) + 1;
    const g = r.group || 'Без группы';
    if (!byGroup.has(g)) byGroup.set(g, { total: 0, bad: 0, items: [] });
    const gr = byGroup.get(g); gr.total++; if (r.status !== 'ok') gr.bad++; gr.items.push(r);
  }
  const badHosts = list.filter((r) => r.status !== 'ok').sort((a, b) => {
    const rank = { down: 3, critical: 2, warning: 1, ok: 0 };
    return (rank[b.status] - rank[a.status]) || (b.isProd - a.isProd) || a.host.localeCompare(b.host);
  });
  const topCpu = [...list].filter((x) => x.cpuPct !== null).sort((a, b) => b.cpuPct - a.cpuPct).slice(0, 10);
  const topDisk = [...list].filter((x) => x.diskMax !== null).sort((a, b) => b.diskMax - a.diskMax).slice(0, 10);

  const pill = (st) => '<span class="pill ' + escHtml(st) + '">' + escHtml({ down: 'DOWN', critical: 'КРИТИЧНО', warning: 'ВНИМАНИЕ', ok: 'OK' }[st] || st) + '</span>';

  const groupRows = [...byGroup.entries()].sort((a, b) => b[1].bad - a[1].bad || a[0].localeCompare(b[0])).map(([g, d]) =>
    '<tr><td><strong>' + escHtml(g) + '</strong></td><td>' + d.total + '</td><td>' + (d.total - d.bad) + '</td><td class="' + (d.bad ? 'err' : 'ok') + '">' + d.bad + '</td></tr>'
  ).join('');

  const badCards = badHosts.length ? badHosts.map((r) => {
    const probs = (r.problems || []).map((p) => '<li class="' + escHtml(p.level) + '">' + escHtml(mask(p.text)) + '</li>').join('');
    const s2 = r.stage2 && r.stage2.sections && r.stage2.sections.length
      ? '<details open><summary>Глубокая диагностика (логи и конфиги' + (r.stage2.firstErrorAt ? ', первое появление ошибки: ' + escHtml(r.stage2.firstErrorAt) : '') + ')</summary>'
        + r.stage2.sections.map((s) => '<div class="sub">' + escHtml(s.key) + '</div><pre>' + escHtml(mask(s.text)) + '</pre>').join('') + '</details>'
      : '';
    const vInfo = r.virt ? '<div class="meta-line">Виртуализация: ' + escHtml(r.virt.node || '') + ' · статус ' + escHtml(r.virt.status || '') + (r.virt.vcpu ? ' · ' + r.virt.vcpu + ' vCPU' : '') + '</div>' : '';
    const rem = [];
    if (r.status === 'down') rem.push('Проверить питание ВМ в гипервизоре, сеть/VPN и доступность sshd.');
    if ((r.failedUnits || []).length) rem.push('Изучить логи упавших systemd-юнитов и перезапустить после проверки конфига.');
    if ((r.badContainers || []).length) rem.push('Проверить docker logs / OOMKilled и лимиты памяти проблемных контейнеров.');
    if (r.diskMax >= 85) rem.push('Очистить старые логи/артефакты и проверить logrotate на ' + ((r.disks && r.disks[0] && r.disks[0].mount) || '/') + '.');
    return '<div class="hcard ' + escHtml(r.status) + '"><div class="hhead"><strong>' + escHtml(r.host) + '</strong> '
      + pill(r.status) + (r.isProd ? ' <span class="pill prod">prod</span>' : '')
      + ' <span class="muted">группа: ' + escHtml(r.group) + '</span>'
      + '<span class="right muted">CPU ' + (r.cpuPct ?? 'n/a') + '% · RAM ' + (r.ramPct ?? 'n/a') + '% · Disk ' + (r.diskMax ?? 'n/a') + '%</span></div>'
      + (r.roles && r.roles.length ? '<div class="meta-line">Роли/сервисы: ' + escHtml(r.roles.join(', ')) + '</div>' : '')
      + vInfo
      + '<ul>' + probs + '</ul>'
      + (rem.length ? '<div class="rem"><strong>Рекомендации:</strong> ' + escHtml(rem.join(' ')) + '</div>' : '')
      + s2 + '</div>';
  }).join('\n') : '<p class="ok">Проблемных хостов не обнаружено.</p>';

  const allRows = list.map((r) => '<tr data-group="' + escHtml(r.group) + '" data-status="' + escHtml(r.status) + '"><td><strong>' + escHtml(r.host) + '</strong>' + (r.isProd ? ' <span class="pill prod">prod</span>' : '')
    + '</td><td>' + escHtml(r.group) + '</td><td>' + pill(r.status) + '</td><td>' + (r.cpuPct ?? 'n/a') + '%</td><td>' + (r.ramPct ?? 'n/a') + '%</td><td>' + (r.diskMax ?? 'n/a') + '%</td><td>'
    + escHtml((r.roles || []).join(', ')) + '</td><td>' + escHtml((r.problems || []).map((p) => p.text).join('; ').slice(0, 160)) + '</td></tr>').join('\n');

  const groupOpts = ['<option value="">Все группы</option>', ...[...byGroup.keys()].sort().map((g) => '<option value="' + escHtml(g) + '">' + escHtml(g) + '</option>')].join('');
  const alertRows = (alerts || []).length ? (alerts || []).map((a) => '<tr><td>' + escHtml(a.host || a.instance || '-') + '</td><td>' + pill(a.severity === 'critical' ? 'critical' : 'warning') + '</td><td>' + escHtml(a.name) + '</td><td>' + escHtml(mask(a.summary || '')) + '</td></tr>').join('') : '<tr><td colspan="4" class="muted">Активных алертов нет.</td></tr>';

  return [
    '<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
    '<title>' + escHtml(title || 'Диагностика инфраструктуры') + '</title>',
    '<style>',
    'body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;margin:0;background:#0f131a;color:#e6eaf2;line-height:1.5}',
    'header{padding:18px 24px;background:#161b24;border-bottom:1px solid #262e3d;display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between}',
    'header h1{margin:0;font-size:19px}.muted{color:#94a3b8;font-size:12.5px}',
    'nav{display:flex;gap:8px;padding:12px 24px;background:#121720;border-bottom:1px solid #262e3d;flex-wrap:wrap}',
    'nav button{background:#1c2330;color:#cbd5e1;border:1px solid #2f394c;border-radius:8px;padding:7px 14px;cursor:pointer;font-size:13px;font-weight:600}',
    'nav button.on{background:#38bdf8;color:#08121c;border-color:#38bdf8}',
    'main{max-width:1280px;margin:0 auto;padding:20px 24px}.pane{display:none}.pane.on{display:block}',
    '.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;margin-bottom:20px}',
    '.kpi{background:#161b24;border:1px solid #262e3d;border-radius:10px;padding:14px 16px}.kpi .k{font-size:11px;text-transform:uppercase;color:#94a3b8}.kpi .v{font-size:26px;font-weight:700;margin-top:4px}',
    'table{width:100%;border-collapse:collapse;font-size:13px;background:#161b24;border:1px solid #262e3d;border-radius:8px;overflow:hidden;margin-bottom:18px}',
    'th,td{padding:8px 10px;text-align:left;border-bottom:1px solid #232b3a}th{background:#1c2330;color:#94a3b8;font-size:11.5px;text-transform:uppercase}',
    '.pill{display:inline-block;padding:1px 8px;border-radius:999px;font-size:11px;font-weight:700}.pill.ok{background:#12382b;color:#6ee7b7}.pill.warning{background:#3b2f12;color:#fcd34d}.pill.critical,.pill.down{background:#451a1d;color:#fda4af}.pill.prod{background:#521822;color:#fecdd3;border:1px solid #e11d48}',
    '.err{color:#fda4af}.ok{color:#6ee7b7}.warn,.warning{color:#fcd34d}',
    '.hcard{background:#161b24;border:1px solid #262e3d;border-left:4px solid #fb7185;border-radius:10px;padding:14px 16px;margin-bottom:14px}.hcard.warning{border-left-color:#fbbf24}',
    '.hhead{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:6px}.right{margin-left:auto}.meta-line{font-size:12.5px;color:#94a3b8;margin-bottom:6px}',
    '.rem{background:#1c2433;border-radius:6px;padding:8px 10px;font-size:13px;margin:8px 0}',
    'details{margin-top:8px;border:1px solid #262e3d;border-radius:8px;padding:8px 10px;background:#11161f}summary{cursor:pointer;font-weight:600;font-size:13px}',
    'pre{background:#0b0e14;color:#dbe4f0;padding:10px;border-radius:6px;overflow:auto;font-size:11.5px;white-space:pre-wrap;word-break:break-word;max-height:260px}.sub{font-size:11.5px;color:#94a3b8;margin-top:8px;font-family:monospace}',
    '.bar{display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap}input,select{background:#161b24;color:#e6eaf2;border:1px solid #2f394c;border-radius:6px;padding:6px 10px;font-size:13px}',
    '@media print{body{background:#fff;color:#111}header,nav,.bar{background:#fff;color:#111}.kpi,table,.hcard,details,pre{background:#fff;color:#111;border-color:#ccc}}',
    '</style></head><body>',
    '<header><h1>' + escHtml(title || 'Комплексная диагностика инфраструктуры') + '</h1><div class="muted">Сформировано в Ops Deck · ' + escHtml(when) + ' · хостов: ' + counts.total + ' (секреты скрыты)</div></header>',
    '<nav><button class="on" onclick="tab(0,this)">Статистика</button><button onclick="tab(1,this)">Проблемные (' + badHosts.length + ')</button><button onclick="tab(2,this)">Все хосты (' + counts.total + ')</button><button onclick="tab(3,this)">Алерты (' + (alerts || []).length + ')</button></nav>',
    '<main>',
    '<section class="pane on"><div class="kpis">',
    '<div class="kpi"><div class="k">Всего хостов</div><div class="v">' + counts.total + '</div></div>',
    '<div class="kpi"><div class="k">Недоступны (Down)</div><div class="v err">' + counts.down + '</div></div>',
    '<div class="kpi"><div class="k">Критично</div><div class="v err">' + counts.critical + '</div></div>',
    '<div class="kpi"><div class="k">Внимание</div><div class="v warn">' + counts.warning + '</div></div>',
    '<div class="kpi"><div class="k">В норме (OK)</div><div class="v ok">' + counts.ok + '</div></div>',
    '</div><h3>Сводка по группам</h3><table><tr><th>Группа</th><th>Всего</th><th>OK</th><th>С проблемами</th></tr>' + groupRows + '</table>',
    '<h3>Топ по CPU и дискам</h3><table><tr><th>Хост (CPU)</th><th>CPU %</th><th>Хост (Диск)</th><th>Диск %</th></tr>'
      + Array.from({ length: Math.max(topCpu.length, topDisk.length) }, (_, i) => '<tr><td>' + escHtml((topCpu[i] && topCpu[i].host) || '') + '</td><td>' + (topCpu[i] ? topCpu[i].cpuPct + '%' : '') + '</td><td>' + escHtml((topDisk[i] && topDisk[i].host) || '') + '</td><td>' + (topDisk[i] ? topDisk[i].diskMax + '%' : '') + '</td></tr>').join('')
      + '</table></section>',
    '<section class="pane">' + badCards + '</section>',
    '<section class="pane"><div class="bar"><select id="gf" onchange="flt()">' + groupOpts + '</select><input id="qf" placeholder="Поиск хоста, роли, ошибки…" oninput="flt()"></div>',
    '<table id="alltb"><tr><th>Хост</th><th>Группа</th><th>Статус</th><th>CPU</th><th>RAM</th><th>Диск</th><th>Роли/сервисы</th><th>Проблемы</th></tr>' + allRows + '</table></section>',
    '<section class="pane"><table><tr><th>Хост</th><th>Уровень</th><th>Правило / Алерт</th><th>Описание</th></tr>' + alertRows + '</table></section>',
    '</main>',
    '<script>function tab(i,b){document.querySelectorAll(".pane").forEach((p,k)=>p.classList.toggle("on",k===i));document.querySelectorAll("nav button").forEach((x)=>x.classList.remove("on"));b.classList.add("on");}function flt(){var g=document.getElementById("gf").value,q=document.getElementById("qf").value.toLowerCase();document.querySelectorAll("#alltb tr[data-group]").forEach(r=>{var ok=(!g||r.dataset.group===g)&&(!q||r.textContent.toLowerCase().includes(q));r.style.display=ok?"":"none";});}</script>',
    '</body></html>',
  ].join('\n');
}

/* ---------- 8. Shareable memory.md Infrastructure Snapshot Generator ---------- */
function renderInfraMemoryMd({ title, results, createdAt, maskFn }) {
  const mask = typeof maskFn === 'function' ? maskFn : (x) => String(x || '');
  const list = Array.isArray(results) ? results : [];
  const when = new Date(Number(createdAt) || Date.now()).toISOString().slice(0, 16).replace('T', ' ');
  const byGroup = new Map();
  for (const r of list) {
    const g = r.group || 'Без группы';
    if (!byGroup.has(g)) byGroup.set(g, []);
    byGroup.get(g).push(r);
  }
  const lines = [
    '# ' + (title || 'Инфраструктурный срез (memory.md)'),
    '',
    '- Обновлено: ' + when,
    '- Проверено хостов: ' + list.length + ' (OK: ' + list.filter((x) => x.status === 'ok').length + ', с проблемами: ' + list.filter((x) => x.status !== 'ok').length + ')',
    '- Использование: опциональный контекстный файл для команды и AI (подключать только когда нужен обзор инфры; секреты удалены).',
    '',
  ];
  for (const [grp, hosts] of [...byGroup.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    lines.push('## Группа: ' + grp + ' (' + hosts.length + ')');
    for (const h of hosts.sort((a, b) => a.host.localeCompare(b.host))) {
      const resParts = [
        h.os ? h.os : null,
        h.cpus ? (h.cpus + ' vCPU') : null,
        h.memTotalBytes ? ('RAM ' + fmtBytes(h.memTotalBytes)) : null,
        h.diskMax !== null && h.diskMax !== undefined ? ('Disk max ' + h.diskMax + '%') : null,
      ].filter(Boolean);
      const roleStr = h.roles && h.roles.length ? (' · роли: ' + h.roles.join(', ')) : '';
      const dockStr = h.containers && h.containers.length ? (' · docker (' + h.containers.length + '): ' + h.containers.slice(0, 8).map((c) => c.name).join(', ')) : '';
      lines.push('- **' + h.host + '**' + (h.isProd ? ' `[prod]`' : '') + ' [' + h.status + ']: ' + (resParts.join(', ') || 'нет данных') + roleStr + dockStr);
      if (h.problems && h.problems.length) {
        lines.push('  - Проблемы: ' + h.problems.map((p) => mask(p.text)).join('; '));
      }
    }
    lines.push('');
  }
  return lines.join('\n');
}

/* ---------- 9. Theme-Aware Responsive SVG Charts & Sparklines ---------- */
function renderSparkline(values, opts) {
  const o = opts || {};
  const w = o.width || 88;
  const h = o.height || 22;
  const pts = (values || []).filter((v) => typeof v === 'number' && Number.isFinite(v));
  if (pts.length < 2) return '<svg width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '"></svg>';
  const max = o.max !== undefined ? o.max : Math.max(1, ...pts);
  const min = o.min !== undefined ? o.min : 0;
  const span = Math.max(0.001, max - min);
  const coords = pts.map((v, i) => {
    const x = (i / (pts.length - 1)) * (w - 2) + 1;
    const y = h - 2 - ((Math.max(min, Math.min(max, v)) - min) / span) * (h - 4);
    return x.toFixed(1) + ',' + y.toFixed(1);
  }).join(' ');
  const col = o.color || 'var(--accent)';
  return '<svg width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '" aria-hidden="true">'
    + '<polyline fill="none" stroke="' + col + '" stroke-width="1.6" stroke-linejoin="round" points="' + coords + '"/>'
    + '</svg>';
}

function renderSvgChart(seriesList, opts) {
  const o = opts || {};
  const w = o.width || 440;
  const h = o.height || 148;
  const padL = 38; const padR = 10; const padT = 10; const padB = 22;
  const iw = w - padL - padR; const ih = h - padT - padB;
  const allVals = [];
  let minTs = Infinity; let maxTs = -Infinity;
  for (const ser of (seriesList || [])) {
    for (const p of (ser.points || [])) {
      if (typeof p.value === 'number' && Number.isFinite(p.value)) {
        allVals.push(p.value);
        if (p.ts < minTs) minTs = p.ts;
        if (p.ts > maxTs) maxTs = p.ts;
      }
    }
  }
  if (!allVals.length) {
    return '<svg viewBox="0 0 ' + w + ' ' + h + '" style="width:100%;height:' + h + 'px"><text x="' + (w / 2) + '" y="' + (h / 2) + '" fill="var(--muted)" font-size="12" text-anchor="middle">Нет данных за выбранный период</text></svg>';
  }
  const maxV = o.max !== undefined ? o.max : Math.max(1, ...allVals) * 1.1;
  const minV = o.min !== undefined ? o.min : 0;
  const spanV = Math.max(0.001, maxV - minV);
  const spanT = Math.max(1, maxTs - minTs);
  const fmtY = typeof o.fmtY === 'function' ? o.fmtY : (v) => (o.unit === '%' ? Math.round(v) + '%' : v >= 100 ? Math.round(v) : v.toFixed(1));
  const xOf = (ts) => padL + ((ts - minTs) / spanT) * iw;
  const yOf = (v) => padT + ih - ((Math.max(minV, Math.min(maxV, v)) - minV) / spanV) * ih;

  const grid = [0, 0.5, 1].map((f) => {
    const val = minV + spanV * f;
    const y = yOf(val).toFixed(1);
    return '<line x1="' + padL + '" y1="' + y + '" x2="' + (w - padR) + '" y2="' + y + '" stroke="var(--line)" stroke-dasharray="2 3"/>'
      + '<text x="' + (padL - 5) + '" y="' + (+y + 3) + '" fill="var(--faint)" font-size="10" text-anchor="end">' + escHtml(fmtY(val)) + '</text>';
  }).join('');

  const fmtT = (ms) => { const d = new Date(ms); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
  const xLabels = '<text x="' + padL + '" y="' + (h - 5) + '" fill="var(--faint)" font-size="10">' + fmtT(minTs) + '</text>'
    + '<text x="' + (w - padR) + '" y="' + (h - 5) + '" fill="var(--faint)" font-size="10" text-anchor="end">' + fmtT(maxTs) + '</text>';

  const paths = (seriesList || []).map((ser) => {
    const pts = (ser.points || []).filter((p) => typeof p.value === 'number' && Number.isFinite(p.value));
    if (!pts.length) return '';
    const col = ser.color || 'var(--accent)';
    const coords = pts.map((p) => xOf(p.ts).toFixed(1) + ',' + yOf(p.value).toFixed(1));
    const line = coords.length > 1
      ? '<polyline fill="none" stroke="' + col + '" stroke-width="1.8" stroke-linejoin="round" points="' + coords.join(' ') + '"/>'
      : '';
    const area = (coords.length > 1 && ser.fill)
      ? '<polygon fill="' + col + '" fill-opacity="0.12" points="' + xOf(pts[0].ts).toFixed(1) + ',' + (padT + ih) + ' ' + coords.join(' ') + ' ' + xOf(pts[pts.length - 1].ts).toFixed(1) + ',' + (padT + ih) + '"/>'
      : '';
    const dots = pts.slice(-24).map((p) => '<circle cx="' + xOf(p.ts).toFixed(1) + '" cy="' + yOf(p.value).toFixed(1) + '" r="2.2" fill="' + col + '" fill-opacity="0.7"><title>' + escHtml((ser.name ? ser.name + ': ' : '') + fmtY(p.value) + ' (' + fmtT(p.ts) + ')') + '</title></circle>').join('');
    return area + line + dots;
  }).join('');

  return '<svg viewBox="0 0 ' + w + ' ' + h + '" style="width:100%;height:' + h + 'px;display:block">' + grid + xLabels + paths + '</svg>';
}

/* ---------- 9. Clean Group Paths, Deduplicated Folder Tree & Unified Source-Aware Catalog ---------- */
function cleanGroupPath(partsOrStr) {
  const raw = Array.isArray(partsOrStr)
    ? partsOrStr
    : String(partsOrStr || '').split(/\s*\/\s*/);
  const out = [];
  for (const seg of raw) {
    const s = String(seg || '').trim();
    if (!s) continue;
    if (out.length && out[out.length - 1].toLowerCase() === s.toLowerCase()) continue;
    out.push(s);
  }
  return out.join(' / ');
}

function buildCleanFolderTree(state) {
  const hostsObj = (state && state.hosts) || {};
  const foldersObj = (state && state.folders) || {};
  const rootIds = Array.isArray(state && state.root) ? state.root : [];
  const hostToPaths = new Map();
  const seenInTree = new Set();

  const buildRaw = (fid, visited) => {
    if (visited.has(fid)) return null;
    const f = foldersObj[fid];
    if (!f) return null;
    const nextVisited = new Set(visited);
    nextVisited.add(fid);
    const directHosts = [];
    const childNodes = [];
    for (const it of (f.items || [])) {
      if (it.t === 'h' && hostsObj[it.alias]) {
        directHosts.push(it.alias);
      } else if (it.t === 'f') {
        const cn = buildRaw(it.id, nextVisited);
        if (cn) childNodes.push(cn);
      }
    }
    // Collapse redundant duplicate child wrapper folders (e.g. ai -> ai -> dev => ai -> dev).
    const mergedDirect = new Set(directHosts);
    const mergedChildren = [];
    const sameNameQueue = [];
    for (const cn of childNodes) {
      if (cn.name.toLowerCase() === String(f.name || '').trim().toLowerCase()) sameNameQueue.push(cn);
      else mergedChildren.push(cn);
    }
    while (sameNameQueue.length) {
      const dup = sameNameQueue.shift();
      for (const h of dup.hosts) mergedDirect.add(h);
      for (const gc of dup.children) {
        if (gc.name.toLowerCase() === String(f.name || '').trim().toLowerCase()) sameNameQueue.push(gc);
        else mergedChildren.push(gc);
      }
    }
    // Merge sibling children that ended up with the same name after collapsing.
    const byName = new Map();
    for (const cn of mergedChildren) {
      const k = cn.name.toLowerCase();
      if (!byName.has(k)) {
        byName.set(k, cn);
      } else {
        const ex = byName.get(k);
        ex.hosts = [...new Set([...ex.hosts, ...cn.hosts])];
        ex.children = [...ex.children, ...cn.children];
      }
    }
    return {
      id: f.id,
      name: String(f.name || '').trim() || 'Без имени',
      hosts: [...mergedDirect].sort(),
      children: [...byName.values()].sort((a, b) => a.name.localeCompare(b.name)),
    };
  };

  const finalize = (node, prefixParts) => {
    const segs = [...prefixParts, node.name];
    const path = cleanGroupPath(segs);
    const allSet = new Set(node.hosts);
    const children = [];
    for (const ch of node.children) {
      const fin = finalize(ch, segs);
      if (fin && fin.allHosts.length) {
        children.push(fin);
        for (const h of fin.allHosts) allSet.add(h);
      }
    }
    for (const h of node.hosts) {
      seenInTree.add(h);
      if (!hostToPaths.has(h)) hostToPaths.set(h, []);
      const arr = hostToPaths.get(h);
      if (!arr.includes(path)) arr.push(path);
    }
    return {
      id: node.id,
      name: node.name,
      path,
      hosts: node.hosts,
      allHosts: [...allSet].sort(),
      children,
    };
  };

  const rawRoots = [];
  for (const id of rootIds) {
    const rn = buildRaw(id, new Set());
    if (rn) rawRoots.push(rn);
  }
  const roots = [];
  for (const rn of rawRoots) {
    const fin = finalize(rn, []);
    if (fin && fin.allHosts.length) roots.push(fin);
  }
  roots.sort((a, b) => a.name.localeCompare(b.name));
  const looseHosts = Object.keys(hostsObj).filter((a) => !seenInTree.has(a)).sort();
  return { roots, hostToPaths, looseHosts };
}

function originMeta(kind, id, name) {
  if (kind === 'inventory') return { key: 'inventory', kind: 'inventory', sourceId: 'inventory', label: 'Инвентори (SSH)', shortLabel: 'Инвентори' };
  if (kind === 'prometheus') return { key: 'prom:' + id, kind: 'prometheus', sourceId: id, label: 'Prometheus: ' + name, shortLabel: 'Prom: ' + name };
  if (kind === 'alertmanager') return { key: 'am:' + id, kind: 'alertmanager', sourceId: id, label: 'Alertmanager: ' + name, shortLabel: 'AM: ' + name };
  if (kind === 'proxmox') return { key: 'virt:' + id, kind: 'proxmox', sourceId: id, label: 'Proxmox: ' + name, shortLabel: 'PVE: ' + name };
  if (kind === 'vsphere') return { key: 'virt:' + id, kind: 'vsphere', sourceId: id, label: 'vSphere: ' + name, shortLabel: 'vSphere: ' + name };
  return { key: 'virt:' + id, kind: kind || 'generic', sourceId: id, label: 'API: ' + name, shortLabel: 'API: ' + name };
}

function isVirtRunning(status) {
  const s = String(status || '').toLowerCase();
  return s === 'running' || s === 'powered_on' || s === 'online' || s === 'up' || s === 'ok';
}

function buildMonitoringCatalog({ hosts, folders, root, snapshots, promSources, promInstances, virtSources, virtVms }) {
  const hostsObj = hosts || {};
  const snapsObj = snapshots || {};
  const tree = buildCleanFolderTree({ hosts: hostsObj, folders: folders || {}, root: root || [] });
  const items = [];
  const byId = new Map();
  const invAliases = Object.keys(hostsObj).sort();

  const addOrigin = (item, orig) => {
    if (!item.origins.some((o) => o.key === orig.key)) item.origins.push(orig);
  };

  // 1. Inventory (SSH) hosts
  const invOrigin = originMeta('inventory', 'inventory', 'Инвентори');
  for (const al of invAliases) {
    const hRec = hostsObj[al] || {};
    const hGroups = tree.hostToPaths.get(al) || ['Без группы'];
    const rawSnap = snapsObj[al] || {};
    const snap = {
      host: al,
      status: rawSnap.status || 'unknown',
      up: rawSnap.up !== undefined ? rawSnap.up : null,
      cpuPct: rawSnap.cpuPct !== undefined ? rawSnap.cpuPct : null,
      ramPct: rawSnap.ramPct !== undefined ? rawSnap.ramPct : null,
      diskMax: rawSnap.diskMax !== undefined ? rawSnap.diskMax : null,
      load1: rawSnap.load1 !== undefined ? rawSnap.load1 : null,
      roles: Array.isArray(rawSnap.roles) ? rawSnap.roles : [],
      problems: Array.isArray(rawSnap.problems) ? rawSnap.problems : [],
      disks: Array.isArray(rawSnap.disks) ? rawSnap.disks : [],
      containers: Array.isArray(rawSnap.containers) ? rawSnap.containers : [],
      stage2: rawSnap.stage2 || null,
      source: rawSnap.source || 'inventory',
      promSourceId: rawSnap.promSourceId || '',
      promInstance: rawSnap.promInstance || '',
      checkedAt: rawSnap.checkedAt || 0,
      virt: rawSnap.virt || null,
    };
    const item = {
      id: al,
      name: al,
      inInventory: true,
      sshAlias: al,
      hostName: hRec.hostName || hRec.ip || '',
      isProd: !!(hRec.tags || []).includes('prod'),
      group: hGroups[0],
      groups: hGroups,
      origins: [invOrigin],
      snap,
      virt: rawSnap.virt || null,
    };
    items.push(item);
    byId.set(al, item);
  }

  // 2. Prometheus sources (matched inventory hosts + discovered external targets)
  const sources = [];
  sources.push({
    ...invOrigin,
    total: invAliases.length,
    matched: invAliases.length,
    onlyExternal: 0,
    checked: items.filter((x) => x.snap.status !== 'unknown').length,
    problems: items.filter((x) => x.snap.status === 'down' || x.snap.status === 'critical' || x.snap.status === 'warning').length,
  });

  for (const src of (promSources || [])) {
    if (src.kind !== 'prometheus') continue;
    const orig = originMeta('prometheus', src.id, src.name || src.id);
    const rawList = (promInstances && promInstances[src.id]) || [];
    // Group scrape targets by normalized host so multiple exporters on one host do not duplicate cards.
    const groupedTargets = new Map();
    for (const t of rawList) {
      const base = stripPort(t.nodename || t.instance) || String(t.instance || '');
      if (!base) continue;
      const cur = groupedTargets.get(base);
      const hasNodeMetrics = t.cpuPct != null || t.ramPct != null || t.diskMax != null;
      if (!cur || (hasNodeMetrics && !(cur.cpuPct != null || cur.ramPct != null || cur.diskMax != null))) {
        groupedTargets.set(base, { ...t, base });
      } else if (cur && t.up === false && cur.up !== false) {
        cur.up = false;
      }
    }

    const matchedIds = new Set();
    const externalItems = [];
    for (const t of groupedTargets.values()) {
      const matchedAlias = invAliases.find((al) => matchHostInstance(al, hostsObj[al], [t])) || '';
      if (matchedAlias && byId.has(matchedAlias)) {
        const it = byId.get(matchedAlias);
        addOrigin(it, orig);
        if (!it.snap.promSourceId) {
          it.snap.promSourceId = src.id;
          it.snap.promInstance = t.instance;
        }
        matchedIds.add(matchedAlias);
      } else {
        const extId = 'prom:' + src.id + ':' + t.base;
        const cpuPct = t.cpuPct !== undefined ? t.cpuPct : null;
        const ramPct = t.ramPct !== undefined ? t.ramPct : null;
        const diskMax = t.diskMax !== undefined ? t.diskMax : null;
        const load1 = t.load1 !== undefined ? t.load1 : null;
        const up = t.up !== false;
        const status = !up ? 'down' : ((diskMax >= 95 || ramPct >= 92) ? 'critical' : (diskMax >= 85 || ramPct >= 85 || cpuPct >= 90) ? 'warning' : 'ok');
        const problems = [];
        if (!up) problems.push({ level: 'error', text: 'Таргет недоступен в ' + orig.label + ' (up == 0)' });
        else {
          if (diskMax != null && diskMax >= 95) problems.push({ level: 'error', text: 'Диск ' + diskMax + '%' });
          else if (diskMax != null && diskMax >= 85) problems.push({ level: 'warn', text: 'Диск ' + diskMax + '%' });
          if (ramPct != null && ramPct >= 92) problems.push({ level: 'error', text: 'RAM ' + ramPct + '%' });
          else if (ramPct != null && ramPct >= 85) problems.push({ level: 'warn', text: 'RAM ' + ramPct + '%' });
          if (cpuPct != null && cpuPct >= 90) problems.push({ level: 'warn', text: 'CPU ' + cpuPct + '%' });
        }
        const grp = t.job ? (orig.label + ' / ' + t.job) : orig.label;
        const ext = {
          id: extId,
          name: t.nodename || t.base || t.instance,
          inInventory: false,
          sshAlias: '',
          hostName: t.instance || t.base,
          isProd: /\b(prod|prd)\b/i.test(t.nodename || t.base || t.job || ''),
          group: grp,
          groups: [grp],
          origins: [orig],
          snap: {
            host: t.nodename || t.base || t.instance,
            status, up, cpuPct, ramPct, diskMax, load1,
            roles: t.job ? [t.job] : [],
            problems,
            disks: [], containers: [], stage2: null,
            source: 'prometheus',
            promSourceId: src.id,
            promInstance: t.instance,
            checkedAt: t.checkedAt || 0,
          },
          virt: null,
        };
        items.push(ext);
        byId.set(extId, ext);
        externalItems.push(ext);
      }
    }

    const total = matchedIds.size + externalItems.length;
    const allForSrc = [...[...matchedIds].map((id) => byId.get(id)), ...externalItems];
    sources.push({
      ...orig,
      total,
      rawTargets: rawList.length,
      matched: matchedIds.size,
      onlyExternal: externalItems.length,
      checked: allForSrc.filter((x) => x.snap.status !== 'unknown').length,
      problems: allForSrc.filter((x) => x.snap.status === 'down' || x.snap.status === 'critical' || x.snap.status === 'warning').length,
    });
  }

  // 3. Virtualization sources (Proxmox VE / VMware vSphere / Generic)
  for (const vsrc of (virtSources || [])) {
    const orig = originMeta(vsrc.kind, vsrc.id, vsrc.name || vsrc.id);
    const vms = (virtVms && virtVms[vsrc.id]) || [];
    const matchedIds = new Set();
    const externalItems = [];
    for (const vm of vms) {
      const vmWithSrc = { ...vm, sourceId: vsrc.id, sourceName: vsrc.name || vsrc.id, kind: vsrc.kind };
      // Try matching against existing items (inventory first, then prometheus-discovered)
      let hit = null;
      for (const it of items) {
        if (findVirtVm([vmWithSrc], it.name, { hostName: it.hostName })) { hit = it; break; }
      }
      const running = isVirtRunning(vm.status);
      const vmRamPct = vm.maxMemBytes > 0 && vm.memBytes > 0 ? +((vm.memBytes / vm.maxMemBytes) * 100).toFixed(1) : null;
      if (hit) {
        addOrigin(hit, orig);
        hit.virt = vmWithSrc;
        hit.snap.virt = vmWithSrc;
        if (hit.snap.cpuPct == null && vm.cpuPct != null) hit.snap.cpuPct = vm.cpuPct;
        if (hit.snap.ramPct == null && vmRamPct != null) hit.snap.ramPct = vmRamPct;
        if (hit.snap.status === 'unknown') {
          hit.snap.up = running;
          hit.snap.status = running ? 'ok' : 'down';
          if (!running) hit.snap.problems = [{ level: 'error', text: 'ВМ остановлена в ' + orig.label + ' (' + (vm.status || 'stopped') + ')' }];
        }
        matchedIds.add(hit.id);
      } else {
        const extId = 'virt:' + vsrc.id + ':' + (vm.id || vm.name);
        const grp = vm.node ? (orig.label + ' / ' + vm.node) : orig.label;
        const status = running ? ((vmRamPct != null && vmRamPct >= 92) ? 'critical' : (vmRamPct != null && vmRamPct >= 85 || (vm.cpuPct != null && vm.cpuPct >= 90)) ? 'warning' : 'ok') : 'down';
        const problems = [];
        if (!running) problems.push({ level: 'error', text: 'ВМ остановлена (' + (vm.status || 'stopped') + ')' });
        if (vmRamPct != null && vmRamPct >= 85) problems.push({ level: vmRamPct >= 92 ? 'error' : 'warn', text: 'RAM ' + vmRamPct + '%' });
        if (vm.cpuPct != null && vm.cpuPct >= 90) problems.push({ level: 'warn', text: 'CPU ' + vm.cpuPct + '%' });
        const ext = {
          id: extId,
          name: vm.name || ('vm-' + vm.id),
          inInventory: false,
          sshAlias: '',
          hostName: vm.node ? ('node: ' + vm.node + (vm.id ? ' · #' + vm.id : '')) : (vm.id ? '#' + vm.id : ''),
          isProd: /\b(prod|prd)\b/i.test(vm.name || ''),
          group: grp,
          groups: [grp],
          origins: [orig],
          snap: {
            host: vm.name || ('vm-' + vm.id),
            status,
            up: running,
            cpuPct: vm.cpuPct,
            ramPct: vmRamPct,
            diskMax: null,
            load1: null,
            roles: [vsrc.kind, ...(vm.node ? [vm.node] : [])],
            problems,
            disks: [], containers: [], stage2: null,
            source: vsrc.kind,
            virt: vmWithSrc,
            checkedAt: Date.now(),
          },
          virt: vmWithSrc,
        };
        items.push(ext);
        byId.set(extId, ext);
        externalItems.push(ext);
      }
    }

    const allForSrc = [...[...matchedIds].map((id) => byId.get(id)), ...externalItems];
    sources.push({
      ...orig,
      total: allForSrc.length,
      matched: matchedIds.size,
      onlyExternal: externalItems.length,
      checked: allForSrc.length,
      problems: allForSrc.filter((x) => x.snap.status === 'down' || x.snap.status === 'critical' || x.snap.status === 'warning').length,
      nodes: [...new Set(vms.map((v) => v.node).filter(Boolean))].sort(),
    });
  }

  for (const it of items) {
    it.primaryOrigin = it.origins[0] || invOrigin;
  }
  return { items, byId, folderTree: tree, sources };
}

module.exports = {
  SECRET_PATH,
  PROMQL_PRESETS,
  VIRT_KINDS,
  DEFAULT_RULES,
  SWEEP_STAGE1_CMD,
  normUrl,
  fmtBytes,
  fmtRate,
  parseExposition,
  extractNodeSnapshot,
  extractCadvisorContainers,
  promQueryUrl,
  promRangeUrl,
  promAlertsUrl,
  amAlertsUrl,
  hostPromQueries,
  parsePromVector,
  parsePromMatrix,
  parsePromAlerts,
  parseAlertmanagerAlerts,
  matchHostInstance,
  virtListReq,
  parseVirtVms,
  findVirtVm,
  pushHistory,
  sliceHistory,
  effectiveRuleForHost,
  isSilenced,
  evaluateRules,
  detectRoles,
  parseStage1,
  buildStage2Cmd,
  parseStage2,
  renderFleetHtmlReport,
  renderInfraMemoryMd,
  renderSparkline,
  renderSvgChart,
  cleanGroupPath,
  buildCleanFolderTree,
  originMeta,
  isVirtRunning,
  buildMonitoringCatalog,
};
