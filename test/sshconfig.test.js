'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { matchesHostLine, parseConfig, planHosts, render } = require('../src/core/sshconfig');

const cfg = `
Host *.lab.test
    User admin
Host jump gate?.ops.test
    ProxyJump none
Host *.prod.vm !legacy.prod.vm
    User ops
Host *
    ServerAliveInterval 30
Match host foo
    User x
`;
const { entries, hasMatch } = parseConfig(cfg, 'config');

test('wildcard covers new host', () => {
  const r = planHosts([{ alias: 'test.lab.test' }, { alias: 'other.ops.test' }], entries);
  assert.deepStrictEqual(r.toAdd.map((h) => h.alias), ['other.ops.test']);
  assert.strictEqual(r.skipped[0].reason, 'covered');
  assert.match(r.skipped[0].by, /\*\.lab\.test/);
});
test('exact and ? patterns', () => {
  assert.ok(matchesHostLine('jump', ['jump', 'gate?.ops.test']));
  assert.ok(matchesHostLine('gate1.ops.test', ['jump', 'gate?.ops.test']));
  assert.ok(!matchesHostLine('gate12.ops.test', ['gate?.ops.test']));
});
test('negation excludes', () => {
  const e = entries.find((x) => x.patterns.includes('!legacy.prod.vm'));
  assert.ok(matchesHostLine('a.prod.vm', e.patterns));
  assert.ok(!matchesHostLine('legacy.prod.vm', e.patterns));
});
test('catch-all * does not count as coverage', () => {
  assert.ok(!matchesHostLine('anything.example', ['*']));
  assert.strictEqual(planHosts([{ alias: 'x.example' }], entries).toAdd.length, 1);
});
test('case-insensitive, duplicates in source', () => {
  const r = planHosts([{ alias: 'A.example' }, { alias: 'a.example' }], []);
  assert.strictEqual(r.toAdd.length, 1);
  assert.strictEqual(r.skipped[0].reason, 'duplicate-in-source');
});
test('Match blocks are flagged, not interpreted', () => assert.ok(hasMatch));
test('render omits default port', () => {
  const t = render([{ alias: 'h.ops.test', hostName: '10.0.0.5', user: 'u', port: 22 }, { alias: 'p.lab.test', port: 2222, proxyJump: 'pam' }]);
  assert.ok(!/Port 22\b/.test(t.split('Host p.lab.test')[0]));
  assert.match(t, /Port 2222/);
  assert.match(t, /ProxyJump pam/);
});

const X = require('../src/core/sshconfig');
test('knockPresent finds knock in Match exec and ProxyCommand', () => {
  const cfg = X.parseConfig('Match host *.lab.test exec "knock %h 1 2 3"\nHost *.fo.test\n  ProxyCommand sh -c "knock %h 1; nc %h %p"\n');
  assert.equal(X.knockPresent('a.lab.test', cfg.entries, cfg.matches), true);
  assert.equal(X.knockPresent('a.fo.test', cfg.entries, cfg.matches), true);
  assert.equal(X.knockPresent('a.ops.test', cfg.entries, cfg.matches), false);
});
test('suggestMasks groups by domain suffix', () => {
  const m = X.suggestMasks(['a.ai.ops.test', 'b.ai.ops.test', 'c.ai.ops.test', 'x.dev.vm', 'one']);
  assert.deepEqual(m.map((x) => x.mask), ['*.ai.ops.test']);
});
test('rules text round trip', () => {
  const r = X.parseRulesText('*.lab.test | User=ops | ProxyJump=pam | knock=knock {host} 1 2 3');
  assert.equal(r[0].options.ProxyJump, 'pam'); assert.equal(r[0].knock, 'knock {host} 1 2 3');
  assert.equal(X.rulesToText(r), '*.lab.test | User=ops | ProxyJump=pam | knock=knock {host} 1 2 3');
});
test('renderManaged: masks, knock only when missing, hosts covered by masks skipped', () => {
  const rules = X.parseRulesText('*.lab.test | User=ops | knock=knock {host} 1 2\n*.ai.ops.test | User=ai');
  const ex = X.parseConfig('Match host *.ai.ops.test exec "knock %h 9"\n');
  const r = X.renderManaged({ rules, hosts: [{ alias: 'a.lab.test' }, { alias: 'other.vm', hostName: '1.1.1.1' }], existing: ex.entries, matches: ex.matches });
  assert.ok(r.text.includes('Match originalhost *.lab.test exec "knock %h 1 2"'));
  assert.equal(r.text.includes('Match host *.ai.ops.test'), false);
  assert.deepEqual(r.knockAdded, ['*.lab.test']);
  assert.deepEqual(r.toAdd.map((h) => h.alias), ['other.vm']);
  assert.ok(r.text.includes('Host *.lab.test\n    User ops'));
});

