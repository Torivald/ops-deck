'use strict';
const test = require('node:test'); const assert = require('node:assert');
const C = require('../src/core/components.js');
test('components: versions parse and compare', () => {
  assert.strictEqual(C.parseVersion('curl 8.4.0 (x86_64-pc-linux-gnu) libcurl/8.4.0'), '8.4.0');
  assert.strictEqual(C.parseVersion('Python 3.11'), '3.11.0');
  assert.strictEqual(C.parseVersion('nothing'), '');
  assert.strictEqual(C.cmpVersion('7.88.1', '7.88'), 1); assert.strictEqual(C.cmpVersion('7.87.9', '7.88'), -1); assert.strictEqual(C.cmpVersion('3.8', '3.8.0'), 0);
});
test('components: status missing / old / ok', () => {
  assert.strictEqual(C.status('curl', { ran: false }).state, 'missing');
  assert.deepStrictEqual(C.status('curl', { ran: true, out: 'curl 7.81.0 (x86_64)' }), { state: 'old', version: '7.81.0', min: '7.88' });
  assert.strictEqual(C.status('curl', { ran: true, out: 'curl 8.5.0' }).state, 'ok');
  assert.strictEqual(C.status('git', { ran: true, err: "'git' is not recognized: command not found" }).state, 'missing');
  assert.strictEqual(C.status('scp', { ran: true, err: 'usage: scp' }).state, 'ok');
  assert.strictEqual(C.status('node', { ran: true, out: 'v16.20.0' }).state, 'old');
});
test('components: install plan per system', () => {
  assert.strictEqual(C.installPlan('git', 'win32', ['winget']).command, 'winget install --id Git.Git -e --accept-source-agreements --accept-package-agreements');
  assert.ok(C.installPlan('git', 'win32', []).manual);
  assert.strictEqual(C.installPlan('curl', 'linux', ['apt']).command, 'sudo apt-get install -y curl');
  assert.strictEqual(C.installPlan('curl', 'linux', ['dnf']).command, 'sudo dnf install -y curl');
  assert.strictEqual(C.installPlan('git', 'darwin', ['brew']).command, 'brew install git');
  assert.ok(C.installPlan('ansible', 'win32', ['winget']).manual.includes('WSL'));
  assert.ok(C.installPlan('code', 'linux', ['apt']).manual.includes('code.visualstudio.com'));
  assert.ok(C.installPlan('ssh', 'win32', []).admin);
  assert.ok(C.installPlan('docker', 'linux', []).manual);
  assert.ok(C.installPlan('nope', 'linux', ['apt']).error);
});
