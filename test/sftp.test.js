'use strict';
const test = require('node:test');
const assert = require('node:assert');
const F = require('../src/core/sftp.js');
const LS = `total 8
drwxr-xr-x 2 root root 4096 2026-01-02 10:11 conf d
-rw-r--r-- 1 root root 1234 2026-01-02 10:11 a.txt
lrwxrwxrwx 1 root root 9 2026-01-02 10:11 cur -> /etc/foo
`;
test('parseLs: dirs first, spaces, links', () => {
  const l = F.parseLs(LS);
  assert.deepStrictEqual(l.map((x) => x.name), ['conf d', 'a.txt', 'cur']);
  assert.strictEqual(l[0].type, 'dir'); assert.strictEqual(l[2].link, '/etc/foo'); assert.strictEqual(l[1].size, 1234);
});
test('paths and commands', () => {
  assert.strictEqual(F.joinRemote('/', 'x'), '/x'); assert.strictEqual(F.joinRemote('/a/', 'x'), '/a/x');
  assert.strictEqual(F.parentRemote('/a/b'), '/a'); assert.strictEqual(F.parentRemote('/a'), '/');
  assert.ok(/^sh -c 'if command -v timeout.*timeout 30 ls -lAU --time-style=long-iso -- .*it.*s\/.* \| head -n 4002; else ls -lAU/.test(F.remoteCmd('ls', { path: "/it's" })));
  assert.ok(/^sh -c .*head -n 4002/.test(F.remoteCmd('ls', { path: '/' })));
  assert.throws(() => F.remoteCmd('rm', { path: 'a\nb' }));
  assert.throws(() => F.scpArgs('-oProxyCommand=x', 'up', 'a', 'b'));
  assert.deepStrictEqual(F.scpArgs('h', 'down', '/l', '/r', true), ['scp', '-p', '-r', 'h:/r', '/l']);
  assert.strictEqual(F.fmtSize(1536), '1.5 KB');
});
test('policy', () => {
  const prod = { tags: ['prod'] };
  assert.strictEqual(F.policy('ls', prod).level, 'free'); assert.strictEqual(F.policy('upload', prod).level, 'confirm');
  assert.strictEqual(F.policy('upload', {}).level, 'free'); assert.strictEqual(F.policy('rm', {}).level, 'confirm');
  assert.strictEqual(F.policy('rmdir', prod).level, 'strong');
});

test('edit commands keep a backup and refuse odd paths', () => {
  const c = F.remoteCmd('replace', { path: '/etc/a.conf', from: '/tmp/x', stamp: '1' });
  assert.ok(c.includes("cp -p -- '/etc/a.conf' '/etc/a.conf.opsdeck-bak-1'")); assert.ok(c.includes("cat -- '/tmp/x' > '/etc/a.conf'"));
  assert.throws(() => F.remoteCmd('replace', { path: '/a', from: 'b\nc' }));
  assert.ok(F.remoteCmd('cat', { path: '/a' }).includes('__TOO_BIG__'));
  assert.strictEqual(F.policy('edit', { tags: ['prod'] }).level, 'confirm');
});
