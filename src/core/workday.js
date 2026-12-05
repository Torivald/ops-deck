'use strict';
// Worklog summary: how long the user worked per Jira task, estimated from local Claude sessions (+ GitLab push events),
// shown as an editable draft. Nothing is written to Jira from here; publishing is the user's button (see app.js).

const KEY_RE = /\b([A-Z][A-Z0-9]{1,9}-\d{1,6})\b/g;
// Look like Jira keys but are not.
const NOT_KEYS = new Set(['UTF', 'SHA', 'CVE', 'TLS', 'AES', 'RSA', 'ISO', 'RFC', 'HTTP', 'MD', 'SSL', 'GPT', 'LLM', 'PEP', 'IPV', 'X', 'CPU', 'TCP', 'UDP', 'ECDSA', 'ED', 'CVSS', 'CWE', 'AWS', 'USB', 'PCI', 'NTFS', 'WSL', 'COM', 'LPT']);

function findKeys(text, allow) {
  const out = {}; KEY_RE.lastIndex = 0; let m;
  while ((m = KEY_RE.exec(String(text || '')))) {
    const k = m[1]; const prefix = k.split('-')[0];
    if (NOT_KEYS.has(prefix)) continue;
    if (allow && allow.length && !allow.includes(prefix)) continue;
    out[k] = (out[k] || 0) + 1;
  }
  return out;
}

function textOf(c) { return typeof c === 'string' ? c : Array.isArray(c) ? c.filter((x) => x && x.type === 'text').map((x) => x.text).join('\n') : ''; }

// One session file -> { cwd, ts:[ms], keys:{KEY:weight}, titles:[...] }. Keys count from the user's own messages (weight 1) and the git branch (weight 3).
function parseActivity(text, allow) {
  const ts = []; const keys = {}; const titles = []; let cwd = '';
  for (const line of String(text).split('\n')) {
    if (!line) continue;
    const t = /"timestamp":"([^"]+)"/.exec(line); if (t) { const ms = Date.parse(t[1]); if (!isNaN(ms)) ts.push(ms); }
    if (line.indexOf('"type":"user"') >= 0 || line.indexOf('"gitBranch"') >= 0 || line.indexOf('ai-title') >= 0) {
      let o; try { o = JSON.parse(line); } catch (e) { continue; }
      if (!cwd && o.cwd) cwd = o.cwd;
      if (o.type === 'ai-title' && o.aiTitle) titles.push(String(o.aiTitle));
      if (o.gitBranch) for (const [k, n] of Object.entries(findKeys(o.gitBranch, allow))) keys[k] = Math.max(keys[k] || 0, 3 * n);
      if (o.type === 'user' && o.message && !o.isMeta) for (const [k, n] of Object.entries(findKeys(textOf(o.message.content).slice(0, 4000), allow))) keys[k] = (keys[k] || 0) + n;
    }
  }
  ts.sort((a, b) => a - b);
  return { cwd, ts, keys, titles: [...new Set(titles)].slice(-3) };
}

const pad = (n) => String(n).padStart(2, '0');
const localDay = (ms) => { const d = new Date(ms); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };

// Active minutes per day: gaps up to gapMin count as work, longer gaps are a break. Every burst gets `leadMin` extra for the thinking before its first message.
function activeByDay(ts, { gapMin = 15, leadMin = 3, dayOf = localDay } = {}) {
  const out = {}; if (!ts.length) return out;
  const add = (ms, min) => { const d = dayOf(ms); out[d] = (out[d] || 0) + min; };
  add(ts[0], leadMin);
  for (let i = 1; i < ts.length; i++) {
    const gap = (ts[i] - ts[i - 1]) / 60000;
    if (gap <= gapMin) add(ts[i - 1], gap); else add(ts[i], leadMin);
  }
  return out;
}

