'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { matchesHostLine, parseConfig, planHosts, render } = require('../src/core/sshconfig');

const cfg = `
Host *.uni.vm
    User admin
Host jump gate?.it.vm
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
  const r = planHosts([{ alias: 'test.uni.vm' }, { alias: 'other.it.vm' }], entries);
  assert.deepStrictEqual(r.toAdd.map((h) => h.alias), ['other.it.vm']);
  assert.strictEqual(r.skipped[0].reason, 'covered');
  assert.match(r.skipped[0].by, /\*\.uni\.vm/);
});
test('exact and ? patterns', () => {
  assert.ok(matchesHostLine('jump', ['jump', 'gate?.it.vm']));
  assert.ok(matchesHostLine('gate1.it.vm', ['jump', 'gate?.it.vm']));
  assert.ok(!matchesHostLine('gate12.it.vm', ['gate?.it.vm']));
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
  const t = render([{ alias: 'h.it.vm', hostName: '10.0.0.5', user: 'u', port: 22 }, { alias: 'p.uni.vm', port: 2222, proxyJump: 'pam' }]);
  assert.ok(!/Port 22\b/.test(t.split('Host p.uni.vm')[0]));
  assert.match(t, /Port 2222/);
  assert.match(t, /ProxyJump pam/);
});

const X = require('../src/core/sshconfig');
test('knockPresent finds knock in Match exec and ProxyCommand', () => {
  const cfg = X.parseConfig('Match host *.uni.vm exec "knock %h 1 2 3"\nHost *.fo.vm\n  ProxyCommand sh -c "knock %h 1; nc %h %p"\n');
  assert.equal(X.knockPresent('a.uni.vm', cfg.entries, cfg.matches), true);
  assert.equal(X.knockPresent('a.fo.vm', cfg.entries, cfg.matches), true);
  assert.equal(X.knockPresent('a.it.vm', cfg.entries, cfg.matches), false);
});
test('suggestMasks groups by domain suffix', () => {
  const m = X.suggestMasks(['a.ai.it.vm', 'b.ai.it.vm', 'c.ai.it.vm', 'x.dev.vm', 'one']);
  assert.deepEqual(m.map((x) => x.mask), ['*.ai.it.vm']);
});
test('rules text round trip', () => {
  const r = X.parseRulesText('*.uni.vm | User=ops | ProxyJump=pam | knock=knock {host} 1 2 3');
  assert.equal(r[0].options.ProxyJump, 'pam'); assert.equal(r[0].knock, 'knock {host} 1 2 3');
  assert.equal(X.rulesToText(r), '*.uni.vm | User=ops | ProxyJump=pam | knock=knock {host} 1 2 3');
});
test('renderManaged: masks, knock only when missing, hosts covered by masks skipped', () => {
  const rules = X.parseRulesText('*.uni.vm | User=ops | knock=knock {host} 1 2\n*.ai.it.vm | User=ai');
  const ex = X.parseConfig('Match host *.ai.it.vm exec "knock %h 9"\n');
  const r = X.renderManaged({ rules, hosts: [{ alias: 'a.uni.vm' }, { alias: 'other.vm', hostName: '1.1.1.1' }], existing: ex.entries, matches: ex.matches });
  assert.ok(r.text.includes('Match originalhost *.uni.vm exec "knock %h 1 2"'));
  assert.equal(r.text.includes('Match host *.ai.it.vm'), false);
  assert.deepEqual(r.knockAdded, ['*.uni.vm']);
  assert.deepEqual(r.toAdd.map((h) => h.alias), ['other.vm']);
  assert.ok(r.text.includes('Host *.uni.vm\n    User ops'));
});

test('renderManaged: host covered by a mask but with a known address gets its own block before the masks', () => {
  const rules = X.parseRulesText('*.ai.it.vm | User=ai | knock=knock {host} 1 2');
  const r = X.renderManaged({ rules, hosts: [{ alias: 'pg.ai.it.vm', hostName: '10.0.0.7', user: 'staff' }, { alias: 'same.ai.it.vm', hostName: 'same.ai.it.vm' }], existing: [], matches: [] });
  const i = r.text.indexOf('Host pg.ai.it.vm\n    HostName 10.0.0.7\n    User staff');
  assert.ok(i >= 0);
  assert.ok(i < r.text.indexOf('Match originalhost'));
  assert.equal(r.text.includes('Host same.ai.it.vm'), false);
  const own = X.parseConfig('Host pg.ai.it.vm\n  HostName 9.9.9.9\n');
  assert.equal(X.renderManaged({ rules, hosts: [{ alias: 'pg.ai.it.vm', hostName: '10.0.0.7' }], existing: own.entries, matches: [] }).text.includes('HostName 10.0.0.7'), false);
});

test('suggestHostMasks: only uncovered hosts with identical settings become a mask', () => {
  const S = require('../src/core/sshconfig');
  const same = { user: 'staff', proxyJump: 'jump.it.vm' };
  const hosts = [
    { alias: 'a-01.ai.it.vm', ...same }, { alias: 'a-02.ai.it.vm', ...same }, { alias: 'a-03.ai.it.vm', ...same },
    { alias: 'b-01.fo.it.vm', user: 'staff' }, { alias: 'b-02.fo.it.vm', user: 'root' }, { alias: 'b-03.fo.it.vm', user: 'staff' },
    { alias: 'c-01.hr.it.vm', ...same }, { alias: 'c-02.hr.it.vm', ...same }, { alias: 'c-03.hr.it.vm', ...same },
  ];
  const existing = S.parseConfig('Host *.hr.it.vm\n    User x\n', 'cfg').entries;
  const r = S.suggestHostMasks(hosts, existing, 3);
  assert.deepStrictEqual(r.map((x) => x.mask), ['*.ai.it.vm']);
  assert.deepStrictEqual(r[0].options, { User: 'staff', ProxyJump: 'jump.it.vm' });
  assert.strictEqual(r[0].count, 3);
});
