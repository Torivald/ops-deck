'use strict';
// Pure helpers for Claude Code session history (~/.claude/projects/<dir>/<id>.jsonl)
// and for user-defined projects (main folder + extra folders Claude may access).

function textOf(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.filter((c) => c && c.type === 'text').map((c) => c.text).join(' ');
  return '';
}

function cleanTitle(t) {
  t = String(t || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  return t.length > 90 ? t.slice(0, 87) + '…' : t;
}

// head: first lines of a jsonl file (string). Returns session summary or null.
function parseSessionHead(head, fileName, size, mtimeMs) {
  const m = /^(.+)\.jsonl$/.exec(fileName || '');
  const out = { id: m ? m[1] : fileName, cwd: '', title: '', started: 0, size: size || 0, mtime: mtimeMs || 0 };
  for (const line of String(head).split('\n')) {
    if (!line.trim()) continue;
    let o; try { o = JSON.parse(line); } catch (e) { continue; } // last line may be cut
    if (o.sessionId && !out.id) out.id = o.sessionId;
    if (o.cwd && !out.cwd) out.cwd = o.cwd;
    if (o.timestamp && !out.started) out.started = Date.parse(o.timestamp) || 0;
    if (o.type === 'summary' && o.summary && !out.title) out.title = cleanTitle(o.summary);
    if (!out.title && o.type === 'user' && o.message && !o.isMeta) {
      const t = cleanTitle(textOf(o.message.content));
      if (t && !t.startsWith('Caveat:') && !t.startsWith('[Request interrupted')) {
        if (!out.fallback) out.fallback = t;
        if (!t.startsWith('/') && t.length >= 12) out.title = t;
      }
    }
    if (out.title && out.cwd && out.started) break;
  }
  if (!out.id) return null;
  if (!out.title) out.title = out.fallback || '(без названия)';
  delete out.fallback;
  return out;
}

function groupByProject(sessions) {
  const map = new Map();
  for (const s of sessions) {
    const key = s.cwd || '(неизвестно)';
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(s);
  }
  for (const list of map.values()) list.sort((a, b) => (b.mtime || b.started) - (a.mtime || a.started));
  return [...map.entries()].map(([cwd, list]) => ({ cwd, sessions: list })).sort((a, b) => (b.sessions[0].mtime || 0) - (a.sessions[0].mtime || 0));
}

function searchSessions(sessions, q, pinned = {}) {
  q = String(q || '').trim().toLowerCase();
  const hit = (s) => !q || (s.title + ' ' + s.cwd + ' ' + s.id).toLowerCase().includes(q);
  return sessions.filter(hit).sort((a, b) => (pinned[b.id] ? 1 : 0) - (pinned[a.id] ? 1 : 0) || (b.mtime || 0) - (a.mtime || 0));
}

// Project = { id, name, dir, extraDirs[], provider, notes }
function addProject(state, { name, dir, extraDirs = [], provider = 'claude', notes = '', repo, promptFile }) {
  state.projects = state.projects || {};
  const id = 'p' + Math.random().toString(36).slice(2, 9);
  state.projects[id] = { id, name: name || dir, dir, extraDirs: [...new Set(extraDirs.filter(Boolean))], provider, notes, repo, promptFile };
  return id;
}

// Argument list for `claude` in a project; resume is optional session id.
function claudeArgs(project, resumeId) {
  const a = [];
  if (resumeId) a.push('--resume', resumeId);
  for (const d of project.extraDirs || []) a.push('--add-dir', d);
  return a;
}

// Claude Code writes {"type":"ai-title","aiTitle":"..."} records into the session file; the last one describes the work.
function lastAiTitle(text) {
  const re = /"type":"ai-title","aiTitle":"((?:[^"\\]|\\.)*)"/g;
  let m; let last = null;
  while ((m = re.exec(text))) last = m[1];
  if (last === null) return '';
  try { return cleanTitle(JSON.parse('"' + last + '"')); } catch (e) { return cleanTitle(last); }
}

// Whole-file parse: cwd/start/first prompt from the head, meaningful title from ai-title records.
function parseSession(full, fileName, size, mtimeMs) {
  const s = parseSessionHead(String(full).slice(0, 60000), fileName, size, mtimeMs);
  if (!s) return null;
  const ai = lastAiTitle(full);
  if (ai) { s.title = ai; s.ai = true; }
  return s;
}

// Stable key of a project folder: same folder written differently gives one key.
function projectKey(cwd) {
  return String(cwd || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase() || '~';
}

// Claude Code keeps a folder's sessions in ~/.claude/projects/<slug>, slug = the path with every non-alphanumeric character as '-'.
function claudeSlug(dir) { return String(dir || '').replace(/[\\/]+$/, '').replace(/[^a-zA-Z0-9]/g, '-'); }
// Moving a session to another project: every record's cwd (the old folder or a subfolder of it) points to the new folder,
// so Ops Deck groups it there and claude --resume runs in the new folder. Lines that are not JSON stay as they are.
function moveTranscript(text, from, to) {
  const key = projectKey(from); const target = String(to).replace(/[\\/]+$/, ''); const sep = /\\/.test(target) ? '\\' : '/';
  let changed = 0;
  const out = String(text).split('\n').map((line) => {
    if (!line.trim()) return line;
    let o; try { o = JSON.parse(line); } catch (e) { return line; }
    if (!o || typeof o.cwd !== 'string') return line;
    const k = projectKey(o.cwd);
    if (k !== key && !k.startsWith(key + '/')) return line;
    const rest = k.length > key.length ? o.cwd.replace(/\\/g, '/').replace(/\/+$/, '').slice(key.length).split('/').filter(Boolean) : [];
    o.cwd = [target, ...rest].join(sep);
    changed++; return JSON.stringify(o);
  });
  return { text: out.join('\n'), changed };
}

module.exports = { parseSessionHead, groupByProject, searchSessions, addProject, claudeArgs, lastAiTitle, parseSession, projectKey, claudeSlug, moveTranscript };
