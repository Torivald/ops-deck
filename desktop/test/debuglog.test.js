'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const D = require('../debuglog.js');

test('secrets are masked in text and argument lists', () => {
  assert.strictEqual(D.maskText('curl -H "Authorization: Bearer abc.def"'), 'curl -H "Authorization: Bearer ***"');
  assert.strictEqual(D.maskText('PRIVATE-TOKEN: glpat-123'), 'PRIVATE-TOKEN: ***');
  assert.strictEqual(D.maskText('ansible_become_password: "s3cr3t"'), 'ansible_become_password: "***"');
  assert.strictEqual(D.maskText('git clone https://user:pass@gitlab.local/x.git'), 'git clone https://user:***@gitlab.local/x.git');
  assert.match(D.maskText('-----BEGIN OPENSSH PRIVATE KEY-----\nAAAA\n-----END OPENSSH PRIVATE KEY-----'), /BEGIN OPENSSH PRIVATE KEY----- \*\*\* -----END/);
  assert.deepStrictEqual(D.maskArgs(['login', '--password', 'x1', '--token=abc', 'host']), ['login', '--password', '***', '--token=***', 'host']);
  assert.strictEqual(D.maskText('ssh -o User=root torivald docker ps'), 'ssh -o User=root torivald docker ps');
});
test('secret commands and files are recognised', () => {
  assert.ok(D.secretCommand('powershell', ['-NoProfile', '-Command', '$s=Get-Content x | ConvertTo-SecureString; [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)']));
  assert.ok(!D.secretCommand('ssh', ['-o', 'BatchMode=yes', 'h', 'ls']));
  assert.ok(D.secretPath('C:\\Users\\a\\.ops-deck\\secrets\\.in-host-1'));
  assert.ok(D.secretPath('/repo/.opsdeck-vault-ab12'));
  assert.ok(!D.secretPath('/repo/playbook.yml'));
});
test('logger writes one masked file per start and keeps 20', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opsdeck-dbg-'));
  for (let i = 0; i < 22; i++) fs.writeFileSync(path.join(dir, 'opsdeck-debug-2020-01-01-00-00-' + String(i).padStart(2, '0') + '.log'), 'x');
  const L = D.createLogger({ dir, now: () => new Date(2026, 11, 6, 10, 0, 0, 5) });
  L.write('run #1', 'curl -H "Authorization: Bearer t0k"', 'stdout:\n\x1b[32mok\x1b[0m');
  L.close();
  const text = fs.readFileSync(L.file, 'utf8');
  assert.match(text, /^2026-12-06 10:00:00\.005  run #1/);
  assert.ok(!text.includes('t0k')); assert.ok(text.includes('| ok'));
  assert.strictEqual(fs.readdirSync(dir).length, 20);
  fs.rmSync(dir, { recursive: true, force: true });
});
