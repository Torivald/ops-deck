'use strict';
const test = require('node:test');
const assert = require('node:assert');
const C = require('../src/core/conflicts.js');

const TXT = ['a', '<<<<<<< HEAD', 'mine1', 'mine2', '=======', 'theirs1', '>>>>>>> feat/x', 'b', '<<<<<<< HEAD', 'm', '||||||| base', 'old', '=======', 't', '>>>>>>> feat/x', 'c', ''].join('\n');

test('parse: blocks, labels, base, start line', () => {
  const cs = C.conflictsOf(TXT);
  assert.strictEqual(cs.length, 2);
  assert.deepStrictEqual([cs[0].ours, cs[0].theirs, cs[0].base], [['mine1', 'mine2'], ['theirs1'], null]);
  assert.strictEqual(cs[0].oursLabel, 'HEAD'); assert.strictEqual(cs[0].theirsLabel, 'feat/x'); assert.strictEqual(cs[0].start, 1);
  assert.deepStrictEqual(cs[1].base, ['old']); assert.strictEqual(cs[1].start, 8);
});
test('keeping markers is lossless, also with a trailing newline', () => {
  assert.strictEqual(C.renderSegments(C.parseConflicts(TXT), null), TXT);
  assert.strictEqual(C.renderSegments(C.parseConflicts('x\n'), null), 'x\n');
});
test('applyChoice resolves one block and leaves the others', () => {
  const r = C.applyChoice(TXT, 0, 'theirs');
  assert.strictEqual(C.countConflicts(r), 1);
  assert.ok(r.startsWith('a\ntheirs1\nb\n<<<<<<< HEAD'));
  assert.strictEqual(C.applyChoice(TXT, 5, 'ours'), TXT);
});
test('applyAll: ours, theirs, both, both-rev', () => {
  assert.strictEqual(C.applyAll(TXT, 'ours'), 'a\nmine1\nmine2\nb\nm\nc\n');
  assert.strictEqual(C.applyAll(TXT, 'theirs'), 'a\ntheirs1\nb\nt\nc\n');
  assert.strictEqual(C.applyAll(TXT, 'both'), 'a\nmine1\nmine2\ntheirs1\nb\nm\nt\nc\n');
  assert.strictEqual(C.applyAll(TXT, 'both-rev'), 'a\ntheirs1\nmine1\nmine2\nb\nt\nm\nc\n');
  assert.strictEqual(C.countConflicts(C.applyAll(TXT, 'ours')), 0);
});
test('a broken block is plain text, not a conflict', () => {
  const t = 'x\n<<<<<<< HEAD\nonly\n'; assert.strictEqual(C.countConflicts(t), 0); assert.strictEqual(C.applyAll(t, 'ours'), t);
  assert.strictEqual(C.countConflicts('a\n======= not a marker?\n'), 0);
});
test('conflict kinds by XY', () => {
  assert.ok(C.conflictKind('UU').markers && C.conflictKind('AA').markers);
  for (const xy of ['DU', 'UD', 'AU', 'UA', 'DD']) assert.ok(!C.conflictKind(xy).markers, xy);
});
test('unfinished operation and its commands', () => {
  assert.strictEqual(C.opState({}), ''); assert.strictEqual(C.opState({ MERGE_HEAD: true }), 'merge');
  assert.strictEqual(C.opState({ MERGE_HEAD: true, 'rebase-merge': true }), 'rebase');
  assert.strictEqual(C.opState({ CHERRY_PICK_HEAD: true }), 'cherry-pick');
  for (const k of Object.keys(C.OPS)) { assert.ok(C.OPS[k].abort.includes('--abort')); assert.ok(!/--force|-D\b|reset|--hard/.test(C.OPS[k].abort.concat(C.OPS[k].cont).join(' '))); }
  assert.deepStrictEqual(C.pullMergeArgs(), ['pull', '--no-rebase', '--no-edit']);
});
test('isConflict knows the seven unmerged states only', () => {
  for (const xy of ['UU', 'AA', 'DD', 'AU', 'UA', 'DU', 'UD']) assert.ok(C.isConflict(xy), xy);
  for (const xy of [' M', 'M ', '??', 'A ', 'toString']) assert.ok(!C.isConflict(xy), xy);
});
