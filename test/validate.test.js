'use strict';
const test = require('node:test');
const assert = require('node:assert');
const V = require('../src/core/validate.js');
test('json errors have a line', () => {
  assert.strictEqual(V.check('a.json', '{"a":1}').length, 0);
  assert.strictEqual(V.check('a.json', '{"a":\n1,}').length, 1);
});
test('yaml: tabs, duplicates, brackets, jinja', () => {
  assert.strictEqual(V.check('p.yml', '- name: x\n  hosts: all\n').length, 0);
  assert.ok(V.check('p.yml', 'a:\n\tb: 1\n').some((i) => /табуляц/.test(i.msg)));
  assert.ok(V.check('p.yml', 'a: 1\na: 2\n').some((i) => /повторяется/.test(i.msg)));
  assert.ok(V.check('p.yml', 'a: [1, 2\n').some((i) => /скобка/.test(i.msg)));
  assert.ok(V.check('p.yml', 'a: "{{ x "\n').some((i) => /Jinja/.test(i.msg)));
  assert.strictEqual(V.check('p.yml', 'a: |\n  text: here\n  text: again\nb: 1\n').length, 0);
});
test('nginx braces', () => {
  assert.ok(V.check('nginx.conf', 'server {\n listen 80;\n').some((i) => /не закрыта/.test(i.msg)));
  assert.strictEqual(V.check('nginx.conf', 'server {\n listen 80;\n}\n').length, 0);
});
test('blame parsing', () => {
  const h = 'a'.repeat(40);
  const t = `${h} 1 1 1\nauthor Ivan\nauthor-time 1700000000\nsummary fix\nfilename x\n\tline one\n${h} 2 2\n\tline two\n`;
  const b = V.parseBlame(t);
  assert.strictEqual(b.length, 2); assert.strictEqual(b[1].author, 'Ivan'); assert.strictEqual(b[0].text, 'line one'); assert.strictEqual(b[0].summary, 'fix');
});
