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
      if (t && !t.startsWith('Caveat:') && !t.startsWith('[Request interrupted')) out.title = t;
    }
    if (out.title && out.cwd && out.started) break;
  }
  if (!out.id) return null;
  if (!out.title) out.title = '(без названия)';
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

module.exports = { parseSessionHead, groupByProject, searchSessions, addProject, claudeArgs };
