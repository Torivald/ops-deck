'use strict';
const test = require('node:test');
const assert = require('node:assert');
const I = require('../src/core/identity.js');
const { parseConfig } = require('../src/core/sshconfig.js');

const cfg = parseConfig('Host proxy.infra.ops.test\n  HostName 10.20.30.4\n  User staff\nHost *.ops.test\n  User ops\n  Port 2200\n').entries;
const cands = [
  { names: ['proxy.infra.ops.test'], hostName: '10.20.30.4', user: 'staff', origin: 'ssh-config' },
  { names: ['mfa proxy 01'], hostName: '10.1.1.1', user: 'mfa', origin: 'SecureCRT' },
];

test('scores: address, name, contained domain, unrelated', () => {
  assert.strictEqual(I.score({ alias: 'x', hostName: '10.20.30.4' }, cands[0]).score, 100);
  assert.strictEqual(I.score({ alias: 'proxy.infra.ops.test' }, cands[0]).score, 95);
  assert.ok(I.score({ alias: 'proxy.ops.test' }, cands[0]).score >= 70);
  assert.ok(I.score({ alias: 'db-prd' }, cands[0]).score < 55);
});

test('enrich: user from a similar machine, never overwrites', () => {
  const h = { alias: 'proxy.ops.test', hostName: '10.20.30.3' };
  const ch = I.enrich(h, cands, []);
  assert.strictEqual(h.user, 'staff');
  assert.strictEqual(h.hostName, '10.20.30.3');
  assert.ok(ch.some((c) => c.field === 'user') && /ssh-config/.test(h.linked));
  const h2 = { alias: 'proxy.ops.test', user: 'me' };
  I.enrich(h2, cands, []);
  assert.strictEqual(h2.user, 'me');
});

test('enrich: exact machine first, then ssh mask', () => {
  const same = { alias: 'p', hostName: '10.20.30.4' };
  I.enrich(same, cands, cfg); assert.strictEqual(same.user, 'staff'); assert.strictEqual(same.port, 2200);
  const other = { alias: 'zzz.ops.test', hostName: '10.9.9.9' };
  I.enrich(other, [], cfg); assert.strictEqual(other.user, 'ops');
});

test('duplicates between ansible and SecureCRT records', () => {
  const hosts = { 'proxy.infra.ops.test': { hostName: '10.20.30.4', source: 'inventory' }, 'proxy-infra': { hostName: '10.20.30.4', source: 'SecureCRT' }, other: { hostName: '10.0.0.1' } };
  const d = I.duplicates(hosts, (a, b) => (a.source === 'SecureCRT' ? b : a));
  assert.deepStrictEqual(d.map((x) => [x.keep, x.drop]), [['proxy.infra.ops.test', 'proxy-infra']]);
});

test('address is taken from a machine with the same short name', () => {
  const host = { alias: 'web-portal2' };
  const ch = require('../src/core/identity').enrich(host, [{ names: ['web-portal2.lab.test'], hostName: '10.20.31.5', user: 'ops', origin: 'SecureCRT' }], []);
  assert.strictEqual(host.hostName, '10.20.31.5');
  assert.strictEqual(host.user, 'ops');
  assert.ok(ch.length >= 2);
});
