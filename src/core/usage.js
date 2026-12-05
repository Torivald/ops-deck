'use strict';
// Token usage from a Claude Code session file (~/.claude/projects/*/*.jsonl). Local only, nothing is sent anywhere.
// One assistant message can appear on several lines (one per content block): count each message id once.

function parseUsage(text) {
  const seen = new Set(); const days = {};
  for (const line of String(text).split('\n')) {
    if (!line || line.indexOf('"usage"') < 0) continue;
    let o; try { o = JSON.parse(line); } catch (e) { continue; }
    const m = o && o.message; const u = m && m.usage;
    if (o.type !== 'assistant' || !u) continue;
    const id = m.id || o.uuid; if (id) { if (seen.has(id)) continue; seen.add(id); }
    const day = String(o.timestamp || '').slice(0, 10) || 'unknown';
    const model = String(m.model || 'unknown');
    const d = days[day] = days[day] || {};
    const t = d[model] = d[model] || { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, messages: 0 };
    t.input += u.input_tokens || 0; t.output += u.output_tokens || 0;
    t.cacheRead += u.cache_read_input_tokens || 0; t.cacheWrite += u.cache_creation_input_tokens || 0; t.messages++;
  }
  return days;
}

const sum = (a, b) => ({ input: a.input + b.input, output: a.output + b.output, cacheRead: a.cacheRead + b.cacheRead, cacheWrite: a.cacheWrite + b.cacheWrite, messages: a.messages + b.messages });
const ZERO = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, messages: 0 });

// items: [{ project, days }] -> { byDay:[{day,...}], byProject:[{project,...}], byModel:[{model,...}], total }
function aggregate(items, sinceDay) {
  const byDay = {}, byProject = {}, byModel = {}; let total = ZERO();
  for (const it of items) for (const [day, models] of Object.entries(it.days || {})) {
    if (sinceDay && day < sinceDay) continue;
    for (const [model, t] of Object.entries(models)) {
      byDay[day] = sum(byDay[day] || ZERO(), t); byProject[it.project] = sum(byProject[it.project] || ZERO(), t);
      byModel[model] = sum(byModel[model] || ZERO(), t); total = sum(total, t);
    }
  }
  const list = (o, k) => Object.entries(o).map(([key, v]) => ({ [k]: key, ...v })).sort((a, b) => (b.input + b.output + b.cacheWrite) - (a.input + a.output + a.cacheWrite));
  return { byDay: Object.entries(byDay).map(([day, v]) => ({ day, ...v })).sort((a, b) => a.day < b.day ? -1 : 1), byProject: list(byProject, 'project'), byModel: list(byModel, 'model'), total };
}

const fmt = (n) => n >= 1e9 ? (n / 1e9).toFixed(1) + ' млрд' : n >= 1e6 ? (n / 1e6).toFixed(1) + ' млн' : n >= 1e3 ? (n / 1e3).toFixed(1) + ' тыс' : String(n);

// First working folder written in the file (to name the project when the session list is not loaded).
function cwdOf(text) { const m = /"cwd":"((?:[^"\\]|\\.)*)"/.exec(String(text)); if (!m) return ''; try { return JSON.parse('"' + m[1] + '"'); } catch (e) { return m[1]; } }

module.exports = { cwdOf, parseUsage, aggregate, fmt };
