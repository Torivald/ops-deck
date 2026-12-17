'use strict';
const test = require('node:test'); const assert = require('node:assert');
const L = require('../src/core/sessionlog.js');
test('sessionlog: colours and control codes are removed', () => {
  assert.strictEqual(L.clean('\x1b[31mred\x1b[0m\x1b]0;title\x07 ok\r\n'), 'red ok\r\n');
});
test('sessionlog: secrets are masked', () => {
  const s = L.prepare('token=glpat-abcdefghijklmnopqrst\nAuthorization: Bearer abcdef1234567890abcdef\npassword: "hunter2 x"\npostgres://u:pw123@db/x\nsk-ant-api03-AAAAAAAAAAAAAAAAAA');
  assert.ok(!/glpat|abcdef1234|hunter2|pw123|sk-ant/.test(s), s);
  assert.ok(/\[скрыто\]|\[токен скрыт\]/.test(s));
  assert.ok(L.prepare('-----BEGIN OPENSSH PRIVATE KEY-----\nAAAA\n-----END OPENSSH PRIVATE KEY-----').includes('приватный ключ скрыт'));
});
test('sessionlog: ordinary output stays', () => {
  assert.strictEqual(L.prepare('df -h\n/dev/sda1 50G 20G 30G 40% /\n'), 'df -h\n/dev/sda1 50G 20G 30G 40% /\n');
  assert.strictEqual(L.prepare('token=abc', { maskSecrets: false }), 'token=abc');
});
test('sessionlog: expiry', () => {
  const now = 1e12;
  assert.deepStrictEqual(L.expired([{ name: 'a.log', mtimeMs: now - 31 * 864e5 }, { name: 'b.log', mtimeMs: now - 5 * 864e5 }, { name: 'c.txt', mtimeMs: 0 }], 30, now), ['a.log']);
  assert.deepStrictEqual(L.expired([{ name: 'a.log', mtimeMs: 0 }], 0, now), []);
});

/* ---------- Layout and rotation (1.2.3) ---------- */
const LG = require('../src/core/sessionlog');

test('file name is project-host-YYMMDD-hhmm.log with the local time of the last write', () => {
  const t = new Date(2026, 11, 7, 9, 5).getTime();
  assert.strictEqual(LG.fileName('uni', 'web-01', t), 'uni-web-01-261207-0905.log');
  assert.strictEqual(LG.fileName('uni', 'web-01', t, 2), 'uni-web-01-261207-0905-2.log');
  assert.strictEqual(LG.fileName('', 'h', t), LG.NO_PROJECT + '-h-261207-0905.log');
});

test('name parts are safe on every OS', () => {
  assert.strictEqual(LG.safePart('a' + String.fromCharCode(92) + 'b/c:d e*?'), 'a_b_c_d_e_');
  assert.strictEqual(LG.safePart('con'), '_con');
  assert.strictEqual(LG.safePart('..x..'), 'x');
  assert.strictEqual(LG.safePart(''), '_');
  assert.strictEqual(LG.safePart('Проект'), 'Проект');
});

test('parseName gives the host and time back, also for old-style names', () => {
  const p = LG.parseName('uni-web-01-261207-0905-2.log', 'uni');
  assert.strictEqual(p.host, 'web-01'); assert.strictEqual(p.stamp, '261207-0905');
  assert.strictEqual(p.time, new Date(2026, 11, 7, 9, 5).getTime());
  const o = LG.parseName('web-01-2026-12-07.log');
  assert.strictEqual(o.host, 'web-01'); assert.strictEqual(o.stamp, '');
});

test('project is the top-level folder that holds the host', () => {
  const s = { root: ['a', 'b'], folders: { a: { name: 'uni', items: [{ t: 'f', id: 'c' }] }, c: { name: 'web', items: [{ t: 'h', alias: 'w1' }] }, b: { name: 'nkc', items: [{ t: 'h', alias: 'n1' }, { t: 'h', alias: 'w1' }] } } };
  assert.strictEqual(LG.projectOf(s, 'w1'), 'uni');
  assert.strictEqual(LG.projectOf(s, 'n1'), 'nkc');
  assert.strictEqual(LG.projectOf(s, 'x'), LG.NO_PROJECT);
});

test('rotation: half a year by default, then oldest first down to the size limit, open logs kept', () => {
  const now = Date.UTC(2026, 11, 7); const day = 864e5;
  const f = (path, ageDays, size) => ({ path, size, mtimeMs: now - ageDays * day });
  const files = [f('a.log', 200, 10), f('b.log', 100, 50), f('c.log', 10, 50), f('d.log', 1, 50), f('open.log', 300, 50), f('x.txt', 999, 1)];
  assert.deepStrictEqual(LG.prunePlan(files, { now, keep: ['open.log'] }), ['a.log']);
  assert.deepStrictEqual(LG.prunePlan(files, { now, days: 0 }), []);
  assert.deepStrictEqual(LG.prunePlan(files, { now, keep: ['open.log'], maxBytes: 120 }).sort(), ['a.log', 'b.log', 'c.log']);
  assert.strictEqual(LG.DEFAULT_DAYS, 183);
});

test('parseOsc52 decodes UTF-8 clipboard writes and rejects read queries or invalid payloads', () => {
  const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
  assert.strictEqual(LG.parseOsc52('c;' + b64('hello world')), 'hello world');
  assert.strictEqual(LG.parseOsc52('c;' + b64('Привет, мир\nстрока 2')), 'Привет, мир\nстрока 2');
  assert.strictEqual(LG.parseOsc52(';' + b64('default target')), 'default target');
  assert.strictEqual(LG.parseOsc52('p;' + b64('primary')), 'primary');
  // Security: '?' clipboard read query must be ignored
  assert.strictEqual(LG.parseOsc52('c;?'), null);
  assert.strictEqual(LG.parseOsc52('c;'), null);
  assert.strictEqual(LG.parseOsc52('bad-no-semicolon'), null);
  assert.strictEqual(LG.parseOsc52('z;' + b64('unknown target')), null);
  assert.strictEqual(LG.parseOsc52('c;***not-base64***'), null);
});
