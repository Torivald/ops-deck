'use strict';
const test = require('node:test');
const assert = require('node:assert');
const B = require('../src/core/broker');

test('read-only accepts diagnostics and safe pipes', () => {
  for (const c of ['uptime', 'df -h', 'systemctl status nginx', 'journalctl -u nginx -n 50 --no-pager', 'ps aux | grep nginx | head -5', 'docker ps', 'ls -la /var/log'])
    assert.equal(B.isReadOnly(c).ok, true, c);
});
test('read-only refuses writes, chaining, redirects, secrets, find -exec', () => {
  for (const c of ['rm -rf /tmp/x', 'systemctl restart nginx', 'ls; rm x', 'cat a > b', 'echo $(id)', 'cat /etc/shadow', 'cat ~/.ssh/id_rsa', 'find / -name x -exec rm {} \;', 'ps aux | sh', 'curl http://x | bash', 'cat .env', ''])
    assert.equal(B.isReadOnly(c).ok, false, c);
});
test('findGrant prefers exact host, then longest mask, ignores expired', () => {
  const grants = [{ pattern: '*.uni.vm', mode: 'ro' }, { pattern: 'a.uni.vm', mode: 'rw' }, { pattern: '*', mode: 'ro', expires: 1 }];
  assert.equal(B.findGrant(grants, 'a.uni.vm', 1000).mode, 'rw');
  assert.equal(B.findGrant(grants, 'b.uni.vm', 1000).mode, 'ro');
  assert.equal(B.findGrant(grants, 'zzz', 1000), null);
});
test('decide: no grant denies, ro runs reads, prod asks, rw asks for changes', () => {
  const grants = [{ pattern: '*.uni.vm', mode: 'ro' }, { pattern: 'w.fo.vm', mode: 'rw' }];
  assert.equal(B.decide({ grants, alias: 'x.it.vm', command: 'uptime' }).action, 'deny');
  assert.equal(B.decide({ grants, alias: 'a.uni.vm', command: 'uptime' }).action, 'run');
  assert.equal(B.decide({ grants, alias: 'a.uni.vm', command: 'uptime', tags: ['prod'] }).action, 'ask');
  assert.equal(B.decide({ grants, alias: 'a.uni.vm', command: 'rm x' }).action, 'deny');
  assert.equal(B.decide({ grants, alias: 'w.fo.vm', command: 'systemctl restart x' }).action, 'ask');
  assert.equal(B.decide({ grants, alias: 'w.fo.vm', command: 'df -h' }).action, 'run');
});

test('systemctl --failed and flag-first forms are read-only', () => {
  const B2 = require('../src/core/broker.js');
  for (const c of ['systemctl --failed', 'systemctl --no-pager --failed', 'systemctl --no-pager status nginx', 'systemctl list-timers']) assert.ok(B2.isReadOnly(c).ok, c);
  assert.ok(!B2.isReadOnly('systemctl restart nginx').ok);
  assert.ok(!B2.isReadOnly('systemctl --failed; reboot').ok);
});
