'use strict';
const test = require('node:test');
const assert = require('node:assert');
const SYSD = require('../src/core/systemd');
const LV = require('../src/core/logview');

test('systemd: sudo check, wrapping, unit parsing, filtering and safe action commands', () => {
  assert.strictEqual(SYSD.parseSudoCheck('UID=0\nSUDO=NONE').isRoot, true);
  assert.strictEqual(SYSD.parseSudoCheck('UID=1000\nSUDO=NOPASS').nopass, true);
  assert.strictEqual(SYSD.parseSudoCheck('UID=1000\nSUDO=GROUP').hasGroup, true);
  assert.strictEqual(SYSD.parseSudoCheck('UID=1000\nSUDO=NONE').canSudo, false);

  assert.ok(SYSD.wrapSudo('systemctl restart nginx', { useSudo: true, withPassword: false }).startsWith('sudo -n -- sh -c '));
  assert.ok(SYSD.wrapSudo('systemctl restart nginx', { useSudo: true, withPassword: true }).startsWith("sudo -S -p '' -- sh -c "));

  const units = SYSD.parseUnits([
    '  nginx.service loaded active running A high performance web server',
    '● api.service loaded failed failed API backend',
    '  redis.service loaded inactive dead Redis',
  ].join('\n'));
  assert.strictEqual(units.length, 3);
  assert.strictEqual(units[0].unit, 'api.service');
  assert.strictEqual(units[0].failed, true);
  assert.strictEqual(SYSD.filterUnits(units, { state: 'failed' }).length, 1);
  assert.strictEqual(SYSD.filterUnits(units, { state: 'active' }).length, 1);

  assert.ok(SYSD.unitActionCmd('nginx.service', 'reload').includes('systemctl reload'));
  assert.throws(() => SYSD.unitActionCmd('nginx;rm -rf /', 'restart'));
  assert.throws(() => SYSD.unitActionCmd('nginx.service', 'kill'));
});

test('systemd: parseTimers and parseCrontab', () => {
  const timers = SYSD.parseTimers('Mon 2026-06-01 03:00:00 UTC  2h left  Sun 2026-05-31 03:00:00 UTC  21h ago  backup.timer  backup.service\n');
  assert.strictEqual(timers.length, 1);
  assert.strictEqual(timers[0].unit, 'backup.timer');
  assert.strictEqual(timers[0].activates, 'backup.service');

  const cron = SYSD.parseCrontab('===USER===\n# comment\n0 2 * * * /usr/local/bin/backup.sh\n===ETC===\n@daily root /etc/cron.daily/clean\n');
  assert.strictEqual(cron.length, 2);
  assert.strictEqual(cron[0].schedule, '0 2 * * *');
  assert.strictEqual(cron[1].schedule, '@daily');
});

test('logview: forbidden secret paths, discovery, and source command builders', () => {
  for (const bad of ['/etc/shadow', '/app/.env', '/home/ops/.ssh/id_rsa', '/etc/ssl/site.key', '/var/log/../../etc/passwd', '/var/log/a;rm -rf /']) {
    assert.strictEqual(LV.isForbiddenLogPath(bad), true, bad);
  }
  assert.strictEqual(LV.isForbiddenLogPath('/var/log/nginx/error.log'), false);

  const disc = LV.parseDiscovery([
    '===UNITS===',
    'nginx.service|active|running',
    'worker.service|failed|failed',
    '===VARLOG===',
    '/var/log/nginx/error.log|1024',
    '/var/log/postgresql/pg.log|2048',
    '/etc/shadow|512',
    '===CONFIGS===',
    'access_log /var/log/custom/app.log',
    'StandardOutput=file:/app/.env',
  ].join('\n'));
  assert.strictEqual(disc.units[0].unit, 'worker.service');
  assert.ok(disc.files.some((f) => f.path === '/var/log/nginx/error.log' && f.group === 'nginx'));
  assert.ok(disc.files.some((f) => f.path === '/var/log/custom/app.log'));
  assert.ok(!disc.files.some((f) => f.path === '/etc/shadow' || f.path === '/app/.env'));

  assert.ok(LV.buildSourceCmd({ kind: 'journal', unit: 'nginx.service' }, { tail: 100, follow: true }).includes('journalctl --no-pager -n 100 -u'));
  assert.ok(LV.buildSourceCmd({ kind: 'file', path: '/var/log/syslog' }, { tail: 200, follow: true }).includes('tail -n 200 -F'));
  assert.ok(LV.buildSourceCmd({ kind: 'docker', container: 'api-1' }, { tail: 50, since: '1h' }).includes('docker logs --timestamps --tail 50 --since'));
  assert.throws(() => LV.buildSourceCmd({ kind: 'file', path: '/app/.env' }));
});

test('logview: parseLogLine, filtering (levels/regex/invert), match indices and highlightSegments', () => {
  const raw = [
    '2026-06-01T10:00:01Z INFO Server started on :8080',
    '2026-06-01T10:00:02Z GET /health HTTP/1.1" 200 12',
    '2026-06-01T10:00:03Z ERROR DB connection timeout HTTP/1.1" 502 0',
    '2026-06-01T10:00:04Z WARN Retrying upstream',
  ];
  const lines = raw.map((l, i) => LV.parseLogLine(l, i));
  assert.strictEqual(lines[0].level, 'info');
  assert.strictEqual(lines[1].httpStatus, 200);
  assert.strictEqual(lines[2].level, 'error');
  assert.strictEqual(lines[2].httpStatus, 502);
  assert.strictEqual(lines[3].level, 'warn');

  const flt = LV.filterLines(lines, { levels: ['error', 'warn'], invert: 'Retrying' });
  assert.strictEqual(flt.lines.length, 1);
  assert.strictEqual(flt.lines[0].httpStatus, 502);

  const badRx = LV.filterLines(lines, { query: '[unclosed', regex: true });
  assert.ok(badRx.error);

  const matches = LV.findMatchIndices(lines, { query: 'timeout|started', regex: true });
  assert.deepStrictEqual(matches.indices, [0, 2]);

  const segs = LV.highlightSegments('DB connection timeout error', { query: 'timeout' });
  assert.strictEqual(segs.filter((s) => s.kind === 'match').length, 1);
});
