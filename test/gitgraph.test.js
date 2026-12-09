'use strict';
const test = require('node:test');
const assert = require('node:assert');
const G = require('../src/core/gitgraph.js');
const h = (n) => String(n).padStart(40, '0');
const c = (n, parents) => ({ hash: h(n), parents: parents.map(h), refs: [], subject: 's' + n });

test('log parsing and refs', () => {
  const t = [h(1), h(2) + ' ' + h(3), 'Ann', '1700000000', 'HEAD -> main, origin/main, tag: v1, origin/HEAD', 'Merge\tx'].join('\t') + '\n' + [h(2), '', 'Bob', '1600000000', '', 'root'].join('\t') + '\nbad\n';
  const l = G.parseLog(t);
  assert.strictEqual(l.length, 2); assert.deepStrictEqual(l[0].parents, [h(2), h(3)]); assert.strictEqual(l[0].subject, 'Merge\tx'); assert.strictEqual(l[0].time, 1700000000000);
  assert.deepStrictEqual(l[0].refs, [{ name: 'main', kind: 'local', current: true }, { name: 'origin/main', kind: 'remote' }, { name: 'v1', kind: 'tag' }]);
  assert.deepStrictEqual(l[1].parents, []);
});
test('linear history stays in one lane', () => {
  const g = G.layout([c(3, [2]), c(2, [1]), c(1, [])]);
  assert.strictEqual(g.width, 1); assert.deepStrictEqual(g.rows.map((r) => r.col), [0, 0, 0]); assert.deepStrictEqual(g.rows[0].parentCols, [0]);
});
test('branch and merge use two lanes and the side lane joins at its own row', () => {
  // 5 merges 4 and 3; 4 and 3 both come from 2; 2 from 1
  const g = G.layout([c(5, [4, 3]), c(4, [2]), c(3, [2]), c(2, [1]), c(1, [])]);
  assert.strictEqual(g.width, 2);
  assert.deepStrictEqual(g.rows[0].parentCols, [0, 1]);
  assert.strictEqual(g.rows[1].col, 0); assert.deepStrictEqual(g.rows[1].through, [1]);
  assert.strictEqual(g.rows[2].col, 1); assert.deepStrictEqual(g.rows[2].parentCols, [0]); // the side lane joins lane 0 at its own row
  assert.strictEqual(g.rows[3].col, 0); assert.deepStrictEqual(g.rows[3].through, []);
  assert.strictEqual(g.rows[4].col, 0);
});
test('a side branch tip that nothing points at starts its own lane', () => {
  const g = G.layout([c(4, [1]), c(3, [1]), c(1, [])]);
  assert.strictEqual(g.rows[1].isNew, true); assert.strictEqual(g.rows[1].col, 1); assert.deepStrictEqual(g.rows[1].parentCols, [0]); assert.strictEqual(g.rows[2].col, 0);
});
