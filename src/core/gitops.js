'use strict';
// Operations of the "⋯ Git" menu: safety level of each, validated argument lists (without -C), helpers for backups and protected branches.
// Pure functions, nothing runs here. Levels: 0 no question, 1 one confirmation, 2 show what changes then confirm,
// 3 type the branch name, wait, make a backup first. A bare --force is never produced: pushing over a server branch uses --force-with-lease.

const LEVEL = { NONE: 0, CONFIRM: 1, PREVIEW: 2, TYPE: 3 };
const DELAY_MS = 3000;

const isHash = (h) => /^[0-9a-f]{7,40}$/i.test(String(h || ''));
// branch, tag, HEAD~3, origin/main, HEAD@{1}: never a range, never an option
const isRef = (r) => { const s = String(r || ''); return /^[A-Za-z0-9][A-Za-z0-9._\/@{}~^+-]{0,120}$/.test(s) && !s.includes('..') && !s.endsWith('/') && !s.endsWith('.lock'); };
const isStashRef = (r) => /^stash@\{\d{1,3}\}$/.test(String(r || ''));
const isTagName = (t) => /^[A-Za-z0-9][A-Za-z0-9._\/-]{0,80}$/.test(String(t || '')) && !String(t).includes('..') && !String(t).endsWith('/') && !String(t).endsWith('.lock');
const isRemote = (r) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,60}$/.test(String(r || ''));
const oneLine = (m) => String(m || '').replace(/[\r\n]+/g, ' ').trim();
const need = (ok, what) => { if (!ok) throw new Error('Недопустимое значение: ' + what); };

// ---- level 0: nothing to lose ----
const fetchAll = () => ['fetch', '--all', '--prune'];
const stashPush = (msg, untracked) => ['stash', 'push', ...(untracked ? ['-u'] : []), ...(oneLine(msg) ? ['-m', oneLine(msg)] : [])];
function tagCreate(name, ref, msg) { need(isTagName(name), 'имя тега'); if (ref) need(isRef(ref) || isHash(ref), 'коммит'); const m = oneLine(msg); return ['tag', ...(m ? ['-a', '-m', m] : []), name, ...(ref ? [ref] : [])]; }
function stashApply(ref, drop) { need(isStashRef(ref), 'stash'); return ['stash', drop ? 'pop' : 'apply', ref]; }

// ---- level 1: one confirmation ----
const pullRebase = () => ['pull', '--rebase', '--autostash'];
function merge(branch) { need(isRef(branch), 'ветка'); return ['merge', '--no-edit', branch]; }
function revert(hash) { need(isHash(hash), 'коммит'); return ['revert', '--no-edit', hash]; }
function cherryPick(hashes) { const l = [].concat(hashes || []); need(l.length > 0 && l.every(isHash), 'коммиты'); return ['cherry-pick', ...l]; }
function branchRename(oldName, newName) { need(isRef(oldName) && isRef(newName), 'имя ветки'); return ['branch', '-m', oldName, newName]; }
function branchDelete(name, unmerged) { need(isRef(name), 'ветка'); return ['branch', unmerged ? '-D' : '-d', name]; }
function amend(msg) { const m = oneLine(msg); return ['commit', '--amend', ...(m ? ['-m', m] : ['--no-edit'])]; }

// ---- level 2: show what changes ----
function reset(ref, mode) { need(isRef(ref) || isHash(ref), 'коммит'); need(mode === 'soft' || mode === 'mixed', 'режим reset (hard это уровень 3)'); return ['reset', '--' + mode, ref]; }
function rebase(base) { need(isRef(base) || isHash(base), 'ветка'); return ['rebase', base]; }
function discardFile(path) { need(path && !/[\0\r\n]/.test(path) && !String(path).startsWith('-'), 'файл'); return ['--literal-pathspecs', 'checkout', 'HEAD', '--', path]; }
function tagDelete(name) { need(isTagName(name), 'имя тега'); return ['tag', '-d', name]; }
const stashDrop = (ref) => { need(isStashRef(ref), 'stash'); return ['stash', 'drop', ref]; };
// Squash of the last n commits into one: two steps.
function squashSteps(n, msg) { need(Number.isInteger(n) && n >= 2 && n <= 200, 'число коммитов'); need(oneLine(msg), 'сообщение'); return [['reset', '--soft', 'HEAD~' + n], ['commit', '-m', oneLine(msg)]]; }