test('renderManaged: host covered by a mask but with a known address gets its own block before the masks', () => {
  const rules = X.parseRulesText('*.ai.ops.test | User=ai | knock=knock {host} 1 2');
  const r = X.renderManaged({ rules, hosts: [{ alias: 'pg.ai.ops.test', hostName: '10.0.0.7', user: 'staff' }, { alias: 'same.ai.ops.test', hostName: 'same.ai.ops.test' }], existing: [], matches: [] });
  const i = r.text.indexOf('Host pg.ai.ops.test\n    HostName 10.0.0.7\n    User staff');
  assert.ok(i >= 0);
  assert.ok(i < r.text.indexOf('Match originalhost'));
  assert.equal(r.text.includes('Host same.ai.ops.test'), false);
  const own = X.parseConfig('Host pg.ai.ops.test\n  HostName 9.9.9.9\n');
  assert.equal(X.renderManaged({ rules, hosts: [{ alias: 'pg.ai.ops.test', hostName: '10.0.0.7' }], existing: own.entries, matches: [] }).text.includes('HostName 10.0.0.7'), false);
});

test('suggestHostMasks: only uncovered hosts with identical settings become a mask', () => {
  const S = require('../src/core/sshconfig');
  const same = { user: 'staff', proxyJump: 'jump.ops.test' };
  const hosts = [
    { alias: 'a-01.ai.ops.test', ...same }, { alias: 'a-02.ai.ops.test', ...same }, { alias: 'a-03.ai.ops.test', ...same },
    { alias: 'b-01.fo.ops.test', user: 'staff' }, { alias: 'b-02.fo.ops.test', user: 'root' }, { alias: 'b-03.fo.ops.test', user: 'staff' },
    { alias: 'c-01.hr.ops.test', ...same }, { alias: 'c-02.hr.ops.test', ...same }, { alias: 'c-03.hr.ops.test', ...same },
  ];
  const existing = S.parseConfig('Host *.hr.ops.test\n    User x\n', 'cfg').entries;
  const r = S.suggestHostMasks(hosts, existing, 3);
  assert.deepStrictEqual(r.map((x) => x.mask), ['*.ai.ops.test']);
  assert.deepStrictEqual(r[0].options, { User: 'staff', ProxyJump: 'jump.ops.test' });
  assert.strictEqual(r[0].count, 3);
});

const { targetOpts, sshCommand } = require('../src/core/sshconfig');
test('targetOpts: login asked in the tab reaches background ssh, config values are left to ssh', () => {
  // host covered by ~/.ssh/config (HostName only), user remembered by Ops Deck
  assert.deepStrictEqual(targetOpts('torivald', { hostName: '178.208.65.188' }, { hostName: '178.208.65.188', port: 22, user: 'root' }), ['-o', 'User=root']);
  // config already has a User: nothing overrides it
  assert.deepStrictEqual(targetOpts('a', { user: 'admin' }, { user: 'root' }), []);
  // not in config at all: everything from inventory
  assert.deepStrictEqual(targetOpts('db1', {}, { hostName: '10.0.0.5', port: 2222, user: 'ops', keyFile: 'C:\\k\\id', proxyJump: 'bastion' }),
    ['-o', 'User=ops', '-o', 'HostName=10.0.0.5', '-o', 'Port=2222', '-o', 'IdentityFile=C:\\k\\id', '-o', 'IdentitiesOnly=yes', '-o', 'ProxyJump=bastion']);
  // default SSH key applies unless host has its own key, config key, or password mode
  assert.deepStrictEqual(targetOpts('x', {}, {}, null, 'C:\\k\\def'), ['-o', 'IdentityFile=C:\\k\\def', '-o', 'IdentitiesOnly=yes']);
  assert.deepStrictEqual(targetOpts('x', {}, { keyFile: 'C:\\k\\own' }, null, 'C:\\k\\def'), ['-o', 'IdentityFile=C:\\k\\own', '-o', 'IdentitiesOnly=yes']);
  assert.deepStrictEqual(targetOpts('x', { keyFile: '~/.ssh/cfg' }, {}, null, 'C:\\k\\def'), []);
  assert.deepStrictEqual(targetOpts('x', {}, { authMode: 'password' }, null, 'C:\\k\\def'), []);
  // fallback user for hosts that are not in the list; values with spaces are never passed
  assert.deepStrictEqual(targetOpts('x', null, null, 'deploy'), ['-o', 'User=deploy']);
  assert.deepStrictEqual(targetOpts('x', {}, { user: 'a b', keyFile: 'k.ppk' }), []);
  assert.strictEqual(sshCommand(['-o', 'User=root']), 'ssh -o User=root');
});
