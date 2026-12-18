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

/* ---------- Antigravity CLI (`agy`) session discovery and parsing ---------- */

function parseSizeBytes(s) {
  const m = /^(\d+(?:\.\d+)?)\s*([KMGT]?)B$/i.exec(String(s || '').trim());
  if (!m) return 0;
  const mult = { '': 1, K: 1024, M: 1048576, G: 1073741824, T: 1099511627776 }[m[2].toUpperCase()] || 1;
  return Math.round(parseFloat(m[1]) * mult);
}

// Output of `agy conversations list --limit 200 --sort age`
function parseAgyConversations(out) {
  const res = [];
  for (const raw of String(out || '').split(/\r?\n/)) {
    const line = raw.trim();
    const m = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\s+(\d+(?:\.\d+)?\s*[KMGT]?B)\s+(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2})\s+(\S+)\s*(.*)$/i.exec(line);
    if (!m) continue;
    const mtime = Date.parse(m[3].replace(' ', 'T')) || 0;
    res.push({ id: m[1], cli: 'agy', size: parseSizeBytes(m[2]), mtime, status: m[4], title: cleanTitle(m[5] || '') });
  }
  return res;
}

// ~/.gemini/antigravity-cli/annotations/<id>.pbtxt -> title:"..."
function parseAgyAnnotationTitle(pbtxt) {
  const m = /title\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(String(pbtxt || ''));
  if (!m) return '';
  try { return cleanTitle(JSON.parse('"' + m[1] + '"')); } catch (e) { return cleanTitle(m[1]); }
}

// ~/.gemini/antigravity-cli/history.jsonl -> [{ display, timestamp, workspace }]
function parseAgyHistory(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    if (!line.trim()) continue;
    let o; try { o = JSON.parse(line); } catch (e) { continue; }
    if (o && o.workspace) out.push({ display: String(o.display || '').trim(), timestamp: Number(o.timestamp) || 0, workspace: String(o.workspace).trim() });
  }
  return out;
}

function stripAgyPrompt(raw) {
  let s = String(raw || '');
  const m = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i.exec(s);
  if (m) s = m[1];
  s = s.replace(/<(?:ADDITIONAL_METADATA|USER_SETTINGS_CHANGE)>[\s\S]*?<\/(?:ADDITIONAL_METADATA|USER_SETTINGS_CHANGE)>/gi, '');
  return s.trim();
}

function inferCwdFromPaths(paths) {
  const cleaned = [];
  for (const raw of paths) {
    const p = String(raw || '').trim().replace(/^"|"$/g, '');
    if (!p || /[\\/]\.gemini[\\/]/i.test(p) || /[\\/]AppData[\\/]/i.test(p)) continue;
    if (!/^([A-Za-z]:[\\/]|\/)/.test(p)) continue;
    const dir = p.replace(/[\\/][^\\/]+$/, '');
    if (dir && dir.length > 3) cleaned.push(dir);
  }
  if (!cleaned.length) return '';
  const sep = /\\/.test(cleaned[0]) ? '\\' : '/';
  const parts = cleaned.map((d) => d.replace(/\\/g, '/').split('/').filter(Boolean));
  let common = parts[0];
  for (const p of parts.slice(1)) {
    let i = 0;
    while (i < common.length && i < p.length && common[i].toLowerCase() === p[i].toLowerCase()) i++;
    common = common.slice(0, i);
  }
  if (common.length < 2) return cleaned[0];
  const joined = (cleaned[0].startsWith('/') ? '/' : '') + common.join(sep);
  return joined;
}

// Parse an Antigravity CLI transcript (~/.gemini/antigravity-cli/brain/<id>/.system_generated/logs/transcript.jsonl).
function parseAgySession(full, { id, title = '', size = 0, mtimeMs = 0, history = [], knownCwd = '' } = {}) {
  if (!id) return null;
  let started = 0; let firstPrompt = ''; let model = ''; const paths = [];
  for (const line of String(full || '').split('\n')) {
    if (!line.trim()) continue;
    let o; try { o = JSON.parse(line); } catch (e) { continue; }
    if (o.created_at && !started) started = Date.parse(o.created_at) || 0;
    if (o.type === 'USER_INPUT' && !firstPrompt && o.content) {
      const t = stripAgyPrompt(o.content);
      if (t) firstPrompt = t;
    }
    if (o.type === 'PLANNER_RESPONSE') {
      if (o.model) model = o.model;
      if (Array.isArray(o.tool_calls)) {
        for (const tc of o.tool_calls) {
          const rawP = tc && tc.args && (tc.args.Path || tc.args.path || tc.args.file_path);
          if (rawP) {
            let u = String(rawP);
            if (u.startsWith('"') && u.endsWith('"')) { try { u = JSON.parse(u); } catch (e) { u = u.slice(1, -1); } }
            paths.push(u);
          }
        }
      }
    }
  }
  let cwd = String(knownCwd || '').trim();
  if (!cwd && firstPrompt && history && history.length) {
    const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const fp = norm(firstPrompt);
    const hit = history.find((h) => h.display && (norm(h.display) === fp || fp.startsWith(norm(h.display).slice(0, 60)) && norm(h.display).length >= 8));
    if (hit) cwd = hit.workspace;
  }
  if (!cwd && paths.length) cwd = inferCwdFromPaths(paths);
  const finalTitle = cleanTitle(title) || cleanTitle(firstPrompt) || '(без названия)';
  return { id, cli: 'agy', cwd, title: finalTitle, started, size: size || 0, mtime: mtimeMs || started || 0, model, ai: !!title };
}

