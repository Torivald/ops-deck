'use strict';
const test = require('node:test');
const assert = require('node:assert');
const T = require('../src/core/tree');

function sample() {
  const s = T.emptyState();
  ['a1', 'a2', 'b1', 'c1'].forEach((a) => T.addHost(s, { alias: a, hostName: a + '.vm', tags: a.startsWith('a') ? ['prod'] : ['dev'] }));
  const uni = T.createFolder(s, null, 'uni');
  const nkc = T.createFolder(s, uni, 'nkc');
  T.placeHost(s, 'a1', null, nkc); T.placeHost(s, 'a2', null, nkc); T.placeHost(s, 'b1', null, uni);
  return { s, uni, nkc };
}
const names = (rows) => rows.map((r) => (r.kind === 'folder' ? '[' + r.name + ']' : r.alias));

test('flatten builds a tree with loose hosts', () => {
  const { s } = sample();
  assert.deepStrictEqual(names(T.flatten(s)), ['[uni]', '[nkc]', 'a1', 'a2', 'b1', '[Без списка]', 'c1']);
});
test('collapse hides children, counts stay', () => {
  const { s, uni } = sample();
  T.toggleFolder(s, uni);
  const rows = T.flatten(s);
  assert.deepStrictEqual(names(rows), ['[uni]', '[Без списка]', 'c1']);
  assert.strictEqual(rows[0].count, 3);
});
test('filter by text/tag expands only matching lists', () => {
  const { s, uni } = sample();
  T.toggleFolder(s, uni);
  assert.deepStrictEqual(names(T.flatten(s, { q: 'a2' })), ['[uni]', '[nkc]', 'a2']);
  assert.deepStrictEqual(names(T.flatten(s, { tags: ['dev'] })), ['[uni]', 'b1', '[Без списка]', 'c1']);
});
test('drag: move between lists, host stays unique per list', () => {
  const { s, uni, nkc } = sample();
  assert.ok(T.placeHost(s, 'a1', nkc, uni));
  assert.deepStrictEqual(s.folders[nkc].items.map((i) => i.alias), ['a2']);
  T.placeHost(s, 'a1', null, uni); // duplicate add is a no-op
  assert.strictEqual(s.folders[uni].items.filter((i) => i.alias === 'a1').length, 1);
});
test('a host can live in several lists (reference)', () => {
  const { s, uni, nkc } = sample();
  T.placeHost(s, 'a1', null, uni);
  assert.ok(s.folders[nkc].items.some((i) => i.alias === 'a1'));
  assert.ok(s.folders[uni].items.some((i) => i.alias === 'a1'));
});
test('delete list keeps hosts, they become loose', () => {
  const { s, uni } = sample();
  T.deleteFolder(s, uni);
  assert.strictEqual(Object.keys(s.folders).length, 0);
  assert.strictEqual(Object.keys(s.hosts).length, 4);
  assert.deepStrictEqual(names(T.flatten(s)), ['[Без списка]', 'a1', 'a2', 'b1', 'c1']);
});
test('moveFolder refuses cycles and reorders', () => {
  const { s, uni, nkc } = sample();
  assert.strictEqual(T.moveFolder(s, uni, nkc), false);
  const other = T.createFolder(s, null, 'it');
  assert.ok(T.moveFolder(s, nkc, other));
  assert.strictEqual(T.parentOf(s, nkc), other);
});

test('delete host removes it from every list; a later import brings it back', () => {
  const { s, nkc } = sample();
  T.deleteHosts(s, ['a1']);
  assert.ok(!s.hosts.a1);
  assert.ok(!s.folders[nkc].items.some((i) => i.alias === 'a1'));
  assert.strictEqual(T.addHost(s, { alias: 'a1' }), true);
});
test('delete list with hosts removes nested hosts, plain delete keeps them', () => {
  const a = sample();
  assert.deepStrictEqual(T.hostsIn(a.s, a.uni).sort(), ['a1', 'a2', 'b1']);
  assert.strictEqual(T.deleteFolderWithHosts(a.s, a.uni), 3);
  assert.deepStrictEqual(Object.keys(a.s.hosts), ['c1']);
  assert.deepStrictEqual(a.s.folders, {});
  const b = sample();
  T.deleteFolder(b.s, b.uni);
  assert.strictEqual(Object.keys(b.s.hosts).length, 4);
});

test('looseHosts lists hosts that are in no list', () => {
  const { s } = sample();
  assert.deepStrictEqual(T.looseHosts(s), ['c1']);
});

test('ensurePath, addRef, renameHost, clearAll', () => {
  const { s } = sample();
  const id = T.ensurePath(s, ['ai', 'postgres', 'x']);
  assert.strictEqual(T.ensurePath(s, ['ai', 'postgres', 'x']), id);
  T.addRef(s, id, 'c1'); T.addRef(s, id, 'c1');
  assert.strictEqual(s.folders[id].items.length, 1);
  assert.ok(T.renameHost(s, 'c1', 'c1.vm'));
  assert.strictEqual(s.folders[id].items[0].alias, 'c1.vm');
  assert.deepStrictEqual(s.hosts['c1.vm'].aliasNames, ['c1']);
  assert.ok(T.clearAll(s) >= 4 && !s.root.length);
});
