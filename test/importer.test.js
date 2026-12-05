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
  const r = M.importRecords(T, s, [inv('pg-01.ai.it.vm', '100.64.2.166', ['postgres'])]);
  assert.strictEqual(r.merged, 1);
  assert.ok(s.hosts['pg-01.ai.it.vm'] && !s.hosts['100.64.2.166']);
  assert.deepStrictEqual(s.hosts['pg-01.ai.it.vm'].aliasNames, ['100.64.2.166']);
  assert.strictEqual(s.hosts['pg-01.ai.it.vm'].user, 'staff');
  assert.strictEqual(s.hosts['pg-01.ai.it.vm'].keyFile, '~/.ssh/crt_key');
  assert.deepStrictEqual(T.hostsIn(s, T.folderNamed(s, M.UNPAIRED).id), ['lonely']);
  assert.deepStrictEqual(T.hostsIn(s, T.folderNamed(s, 'ai').id), ['pg-01.ai.it.vm']);
});

test('same host in several groups is referenced from each; re-import does not duplicate', () => {
  const s = T.emptyState();
  const rec = inv('a.ai.it.vm', '1.1.1.1', ['x']); rec.paths = [['ai', 'x'], ['ai', 'y']];
  M.importRecords(T, s, [rec]); M.importRecords(T, s, [rec]);
  assert.strictEqual(Object.keys(s.hosts).length, 1);
  assert.strictEqual(T.hostsIn(s, T.ensurePath(s, ['ai', 'y'])).length, 1);
  assert.strictEqual(Object.values(s.folders).filter((f) => f.name === 'ai').length, 1);
});

test('similar-only names are kept apart and listed for review; conflicts follow source rank', () => {
  const s = T.emptyState();
  M.importRecords(T, s, [crt('AIS-PORTAL2', '10.1.1.1', { user: 'crtuser' })]);
  const r = M.importRecords(T, s, [inv('ais-portal2.uni.vm', '10.2.2.2', ['app'])]);
  assert.strictEqual(r.added, 1);
  assert.strictEqual(s.ui.review.length, 1);
  M.importRecords(T, s, [inv('x.ai.it.vm', '3.3.3.3', ['app'], { user: 'a' }), { alias: 'x.ai.it.vm', origin: 'ssh-config', user: 'b' }]);
  assert.strictEqual(s.hosts['x.ai.it.vm'].user, 'b');
  assert.ok(s.ui.conflicts.some((c) => c.alias === 'x.ai.it.vm' && c.field === 'user'));
});

test('mergeHosts folds one record into another and fixes references', () => {
  const s = T.emptyState();
  M.importRecords(T, s, [crt('AIS-PORTAL2', '10.1.1.1'), inv('ais-portal2.uni.vm', '10.2.2.2', ['app'])]);
  assert.ok(M.mergeHosts(T, s, 'ais-portal2.uni.vm', 'AIS-PORTAL2'));
  assert.strictEqual(Object.keys(s.hosts).length, 1);
  assert.deepStrictEqual(s.hosts['ais-portal2.uni.vm'].aliasNames, ['AIS-PORTAL2']);
  assert.strictEqual(s.ui.review.length, 0);
});

test('sessions sharing one gateway address are not merged with each other or with inventory hosts by that address', () => {
  const s = T.emptyState();
  const recs = M.markShared([
    { alias: 'AIS-PORTAL1', hostName: 'pam.gge-ib.ru', port: 2222, origin: 'securecrt' },
    { alias: 'AIS-PORTAL2', hostName: 'pam.gge-ib.ru', port: 2222, origin: 'securecrt' },
    { alias: 'gge-prd-01', hostName: '192.168.242.69', port: 2601, origin: 'securecrt' },
    { alias: 'gge-prd-02', hostName: '192.168.242.69', port: 2602, origin: 'securecrt' },
  ]);
  M.importRecords(T, s, recs);
  assert.strictEqual(Object.keys(s.hosts).length, 4);
  M.importRecords(T, s, [{ alias: 'gw.vm', hostName: 'gw.vm', ip: '192.168.242.69', origin: 'ansible', paths: [['fo']] }]);
  assert.strictEqual(Object.keys(s.hosts).length, 5);
});
