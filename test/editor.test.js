'use strict';
const test = require('node:test');
const assert = require('node:assert');
const E = require('../src/core/editor.js');
test('yaml diagnostics use the loader error mark', () => {
  assert.strictEqual(E.yamlDiagnostics('a: 1', () => ({})).length, 0);
  const d = E.yamlDiagnostics('x', () => { const e = new Error('bad'); e.reason = 'bad indentation'; e.mark = { line: 4, column: 2 }; throw e; });
  assert.deepStrictEqual([d[0].line, d[0].col, d[0].level], [5, 3, 'error']);
});
test('tool output parsers', () => {
  assert.strictEqual(E.parseYamllint('p.yml:3:5: [error] syntax error: x (syntax)\np.yml:1:1: [warning] missing document start (document-start)')[1].level, 'warn');
  const l = E.parseAnsibleLint('roles/a/tasks/main.yml:12: [name[casing]] All names should start with an uppercase letter.');
  assert.strictEqual(l[0].line, 12); assert.ok(l[0].msg.startsWith('[name[casing]]'));
});
test('diff hunks and grep', () => {
  const r = E.parseDiffHunks('@@ -1,0 +2,2 @@\n+a\n+b\n@@ -5 +7 @@\n-x\n+y\n@@ -9,2 +10,0 @@\n');
  assert.deepStrictEqual(r.added, [2, 3]); assert.deepStrictEqual(r.modified, [7]); assert.deepStrictEqual(r.deleted, [10]);
  assert.deepStrictEqual(E.parseGrep('a/b.yml:4:  foo: bar\nbad line')[0], { file: 'a/b.yml', line: 4, text: 'foo: bar' });
});
test('language detection looks through .j2', () => {
  assert.strictEqual(E.languageFor('roles/x/templates/nginx.conf.j2'), 'ini'); assert.strictEqual(E.languageFor('Dockerfile'), 'dockerfile');
  assert.strictEqual(E.languageFor('playbook.yml'), 'yaml'); assert.strictEqual(E.languageFor('inventories/dev/hosts'), 'ini'); assert.strictEqual(E.languageFor('a.bin'), 'plaintext');
});
test('outline of a playbook', () => {
  const o = E.outline('- name: Web\n  hosts: web\n  roles:\n    - role: nginx\n  tasks:\n    - name: Install\n      ansible.builtin.apt:\n        name: x\n    - name: Start\n      ansible.builtin.service: {}\n');
  assert.deepStrictEqual(o.map((x) => [x.kind, x.label]), [['play', 'Web'], ['role', 'role: nginx'], ['task', 'Install'], ['task', 'Start']]);
  assert.strictEqual(o[2].depth, 1);
});
test('secret detection hides values and ignores templates', () => {
  const t = 'a: 1\npassword: "Sup3rS3cretValue"\ntoken: "{{ vault_token }}"\nkey: -----BEGIN RSA PRIVATE KEY-----\nurl: https://user:hunter2pass@host/x\n# password: commentedout1\napi_key: !vault |\ndb_password: changeme\ntoken: glpat-abcdefghij1234567890';
  const r = E.findSecrets(t); assert.deepStrictEqual(r.map((x) => x.line), [2, 4, 5, 9]); assert.ok(!r.some((x) => /Sup3r|hunter2/.test(x.msg)));
  assert.ok(E.isSecretFile('group_vars/all/vault.yml')); assert.ok(E.isSecretFile('a/.env')); assert.ok(E.isSecretFile('x/id_rsa')); assert.ok(E.isSecretFile('x/y.yml', '$ANSIBLE_VAULT;1.1;AES256\n')); assert.ok(!E.isSecretFile('roles/a/tasks/main.yml', 'a: 1'));
});
test('hunks: find and revert a changed block', () => {
  const d = '@@ -2,2 +2,1 @@\n-b\n-c\n+B\n@@ -5,0 +5,1 @@\n+new';
  const hs = E.parseHunksFull(d); assert.strictEqual(hs.length, 2); assert.deepStrictEqual(hs[0].oldLines, ['b', 'c']);
  assert.strictEqual(E.hunkAt(hs, 2), hs[0]); assert.strictEqual(E.hunkAt(hs, 3), null);
  assert.strictEqual(E.revertHunk('a\nB\nd\ne\nnew', hs[0]), 'a\nb\nc\nd\ne\nnew'); assert.strictEqual(E.revertHunk('a\nb\nc\nd\nnew\nf', hs[1]), 'a\nb\nc\nd\nf');
  assert.deepStrictEqual(E.parseLog('abc1234\tИван\t1700000000\tfix: x\ty')[0], { hash: 'abc1234', author: 'Иван', time: 1700000000000, subject: 'fix: x\ty' });
});
test('built-in schemas: gitlab-ci and compose', () => {
  assert.strictEqual(E.schemaKind('.gitlab-ci.yml'), 'gitlab'); assert.strictEqual(E.schemaKind('deploy/docker-compose.prod.yml'), 'compose'); assert.strictEqual(E.schemaKind('a.yml'), null);
  const g = E.schemaDiagnostics('.gitlab-ci.yml', 'stages:\n  - build\nbuild:\n  stage: test\n  scripts:\n    - x\n');
  assert.deepStrictEqual(g.map((x) => x.line), [4, 5]); assert.ok(/stages/.test(g[0].msg)); assert.ok(/scripts/.test(g[1].msg));
  const c = E.schemaDiagnostics('docker-compose.yml', 'services:\n  web:\n    image: x\n    ports: []\n    portz: []\nvolums: {}\n');
  assert.deepStrictEqual(c.map((x) => x.line), [5, 6]);
  assert.deepStrictEqual(E.schemaDiagnostics('x.yml', 'a: b'), []);
});
test('ansible strict check', () => {
  const r = E.ansibleStrict('- hosts: all\n  tasks:\n    - name: a\n      apt:\n        name: x\n    - name: b\n      ansible.builtin.debug: {}\n      ansible.builtin.copy: {}\n- host: x\n');
  assert.ok(r.some((x) => x.line === 4 && /ansible\.builtin\.apt/.test(x.msg))); assert.ok(r.some((x) => /два действия/.test(x.msg)));
});
test('editorconfig parsing and application', () => {
  const ec = '[*]\nindent_style = space\nindent_size = 2\nend_of_line = lf\ntrim_trailing_whitespace = true\ninsert_final_newline = true\n[*.md]\ntrim_trailing_whitespace = false\n[*.{yml,yaml}]\nindent_size = 4\n';
  const y = E.parseEditorConfig(ec, 'a/b.yml'); assert.deepStrictEqual([y.indentSize, y.eol, y.trim, y.finalNewline], [4, '\n', true, true]);
  assert.strictEqual(E.parseEditorConfig(ec, 'x.md').trim, false);
  assert.strictEqual(E.applyEditorConfig('a  \r\nb', y), 'a\nb\n');
});
test('path suggestions and Claude request', () => {
  const f = ['roles/web/tasks/main.yml', 'roles/web/templates/nginx.conf.j2', 'roles/db/files/x.sql', 'site.yml'];
  const s = E.pathSuggestions(f, 'roles/web/tasks/main.yml', 'nginx'); assert.ok(s.includes('nginx.conf.j2')); assert.ok(s.includes('roles/web/templates/nginx.conf.j2'));
  const q = E.claudeAsk({ file: 'a.yml', root: '/r', range: '3-5', question: 'почему?', code: 'x: 1', problems: [{ line: 3, msg: 'bad', source: 'js-yaml' }] });
  assert.ok(/ничего не меняй/.test(q)); assert.ok(q.includes('строка 3: bad [js-yaml]')); assert.ok(q.includes('x: 1'));
});
test('secret check can be silenced on a line', () => { assert.strictEqual(E.findSecrets('password: "Sup3rS3cretValue" # noqa: secret').length, 0); });
test('repository scan report has no secret values', () => {
  const f = [{ rel: 'a.yml', issues: E.scanFile('a.yml', 'password: "Sup3rS3cretValue"\n', null) }, { rel: 'b.yml', issues: E.scanFile('b.yml', 'a: 1\n', null) }];
  const r = E.scanReport(f); assert.ok(/Файлов проверено: 2, с замечаниями: 1/.test(r)); assert.ok(!r.includes('Sup3r')); assert.ok(E.SCANNABLE.test('x/hosts')); assert.ok(!E.SCANNABLE.test('a.png'));
});
test('remote and branch parsing for integrations', () => {
  assert.deepStrictEqual(E.parseRemote('git@git.example.com:grp/sub/proj.git'), { host: 'git.example.com', project: 'grp/sub/proj' });
  assert.deepStrictEqual(E.parseRemote('https://gl.x.io/a/b'), { host: 'gl.x.io', project: 'a/b' }); assert.strictEqual(E.parseRemote('nonsense'), null);
  assert.strictEqual(E.keyFromText('feature/PROJ-123-fix'), 'PROJ-123'); assert.strictEqual(E.keyFromText('feature/ABC-1 PROJ-5', ['PROJ']), 'PROJ-5'); assert.strictEqual(E.keyFromText('main'), '');
  const l = [{ url: 'https://a.io', id: 1 }, { url: 'https://gl.x.io', id: 2 }, { url: 'https://c.io', id: 3, revoked: true }]; assert.strictEqual(E.integrationFor(l, 'gl.x.io').id, 2); assert.strictEqual(E.integrationFor(l, 'zzz'), null); assert.strictEqual(E.integrationFor([l[0]], 'zzz').id, 1);
});

test('repoTabs: one tab per repository, same folder names are told apart', () => {
  const { repoTabs } = require('../src/core/editor');
  const t = repoTabs([{ root: 'C:\\a\\ops-deck', dirty: false }, { root: 'C:\\a\\Devops\\cmss', dirty: false }, { root: 'C:\\a\\Devops\\ops-deck', dirty: true }, { root: 'C:\\a\\Devops\\cmss', dirty: false }]);
  assert.deepEqual(t.map((x) => [x.label, x.count, x.dirty]), [['a/ops-deck', 1, false], ['cmss', 2, false], ['Devops/ops-deck', 1, true]]);
});