/* ---------- OpenCode CLI (`opencode`) session discovery ---------- */
// Parses `opencode session list --max-count 200 --format json` (JSON array or table fallback).
function parseOpencodeSessions(raw) {
  const s = String(raw || '').trim();
  if (!s) return [];
  try {
    const j = JSON.parse(s);
    const arr = Array.isArray(j) ? j : (Array.isArray(j && j.sessions) ? j.sessions : []);
    if (arr.length) {
      return arr.map((x) => {
        if (!x || !x.id) return null;
        const t = x.time || {};
        const created = Number(t.created || x.created || x.createdAt || 0) || (typeof x.created === 'string' ? Date.parse(x.created) || 0 : 0);
        const updated = Number(t.updated || x.updated || x.updatedAt || 0) || (typeof x.updated === 'string' ? Date.parse(x.updated) || 0 : 0);
        return {
          id: String(x.id),
          cli: 'opencode',
          cwd: String(x.directory || x.cwd || x.path || '').trim(),
          title: cleanTitle(x.title || x.name || '') || '(без названия)',
          started: created,
          mtime: updated || created || 0,
          size: 0,
          model: String(x.model || '').trim(),
          ai: !!x.title,
        };
      }).filter(Boolean);
    }
  } catch (e) { /* try plain text fallback */ }
  const out = [];
  for (const line of s.split(/\r?\n/)) {
    const m = /^(ses_[A-Za-z0-9_-]+)\s+(.+?)\s+(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2})?)/.exec(line.trim());
    if (!m) continue;
    const ts = Date.parse(m[3].replace(' ', 'T')) || 0;
    out.push({ id: m[1], cli: 'opencode', cwd: '', title: cleanTitle(m[2]) || '(без названия)', started: ts, mtime: ts, size: 0, model: '', ai: true });
  }
  return out;
}

function displayTitle(s, customNames) {
  if (!s) return '';
  const custom = customNames && s.id ? String(customNames[s.id] || '').trim() : '';
  return custom || s.title || '(без названия)';
}

function filterAndSortSessions(items, opts) {
  const o = opts || {};
  const q = String(o.query || '').trim().toLowerCase();
  const provider = String(o.provider || '').trim().toLowerCase();
  const days = Number(o.periodDays) || 0;
  const since = days > 0 ? (Number(o.now) || Date.now()) - days * 86400e3 : 0;
  const pinned = o.pinned || {};
  const customNames = o.customNames || {};
  const liveIds = o.liveIds || null;
  const onlyPinned = !!o.onlyPinned;
  const onlyLive = !!o.onlyLive;
  const sortBy = String(o.sortBy || 'mtime_desc');

  const getS = (it) => (it && it.s ? it.s : it);
  const getProj = (it) => (it && it.v && it.v.name ? it.v.name : '');

  const filtered = (items || []).filter((it) => {
    const s = getS(it);
    if (!s) return false;
    const cli = s.cli || 'claude';
    if (provider && cli !== provider) return false;
    if (onlyPinned && !pinned[s.id]) return false;
    if (onlyLive && (!liveIds || !liveIds.has(s.id))) return false;
    const ts = s.mtime || s.started || 0;
    if (since && ts && ts < since) return false;
    if (q) {
      const hay = [displayTitle(s, customNames), s.title, s.cwd, getProj(it), s.id, s.model, cli].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const pinRank = (s) => (o.ignorePinned ? 0 : (pinned[s.id] ? 1 : 0));
  filtered.sort((a, b) => {
    const sa = getS(a); const sb = getS(b);
    const pr = pinRank(sb) - pinRank(sa);
    if (pr) return pr;
    if (sortBy === 'mtime_asc') return (sa.mtime || sa.started || 0) - (sb.mtime || sb.started || 0);
    if (sortBy === 'started_desc') return (sb.started || sb.mtime || 0) - (sa.started || sa.mtime || 0);
    if (sortBy === 'started_asc') return (sa.started || sa.mtime || 0) - (sb.started || sb.mtime || 0);
    if (sortBy === 'title_asc') return displayTitle(sa, customNames).localeCompare(displayTitle(sb, customNames), 'ru');
    if (sortBy === 'project_asc') return getProj(a).localeCompare(getProj(b), 'ru') || (sb.mtime || 0) - (sa.mtime || 0);
    return (sb.mtime || sb.started || 0) - (sa.mtime || sa.started || 0);
  });
  return filtered;
}

module.exports = {
  parseSessionHead, groupByProject, searchSessions, displayTitle, filterAndSortSessions, addProject, claudeArgs, lastAiTitle, parseSession,
  projectKey, claudeSlug, moveTranscript,
  parseAgyConversations, parseAgyAnnotationTitle, parseAgyHistory, parseAgySession,
  parseOpencodeSessions,
};
