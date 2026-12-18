'use strict';
const test = require('node:test');
const assert = require('node:assert');
const MON = require('../src/core/monitoring');
const HD = require('../src/core/hostdiag');

test('monitoring: parseExposition, extractNodeSnapshot and extractCadvisorContainers compute rates', () => {
  const exp1 = [
    '# HELP node_cpu_seconds_total cpu',
    'node_cpu_seconds_total{cpu="0",mode="idle"} 100',
    'node_cpu_seconds_total{cpu="0",mode="user"} 100',
    'node_memory_MemTotal_bytes 1000000000',
    'node_memory_MemAvailable_bytes 250000000',
    'node_load1 1.42',
    'node_filesystem_size_bytes{mountpoint="/",fstype="ext4"} 100000000000',
    'node_filesystem_avail_bytes{mountpoint="/",fstype="ext4"} 10000000000',
    'node_disk_read_bytes_total{device="sda"} 1000',
    'node_network_receive_bytes_total{device="eth0"} 5000',
  ].join('\n');
  const exp2 = [
    'node_cpu_seconds_total{cpu="0",mode="idle"} 105',
    'node_cpu_seconds_total{cpu="0",mode="user"} 115',
    'node_memory_MemTotal_bytes 1000000000',
    'node_memory_MemAvailable_bytes 250000000',
    'node_load1 1.5',
    'node_filesystem_size_bytes{mountpoint="/",fstype="ext4"} 100000000000',
    'node_filesystem_avail_bytes{mountpoint="/",fstype="ext4"} 10000000000',
    'node_disk_read_bytes_total{device="sda"} 11000',
    'node_network_receive_bytes_total{device="eth0"} 15000',
  ].join('\n');

  const s1 = MON.extractNodeSnapshot(MON.parseExposition(exp1), null, 0);
  const s2 = MON.extractNodeSnapshot(MON.parseExposition(exp2), s1.counters, 10);
  assert.strictEqual(s2.cpuPct, 75);
  assert.strictEqual(s2.ramPct, 75);
  assert.strictEqual(s2.diskMax, 90);
  assert.strictEqual(s2.diskReadBps, 1000);
  assert.strictEqual(s2.netRxBps, 1000);

  const cad1 = MON.extractCadvisorContainers(MON.parseExposition('container_cpu_usage_seconds_total{name="api"} 10\ncontainer_memory_working_set_bytes{name="api"} 950\ncontainer_spec_memory_limit_bytes{name="api"} 1000\n'), null, 0);
  const cad2 = MON.extractCadvisorContainers(MON.parseExposition('container_cpu_usage_seconds_total{name="api"} 15\ncontainer_memory_working_set_bytes{name="api"} 950\ncontainer_spec_memory_limit_bytes{name="api"} 1000\n'), cad1.counters, 10);
  assert.strictEqual(cad2.containers[0].cpuPct, 50);
  assert.strictEqual(cad2.containers[0].memPct, 95);
  assert.strictEqual(cad2.containers[0].problem, true);
});

test('monitoring: Prometheus / Alertmanager parsers, host matching, and Virtualization adapters', () => {
  assert.ok(MON.promQueryUrl('prom.local:9090', 'up == 0').includes('/api/v1/query?query='));
  const vec = MON.parsePromVector({ status: 'success', data: { result: [{ metric: { instance: '10.0.1.5:9100' }, value: [1700000000, '42.5'] }] } });
  assert.strictEqual(vec[0].value, 42.5);
  assert.strictEqual(MON.matchHostInstance('web-01', { hostName: '10.0.1.5' }, ['10.0.1.5:9100']), '10.0.1.5:9100');

  const pa = MON.parsePromAlerts({ data: { alerts: [{ state: 'firing', labels: { alertname: 'HighCPU', severity: 'critical', instance: 'web-01:9100' }, annotations: { summary: 'CPU > 95%' } }] } }, 'MainProm');
  assert.strictEqual(pa.length, 1);
  assert.strictEqual(pa[0].severity, 'critical');

  const pveReq = MON.virtListReq({ kind: 'proxmox', url: 'https://pve.local:8006' }, 'root@pam!ro=secret');
  assert.ok(pveReq.headers.Authorization.startsWith('PVEAPIToken='));
  const pveVms = MON.parseVirtVms('proxmox', { data: [{ vmid: 101, name: 'web-01', status: 'running', node: 'pve1', maxcpu: 4, cpu: 0.25 }] });
  assert.strictEqual(MON.findVirtVm(pveVms, 'web-01', {}).node, 'pve1');

  const vsVms = MON.parseVirtVms('vsphere', { value: [{ vm: 'vm-12', name: 'db-01.corp', power_state: 'POWERED_ON', cpu_count: 8, memory_size_MiB: 16384 }] });
  assert.strictEqual(MON.findVirtVm(vsVms, 'db-01', {}).vcpu, 8);
});

