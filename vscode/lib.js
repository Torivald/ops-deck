'use strict';
// Pure helpers of the Ops Deck companion extension (no VS Code API), tested with node --test.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');

// "git@git.example.com:group/sub/project.git", "https://git.example.com/group/project", "ssh://git@host:2222/group/project.git" -> { host, project }
function parseRemote(url) {
  const s = String(url || '').trim(); let m;
  if ((m = /^[\w.-]+@([\w.-]+):(?!\/\/)(.+?)(?:\.git)?\/?$/.exec(s))) return { host: m[1].toLowerCase(), project: m[2] };
  if ((m = /^(?:https?|ssh|git):\/\/(?:[^@/]+@)?([\w.-]+)(?::\d+)?\/(.+?)(?:\.git)?\/?$/.exec(s))) return { host: m[1].toLowerCase(), project: m[2] };
  return null;
}
// Jira key in a branch name or commit text: the first KEY-123, limited to the given project prefixes when set.
function keyFromText(text, prefixes = []) {
  const re = /\b([A-Z][A-Z0-9]{1,9})-(\d{1,6})\b/g; let m;
  while ((m = re.exec(String(text || '')))) { if (!prefixes.length || prefixes.includes(m[1])) return m[1] + '-' + m[2]; }
  return '';
}
// Which integration of integrations.json serves a remote host (url host equals the remote host), by kind.
function integrationFor(list, kind, host) {
  const items = (list || []).filter((i) => i.kind === kind && !i.revoked);
  const h = String(host || '').toLowerCase();
  const byHost = items.find((i) => { try { return new URL(i.url).host.toLowerCase() === h; } catch (e) { return false; } });
  return byHost || (items.length === 1 ? items[0] : null);
}
function brokerDir(custom) { return custom || path.join(os.homedir(), '.ops-deck', 'broker'); }
function readIntegrations(dir) { try { const j = JSON.parse(fs.readFileSync(path.join(dir, 'integrations.json'), 'utf8')); return Array.isArray(j) ? j : j.integrations || []; } catch (e) { return []; } }

// Same file protocol as the MCP broker used by Claude: a request file, then a response file written by the app after policy checks and, where needed, the user's approval.
async function call(dir, { provider, action, integration, args }, { waitMs = 300000, cwd = process.cwd() } = {}) {
  const req = path.join(dir, 'requests'), res = path.join(dir, 'responses'); fs.mkdirSync(req, { recursive: true });
  const id = crypto.randomUUID(); const tmp = path.join(req, id + '.tmp');
  fs.writeFileSync(tmp, JSON.stringify({ id, kind: 'integration', provider, action, integration, args: args || {}, cwd, ts: Date.now() }));
  fs.renameSync(tmp, path.join(req, id + '.json'));
  const out = path.join(res, id + '.json'); const until = Date.now() + waitMs;
  while (Date.now() < until) {
    if (fs.existsSync(out)) {
      let r; try { r = JSON.parse(fs.readFileSync(out, 'utf8')); } catch (e) { await new Promise((ok) => setTimeout(ok, 100)); continue; }
      try { fs.unlinkSync(out); } catch (e) { /* ignore */ } try { fs.unlinkSync(path.join(req, id + '.json')); } catch (e) { /* ignore */ }
      return r;
    }
    await new Promise((ok) => setTimeout(ok, 300));
  }
  try { fs.unlinkSync(path.join(req, id + '.json')); } catch (e) { /* ignore */ }
  return { status: 'timeout', reason: 'Ops Deck не ответил: запущено ли приложение и подтвердили ли вы запрос?' };
}

module.exports = { parseRemote, keyFromText, integrationFor, brokerDir, readIntegrations, call };
