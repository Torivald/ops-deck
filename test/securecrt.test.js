'use strict';
const test = require('node:test');
const assert = require('node:assert');
const C = require('../src/core/securecrt');

const ini = 'S:"Protocol Name"=SSH2\r\nS:"Hostname"=pam.example.ru\r\nD:"[SSH2] Port"=000008ae\r\n';
test('parseSession reads host, hex port, sanitizes alias', () => {
  const s = C.parseSession(ini, 'AIS-APP PAM.ini');
  assert.equal(s.alias, 'AIS-APP-PAM'); assert.equal(s.hostName, 'pam.example.ru'); assert.equal(s.port, 2222);
});
test('non-ssh and empty host are ignored; service files skipped', () => {
  assert.equal(C.parseSession('S:"Protocol Name"=Telnet\nS:"Hostname"=x', 'a.ini'), null);
  assert.equal(C.parseSession('S:"Protocol Name"=SSH2', 'a.ini'), null);
  assert.equal(C.isSessionFile('__FolderData__.ini'), false); assert.equal(C.isSessionFile('Default.ini'), false); assert.equal(C.isSessionFile('x.ini'), true);
});
test('matchExisting by alias or address', () => {
  const ex = { 'a.lab.test': { hostName: '10.0.0.1' } };
  const r = C.matchExisting([{ alias: 'A.LAB.TEST', hostName: 'q' }, { alias: 'srv', hostName: '10.0.0.1' }, { alias: 'new', hostName: '9.9.9.9' }], ex);
  assert.equal(r.matched.length, 2); assert.equal(r.fresh[0].alias, 'new');
});

test('session key file is read when set', () => {
  const C = require('../src/core/securecrt');
  const s = C.parseSession('S:"Hostname"=h.vm\nS:"Protocol Name"=SSH2\nS:"Identity Filename V2"=C:\\keys\\id_rsa\nD:"[SSH2] Port"=00000016\n', 'h.ini');
  assert.strictEqual(s.keyFile, 'C:\\keys\\id_rsa');
  assert.strictEqual(C.parseSession('S:"Hostname"=h.vm\nS:"Identity Filename V2"=\n', 'h.ini').keyFile, undefined);
});
