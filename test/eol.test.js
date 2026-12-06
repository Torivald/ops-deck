'use strict';
const test = require('node:test');
const assert = require('node:assert');
const ED = require('../src/core/editor.js');

test('line endings: what git stores wins over the CRLF checkout of core.autocrlf', () => {
  const ls = 'i/lf    w/crlf  attr/text=auto          roles/a/tasks/main.yml\ni/lf    w/crlf  attr/text=auto          b.sh\ni/crlf  w/crlf  attr/text=auto          win.ps1\ni/none  w/none  attr/text=auto          empty\n';
  assert.deepStrictEqual(ED.gitEol(ls), { lf: 2, crlf: 1, mixed: 0 });
  // the file itself is tracked with LF, on disk CRLF: write LF
  assert.deepStrictEqual(ED.pickEol({ fileIndex: 'i/lf    w/crlf  attr/text=auto  a.yml', repo: ED.gitEol(ls), text: 'a\r\nb\r\n' }), { eol: '\n', why: 'как в git' });
  // a file committed with CRLF stays CRLF
  assert.strictEqual(ED.pickEol({ fileIndex: 'i/crlf  w/crlf  attr/  win.ps1' }).eol, '\r\n');
  // a new file: what most of the repository uses
  assert.deepStrictEqual(ED.pickEol({ fileIndex: '', repo: ED.gitEol(ls), text: '' }), { eol: '\n', why: 'как в репозитории' });
  // .editorconfig end_of_line wins
  assert.strictEqual(ED.pickEol({ ec: '\r\n', fileIndex: 'i/lf  w/lf  a' }).why, '.editorconfig');
  // no git: the file's own endings, else LF
  assert.strictEqual(ED.pickEol({ text: 'x\r\ny\r\n' }).eol, '\r\n');
  assert.strictEqual(ED.pickEol({}).eol, '\n');
  assert.strictEqual(ED.eolName('\r\n'), 'CRLF');
});
