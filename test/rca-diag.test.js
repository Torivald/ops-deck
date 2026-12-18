'use strict';
const test = require('node:test');
const assert = require('node:assert');
const HD = require('../src/core/hostdiag.js');
const DK = require('../src/core/docker.js');

test('hostdiag parses topCpu, oomEvents, 15-line faillogs and emits oom + ntp problem flags', () => {
  assert.match(HD.DIAG_CMD, /topcpu/);
  assert.match(HD.DIAG_CMD, /journalctl -u "\$u" -n 15/);
  assert.match(HD.DIAG_CMD, /@@OPSDECK@@oom/);

  const raw = [
    '@@OPSDECK@@os', 'Ubuntu 24.04 LTS', '6.8.0-45-generic', ' 12:00:00 up 5 days, 1 user',
    '@@OPSDECK@@cpu', '4', '6.50 5.10 4.20',
    '@@OPSDECK@@mem', '              total        used        free      shared  buff/cache   available', 'Mem:           8192        7500         200          50         492         400',
    '@@OPSDECK@@time', 'Timezone=UTC', 'NTPSynchronized=no',
    '@@OPSDECK@@topcpu', 'java 142.5 2048000', 'postgres 22.1 512000',
    '@@OPSDECK@@topmem', 'java 2048000 142.5', 'postgres 512000 22.1',
    '@@OPSDECK@@oom', '[12345.6] Out of memory: Killed process 4242 (java) total-vm:4096000kB',
    '@@OPSDECK@@end',
  ].join('\n');

  const d = HD.parseDiag(raw);
  assert.strictEqual(d.topCpu.length, 2);
  assert.strictEqual(d.topCpu[0].name, 'java');
  assert.strictEqual(d.topCpu[0].cpuPct, 142.5);
  assert.strictEqual(d.oomEvents.length, 1);

  const probs = HD.problems(d);
  assert.ok(probs.some((p) => p.code === 'oom' && p.level === 'error'));
  assert.ok(probs.some((p) => p.code === 'ntp' && p.level === 'warn'));
  const sum = HD.summary(d).join('\n');
  assert.match(sum, /топ CPU: java 142\.5%/);
  assert.match(sum, /OOM-события ядра: 1/);
});

test('buildRcaBundle masks secrets, adds prod warning and includes monitoring alerts', () => {
  const md = HD.buildRcaBundle({
    kind: 'host',
    title: 'prod-db-01',
    host: 'prod-db-01',
    isProd: true,
    problems: [{ level: 'error', text: 'OOM killed postgres' }],
    summaryLines: ['память: свободно 200 из 8192 МБ'],
    alerts: [{ severity: 'critical', name: 'HighMemory', summary: 'RAM > 95%' }],
    logs: 'Authorization: Bearer supersecrettoken1234567890\nDB_PASSWORD=myTopSecretPass\n',
  });
  assert.match(md, /ОКРУЖЕНИЕ: PROD/);
  assert.match(md, /HighMemory/);
  assert.ok(!md.includes('supersecrettoken1234567890'), 'Bearer token must be masked');
  assert.ok(!md.includes('myTopSecretPass'), 'password must be masked');
});

test('docker container diagnostics strips Config.Env, masks secrets and detects OOM/unhealthy/crashloop/memlimit', () => {
  const inspectJson = JSON.stringify([{
    Id: 'abcdef1234567890',
    Name: '/api-web',
    Image: 'sha256:111',
    Created: '2026-12-01T00:00:00Z',
    RestartCount: 6,
    Config: {
      Image: 'myorg/api:2.1',
      Env: ['DB_PASSWORD=supersecret', 'API_TOKEN=secret1234567890123456'],
      Labels: {
        'com.docker.compose.project': 'prod-stack',
        'com.docker.compose.service': 'api',
        'app.secret_key': 'topsecret',
      },
    },
    HostConfig: {
      Memory: 536870912, // 512 MiB
      NanoCpus: 2000000000,
      RestartPolicy: { Name: 'unless-stopped' },
    },
    State: {
      Status: 'running',
      Running: true,
      ExitCode: 137,
      OOMKilled: true,
      Error: '',
      StartedAt: '2026-12-18T06:00:00Z',
      Health: {
        Status: 'unhealthy',
        Log: [{ Start: '2026-12-18T06:05:00Z', End: '2026-12-18T06:05:02Z', ExitCode: 1, Output: 'curl failed token=secretvalue123456789' }],
      },
    },
    Mounts: [{ Type: 'bind', Source: '/data', Destination: '/app/data', RW: true }],
    NetworkSettings: { Networks: { backend: { IPAddress: '172.20.0.5', Gateway: '172.20.0.1' } } },
  }]);
  const statsRaw = JSON.stringify({ ID: 'abcdef123456', Name: 'api-web', CPUPerc: '45.2%', MemUsage: '495MiB / 512MiB', MemPerc: '96.7%', NetIO: '1MB / 2MB', BlockIO: '0B / 0B', PIDs: '12' });
  const eventsRaw = JSON.stringify({ time: 1766000000, Action: 'oom', Actor: { Attributes: { name: 'api-web' } } });
  const siblingsRaw = [
    JSON.stringify({ ID: '1', Names: 'api-web', Image: 'myorg/api:2.1', State: 'running', Status: 'Up 5m (unhealthy)', Labels: 'com.docker.compose.project=prod-stack,com.docker.compose.service=api' }),
    JSON.stringify({ ID: '2', Names: 'redis', Image: 'redis:7', State: 'exited', Status: 'Exited (1) 2m ago', Labels: 'com.docker.compose.project=prod-stack,com.docker.compose.service=redis' }),
  ].join('\n');

  const cd = DK.parseContainerDiag({
    inspectRaw: inspectJson,
    logsRaw: '2026-12-18T06:01:00Z ERROR password=shouldnotleak failed to connect\n',
    eventsRaw,
    statsRaw,
    siblingsRaw,
  }, HD.maskText);

  assert.strictEqual(cd.ok, true);
  assert.strictEqual(cd.info.envStripped, 2);
  assert.strictEqual(JSON.stringify(cd).includes('supersecret'), false, 'Config.Env must be stripped');
  assert.strictEqual(JSON.stringify(cd).includes('shouldnotleak'), false, 'Logs must be masked');
  assert.strictEqual(JSON.stringify(cd).includes('secretvalue123456789'), false, 'Healthcheck logs must be masked');

  const probs = DK.containerProblems(cd);
  assert.ok(probs.some((p) => p.code === 'oom' && p.level === 'error'));
  assert.ok(probs.some((p) => p.code === 'crashloop' && p.level === 'error'));
  assert.ok(probs.some((p) => p.code === 'unhealthy' && p.level === 'error'));
  assert.ok(probs.some((p) => p.code === 'memlimit' && p.level === 'error'));
  assert.ok(probs.some((p) => p.code === 'siblings' && p.level === 'warn'));
  assert.ok(DK.containerSummary(cd).some((l) => l.includes('Config.Env вырезан')));
});
