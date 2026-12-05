'use strict';
// Ansible panel core: inventory (ini) parser, command builder, runner wrappers
// (local / docker image / wsl / ssh host), prod protection, output parser. No I/O.

const q = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";

// ---- inventory (ini) ----
function parseInventory(text) {
  const groups = {}; const hostVars = {}; const groupVars = {};
  let cur = 'ungrouped'; let kind = 'hosts';
  const g = (n) => groups[n] || (groups[n] = { hosts: [], children: [] });
  g('ungrouped');
  for (let raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/\s+#.*$/, '').trim();
    if (!line || line[0] === '#' || line[0] === ';') continue;
    const m = /^\[([^\]:]+)(?::(vars|children))?\]$/.exec(line);
    if (m) { cur = m[1]; kind = m[2] || 'hosts'; g(cur); continue; }
    if (kind === 'children') { g(cur).children.push(line); g(line); continue; }
    if (kind === 'vars') { const i = line.indexOf('='); if (i > 0) (groupVars[cur] = groupVars[cur] || {})[line.slice(0, i).trim()] = line.slice(i + 1).trim(); continue; }
    const parts = line.match(/(?:[^\s"'\[]+|\[[^\]]*\]|"[^"]*"|'[^']*')+/g) || [];
    const name = parts[0]; if (!name) continue;
    if (!g(cur).hosts.includes(name)) g(cur).hosts.push(name);
    const v = hostVars[name] || (hostVars[name] = {});
    for (const kv of parts.slice(1)) { const i = kv.indexOf('='); if (i > 0) v[kv.slice(0, i)] = kv.slice(i + 1).replace(/^["']|["']$/g, ''); }
  }
  return { groups, hostVars, groupVars };
}
function groupHosts(inv, name, seen) {
  seen = seen || new Set(); if (seen.has(name) || !inv.groups[name]) return []; seen.add(name);
  const out = new Set(inv.groups[name].hosts);
  for (const c of inv.groups[name].children) for (const h of groupHosts(inv, c, seen)) out.add(h);
  return [...out];
}
function graph(inv) {
  const children = new Set(Object.values(inv.groups).flatMap((x) => x.children));
  const lines = [];
  if (!inv.groups.all) inv.groups.all = { hosts: [], children: [] };
  const walk = (n, d, seen) => { lines.push('  '.repeat(d) + '|--@' + n + ':'); if (seen.has(n)) return; seen = new Set([...seen, n]); for (const c of inv.groups[n].children) walk(c, d + 1, seen); for (const h of inv.groups[n].hosts) lines.push('  '.repeat(d + 1) + '|--' + h); };
  walk('all', 0, new Set());
  for (const h of inv.groups.ungrouped ? inv.groups.ungrouped.hosts : []) lines.push('  |--' + h);
  for (const n of Object.keys(inv.groups)) if (n !== 'all' && n !== 'ungrouped' && !children.has(n)) walk(n, 1, new Set(['all']));
  return lines.join('\n');
}

// ---- playbook scan ----
// tags from `tags: a, b`, `tags: [a, b]`, `{role: x, tags: "a, b"}` and `- tags: x` lines
function scanTags(text) {
  const out = new Set();
  for (const m of String(text || '').matchAll(/\btags:\s*(\[[^\]]*\]|"[^"]*"|'[^']*'|[^\n}#]+)/g)) {
    for (let t of m[1].replace(/^[\["']|[\]"']$/g, '').split(',')) { t = t.trim().replace(/^["']|["']$/g, ''); if (t && /^[\w.-]+$/.test(t)) out.add(t); }
  }
  return [...out].sort();
}
// "hosts: '{{ hosts_target | default([]) }}'" -> variable the user must supply
function requiredVars(text) {
  const m = /^\s*-?\s*hosts:\s*['"]?\{\{\s*([A-Za-z_]\w*)/m.exec(String(text || ''));
  return m ? [m[1]] : [];
}
// ready-made command lines kept in comments ("# ansible-playbook ...")
function howtoLines(text) {
  return String(text || '').split(/\r?\n/).map((l) => l.replace(/^\s*#\s?/, '')).filter((l) => /^ansible-playbook\s/.test(l)).map((l) => l.trim());
}

// ---- command ----
const MODES = ['run', 'check', 'checkdiff'];
function validToken(s) { return typeof s === 'string' && s !== '' && !/[\r\n\0]/.test(s); }
// p: {playbook, inventory, limit, tags[], skipTags[], mode, verbosity 0-4, extraVars{}, extraVarsFiles[], startAt, step, forks, become, serial, vaultFile, askVault, askBecome}
function buildArgv(p) {
  if (!p || !validToken(p.playbook)) throw new Error('playbook required');
  const a = ['ansible-playbook', p.playbook];
  if (p.inventory) a.push('-i', p.inventory);
  if (p.limit) a.push('--limit', p.limit);
  if (p.tags && p.tags.length) a.push('--tags', p.tags.join(','));
  if (p.skipTags && p.skipTags.length) a.push('--skip-tags', p.skipTags.join(','));
  if (p.mode === 'check') a.push('--check');
  else if (p.mode === 'checkdiff') a.push('--check', '--diff');
  else if (p.mode === 'diff') a.push('--diff');
  if (p.verbosity > 0) a.push('-' + 'v'.repeat(Math.min(4, p.verbosity)));
  for (const [k, v] of Object.entries(p.extraVars || {})) { if (!/^[A-Za-z_]\w*$/.test(k) || !validToken(String(v))) throw new Error('bad extra var ' + k); a.push('-e', k + '=' + v); }
  for (const f of p.extraVarsFiles || []) a.push('-e', '@' + f);
  if (p.startAt) a.push('--start-at-task', p.startAt);
  if (p.step) a.push('--step');
  if (p.forks) a.push('--forks', String(parseInt(p.forks, 10)));
  if (p.become) a.push('--become');
  if (p.serial) a.push('-e', 'serial=' + p.serial);
  if (p.vaultFile) a.push('--vault-password-file', p.vaultFile);
  if (p.askVault) a.push('--ask-vault-pass');
  if (p.askBecome) a.push('--ask-become-pass');
  return a;
}
const listTagsArgv = (p) => ['ansible-playbook', p.playbook].concat(p.inventory ? ['-i', p.inventory] : [], p.extraVars ? Object.entries(p.extraVars).flatMap(([k, v]) => ['-e', k + '=' + v]) : [], ['--list-tags']);
const listHostsArgv = (p) => ['ansible-playbook', p.playbook].concat(p.inventory ? ['-i', p.inventory] : [], p.extraVars ? Object.entries(p.extraVars).flatMap(([k, v]) => ['-e', k + '=' + v]) : [], ['--list-hosts']);
const syntaxArgv = (p) => ['ansible-playbook', p.playbook].concat(p.inventory ? ['-i', p.inventory] : [], ['--syntax-check']);
const lintArgv = (p) => ['ansible-lint', p.playbook];
const galaxyArgv = (file) => ['ansible-galaxy', 'install', '-r', file || 'requirements.yml'];
const graphArgv = (inv) => ['ansible-inventory', '-i', inv, '--graph'];

// display line, secrets never appear in it
function shellLine(argv) { return argv.map((x) => (/^[\w@%+=:,./-]+$/.test(x) ? x : q(x))).join(' '); }

// runner wrapping: returns {file,args,cwd?} or a shell string for ssh
// runner: {kind:'local'|'docker'|'wsl'|'ssh', host?, image?, workdir?, mounts?[]}
function wrap(runner, argv, workdir) {
  const r = runner || { kind: 'local' };
  if (r.kind === 'local') return { file: argv[0], args: argv.slice(1), cwd: workdir };
  if (r.kind === 'docker') {
    if (!r.image) throw new Error('docker image is not set');
    const mounts = (r.mounts || []).flatMap((m) => ['-v', m]);
    return { file: 'docker', args: ['run', '--rm', '--network', 'host', '-v', workdir + ':/app', '-w', '/app'].concat(mounts, [r.image], argv) };
  }
  if (r.kind === 'wsl') return { file: 'wsl.exe', args: ['--cd', workdir, '--'].concat(argv) };
  if (r.kind === 'ssh') return { file: 'ssh', args: ['-t', r.host, 'cd ' + q(r.workdir || workdir) + ' && ' + shellLine(argv)] };
  throw new Error('unknown runner ' + r.kind);
}

// ---- protection ----
function sameParams(a, b) {
  const strip = (p) => JSON.stringify(Object.assign({}, p, { mode: 'x' }), Object.keys(Object.assign({}, p, { mode: 'x' })).sort());
  return strip(a) === strip(b);
}
// hosts: list of {name,tags}; lastCheck: {params, ok, at} or null
function runPolicy(p, hosts, lastCheck, now) {
  const real = p.mode === 'run' || p.mode === 'diff' || !p.mode;
  const prod = (hosts || []).filter((h) => (h.tags || []).includes('prod')).map((h) => h.name);
  const out = { needs: [], prod, real };
  if (!real) return out;
  if (!p.limit) out.needs.push('nolimit');
  if (prod.length) {
    const fresh = lastCheck && lastCheck.ok && sameParams(lastCheck.params, p) && (now || Date.now()) - lastCheck.at < 3600e3;
    if (!fresh) out.needs.push('check-or-type-prod'); else out.checked = true;
  }
  return out;
}
// Claude access
function claudePolicy(action, ctx) {
  const c = ctx || {};
  if (['list', 'tags', 'hosts', 'read', 'graph'].includes(action)) return { allow: true, ask: false };
  if (action === 'check') return { allow: false, ask: true, rememberable: true };
  if (action === 'run') return { allow: false, ask: true, rememberable: !c.prod, needsCheck: !!c.prod, reason: c.prod ? 'prod-after-check' : 'real-run' };
  return { allow: false, ask: true, rememberable: false };
}

// ---- output ----
const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;
function parseOutput(text) {
  const plays = []; let play = null; let task = null; const recap = {}; let inRecap = false; const errors = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(ANSI, '');
    let m;
    if ((m = /^PLAY \[(.*)\] \*+/.exec(line))) { play = { name: m[1], tasks: [] }; plays.push(play); task = null; continue; }
    if ((m = /^(?:TASK|RUNNING HANDLER) \[(.*)\] \*+/.exec(line))) { if (!play) { play = { name: '', tasks: [] }; plays.push(play); } task = { name: m[1], results: [] }; play.tasks.push(task); continue; }
    if (/^PLAY RECAP \*+/.test(line)) { inRecap = true; continue; }
    if (inRecap) { if ((m = /^(\S+)\s*:\s*ok=(\d+)\s+changed=(\d+)\s+unreachable=(\d+)\s+failed=(\d+)(?:\s+skipped=(\d+))?(?:\s+rescued=(\d+))?(?:\s+ignored=(\d+))?/.exec(line))) recap[m[1]] = { ok: +m[2], changed: +m[3], unreachable: +m[4], failed: +m[5], skipped: +(m[6] || 0), rescued: +(m[7] || 0), ignored: +(m[8] || 0) }; continue; }
    if (task && (m = /^(ok|changed|skipping|fatal|failed|unreachable): \[([^\]]+)\](?:\s*=>\s*(.*))?/.exec(line))) {
      const st = { ok: 'ok', changed: 'changed', skipping: 'skipped', fatal: 'failed', failed: 'failed', unreachable: 'unreachable' }[m[1]];
      const r = { host: m[2], status: st, detail: (m[3] || '').slice(0, 400) }; task.results.push(r);
      if (st === 'failed' || st === 'unreachable') errors.push({ play: play ? play.name : '', task: task.name, host: r.host, status: st, detail: r.detail });
    }
  }
  const failed = Object.values(recap).some((r) => r.failed || r.unreachable);
  const changed = Object.values(recap).reduce((n, r) => n + r.changed, 0);
  return { plays, recap, errors, failed, changed, finished: inRecap };
}
function compareRuns(a, b) {
  const hosts = [...new Set([...Object.keys(a.recap || {}), ...Object.keys(b.recap || {})])].sort();
  return hosts.map((h) => ({ host: h, before: (a.recap || {})[h] || null, after: (b.recap || {})[h] || null }));
}
// history entry never contains secrets: extra vars with secret-like names are masked
function historyEntry(p, hosts, result, log, now) {
  const safe = Object.assign({}, p, { extraVars: {} });
  for (const [k, v] of Object.entries(p.extraVars || {})) safe.extraVars[k] = /pass|token|secret|key|vault/i.test(k) ? '***' : v;
  delete safe.vaultPassword; delete safe.becomePassword;
  return { at: now || Date.now(), params: safe, hosts, failed: !!(result && result.failed), changed: result ? result.changed : 0, log: String(log || '').slice(-200000) };
}
function pruneHistory(list, now, days) { const lim = (now || Date.now()) - (days || 30) * 86400e3; return (list || []).filter((e) => e.at >= lim); }

module.exports = { parseInventory, groupHosts, graph, scanTags, requiredVars, howtoLines, MODES, buildArgv, listTagsArgv, listHostsArgv, syntaxArgv, lintArgv, galaxyArgv, graphArgv, shellLine, wrap, runPolicy, sameParams, claudePolicy, parseOutput, compareRuns, historyEntry, pruneHistory };
