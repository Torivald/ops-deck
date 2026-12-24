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
// The Claude Code session list still holds an open PTY even when every chat
// is completed. Identify its chrome before interpreting any transcript text.
function claudeOverview(lines) {
  const banner = lines.slice(0, 12).map(line => line.trim());
  if (!banner.some(line => /\bClaude Code v\d+\.\d+/i.test(line))) return null;
  const hint = banner.findIndex(line => /enter to open.*esc to return.*(?:ctrl\+c|control\+c).*exit/i.test(line));
  if (hint < 0) return null;
  const counts = banner.slice(0, hint).find(line => /^(?:\d+\s+[\p{L} ]+\s*[·|,]?\s*)+$/u.test(line));
  if (!counts) return 'unknown';
  const states = [...counts.matchAll(/(\d+)\s+([\p{L}][\p{L} ]*)/giu)].filter((match) => Number(match[1]) > 0);
  let awaiting = 0;
  for (const [, count, label] of states) {
    const state = label.trim().toLowerCase();
    if (state === 'awaiting input' || state === 'needs input') awaiting += Number(count);
    else if (!['completed', 'done', 'stopped'].includes(state)) return 'active';
  }
  if (!awaiting) return 'completed';

  // Claude sometimes lists a chat under Needs input with the explicit
  // placeholder "No response requested." in its status column.
  const rows = lines.slice(hint + 1);
  const start = rows.findIndex(line => /^\s*Needs input\s*$/i.test(line));
  if (start < 0) return 'active';
  let placeholders = 0;
  for (const row of rows.slice(start + 1)) {
    if (/^\s*(?:Completed|Running|Working|Stopped|Failed|Paused|Queued)\s*$/i.test(row)) break;
    if (/\s{2,}No response requested\.(?:\s*$|\s{2,}\S)/i.test(row)) placeholders++;
  }
  return placeholders === awaiting ? 'no-request' : 'active';
}
// Require the elapsed-time footer and an empty native input prompt on the
// current screen. Raw PTY chunks can contain erased text from another view.
function claudeFinished(screen) {
  return /(?:^|\n)\s*[✻✶✳✽✢·*]\s*[a-z]+\s+for\s+\d+[hms]\b[^❯]{0,240}(?:^|\n)\s*❯\s*(?=\n|$)/im.test(screen);
}
function sessionState(tab, now) {
  const t = now || Date.now();
  if (!tab.alive) return { id: 'done', label: 'завершена', rank: 3 };
  if (!tab.got) return { id: 'start', label: 'запускается', rank: 2 };
  const claude = tab.kind === 'claude' && (!tab.cli || tab.cli === 'claude');
  if (claude && tab.claudeOverview === 'completed') return { id: 'overview', label: 'все диалоги завершены', rank: 2 };
  if (claude && tab.claudeOverview === 'no-request') return { id: 'overview', label: 'ввод не запрошен', rank: 2 };
  if (claude && tab.claudeOverview === 'unknown') return { id: 'quiet', label: 'список диалогов', rank: 2 };
  if (claude && tab.claudeOverview === 'active') return { id: 'busy', label: 'есть фоновые диалоги', rank: 1 };
  const screen = tab.statusScreen ?? String(tab.tail || '').slice(-400);
  if (claude && /esc\s+to\s+interrupt|ctrl\+c\s+to\s+interrupt/i.test(screen)) return { id: 'busy', label: 'работает', rank: 1 };
  if (ATTENTION.test(screen) && t - (tab.lastOut || 0) > 1500) return { id: 'ask', label: 'ждёт вашего ответа', rank: 0 };
  if (t - (tab.lastOut || 0) < 4000) return { id: 'busy', label: 'работает', rank: 1 };
  if (claude && !claudeFinished(screen)) return { id: 'quiet', label: 'нет нового вывода', rank: 2 };
  return { id: 'idle', label: 'ждёт ввода', rank: 2 };
}
function tabNeedsCloseWarning(tab, now) {
  if (!tab.alive || !tab.pty || tab.kind === 'web') return false;
  if (tab.kind !== 'claude' || (tab.cli && tab.cli !== 'claude')) return true;
  return !['overview', 'idle'].includes(sessionState(tab, now).id);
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
    if (f[i].length < 4 || f[i].startsWith('## ')) continue; // "## branch…" is the header of `status -b`
    const x = f[i][0], y = f[i][1];
    const e = { path: f[i].slice(3), xy: x + y, kind: x === '?' ? 'новый' : /U/.test(x + y) ? 'конфликт' : x === 'D' || y === 'D' ? 'удалён' : x === 'R' ? 'переименован' : x === 'A' ? 'добавлен' : 'изменён', unstaged: y !== ' ' };
    if (x === 'R' || x === 'C') { const from = f[++i]; if (x === 'R') e.from = from; }
    list.push(e);
  }
  return list;
}

