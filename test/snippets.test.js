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
