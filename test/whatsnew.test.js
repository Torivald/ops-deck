'use strict';
const test = require('node:test');
const assert = require('node:assert');
const W = require('../src/core/whatsnew.js');

const MD = [
  '# Changelog', '',
  '## Следующая версия (готовится)', '- not yet', '',
  '## 1.2.0 (08.12)', '### Добавлено', '- Кнопка `Обновить`', '  продолжение строки', '',
  '## 1.1.1 (07.12)', '### Исправлено', '- Длинная команда', '',
  '## 1.1.0 (06.12)', '- Ansible', '',
  '## Дизайн (05.12)', '- токены',
].join('\r\n');

test('parseChangelog: numbered sections only, in file order', () => {
  const s = W.parseChangelog(MD);
  assert.deepStrictEqual(s.map((x) => x.version), ['1.2.0', '1.1.1', '1.1.0']);
  assert.strictEqual(s[0].date, '08.12');
  assert.ok(!s.some((x) => /not yet|токены/.test(x.body)));
});

test('unseen: what changed since the last run, newest first', () => {
  const s = W.parseChangelog(MD);
  assert.deepStrictEqual(W.unseen(s, '1.1.0', '1.2.0', true).map((x) => x.version), ['1.2.0', '1.1.1']);
  assert.deepStrictEqual(W.unseen(s, '1.2.0', '1.2.0', true), [], 'same version: nothing');
  assert.deepStrictEqual(W.unseen(s, '1.3.0', '1.2.0', true), [], 'downgrade: nothing');
  assert.deepStrictEqual(W.unseen(s, '', '1.2.0', false), [], 'first install: nothing');
  assert.deepStrictEqual(W.unseen(s, '', '1.2.0', true).map((x) => x.version), ['1.2.0'], 'older install that did not record the version: the current section');
  assert.deepStrictEqual(W.unseen(s, 'garbage', '1.2.0', true), []);
});

test('blocks and inline: headings, items with continuation lines, code spans', () => {
  const b = W.blocks(W.parseChangelog(MD)[0].body);
  assert.deepStrictEqual(b, [{ kind: 'h', text: 'Добавлено' }, { kind: 'li', text: 'Кнопка `Обновить` продолжение строки' }]);
  assert.deepStrictEqual(W.inline('a `b` c'), [{ code: false, text: 'a ' }, { code: true, text: 'b' }, { code: false, text: ' c' }]);
});
