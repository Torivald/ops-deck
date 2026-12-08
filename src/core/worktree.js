'use strict';
// Pure helpers: git worktree per Claude session and the "sessions overview" status.
// Nothing here runs git; the app runs the argument lists. No force flags are ever produced.

const SAFE_BRANCH = /^[A-Za-z0-9][A-Za-z0-9._\/-]{0,80}$/;

function slug(text) {
  const map = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' };
  const s = String(text || '').toLowerCase().replace(/[а-яё]/g, (c) => map[c] || '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return s;
}

// Suggested branch for a new session: claude/<slug or timestamp>.
function suggestBranch(task, now) {
  const d = new Date(now || Date.now());
  const p = (n) => String(n).padStart(2, '0');
  const stamp = d.getUTCFullYear() + p(d.getUTCMonth() + 1) + p(d.getUTCDate()) + '-' + p(d.getUTCHours()) + p(d.getUTCMinutes());
  const s = slug(task);
  return 'claude/' + (s ? s + '-' : '') + stamp;
}

function isSafeBranch(name) {
  const n = String(name || '');
  return SAFE_BRANCH.test(n) && !n.includes('..') && !n.endsWith('/') && !n.endsWith('.lock') && !n.includes('//') && !/\/\./.test(n);
}

// Where worktrees live: next to the app data, never inside the repository (nothing to add to .gitignore).
function worktreePath(home, repoRoot, branch) {
  const h = String(home || '').replace(/[\\/]+$/, '');
  const repo = String(repoRoot || '').replace(/\\/g, '/').split('/').filter(Boolean).pop() || 'repo';
  return h + '/.ops-deck/worktrees/' + (slug(repo) || 'repo') + '/' + String(branch).replace(/^claude\//, '').replace(/\//g, '-');
}

// New branch from the current HEAD (or the base given). Creating a new branch is not touching an existing one.
function addArgs(repoRoot, wtPath, branch, base) {
  const a = ['-C', repoRoot, 'worktree', 'add', '-b', branch, wtPath];
  if (base) a.push(base);
  return a;
}
// Never --force: git refuses a dirty or locked worktree and the app shows why.
function removeArgs(repoRoot, wtPath) { return ['-C', repoRoot, 'worktree', 'remove', wtPath]; }
// -d (not -D): git refuses to delete a branch that is not merged.
function branchDeleteArgs(repoRoot, branch) { return ['-C', repoRoot, 'branch', '-d', branch]; }

function parseWorktreeList(porcelain) {
  const out = []; let cur = null;
  for (const line of String(porcelain || '').split(/\r?\n/)) {
    if (!line.trim()) { if (cur) out.push(cur); cur = null; continue; }
    const sp = line.indexOf(' ');
    const k = sp < 0 ? line : line.slice(0, sp); const v = sp < 0 ? '' : line.slice(sp + 1);
    if (k === 'worktree') cur = { path: v, head: '', branch: '', detached: false, locked: false, bare: false };
    else if (!cur) continue;
    else if (k === 'HEAD') cur.head = v;
    else if (k === 'branch') cur.branch = v.replace(/^refs\/heads\//, '');
    else if (k === 'detached') cur.detached = true;
    else if (k === 'locked') cur.locked = true;
    else if (k === 'bare') cur.bare = true;
  }
  if (cur) out.push(cur);
  return out;
}
// The first entry is the main checkout; the rest are linked worktrees. Ours live under .ops-deck/worktrees.
const isOurs = (p) => /[\\/]\.ops-deck[\\/]worktrees[\\/]/.test(String(p || ''));
function ownWorktrees(list) { return (list || []).filter((w, i) => i > 0 && isOurs(w.path)); }

// `git status --porcelain` + `rev-list --count base..HEAD` → what would be lost on removal.
function removalRisk(statusPorcelain, ahead) {
  const dirty = String(statusPorcelain || '').split(/\r?\n/).filter(Boolean).length;
  const n = Number(ahead) || 0;
  const lines = [];
  if (dirty) lines.push('Незакоммиченных изменений: ' + dirty);
  if (n) lines.push('Коммитов, которых нет в основной ветке: ' + n);
  return { dirty, ahead: n, risky: !!(dirty || n), lines };
}

// Session status from what the app knows about a terminal tab.
const ATTENTION = /(\(y\/n\)|\[y\/n\]|Do you want to (?:proceed|make this edit|create)|Allow (?:this|once|always)|Esc to cancel|❯\s*1\.\s*Yes|Press Enter to continue|password[^\n]*:\s*$)/i;
function sessionState(tab, now) {
  const t = now || Date.now();
  if (!tab.alive) return { id: 'done', label: 'завершена', rank: 3 };
  if (!tab.got) return { id: 'start', label: 'запускается', rank: 2 };
  if (ATTENTION.test(String(tab.tail || '').slice(-400)) && t - (tab.lastOut || 0) > 1500) return { id: 'ask', label: 'ждёт вашего ответа', rank: 0 };
  if (t - (tab.lastOut || 0) < 4000) return { id: 'busy', label: 'работает', rank: 1 };
  return { id: 'idle', label: 'ждёт ввода', rank: 2 };
}

function overview(tabs, now) {
  return (tabs || []).filter((t) => !t.web).map((t) => {
    const st = sessionState(t, now);
    return { id: t.id, kind: t.kind, title: t.title, dir: t.projDir || '', worktree: t.worktree || null, state: st, since: t.lastOut || 0 };
  }).sort((a, b) => a.state.rank - b.state.rank || (b.since - a.since));
}

// `git status --porcelain=v1 -z`: [{path, from?, kind, unstaged}]. A rename is followed by its old name as a separate field.
function parseStatus(out) {
  const f = String(out || '').split('\0'); const list = [];
  for (let i = 0; i < f.length; i++) {
    if (f[i].length < 4) continue;
    const x = f[i][0], y = f[i][1];
    const e = { path: f[i].slice(3), kind: x === '?' ? 'новый' : /U/.test(x + y) ? 'конфликт' : x === 'D' || y === 'D' ? 'удалён' : x === 'R' ? 'переименован' : x === 'A' ? 'добавлен' : 'изменён', unstaged: y !== ' ' };
    if (x === 'R' || x === 'C') { const from = f[++i]; if (x === 'R') e.from = from; }
    list.push(e);
  }
  return list;
}

module.exports = { parseStatus, slug, suggestBranch, isSafeBranch, worktreePath, addArgs, removeArgs, branchDeleteArgs, parseWorktreeList, ownWorktrees, isOurs, removalRisk, sessionState, overview, ATTENTION };
