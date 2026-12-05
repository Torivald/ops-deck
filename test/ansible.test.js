'use strict';
const test = require('node:test');
const assert = require('node:assert');
const A = require('../src/core/ansible.js');

const INV = `[pg]
pg-1 ansible_ssh_host=pg-1.vm vm_ports=[5432,7000] # comment
pg-2 ansible_ssh_host=pg-2.vm

[app:children]
pg

[app:vars]
env=prod
`;
test('inventory parse, children and graph', () => {
  const i = A.parseInventory(INV);
  assert.deepStrictEqual(i.groups.pg.hosts, ['pg-1', 'pg-2']);
  assert.strictEqual(i.hostVars['pg-1'].vm_ports, '[5432,7000]');
  assert.deepStrictEqual(A.groupHosts(i, 'app'), ['pg-1', 'pg-2']);
  assert.strictEqual(i.groupVars.app.env, 'prod');
  assert.ok(A.graph(i).includes('|--@pg:'));
});
test('scan tags, required vars, howto', () => {
  const t = `- hosts: '{{ hosts_target | default([]) }}'\n  roles:\n    - {role: "proxy", tags: "cfg, update"}\n    - {role: v, tags: [vault-cert]}\n# ansible-playbook a.yml --tags x\n`;
  assert.deepStrictEqual(A.scanTags(t), ['cfg', 'update', 'vault-cert']);
  assert.deepStrictEqual(A.requiredVars(t), ['hosts_target']);
  assert.strictEqual(A.howtoLines(t).length, 1);
});
test('buildArgv and secrets handling', () => {
  const a = A.buildArgv({ playbook: 'p.yml', inventory: 'inv', limit: 'pg', tags: ['a', 'b'], mode: 'checkdiff', verbosity: 2, extraVars: { hosts_target: 'x' }, forks: 5, become: true, askVault: true });
  assert.deepStrictEqual(a.slice(0, 3), ['ansible-playbook', 'p.yml', '-i']);
  for (const f of ['--check', '--diff', '-vv', '--ask-vault-pass', '--become', '--tags']) assert.ok(a.includes(f), f);
  assert.throws(() => A.buildArgv({ playbook: 'p.yml', extraVars: { 'a;b': 1 } }));
  assert.throws(() => A.buildArgv({ playbook: 'p\n.yml' }));
  assert.strictEqual(A.shellLine(['a', 'b c']), "a 'b c'");
});
test('runner wrappers', () => {
  const argv = ['ansible-playbook', 'p.yml'];
  assert.strictEqual(A.wrap({ kind: 'docker', image: 'img:1' }, argv, '/w').args.includes('img:1'), true);
  assert.throws(() => A.wrap({ kind: 'docker' }, argv, '/w'));
  assert.strictEqual(A.wrap({ kind: 'wsl' }, argv, '/w').file, 'wsl.exe');
  assert.ok(A.wrap({ kind: 'ssh', host: 'h' }, argv, '/w').args[2].includes("cd '/w'"));
});
test('prod protection', () => {
  const p = { playbook: 'p', limit: 'pg', mode: 'run' };
  const prod = [{ name: 'a', tags: ['prod'] }];
  assert.deepStrictEqual(A.runPolicy(p, prod, null).needs, ['check-or-type-prod']);
  const chk = { params: Object.assign({}, p, { mode: 'check' }), ok: true, at: 1000 };
  assert.deepStrictEqual(A.runPolicy(p, prod, chk, 2000).needs, []);
  assert.deepStrictEqual(A.runPolicy(Object.assign({}, p, { limit: 'x' }), prod, chk, 2000).needs, ['check-or-type-prod']);
  assert.deepStrictEqual(A.runPolicy({ playbook: 'p', mode: 'run' }, [], null).needs, ['nolimit']);
  assert.deepStrictEqual(A.runPolicy({ playbook: 'p', mode: 'check' }, prod, null).needs, []);
});
test('claude policy', () => {
  assert.strictEqual(A.claudePolicy('tags').allow, true);
  assert.strictEqual(A.claudePolicy('check').rememberable, true);
  assert.strictEqual(A.claudePolicy('run', { prod: true }).rememberable, false);
});
test('output parser and history masking', () => {
  const out = `PLAY [x] ****\nTASK [do] ****\nok: [a]\nchanged: [b]\nfatal: [c]: FAILED! => {"msg":"no"}\nPLAY RECAP ****\na : ok=1 changed=0 unreachable=0 failed=0 skipped=0 rescued=0 ignored=0\nc : ok=0 changed=0 unreachable=0 failed=1 skipped=0\n`;
  const r = A.parseOutput(out);
  assert.strictEqual(r.errors.length, 1); assert.strictEqual(r.failed, true); assert.strictEqual(r.recap.c.failed, 1);
  const h = A.historyEntry({ playbook: 'p', extraVars: { TOKEN: 'abc', x: '1' }, vaultPassword: 's' }, ['a'], r, out, 5);
  assert.strictEqual(h.params.extraVars.TOKEN, '***'); assert.strictEqual(h.params.vaultPassword, undefined);
  assert.strictEqual(A.pruneHistory([{ at: 0 }, { at: 40 * 86400e3 }], 41 * 86400e3, 30).length, 1);
});
