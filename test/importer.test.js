'use strict';
const test = require('node:test');
const assert = require('node:assert');
const T = require('../src/core/tree');
const M = require('../src/core/importer');

const crt = (name, ip, extra = {}) => ({ alias: name, hostName: ip, origin: 'securecrt', keyFile: '~/.ssh/crt_key', ...extra });
const inv = (alias, ip, path, extra = {}) => ({ alias, hostName: alias, ip, origin: 'ansible', user: 'staff', paths: [['ai', ...path]], ...extra });

test('SecureCRT session named by IP merges into the inventory host with that IP, which gets the FQDN name', () => {
  const s = T.emptyState();
  M.importRecords(T, s, [crt('100.64.2.166', '100.64.2.166'), crt('lonely', '10.9.9.9')]);
  assert.deepStrictEqual(T.hostsIn(s, T.folderNamed(s, M.UNPAIRED).id).sort(), ['100.64.2.166', 'lonely']);
  const r = M.importRecords(T, s, [inv('pg-01.ai.ops.test', '100.64.2.166', ['postgres'])]);
  assert.strictEqual(r.merged, 1);
  assert.ok(s.hosts['pg-01.ai.ops.test'] && !s.hosts['100.64.2.166']);
  assert.deepStrictEqual(s.hosts['pg-01.ai.ops.test'].aliasNames, ['100.64.2.166']);
  assert.strictEqual(s.hosts['pg-01.ai.ops.test'].user, 'staff');
  assert.strictEqual(s.hosts['pg-01.ai.ops.test'].keyFile, '~/.ssh/crt_key');
  assert.deepStrictEqual(T.hostsIn(s, T.folderNamed(s, M.UNPAIRED).id), ['lonely']);
  assert.deepStrictEqual(T.hostsIn(s, T.folderNamed(s, 'ai').id), ['pg-01.ai.ops.test']);
});

test('same host in several groups is referenced from each; re-import does not duplicate', () => {
  const s = T.emptyState();
  const rec = inv('a.ai.ops.test', '1.1.1.1', ['x']); rec.paths = [['ai', 'x'], ['ai', 'y']];
  M.importRecords(T, s, [rec]); M.importRecords(T, s, [rec]);
  assert.strictEqual(Object.keys(s.hosts).length, 1);
  assert.strictEqual(T.hostsIn(s, T.ensurePath(s, ['ai', 'y'])).length, 1);
  assert.strictEqual(Object.values(s.folders).filter((f) => f.name === 'ai').length, 1);
});

test('similar-only names are kept apart and listed for review; conflicts follow source rank', () => {
  const s = T.emptyState();
  M.importRecords(T, s, [crt('WEB-PORTAL2', '10.1.1.1', { user: 'crtuser' })]);
  const r = M.importRecords(T, s, [inv('web-portal2.lab.test', '10.2.2.2', ['app'])]);
  assert.strictEqual(r.added, 1);
  assert.strictEqual(s.ui.review.length, 1);
  M.importRecords(T, s, [inv('x.ai.ops.test', '3.3.3.3', ['app'], { user: 'a' }), { alias: 'x.ai.ops.test', origin: 'ssh-config', user: 'b' }]);
  assert.strictEqual(s.hosts['x.ai.ops.test'].user, 'b');
  assert.ok(s.ui.conflicts.some((c) => c.alias === 'x.ai.ops.test' && c.field === 'user'));
});

test('mergeHosts folds one record into another and fixes references', () => {
  const s = T.emptyState();
  M.importRecords(T, s, [crt('WEB-PORTAL2', '10.1.1.1'), inv('web-portal2.lab.test', '10.2.2.2', ['app'])]);
  assert.ok(M.mergeHosts(T, s, 'web-portal2.lab.test', 'WEB-PORTAL2'));
  assert.strictEqual(Object.keys(s.hosts).length, 1);
  assert.deepStrictEqual(s.hosts['web-portal2.lab.test'].aliasNames, ['WEB-PORTAL2']);
  assert.strictEqual(s.ui.review.length, 0);
});

test('sessions sharing one gateway address are not merged with each other or with inventory hosts by that address', () => {
  const s = T.emptyState();
  const recs = M.markShared([
    { alias: 'WEB-PORTAL1', hostName: 'bastion.example.com', port: 2222, origin: 'securecrt' },
    { alias: 'WEB-PORTAL2', hostName: 'bastion.example.com', port: 2222, origin: 'securecrt' },
    { alias: 'web-prd-01', hostName: '192.168.10.69', port: 2601, origin: 'securecrt' },
    { alias: 'web-prd-02', hostName: '192.168.10.69', port: 2602, origin: 'securecrt' },
  ]);
  M.importRecords(T, s, recs);
  assert.strictEqual(Object.keys(s.hosts).length, 4);
  M.importRecords(T, s, [{ alias: 'gw.vm', hostName: 'gw.vm', ip: '192.168.10.69', origin: 'ansible', paths: [['fo']] }]);
  assert.strictEqual(Object.keys(s.hosts).length, 5);
});

test('ssh-config: one address with different ports is several machines, same address and port is one', () => {
  const s = T.emptyState();
  M.importRecords(T, s, M.markSharedByPort([
    { alias: 'web-01', hostName: '10.0.0.1', port: 2201, user: 'root', origin: 'ssh-config' },
    { alias: 'web-02', hostName: '10.0.0.1', port: 2202, user: 'root', origin: 'ssh-config' },
    { alias: 'db-prod-01', hostName: '10.0.0.1', port: 2203, user: 'root', origin: 'ssh-config' },
    { alias: 'pg', hostName: 'pg.example.com', origin: 'ssh-config' },
    { alias: 'pg-main', hostName: 'pg.example.com', port: 22, origin: 'ssh-config' },
  ]));
  assert.deepStrictEqual(Object.keys(s.hosts).sort(), ['db-prod-01', 'pg', 'web-01', 'web-02']);
  assert.deepStrictEqual(['web-01', 'web-02', 'db-prod-01'].map((a) => s.hosts[a].port), [2201, 2202, 2203]);
  assert.deepStrictEqual(s.hosts.pg.aliasNames, ['pg-main']);
});

test('re-import repairs a previously stored quote-wrapped hostName without touching normal addresses', () => {
  const s = T.emptyState();
  M.importRecords(T, s, [
    inv('os-node-01', '10.105.1.36', ['opensearch'], { hostName: "'os-node-01.uni.vm'" }),
    inv('web-01', '10.105.1.10', ['web'], { hostName: 'web-01.uni.vm' }),
  ]);
  M.importRecords(T, s, [
    inv('os-node-01', '10.105.1.36', ['opensearch'], { hostName: 'os-node-01.uni.vm' }),
    inv('web-01', '10.105.1.10', ['web'], { hostName: 'other.uni.vm' }),
  ]);
  assert.strictEqual(s.hosts['os-node-01'].hostName, 'os-node-01.uni.vm');
  assert.strictEqual(s.hosts['web-01'].hostName, 'web-01.uni.vm');
});
