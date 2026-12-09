'use strict';
const test = require('node:test');
const assert = require('node:assert');
const W = require('../src/core/worktree.js');

test('branch suggestion and safety', () => {
  const b = W.suggestBranch('Починить прокси PROJ-12', Date.UTC(2026, 11, 5, 14, 3));
  assert.strictEqual(b, 'claude/pochinit-proksi-proj-12-20261205-1403');
  assert.ok(b.startsWith('claude/') && b.endsWith('-20261205-1403') && W.isSafeBranch(b));
  assert.strictEqual(W.suggestBranch('', Date.UTC(2026, 0, 2, 3, 4)), 'claude/20260102-0304');
  for (const bad of ['', 'a..b', '-x', 'a b', 'x/', 'a.lock', 'a//b', 'a/.b', 'a;rm']) assert.ok(!W.isSafeBranch(bad), bad);
});
test('worktree lives outside the repository', () => {
  assert.strictEqual(W.worktreePath('/home/u/', '/work/infra', 'claude/fix-1'), '/home/u/.ops-deck/worktrees/infra/fix-1');
});
test('git argument lists never force', () => {
  const all = [W.addArgs('/r', '/w', 'claude/x'), W.removeArgs('/r', '/w'), W.branchDeleteArgs('/r', 'claude/x')].flat().join(' ');
  assert.ok(!/--force|\s-f\b|\s-D\b|push|reset/.test(all));
  assert.deepStrictEqual(W.addArgs('/r', '/w', 'claude/x', 'main'), ['-C', '/r', 'worktree', 'add', '-b', 'claude/x', '/w', 'main']);
});
test('worktree list parsing', () => {
  const l = W.parseWorktreeList('worktree /work/infra\nHEAD abc\nbranch refs/heads/main\n\nworktree /home/u/.ops-deck/worktrees/infra/fix-1\nHEAD def\nbranch refs/heads/claude/fix-1\nlocked\n\nworktree /tmp/x\nHEAD 1\ndetached\n');
  assert.strictEqual(l.length, 3); assert.strictEqual(l[1].branch, 'claude/fix-1'); assert.ok(l[1].locked && l[2].detached);
  assert.deepStrictEqual(W.ownWorktrees(l).map((w) => w.branch), ['claude/fix-1']);
});
test('removal risk', () => {
  assert.ok(!W.removalRisk('', 0).risky);
  const r = W.removalRisk(' M a\n?? b\n', 2); assert.ok(r.risky); assert.strictEqual(r.lines.length, 2);
});
test('session state and overview ordering', () => {
  const now = 100000;
  assert.strictEqual(W.sessionState({ alive: false }, now).id, 'done');
  assert.strictEqual(W.sessionState({ alive: true, got: false }, now).id, 'start');
  assert.strictEqual(W.sessionState({ alive: true, got: true, lastOut: now - 500 }, now).id, 'busy');
  assert.strictEqual(W.sessionState({ alive: true, got: true, lastOut: now - 9000 }, now).id, 'idle');
  assert.strictEqual(W.sessionState({ alive: true, got: true, lastOut: now - 9000, tail: 'Do you want to proceed?\n❯ 1. Yes' }, now).id, 'ask');
  const o = W.overview([{ id: 'a', alive: false, kind: 'ssh', title: 'a' }, { id: 'b', alive: true, got: true, lastOut: now - 9000, tail: 'Allow once? (y/n)', kind: 'claude', title: 'b' }, { id: 'c', alive: true, got: true, lastOut: now - 100, kind: 'claude', title: 'c' }], now);
  assert.deepStrictEqual(o.map((x) => x.id), ['b', 'c', 'a']);
});

test('parseBranches: local first, server branches only without a local one, origin/HEAD skipped', () => {
  const out = ['refs/heads/feature/a\t \t', 'refs/heads/master\t*\t', 'refs/remotes/origin/HEAD\t \trefs/remotes/origin/master', 'refs/remotes/origin/feature/a\t \t', 'refs/remotes/origin/master\t \t', 'refs/remotes/origin/new\t \t', ''];
  assert.deepEqual(W.parseBranches(out.join(String.fromCharCode(10))).map((b) => [b.name, !!b.remote, !!b.current]), [['feature/a', false, false], ['master', false, true], ['origin/new', true, false]]);
});
test('status summary for repository badges', () => {
  const z = (...a) => a.join('\0') + '\0';
  const s = W.statusSummary(z('## main...origin/main [ahead 2, behind 4]', ' M app.js', 'A  t.js', '?? new.txt', 'R  b.js', 'a.js', 'UU c.yml', '!! x.log'));
  assert.deepStrictEqual(s, { branch: 'main', upstream: 'origin/main', ahead: 2, behind: 4, gone: false, changed: 4, staged: 2, untracked: 1, conflicts: 1 });
  const c = W.statusSummary(z('## feat...origin/feat [gone]'));
  assert.ok(c.gone && c.branch === 'feat' && !c.changed);
  assert.strictEqual(W.statusSummary(z('## HEAD (no branch)')).branch, '');
  assert.strictEqual(W.statusSummary(z('## No commits yet on main')).branch, 'main');
  assert.strictEqual(W.statusSummary('').changed, 0);
});
test('parseStatus skips the -b header', () => {
  const l = W.parseStatus('## main...origin/main [ahead 1]\0 M app.js\0');
  assert.deepStrictEqual(l.map((e) => e.path), ['app.js']);
});
test('clone: safe address, name from address, "--" before the address', () => {
  for (const u of ['git@gitlab.company.ru:cmss/cmss-playbooks.git', 'https://github.com/a/b.git', 'ssh://git@h:22/a/b', 'C:\\repos\\x', '/srv/git/x.git']) assert.ok(W.isSafeCloneUrl(u), u);
  for (const u of ['', '--upload-pack=calc', '-oProxyCommand=x', 'a b', 'https://h/a\nb', 'justaword']) assert.ok(!W.isSafeCloneUrl(u), u);
  assert.strictEqual(W.repoNameFromUrl('git@gitlab.company.ru:cmss/cmss-playbooks.git'), 'cmss-playbooks');
  assert.strictEqual(W.repoNameFromUrl('https://github.com/a/b/'), 'b');
  assert.strictEqual(W.repoNameFromUrl('C:\\repos\\x.git'), 'x');
  assert.strictEqual(W.repoNameFromUrl('https://h/a/..'), '');
  const a = W.cloneArgs(' git@h:a/b.git ', 'D:/w/b'); assert.deepStrictEqual(a.slice(-3), ['--', 'git@h:a/b.git', 'D:/w/b']);
  assert.strictEqual(W.joinRepoPath('D:\\Work\\CMSS\\', 'x'), 'D:\\Work\\CMSS/x');
});
