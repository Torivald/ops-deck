'use strict';
const test = require('node:test');
const assert = require('node:assert');
const G = require('../src/core/gitops.js');

test('refs: no options, no ranges', () => {
  for (const r of ['main', 'feat/x-1', 'HEAD~3', 'origin/main', 'HEAD@{1}', 'v1.2.0']) assert.ok(G.isRef(r), r);
  for (const r of ['', '-D', '--hard', 'a..b', 'a b', 'x/', 'a.lock', 'a;rm', '$(x)']) assert.ok(!G.isRef(r), r);
  assert.ok(G.isHash('52867a2') && !G.isHash('xyz') && !G.isHash('--abc1234'));
  assert.ok(G.isStashRef('stash@{0}') && !G.isStashRef('stash@{x}'));
});
test('levels 0-2 never produce hard, force, delete on the server or clean', () => {
  const l12 = [G.fetchAll(), G.stashPush('m', true), G.tagCreate('v1', 'HEAD', 'msg'), G.stashApply('stash@{0}', true), G.pullRebase(), G.merge('feat'), G.revert('abcdef1'), G.cherryPick(['abcdef1', '1234567']),
    G.branchRename('a', 'b'), G.branchDelete('a', false), G.amend('x'), G.reset('HEAD~1', 'soft'), G.reset('HEAD~1', 'mixed'), G.rebase('main'), G.discardFile('a/b.txt'), G.tagDelete('v1'), G.stashDrop('stash@{1}'), ...G.squashSteps(3, 'one')].flat().join(' ');
  assert.ok(!/--hard|--force|--delete|clean|\s-f\b/.test(l12), l12);
  assert.throws(() => G.reset('HEAD~1', 'hard'));
});
test('level 3 uses force-with-lease, never a bare force', () => {
  assert.deepStrictEqual(G.forcePush('origin', 'main'), ['push', '--force-with-lease', 'origin', 'main']);
  assert.ok(!G.forcePush('origin', 'main').includes('--force'));
  assert.deepStrictEqual(G.deleteRemoteBranch('origin', 'old'), ['push', 'origin', '--delete', 'old']);
  assert.deepStrictEqual(G.resetHard('abcdef1'), ['reset', '--hard', 'abcdef1']);
  assert.throws(() => G.forcePush('--mirror', 'main')); assert.throws(() => G.forcePush('origin', '-f'));
});
test('arguments are validated', () => {
  assert.throws(() => G.merge('--upload-pack=x')); assert.throws(() => G.cherryPick([])); assert.throws(() => G.cherryPick(['not-a-hash']));
  assert.throws(() => G.tagCreate('bad name')); assert.throws(() => G.discardFile('-rf')); assert.throws(() => G.squashSteps(1, 'x')); assert.throws(() => G.squashSteps(3, ''));
  assert.deepStrictEqual(G.discardFile('src/a.js'), ['--literal-pathspecs', 'checkout', 'HEAD', '--', 'src/a.js']);
});
test('levels table: unknown is the most careful, dangerous ones are 3', () => {
  for (const op of ['forcePush', 'resetHard', 'deleteRemoteBranch', 'clean']) assert.strictEqual(G.levelOf(op), 3);
  assert.strictEqual(G.levelOf('fetch'), 0); assert.strictEqual(G.levelOf('push-everything'), 3); assert.ok(G.levelOf('amendPushed') > G.levelOf('amend'));
});
test('backup branch name and protected branches', () => {
  const st = G.stampOf(Date.UTC(2026, 11, 9, 10, 30));
  assert.strictEqual(st, '20261209-1030'); assert.strictEqual(G.backupName('feat/x', st), 'backup/feat-x-20261209-1030');
  assert.deepStrictEqual(G.backupPush('origin', 'main', st), ['push', 'origin', 'origin/main:refs/heads/backup/main-20261209-1030']);
  for (const b of ['main', 'master', 'prod', 'prod-eu', 'release/1.2']) assert.ok(G.isProtected(b), b);
  assert.ok(!G.isProtected('feat/prod-fix') && !G.isProtected('claude/x'));
  assert.ok(G.isProtected('dev', ['dev']) && !G.isProtected('main', ['dev']));
});
test('rebase todo: reword is an amend, never an editor; first line cannot be squash', () => {
  const t = G.rebaseTodo([{ hash: 'abcdef1', subject: 'one', action: 'pick' }, { hash: '1234567', subject: 'two', action: 'squash' }, { hash: 'fedcba9', subject: 'wip', action: 'reword', message: "it's done" }, { hash: '7654321', subject: 'dbg', action: 'drop' }]);
  assert.strictEqual(t, "pick abcdef1 one\nsquash 1234567 two\npick fedcba9 wip\nexec git commit --amend -m 'it'\\''s done'\ndrop 7654321 dbg\n");
  assert.throws(() => G.rebaseTodo([{ hash: 'abcdef1', subject: 'x', action: 'squash' }]));
  assert.throws(() => G.rebaseTodo([{ hash: 'abcdef1', subject: 'x', action: 'reword', message: '' }]));
  assert.throws(() => G.rebaseTodo([{ hash: 'zz', subject: 'x' }]));
  const a = G.rebaseInteractiveArgs('main', 'C:\\Users\\u\\todo.txt');
  assert.deepStrictEqual(a.slice(-3), ['rebase', '-i', 'main']); assert.ok(a.includes('sequence.editor=cp "C:/Users/u/todo.txt"') && a.includes('core.editor=true'));
});
test('force push to a differently named server branch uses a refspec', () => {
  assert.deepStrictEqual(G.forcePush('origin', 'feat', 'feat-2'), ['push', '--force-with-lease', 'origin', 'feat:feat-2']);
  assert.deepStrictEqual(G.forcePush('origin', 'feat', 'feat'), ['push', '--force-with-lease', 'origin', 'feat']);
  assert.throws(() => G.forcePush('origin', 'feat', '-x'));
});
