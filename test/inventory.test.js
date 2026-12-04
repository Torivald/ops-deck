'use strict';
const test = require('node:test');
const assert = require('node:assert');
const I = require('../src/core/inventory');
const T = require('../src/core/tree');

const json = { _meta: { hostvars: { 'a.uni.vm': { ansible_host: '10.0.0.1', ansible_user: 'ops' }, old: { ansible_host: '192.168.242.69' }, 'p1': { ansible_host: '10.1.1.1' } } },
  all: { children: ['web'] }, web: { hosts: ['a.uni.vm', 'old'] }, ungrouped: { hosts: ['p1'] } };

test('fromAnsibleJson reads vars and groups', () => {
  const h = I.fromAnsibleJson(json);
  const a = h.find((x) => x.alias === 'a.uni.vm');
  assert.equal(a.hostName, '10.0.0.1'); assert.deepEqual(a.groups, ['web']);
  assert.deepEqual(h.find((x) => x.alias === 'p1').groups, []);
});
test('rules: drop, force source, proxyJump', () => {
  const h = I.applyRules(I.fromAnsibleJson(json), 'it', { drop: ['^192\\.168\\.242\\.69$'], forceSource: [{ match: '^p1$', source: 'uni' }], proxyJump: { uni: 'pam' } });
  assert.equal(h.find((x) => x.alias === 'old'), undefined);
  const p = h.find((x) => x.alias === 'p1'); assert.equal(p.source, 'uni'); assert.equal(p.proxyJump, 'pam');
  assert.equal(h.find((x) => x.alias === 'a.uni.vm').source, 'it');
});
test('merge keeps first and reports conflicts', () => {
  const m = I.merge([[{ alias: 'x', source: 'it' }], [{ alias: 'X', source: 'uni' }, { alias: 'y', source: 'uni' }]]);
  assert.equal(m.hosts.length, 2); assert.equal(m.conflicts[0].kept, 'it');
});
test('placeIntoTree builds source/group folders, no duplicates, keeps manual placement', () => {
  const s = T.emptyState();
  const hosts = I.applyRules(I.fromAnsibleJson(json), 'it', { drop: ['242\\.69'] });
  const r = I.placeIntoTree(T, s, hosts);
  assert.equal(r.added, 2);
  const again = I.placeIntoTree(T, s, hosts);
  assert.equal(again.added, 0);
  assert.equal(s.root.length, 1); assert.equal(s.folders[s.root[0]].name, 'it');
});

test('classifyFolder: folder with hosts file is one inventory; loose ini files otherwise; skips service dirs', () => {
  const a = I.classifyFolder([{ name: 'hosts.yml' }, { name: 'group_vars', isDir: true }, { name: 'sub', isDir: true }, { name: 'README.md' }]);
  assert.equal(a.asDir, true); assert.deepEqual(a.dirs, ['sub']); assert.deepEqual(a.files, []);
  const b = I.classifyFolder([{ name: 'prod.ini' }, { name: 'ansible.cfg' }, { name: 'requirements.yml' }, { name: 'roles', isDir: true }]);
  assert.equal(b.asDir, false); assert.deepEqual(b.files, ['prod.ini']); assert.deepEqual(b.dirs, []);
  assert.equal(I.baseName('C:\\a\\b\\'), 'b'); assert.equal(I.stripExt('x.ini'), 'x');
});

test('parseIniInventory: groups, children, ranges, vars', () => {
  const j = I.parseIniInventory('[web]\nw[1:2].x.vm ansible_host=10.0.0.1 ansible_user=ops\n[all:children]\nweb\n[web:vars]\na=b\n');
  assert.deepEqual(j.web.hosts, ['w1.x.vm', 'w2.x.vm']);
  assert.equal(j._meta.hostvars['w2.x.vm'].ansible_host, '10.0.0.1');
  assert.deepEqual(j.all.children, ['web']);
  assert.equal(I.fromAnsibleJson(j).length, 2);
});
test('parseYamlInventory: nested children', () => {
  const j = I.parseYamlInventory({ all: { children: { web: { hosts: { 'a.vm': { ansible_host: '1.1.1.1' } } } } } });
  assert.deepEqual(j.web.hosts, ['a.vm']); assert.equal(j._meta.hostvars['a.vm'].ansible_host, '1.1.1.1');
});

test('group vars, inheritance, templates and ProxyJump', () => {
  const ini = '[web]\nw1\nw2 ansible_host=10.0.0.2\n[web:vars]\nansible_user=deploy\n[all:vars]\nansible_ssh_common_args=-o ProxyJump=jump1\n[dc:children]\nweb\n';
  let j = I.parseIniInventory(ini);
  j = I.applyGroupVars(j, { dc: { ansible_host: '{{ inventory_hostname }}.corp.local', ansible_port: 2222 } }, { w2: { ansible_user: 'root' } });
  const h = Object.fromEntries(I.fromAnsibleJson(j).map((x) => [x.alias, x]));
  assert.strictEqual(h.w1.hostName, 'w1.corp.local');
  assert.strictEqual(h.w1.user, 'deploy');
  assert.strictEqual(h.w1.port, 2222);
  assert.strictEqual(h.w1.proxyJump, 'jump1');
  assert.strictEqual(h.w2.hostName, '10.0.0.2');
  assert.strictEqual(h.w2.user, 'root');
  assert.strictEqual(I.sshProxy('-J "a@b"'), 'a@b');
});