test('monitoring: alert rules engine respects forMin, silences, cooldown, and overrides', () => {
  const t0 = 1_700_000_000_000;
  const rules = [
    { id: 'cpu_high', name: 'High CPU', metric: 'cpuPct', threshold: 90, forMin: 5, severity: 'warning', enabled: true, notifyProd: true, notifyNonProd: false, cooldownMin: 15, overrides: [{ scope: 'batch-grp', threshold: 98 }] },
  ];
  const snapProd = { host: 'app-prod', isProd: true, groups: ['core'], up: true, cpuPct: 95 };
  const snapBatch = { host: 'batch-1', isProd: false, groups: ['batch-grp'], up: true, cpuPct: 95 };

  // First tick: pending, not firing yet due to forMin = 5
  const r1 = MON.evaluateRules({ hostSnapshots: [snapProd, snapBatch], rules, prevState: {}, silences: [], now: t0 });
  assert.strictEqual(r1.active.length, 0);

  // After 6 min: app-prod fires & notifies, batch-1 skipped by group override (98%)
  const r2 = MON.evaluateRules({ hostSnapshots: [snapProd, snapBatch], rules, prevState: r1.nextState, silences: [], now: t0 + 6 * 60000 });
  assert.strictEqual(r2.active.length, 1);
  assert.strictEqual(r2.active[0].host, 'app-prod');
  assert.strictEqual(r2.toNotify.length, 1);

  // Within cooldown: active, but no duplicate toast
  const r3 = MON.evaluateRules({ hostSnapshots: [snapProd], rules, prevState: r2.nextState, silences: [], now: t0 + 10 * 60000 });
  assert.strictEqual(r3.active.length, 1);
  assert.strictEqual(r3.toNotify.length, 0);

  // Silenced: marked silenced and no notification
  const r4 = MON.evaluateRules({ hostSnapshots: [snapProd], rules, prevState: r3.nextState, silences: [{ key: 'cpu_high:app-prod', until: t0 + 3600e3 }], now: t0 + 30 * 60000 });
  assert.strictEqual(r4.active[0].silenced, true);
  assert.strictEqual(r4.toNotify.length, 0);
});

test('monitoring: 2-stage fleet sweep, tabbed HTML report, memory.md and SVG charts', () => {
  const stage1Out = [
    '===OS===', 'Ubuntu 24.04 LTS', '6.8.0-generic', '4',
    '===UP===', '86400.0 100.0', '1.20 1.10 0.90 1/200 123',
    '===CPU===', '%Cpu(s): 20.0 us, 5.0 sy, 0.0 ni, 75.0 id',
    '===MEM===', 'Mem: 8000000000 5000000000 1000000000 0 2000000000 3000000000',
    '===DF===', '/|100000000000|96000000000|96%',
    '===NTP===', 'yes',
    '===OOM===', '',
    '===FAILED===', 'nginx.service|failed|failed',
    '===ACTIVE===', 'postgresql.service', 'docker.service',
    '===PROCS===', 'postgres 12.1 10.5',
    '===DOCKER===', 'api-1|registry/api:1.2|running|Up 2h (unhealthy)',
  ].join('\n');

  const s1 = MON.parseStage1(stage1Out, 'stand-01', { group: 'Stands', isProd: true });
  assert.strictEqual(s1.status, 'critical');
  assert.ok(s1.roles.includes('docker'));
  assert.ok(s1.roles.includes('postgresql'));
  assert.strictEqual(s1.failedUnits[0].unit, 'nginx.service');
  assert.strictEqual(s1.badContainers[0].name, 'api-1');

  const cmd2 = MON.buildStage2Cmd(s1);
  assert.ok(cmd2.includes('nginx.service'));
  assert.ok(cmd2.includes('docker logs'));

  const s2 = MON.parseStage2([
    '===UNITLOG:nginx.service===',
    '2026-01-04T03:12:45+0000 stand-01 nginx[99]: ERROR bind failed DB_PASSWORD=secret123',
    '/etc/shadow line must be skipped',
  ].join('\n'), HD.maskText);
  assert.strictEqual(s2.firstErrorAt, '2026-01-04T03:12:45+0000');
  assert.ok(!s2.sections[0].text.includes('secret123'));
  assert.ok(!s2.sections[0].text.includes('/etc/shadow'));
  s1.stage2 = s2;

  const html = MON.renderFleetHtmlReport({ title: 'После праздников', results: [s1], alerts: [], maskFn: HD.maskText });
  assert.ok(html.includes('Проблемные (1)'));
  assert.ok(html.includes('2026-01-04T03:12:45+0000'));
  assert.ok(!html.includes('secret123'));

  const memMd = MON.renderInfraMemoryMd({ title: 'Инфра', results: [s1], maskFn: HD.maskText });
  assert.ok(memMd.includes('## Группа: Stands'));
  assert.ok(memMd.includes('stand-01'));
  assert.ok(memMd.includes('postgresql'));

  const hist = MON.pushHistory({}, 'stand-01', { ts: 1000, cpuPct: 25, ramPct: 60 }, 1000);
  MON.pushHistory(hist, 'stand-01', { ts: 2000, cpuPct: 50, ramPct: 65 }, 2000);
  assert.ok(MON.renderSparkline([25, 50]).includes('<polyline'));
  assert.ok(MON.renderSvgChart([{ name: 'CPU', points: [{ ts: 1000, value: 25 }, { ts: 2000, value: 50 }] }]).includes('<svg'));
});