// `git status --porcelain -b -z` -> what the repository list shows as badges: changed files, conflicts, commits ahead/behind the server.
const CONFLICT_XY = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU']);
function statusSummary(out) {
  const f = String(out || '').split('\0');
  const s = { branch: '', upstream: '', ahead: 0, behind: 0, gone: false, changed: 0, staged: 0, untracked: 0, conflicts: 0 };
  for (let i = 0; i < f.length; i++) {
    const x = f[i]; if (!x) continue;
    if (x.startsWith('## ')) {
      const m = /^## (?:No commits yet on |Initial commit on )?(.+?)(?:\.\.\.(\S+))?(?: \[(.+)\])?$/.exec(x); if (!m) continue;
      s.branch = /^HEAD \(no branch\)$/.test(m[1]) ? '' : m[1]; s.upstream = m[2] || '';
      const a = /ahead (\d+)/.exec(m[3] || ''); const b = /behind (\d+)/.exec(m[3] || '');
      s.ahead = a ? +a[1] : 0; s.behind = b ? +b[1] : 0; s.gone = /gone/.test(m[3] || '');
      continue;
    }
    if (x.length < 4) continue;
    const xy = x.slice(0, 2);
    if (xy === '!!') continue;
    if (xy[0] === 'R' || xy[0] === 'C') i++; // the old name follows as its own field
    if (xy === '??') { s.untracked++; s.changed++; continue; }
    if (CONFLICT_XY.has(xy)) { s.conflicts++; continue; }
    s.changed++; if (xy[0] !== ' ') s.staged++;
  }
  return s;
}

// Names Windows cannot create (a repository made on Linux may hold them): reserved characters, a trailing dot or space, device names.
function isWinInvalidPath(p) {
  return String(p).split('/').some((s) => /[<>:"|?*\\\x00-\x1f]|[. ]$/.test(s) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9]|conin\$|conout\$) *(\.|$)/i.test(s));
}

// `git for-each-ref --format=BRANCH_FORMAT refs/heads refs/remotes` -> local branches, then server branches with no local one.
const BRANCH_FORMAT = '%(refname)%09%(HEAD)%09%(symref)';
function parseBranches(out) {
  const local = []; const remote = [];
  for (const line of String(out || '').split(/\r?\n/)) {
    const [ref, head, symref] = line.split('\t');
    if (!ref || symref) continue; // origin/HEAD only points at another branch
    if (ref.startsWith('refs/heads/')) local.push({ name: ref.slice(11), current: head === '*' });
    else if (ref.startsWith('refs/remotes/')) remote.push({ name: ref.slice(13), remote: true });
  }
  const have = new Set(local.map((b) => b.name));
  return [...local, ...remote.filter((b) => !have.has(b.name.slice(b.name.indexOf('/') + 1)))];
}


// ---- cloning: name from the address, safe address, argument list ----
// A leading "-" would be read by git as an option (--upload-pack=… runs a command), so such addresses are refused and "--" precedes them.
function isSafeCloneUrl(u) { const s = String(u || '').trim(); return !!s && !/^-/.test(s) && !/[\s\x00-\x1f]/.test(s) && s.length < 1000 && /^(?:[a-z][a-z0-9+.-]*:\/\/|[^\s:@\/]+@[^\s:]+:|[\/~.]|[A-Za-z]:[\\\/])/i.test(s); }
function repoNameFromUrl(u) {
  const s = String(u || '').trim().replace(/[\\/]+$/, '').replace(/\.git$/i, '');
  const n = s.split(/[\\/:]/).pop() || '';
  return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(n) && !n.includes('..') ? n : '';
}
const cloneArgs = (url, dest) => ['clone', '-c', 'core.autocrlf=input', '--', String(url).trim(), dest];
const joinRepoPath = (root, name) => String(root || '').replace(/[\\/]+$/, '') + '/' + name;

module.exports = { isSafeCloneUrl, repoNameFromUrl, cloneArgs, joinRepoPath, BRANCH_FORMAT, parseBranches, isWinInvalidPath, parseStatus, statusSummary, slug, suggestBranch, isSafeBranch, worktreePath, addArgs, removeArgs, branchDeleteArgs, parseWorktreeList, ownWorktrees, isOurs, removalRisk, claudeOverview, sessionState, tabNeedsCloseWarning, overview, ATTENTION };
