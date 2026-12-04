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
