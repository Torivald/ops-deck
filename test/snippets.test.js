'use strict';
const test = require('node:test'); const assert = require('node:assert');
const S = require('../src/core/snippets.js');

test('snippets: variables are found once, system and self-assigned ones are skipped', () => {
  assert.deepStrictEqual(S.findVars('psql -h $DB_HOST -U ${DB_USER:-postgres} -c "{{query}}"; echo $HOME $DB_HOST'), ['DB_HOST', 'DB_USER', 'query']);
  assert.deepStrictEqual(S.findVars('N=5; echo $N $M'), ['M']);
  assert.deepStrictEqual(S.findVars('for i in 1 2; do echo $i; done'), []);
});
test('snippets: .env parsing', () => {
  const e = S.parseEnv('# c\nA=1\nexport B="two words"\nC=\'x y\'\nD=val # tail\nbad line\n');
  assert.deepStrictEqual(e, { A: '1', B: 'two words', C: 'x y', D: 'val' });
});
test('snippets: values are exported with quoting, braces are substituted', () => {
  const out = S.applyVars('echo $NAME {{WHAT}}', { NAME: "o'neil; rm -rf /", WHAT: 'ok' });
  assert.strictEqual(out, "export NAME='o'\\''neil; rm -rf /'\necho $NAME ok");
  assert.ok(S.applyVars('echo $A', { A: "it's" }, { shell: 'powershell' }).startsWith("$env:A = 'it''s'"));
  assert.strictEqual(S.applyVars('echo $A', {}), 'echo $A');
});
test('snippets: host filter, tags, folders', () => {
  assert.ok(S.appliesTo({ only: [] }, null));
  assert.ok(S.appliesTo({ only: ['prod'] }, { tags: ['Prod'] }));
  assert.ok(!S.appliesTo({ only: ['prod'] }, { tags: ['dev'] }));
  assert.ok(!S.appliesTo({ only: ['prod'] }, null));
  assert.ok(S.appliesTo({ only: ['postgres'] }, { group: 'postgres' }));
  assert.deepStrictEqual(S.parseTags('Disk, logs;  disk'), ['disk', 'logs']);
  const g = S.grouped([{ name: 'a', text: '', folder: 'Б' }, { name: 'b', text: '' }, { name: 'c', text: '', folder: 'А', tags: ['x'] }]);
  assert.deepStrictEqual(g.map(([f]) => f), ['', 'А', 'Б']);
  assert.strictEqual(S.grouped([{ name: 'a', text: 'df -h' }], { query: 'DF' }).length, 1);
  assert.strictEqual(S.grouped([{ name: 'a', text: '', tags: ['x'] }], { tag: 'y' }).length, 0);
});

test('snippets: sources parse json and script files', () => {
  const j = S.parseSourceFile('db/commands.json', JSON.stringify({ commands: [{ name: 'a', text: 'df -h', tags: ['x', 'Y'] }, { name: 'bad' }] }), 'repo');
  assert.deepStrictEqual(j.map((x) => [x.name, x.folder, x.tags, x.source]), [['a', 'db', ['x', 'y'], 'repo']]);
  assert.strictEqual(S.parseSourceFile('x.json', 'not json', 'r').length, 0);
  const sh = S.parseSourceFile('Диагностика/диск.sh', '# name: Диск\n# tags: disk, hdd\n# only: prod\ndf -h\ndu -sh /var\n', 'repo')[0];
  assert.deepStrictEqual([sh.name, sh.folder, sh.tags, sh.only, sh.text], ['Диск', 'Диагностика', ['disk', 'hdd'], ['prod'], 'df -h\ndu -sh /var']);
  const plain = S.parseSourceFile('top.sh', '#!/bin/sh\necho hi', 'r')[0]; assert.strictEqual(plain.name, 'top'); assert.ok(plain.text.startsWith('#!/bin/sh'));
  assert.strictEqual(S.parseSourceFile('readme.md', 'x', 'r').length, 0);
  assert.strictEqual(S.parseSourceFile('empty.sh', '# name: x\n', 'r').length, 0);
});