// sessions: [{ id, cwd, title, ts, keys, titles }]; evidence: [{ key, title }] (commits, pushes). -> { tasks:{KEY:{minutes,notes[]}}, none:{minutes,notes[]}, total }
function summarize(sessions, days, opts = {}) {
  const want = new Set(days); const tasks = {}; const none = { minutes: 0, notes: [] };
  const put = (k, min, note) => { const t = k ? (tasks[k] = tasks[k] || { minutes: 0, notes: [] }) : none; t.minutes += min; if (note && !t.notes.includes(note)) t.notes.push(note); };
  for (const s of sessions) {
    const byDay = activeByDay(s.ts || [], opts); let m = 0; for (const [d, v] of Object.entries(byDay)) if (want.has(d)) m += v;
    if (m <= 0) continue;
    const keys = Object.entries(s.keys || {}); const w = keys.reduce((a, [, n]) => a + n, 0);
    const note = (s.titles && s.titles[s.titles.length - 1]) || s.title || '';
    if (!w) put(null, m, note); else for (const [k, n] of keys) put(k, m * n / w, note);
  }
  for (const e of opts.evidence || []) { if (e.key) put(e.key, 0, e.title); }
  const total = Object.values(tasks).reduce((a, t) => a + t.minutes, 0) + none.minutes;
  return { tasks, none, total };
}

// Rounds to the step while preserving the (rounded) total: floor everything, give the leftover steps to the biggest remainders.
function roundTo(minutesByKey, step = 15) {
  const keys = Object.keys(minutesByKey); const total = keys.reduce((a, k) => a + minutesByKey[k], 0);
  const goal = Math.round(total / step) * step; const out = {}; let used = 0; const rem = [];
  for (const k of keys) { const f = Math.floor(minutesByKey[k] / step) * step; out[k] = f; used += f; rem.push([k, minutesByKey[k] - f]); }
  rem.sort((a, b) => b[1] - a[1]);
  let left = Math.round((goal - used) / step);
  for (const [k] of rem) { if (left <= 0) break; out[k] += step; left--; }
  return out;
}

const fmtMin = (m) => { m = Math.round(m); const h = Math.floor(m / 60), r = m % 60; return h ? h + ' ч' + (r ? ' ' + r + ' мин' : '') : r + ' мин'; };

// Draft rows for the editable table: [{ key, minutes, desc }]; the row without a key is 'Без задачи' (for manual sorting).
function draftRows(sum, step = 15, jiraSummaries = {}) {
  const all = {}; for (const [k, t] of Object.entries(sum.tasks)) all[k] = t.minutes; if (sum.none.minutes) all[''] = sum.none.minutes;
  const r = roundTo(all, step); const rows = [];
  for (const [k, minutes] of Object.entries(r)) {
    if (!minutes) continue;
    const t = k ? sum.tasks[k] : sum.none; const notes = (t.notes || []).filter(Boolean);
    rows.push({ key: k, minutes, desc: notes.length ? notes.join('; ') : '', summary: jiraSummaries[k] || '' });
  }
  return rows.sort((a, b) => (a.key === '') - (b.key === '') || b.minutes - a.minutes);
}

// ---- Jira requests (REST v2, Jira Server/DC) ----
const jiraStarted = (ms) => { const d = new Date(ms); const o = -d.getTimezoneOffset(); const s = o >= 0 ? '+' : '-'; const a = Math.abs(o);
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':00.000' + s + pad(Math.floor(a / 60)) + pad(a % 60); };
const jira = {
  issue: (key) => ({ method: 'GET', path: '/issue/' + encodeURIComponent(key) + '?fields=summary,status,project' }),
  search: (jql, max = 50) => ({ method: 'GET', path: '/search?maxResults=' + max + '&fields=summary,status,created,resolutiondate&jql=' + encodeURIComponent(jql) }),
  count: (jql) => ({ method: 'GET', path: '/search?maxResults=0&fields=key&jql=' + encodeURIComponent(jql) }),
  addWorklog: (key, minutes, startedMs, comment) => ({ method: 'POST', path: '/issue/' + encodeURIComponent(key) + '/worklog', body: { timeSpentSeconds: Math.round(minutes * 60), started: jiraStarted(startedMs), comment: String(comment || '') } }),
  deleteWorklog: (key, id) => ({ method: 'DELETE', path: '/issue/' + encodeURIComponent(key) + '/worklog/' + encodeURIComponent(id) }),
};

// Backlog dynamics for the "workload grows" argument: created vs resolved per month and the open queue.
function backlogJql(project, from, to) {
  const p = 'project = "' + String(project).replace(/"/g, '') + '"';
  return { created: `${p} AND created >= "${from}" AND created < "${to}"`, resolved: `${p} AND resolved >= "${from}" AND resolved < "${to}"`, openAt: `${p} AND created < "${to}" AND (resolution is EMPTY OR resolved >= "${to}")` };
}

module.exports = { KEY_RE, findKeys, parseActivity, activeByDay, summarize, roundTo, draftRows, fmtMin, localDay, jira, jiraStarted, backlogJql };
