'use strict';
const test = require('node:test');
const assert = require('node:assert');
const I = require('../src/core/inventory');
const T = require('../src/core/tree');

const json = { _meta: { hostvars: { 'a.lab.test': { ansible_host: '10.0.0.1', ansible_user: 'ops' }, old: { ansible_host: '192.168.10.69' }, 'p1': { ansible_host: '10.1.1.1' } } },
  all: { children: ['web'] }, web: { hosts: ['a.lab.test', 'old'] }, ungrouped: { hosts: ['p1'] } };

test('fromAnsibleJson reads vars and groups', () => {
  const h = I.fromAnsibleJson(json);
  const a = h.find((x) => x.alias === 'a.lab.test');
  assert.equal(a.hostName, '10.0.0.1'); assert.deepEqual(a.groups, ['web']);
  assert.deepEqual(h.find((x) => x.alias === 'p1').groups, []);
});
test('rules: drop, force source, proxyJump', () => {
  const h = I.applyRules(I.fromAnsibleJson(json), 'it', { drop: ['^192\\.168\\.10\\.69$'], forceSource: [{ match: '^p1$', source: 'lab' }], proxyJump: { lab: 'pam' } });
  assert.equal(h.find((x) => x.alias === 'old'), undefined);
  const p = h.find((x) => x.alias === 'p1'); assert.equal(p.source, 'lab'); assert.equal(p.proxyJump, 'pam');
  assert.equal(h.find((x) => x.alias === 'a.lab.test').source, 'it');
});
test('merge keeps first and reports conflicts', () => {
  const m = I.merge([[{ alias: 'x', source: 'it' }], [{ alias: 'X', source: 'lab' }, { alias: 'y', source: 'lab' }]]);
  assert.equal(m.hosts.length, 2); assert.equal(m.conflicts[0].kept, 'it');
});
test('placeIntoTree builds source/group folders, no duplicates, keeps manual placement', () => {
  const s = T.emptyState();
  const hosts = I.applyRules(I.fromAnsibleJson(json), 'it', { drop: ['10\\.69'] });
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

test('a playbook next to the inventory gives no hosts', () => {
  assert.deepEqual(I.fromAnsibleJson(I.parseYamlInventory([{ hosts: 'zabbix', tasks: [] }])), []);
});
test('findLines: whole names, ranges, comments ignored, secrets masked', () => {
  const text = '[zabbix]\nZabbix\nzabbix-db ansible_ssh_host=db.x ansible_ssh_pass=s3cret\n# zabbix old\nweb[01:02].x\n    app.x:\n';
  assert.deepEqual(I.findLines(text, ['zabbix']).map((m) => m.line), [1, 2]);
  assert.equal(I.findLines(text, ['zabbix-db'])[0].text, 'zabbix-db ansible_ssh_host=db.x ansible_ssh_pass=***');
  assert.deepEqual(I.findLines(text, ['web02.x', 'app.x']).map((m) => m.line), [5, 6]);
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

test('real-world inventory: dns_ip, ansible_ssh_host, nested groups, keepalived VIP, inline comments', () => {
  const text = [
    '[ai_dev]', 'dev-services  ansible_ssh_host=dev-services.ai.ops.test dns_ip=100.64.2.189 vm_ports=[]   # 8 CPU',
    '[postgres]', "pg-01.ai.ops.test  ansible_ssh_host='pg-01.ai.ops.test'  dns_ip=100.64.2.166  var_state=MASTER # 4 CPU",
    '[keepalived] # !!! fake servers - only rent address', 'pg.ai.ops.test  ansible_ssh_host=pg.ai.ops.test dns_ip=100.64.2.24',
    '[db:children]', 'postgres', 'keepalived', '[noname]', 'only-ip dns_ip=10.0.0.5',
  ].join('\n');
  const hosts = I.fromAnsibleJson(I.applyGroupVars(I.parseIniInventory(text), { all: { ansible_ssh_user: 'staff', ansible_ssh_private_key_file: '~/.ssh/id_staff' } }, {}));
  const by = (a) => hosts.find((h) => h.alias === a);
  assert.strictEqual(by('pg-01.ai.ops.test').hostName, 'pg-01.ai.ops.test');
  assert.strictEqual(by('pg-01.ai.ops.test').ip, '100.64.2.166');
  assert.strictEqual(by('pg-01.ai.ops.test').user, 'staff');
  assert.strictEqual(by('pg-01.ai.ops.test').keyFile, '~/.ssh/id_staff');
  assert.deepStrictEqual(by('pg-01.ai.ops.test').groupPaths, [['db', 'postgres']]);
  assert.strictEqual(by('pg.ai.ops.test').vip, true);
  assert.strictEqual(by('only-ip').hostName, '10.0.0.5');
  const T = require('../src/core/tree'); const s = T.emptyState();
  hosts.forEach((h) => { T.addHost(s, { alias: h.alias }); I.placeInventory(T, s, 'ai', h); });
  assert.deepStrictEqual(T.hostsIn(s, T.folderNamed(s, 'ai').id).length, 4);
});

test('ssh Host lines are case sensitive when asked to read them like ssh', () => {
  const { matchesHostLine } = require('../src/core/sshconfig');
  assert.equal(matchesHostLine('Zabbix', ['zabbix']), true);
  assert.equal(matchesHostLine('Zabbix', ['zabbix'], true), false);
  assert.equal(matchesHostLine('Zabbix', ['Zab*'], true), true);
});

test('sshMissesHostName: ssh -G shows only the name itself', () => {
  const { sshMissesHostName } = require('../src/core/sshconfig');
  assert.equal(sshMissesHostName('Zabbix', '192.0.2.10', 'user a\r\nhostname zabbix\r\nport 22\r\n'), true);
  assert.equal(sshMissesHostName('Zabbix', '192.0.2.10', 'hostname 192.0.2.10\n'), false);
  assert.equal(sshMissesHostName('Zabbix', 'zabbix', 'hostname zabbix\n'), false);
  assert.equal(sshMissesHostName('Zabbix', '192.0.2.10', ''), false);
});

test('parseStatus: git status --porcelain -z, renames and untracked', () => {
  const { parseStatus } = require('../src/core/worktree');
  const out = [' M a.yml', 'R  new name.yml', 'old.yml', '?? x/y.txt', 'D  gone', ''].join(String.fromCharCode(0));
  assert.deepEqual(parseStatus(out).map((e) => [e.path, e.from, e.unstaged]), [['a.yml', undefined, true], ['new name.yml', 'old.yml', false], ['x/y.txt', undefined, true], ['gone', undefined, false]]);
});

test('isWinInvalidPath: names a Windows checkout cannot create', () => {
  const { isWinInvalidPath } = require('../src/core/worktree');
  for (const p of ['d/UNI_PG: System.json', 'a?.yml', 'dir./x', 'trail ', 'x/nul.txt', 'COM1']) assert.equal(isWinInvalidPath(p), true, p);
  for (const p of ['d/UNI_PG - System.json', '.gitignore', 'console.log', 'inventories/uni/hosts']) assert.equal(isWinInvalidPath(p), false, p);
});

test('placeInventory avoids duplicate top-level folder when group matches inventory name', () => {
  const s = T.emptyState();
  T.addHost(s, { alias: 'srv-1' });
  I.placeInventory(T, s, 'ai', { alias: 'srv-1', groupPaths: [['ai', 'dev', 'ai_dev']] });
  const top = s.folders[s.root[0]];
  assert.equal(top.name, 'ai');
  const child = s.folders[top.items[0].id];
  assert.equal(child.name, 'dev');
});

test('parseIniInventory unwraps nested quotes like Ansible and preserves quoted values with spaces', () => {
  const ini = [
    '[runners]',
    'gitrunner-1 ansible_ssh_host="\'gitrunner-1.infra.uni.vm\'" dns_ip=10.105.1.134',
    'gitrunner-2 ansible_ssh_host=\'"gitrunner-2.infra.uni.vm"\' dns_ip=10.105.1.34',
    'jump-box ansible_ssh_host=jump.vm ansible_ssh_common_args=\'-o ProxyJump=bastion.vm\' note="\'a\' \'b\'"',
  ].join('\n');
  const j = I.parseIniInventory(ini);
  const by = Object.fromEntries(I.fromAnsibleJson(j).map((h) => [h.alias, h]));
  assert.strictEqual(by['gitrunner-1'].hostName, 'gitrunner-1.infra.uni.vm');
  assert.strictEqual(by['gitrunner-2'].hostName, 'gitrunner-2.infra.uni.vm');
  assert.strictEqual(by['jump-box'].proxyJump, 'bastion.vm');
  assert.strictEqual(j._meta.hostvars['jump-box'].note, "'a' 'b'");
});
