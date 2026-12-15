'use strict';
const test = require('node:test');
const assert = require('node:assert');
const d = require('../src/core/docker.js');

const PS = [
  '{"ID":"a1","Names":"web-1","Image":"nginx:1","State":"running","Status":"Up 2 hours (healthy)","Ports":"0.0.0.0:80->80/tcp","Labels":"com.docker.compose.project=shop,com.docker.compose.service=web"}',
  '{"ID":"b2","Names":"db-1","Image":"pg:15","State":"exited","Status":"Exited (0) 1 hour ago","Ports":"","Labels":"com.docker.compose.project=shop"}',
  '{"ID":"c3","Names":"solo","Image":"alpine","Status":"Up 5 minutes (Paused)","Ports":"","Labels":""}',
  'garbage'
].join('\n');

test('parsePs and grouping', () => {
  const l = d.parsePs(PS);
  assert.strictEqual(l.length, 3);
  assert.strictEqual(l[0].health, 'healthy');
  assert.strictEqual(l[2].state, 'paused');
  const g = d.groupByProject(l);
  assert.strictEqual(g[0].project, 'shop');
  assert.strictEqual(g[0].running, 1);
  assert.strictEqual(g[g.length - 1].project, '');
  assert.strictEqual(d.filterContainers(l, { state: 'running' }).length, 1);
  assert.strictEqual(d.filterContainers(l, { text: 'PG' }).length, 1);
});

test('stats parsing and history window', () => {
  const s = d.parseStats('{"ID":"a1","Name":"web-1","CPUPerc":"12.5%","MemUsage":"10MiB / 1GiB","MemPerc":"1.0%","NetIO":"1.5kB / 2kB","BlockIO":"0B / 0B","PIDs":"4"}');
  assert.strictEqual(s[0].cpu, 12.5);
  assert.strictEqual(s[0].mem, 10 * 1024 * 1024);
  assert.strictEqual(s[0].netIn, 1500);
  const h = {};
  d.pushStats(h, s, 0);
  d.pushStats(h, s, 400000);
  assert.strictEqual(h['web-1'].length, 1);
  assert.strictEqual(d.fmtBytes(1536), '1.5 KB');
});

test('log parsing and filters', () => {
  const l = ['2026-01-01T10:00:00.1Z ERROR boom', '2026-01-01T10:00:01Z warn slow', 'plain ok'].map(d.parseLogLine);
  assert.strictEqual(l[0].level, 'error');
  assert.strictEqual(l[0].ts, '2026-01-01T10:00:00.1Z');
  assert.strictEqual(l[1].level, 'warn');
  assert.strictEqual(d.filterLogs(l, { levels: ['error', 'warn'] }).length, 2);
  assert.strictEqual(d.filterLogs(l, { text: 'OK' }).length, 1);
});

test('command builders reject injection and quote for ssh', () => {
  assert.throws(() => d.cmd('logs', { id: 'x; rm -rf /' }));
  assert.deepStrictEqual(d.cmd('restart', { id: 'web-1' }), ['docker', 'restart', 'web-1']);
  assert.ok(d.cmd('logs', { id: 'a', follow: true, since: '10m' }).includes('--since'));
  assert.strictEqual(d.shellLine(['docker', 'exec', 'a', 'sh', '-c', "echo 'x'"]), "'docker' 'exec' 'a' 'sh' '-c' 'echo '\\''x'\\'''");
  assert.deepStrictEqual(d.sshLine('h1', ['docker', 'ps']).slice(0, 2), ['ssh', 'h1']);
});

test('policy: prod hosts and destructive actions', () => {
  assert.strictEqual(d.policy('logs').level, 'free');
  assert.strictEqual(d.policy('restart').level, 'free');
  assert.strictEqual(d.policy('restart', { tags: ['prod'] }).level, 'confirm');
  assert.strictEqual(d.policy('exec', { tags: ['prod'] }).level, 'confirm');
  assert.strictEqual(d.policy('rm').level, 'confirm');
  assert.strictEqual(d.policy('prune', { tags: ['prod'] }).level, 'strong');
  assert.strictEqual(d.policy('composeDown').level, 'confirm');
});

test('claude policy', () => {
  assert.strictEqual(d.claudePolicy('ps', true).allow, true);
  assert.strictEqual(d.claudePolicy('ps', false).allow, false);
  assert.strictEqual(d.claudePolicy('exec', true).rememberable, false);
  assert.strictEqual(d.claudePolicy('restart', true).rememberable, true);
  assert.strictEqual(d.claudePolicy('rm', true).ask, true);
});

test('listTable: images, volumes, networks and events as columns, not raw joined fields', () => {
  const img = d.listTable('images', [{ Containers: '1', CreatedSince: '17 minutes ago', Digest: '<none>', ID: '69e4fb58e92f', Repository: 'nginx', SharedSize: 'N/A', Size: '48MB', Tag: 'alpine', UniqueSize: 'N/A' }]);
  assert.deepStrictEqual(img.head, ['Репозиторий', 'Тег', 'ID', 'Размер', 'Создан', 'Контейнеров']);
  assert.deepStrictEqual(img.rows[0], ['nginx', 'alpine', '69e4fb58e92f', '48MB', '17 minutes ago', '1']);
  const vol = d.listTable('volumes', [{ Driver: 'local', Name: 'data', Scope: 'local', Size: 'N/A', Mountpoint: '/var/lib/docker/volumes/data/_data', Labels: 'a=b' }]);
  assert.deepStrictEqual(vol.head, ['Имя', 'Драйвер', 'Область', 'Путь'], 'Size N/A everywhere is dropped');
  const net = d.listTable('networks', [{ Driver: 'bridge', ID: 'd9294b457b80', IPv6: 'false', Internal: 'false', Name: 'bridge', Scope: 'local', Labels: '' }]);
  assert.deepStrictEqual(net.rows[0], ['bridge', 'bridge', 'local', 'd9294b457b80', 'нет', 'нет']);
  assert.strictEqual(d.isDaemonDown('error during connect: open //./pipe/dockerDesktopLinuxEngine: The system cannot find the file specified.'), true);
  assert.strictEqual(d.isDaemonDown('Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?'), true);
  assert.strictEqual(d.isDaemonDown('permission denied while trying to connect to the Docker daemon socket'), false);
  const ev = d.listTable('events', [{ Type: 'container', Action: 'restart', Actor: { ID: 'eb85ce2c3ea4aaaa', Attributes: { name: 'web-1' } }, time: 1765094400 }]);
  assert.deepStrictEqual(ev.head, ['Время', 'Тип', 'Действие', 'Объект']);
  assert.deepStrictEqual(ev.rows[0].slice(1), ['container', 'restart', 'web-1']);
});