// ---- level 3: type the name, wait, back up ----
// target: the server branch when its name differs from the local one (refspec local:target)
function forcePush(remote, branch, target) { need(isRemote(remote) && isRef(branch), 'remote или ветка'); if (target && target !== branch) { need(isRef(target), 'ветка на сервере'); return ['push', '--force-with-lease', remote, branch + ':' + target]; } return ['push', '--force-with-lease', remote, branch]; }
function resetHard(ref) { need(isRef(ref) || isHash(ref), 'коммит'); return ['reset', '--hard', ref]; }
function deleteRemoteBranch(remote, branch) { need(isRemote(remote) && isRef(branch), 'remote или ветка'); return ['push', remote, '--delete', branch]; }
const cleanPreview = () => ['clean', '-nd'];
const cleanRun = () => ['clean', '-fd'];
// A copy of the server branch before it is overwritten or deleted: origin/main -> refs/heads/backup/main-20261209-1030
function backupPush(remote, branch, stamp) { need(isRemote(remote) && isRef(branch), 'remote или ветка'); return ['push', remote, remote + '/' + branch + ':refs/heads/' + backupName(branch, stamp)]; }
function backupName(branch, stamp) { return 'backup/' + String(branch).replace(/\//g, '-') + '-' + stamp; }
function stampOf(now) { const d = new Date(now || Date.now()); const p = (n) => String(n).padStart(2, '0'); return d.getUTCFullYear() + p(d.getUTCMonth() + 1) + p(d.getUTCDate()) + '-' + p(d.getUTCHours()) + p(d.getUTCMinutes()); }

// Protected branches: glob patterns with "*" (main, master, prod*, release/*).
const DEFAULT_PROTECTED = ['main', 'master', 'prod*', 'production', 'release/*'];
function isProtected(branch, patterns) {
  const list = patterns && patterns.length ? patterns : DEFAULT_PROTECTED;
  return list.some((p) => new RegExp('^' + String(p).trim().replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$').test(String(branch || '')));
}

// What the menu shows and what each step asks. level for amend/rebase/squash/reset depends on whether the commits are already on the server.
const LEVELS = {
  fetch: 0, stash: 0, stashApply: 0, tag: 0, newBranch: 0,
  pullRebase: 1, merge: 1, revert: 1, cherryPick: 1, branchRename: 1, branchDelete: 1,
  amend: 1, amendPushed: 2, reset: 2, rebase: 2, squash: 2, discard: 2, tagDelete: 2, stashDrop: 2, branchDeleteUnmerged: 2,
  forcePush: 3, resetHard: 3, deleteRemoteBranch: 3, clean: 3,
};
const levelOf = (op) => (op in LEVELS ? LEVELS[op] : 3); // anything unknown is treated as the most careful level

// ---- interactive rebase: the todo list ----
// items: [{hash, subject, action: pick|reword|squash|fixup|drop, message?}] oldest first. reword is pick followed by an amend,
// so git never opens an editor. Squash keeps git's own combined message (run with core.editor=true).
const shq = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";
function rebaseTodo(items) {
  const out = [];
  for (const it of items) {
    need(isHash(it.hash), 'коммит');
    const a = it.action || 'pick'; need(['pick', 'reword', 'squash', 'fixup', 'drop'].includes(a), 'действие');
    if (a === 'reword') { const m = oneLine(it.message); need(m, 'новое сообщение'); out.push('pick ' + it.hash + ' ' + oneLine(it.subject), 'exec git commit --amend -m ' + shq(m)); }
    else out.push(a + ' ' + it.hash + ' ' + oneLine(it.subject));
  }
  need(out.length > 0 && !/^(squash|fixup)\b/.test(out[0]), 'первый коммит нельзя объединять с предыдущим');
  return out.join('\n') + '\n';
}
// todoFile is copied over the list git offers (sequence.editor); forward slashes also work in Git for Windows.
function rebaseInteractiveArgs(base, todoFile) {
  need(isRef(base) || isHash(base), 'основа'); need(todoFile && !/["'\0\r\n]/.test(todoFile), 'файл списка');
  return ['-c', 'core.editor=true', '-c', 'sequence.editor=cp "' + String(todoFile).replace(/\\/g, '/') + '"', 'rebase', '-i', base];
}

module.exports = { LEVEL, DELAY_MS, isHash, isRef, isStashRef, isTagName, isRemote, fetchAll, stashPush, tagCreate, stashApply, pullRebase, merge, revert, cherryPick, branchRename, branchDelete, amend, reset, rebase, discardFile, tagDelete, stashDrop, squashSteps, forcePush, resetHard, deleteRemoteBranch, cleanPreview, cleanRun, backupPush, backupName, stampOf, isProtected, DEFAULT_PROTECTED, LEVELS, levelOf, rebaseTodo, rebaseInteractiveArgs };
