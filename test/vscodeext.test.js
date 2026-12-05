'use strict';
const test = require('node:test'); const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
const L = require('../vscode/lib.js');
test('vscode companion: remotes and keys', () => {
  assert.deepStrictEqual(L.parseRemote('git@git.example.com:group/sub/project.git'), { host: 'git.example.com', project: 'group/sub/project' });
  assert.deepStrictEqual(L.parseRemote('https://user@Git.Example.com/group/project'), { host: 'git.example.com', project: 'group/project' });
  assert.deepStrictEqual(L.parseRemote('ssh://git@host.ru:2222/g/p.git'), { host: 'host.ru', project: 'g/p' });
  assert.strictEqual(L.parseRemote('C:\\repo'), null);
  assert.strictEqual(L.keyFromText('feature/SCUNI-1234-fix-x'), 'SCUNI-1234');
  assert.strictEqual(L.keyFromText('UTF-8 CVE-2024-1 SCUNI-5', ['SCUNI']), 'SCUNI-5');
  assert.strictEqual(L.keyFromText('main'), '');
});
test('vscode companion: integration choice by host', () => {
  const list = [{ id: 'a', kind: 'gitlab', url: 'https://git.a.ru' }, { id: 'b', kind: 'gitlab', url: 'https://git.b.ru' }, { id: 'c', kind: 'jira', url: 'https://j.ru', revoked: true }];
  assert.strictEqual(L.integrationFor(list, 'gitlab', 'git.b.ru').id, 'b');
  assert.strictEqual(L.integrationFor(list, 'gitlab', 'other'), null);
  assert.strictEqual(L.integrationFor(list, 'jira', ''), null);
  assert.strictEqual(L.integrationFor([list[0]], 'gitlab', 'whatever').id, 'a');
});
test('vscode companion: broker round trip uses the same file protocol', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brk-')); fs.mkdirSync(path.join(dir, 'responses'), { recursive: true });
  const p = L.call(dir, { provider: 'gitlab', action: 'gl_mrs', integration: 'a', args: { project: 'g/p' } }, { waitMs: 5000 });
  let f; for (let i = 0; i < 50 && !f; i++) { await new Promise((r) => setTimeout(r, 50)); f = fs.readdirSync(path.join(dir, 'requests')).find((x) => x.endsWith('.json')); }
  const req = JSON.parse(fs.readFileSync(path.join(dir, 'requests', f), 'utf8'));
  assert.strictEqual(req.kind, 'integration'); assert.strictEqual(req.action, 'gl_mrs'); assert.deepStrictEqual(req.args, { project: 'g/p' });
  fs.writeFileSync(path.join(dir, 'responses', req.id + '.json'), JSON.stringify({ status: 'ok', stdout: '[]' }));
  assert.deepStrictEqual(await p, { status: 'ok', stdout: '[]' });
  assert.strictEqual((await L.call(dir, { provider: 'jira', action: 'x', integration: 'a' }, { waitMs: 400 })).status, 'timeout');
});
