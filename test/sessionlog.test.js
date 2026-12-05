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
