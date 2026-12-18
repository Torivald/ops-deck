'use strict';
// Turns `ansible-inventory --list` JSON into host records, applies user rules,
// and places hosts into one top-level folder per inventory (source).

// Collect hosts of all groups reachable from `all`; returns [{alias, vars, groups[]}]
// Values that still contain a Jinja template ("{{ ... }}") cannot be used as is.
const clean = (x) => (x === undefined || x === null || (typeof x === 'string' && /\{\{|\{%/.test(x)) ? undefined : x);
// ProxyJump out of ansible_ssh_common_args: "-o ProxyJump=jump" or "-J jump".
function sshProxy(args) {
  if (typeof args !== 'string') return '';
  const m = /ProxyJump[=\s]+(\S+)/i.exec(args) || /(?:^|\s)-J\s*(\S+)/.exec(args);
  const v = m ? m[1].replace(/^["']|["']$/g, '') : '';
  return /\{\{/.test(v) ? '' : v;
}
function fromAnsibleJson(json) {
  const hostvars = (json._meta && json._meta.hostvars) || {};
  const groupsOf = {}; const parents = {};
  for (const [g, def] of Object.entries(json)) {
    if (g === '_meta' || !def || typeof def !== 'object') continue;
    for (const h of def.hosts || []) (groupsOf[h] = groupsOf[h] || []).push(g);
    for (const c of def.children || []) (parents[c] = parents[c] || []).push(g);
  }
  const skip = (g) => g === 'all' || g === 'ungrouped';
  // chain from the top-most group down to g ("app" inside "ai" -> ['ai','app']); first parent is followed
  const chain = (g, seen = new Set()) => { if (seen.has(g)) return [g]; seen.add(g); const p = (parents[g] || []).filter((x) => !skip(x))[0]; return p ? [...chain(p, seen), g] : [g]; };
  const names = new Set([...Object.keys(hostvars), ...Object.keys(groupsOf)]);
  return [...names].map((alias) => {
    const v = hostvars[alias] || {};
    const pj = sshProxy(v.ansible_ssh_common_args) || sshProxy(v.ansible_ssh_extra_args);
    const groups = (groupsOf[alias] || []).filter((g) => !skip(g));
    const ip = clean(v.dns_ip) || undefined;
    return {
      alias,
      // DNS name first (ansible_host), the IP only when there is no name
      hostName: clean(v.ansible_host || v.ansible_ssh_host) || ip,
      ip,
      user: clean(v.ansible_user || v.ansible_ssh_user),
      port: clean(v.ansible_port || v.ansible_ssh_port),
      keyFile: clean(v.ansible_ssh_private_key_file || v.ansible_private_key_file),
      proxyJump: pj || undefined,
      groups,
      groupPaths: groups.map((g) => chain(g)),
      vip: groups.some((g) => /keepalived|^vip$/i.test(g)) || undefined,
    };
  });
}

// rules: { drop: [regex strings matched against alias/hostName], forceSource: [{match: regex, source}],
//          proxyJump: {source: 'jump-alias'} }
function applyRules(hosts, source, rules = {}) {
  const drop = (rules.drop || []).map((r) => new RegExp(r, 'i'));
  const force = (rules.forceSource || []).map((f) => ({ rx: new RegExp(f.match, 'i'), source: f.source }));
  const out = [];
  for (const h of hosts) {
    if (drop.some((rx) => rx.test(h.alias) || rx.test(h.hostName || ''))) continue;
    let src = source;
    for (const f of force) if (f.rx.test(h.alias) || f.rx.test(h.hostName || '') || f.rx.test(h.proxyJump || '')) { src = f.source; break; }
    const pj = rules.proxyJump && rules.proxyJump[src];
    out.push({ ...h, source: src, proxyJump: h.proxyJump || pj || undefined });
  }
  return out;
}

// Merge several host lists; first occurrence of an alias wins, later ones are reported.
function merge(lists) {
  const seen = new Map(); const conflicts = [];
  for (const h of lists.flat()) {
    const k = h.alias.toLowerCase();
    if (seen.has(k)) { if (seen.get(k).source !== h.source) conflicts.push({ alias: h.alias, kept: seen.get(k).source, other: h.source }); continue; }
    seen.set(k, h);
  }
  return { hosts: [...seen.values()], conflicts };
}

// Put hosts into folders "<source>" > "<group>" (groups optional) inside tree state `s`.
// Needs the tree module API; existing manual placement is not touched: a host already placed anywhere is skipped.
function placeIntoTree(T, s, hosts, { byGroup = true } = {}) {
  const placed = new Set();
  const walk = (ids) => { for (const id of ids) { const f = s.folders[id]; if (!f) continue; for (const i of f.items) { if (i.t === 'h') placed.add(i.alias); else walk([i.id]); } } };
  walk(s.root);
  const topByName = {}; for (const id of s.root) topByName[s.folders[id].name] = id;
  let added = 0, unsorted = 0;
  for (const h of hosts) {
    T.addHost(s, { alias: h.alias, hostName: h.hostName, user: h.user, port: h.port, proxyJump: h.proxyJump, source: h.source });
    if (placed.has(h.alias)) continue;
    const srcName = h.source || 'Неразобранные';
    if (!h.source) unsorted++;
    let top = topByName[srcName]; if (!top) top = topByName[srcName] = T.createFolder(s, null, srcName);
    let target = top;
    if (byGroup && h.groups && h.groups[0]) {
      const sub = s.folders[top].items.find((i) => i.t === 'f' && s.folders[i.id].name === h.groups[0]);
      target = sub ? sub.id : T.createFolder(s, top, h.groups[0]);
    }
    T.placeHost(s, h.alias, null, target);
    added++;
  }
  return { added, unsorted };
}

// Puts inventory hosts under  <inventory> > <group> > <sub-group>...  A host in several groups is referenced from each of them.
// `place(h)` of the importer is used for records; this helper is only the folder part.
function placeInventory(T, s, inventory, h) {
  const paths = h.groupPaths && h.groupPaths.length ? h.groupPaths : [[]];
  for (const p of paths) {
    const segs = p.length && String(p[0]).toLowerCase() === String(inventory).toLowerCase() ? p : [inventory, ...p];
    T.addRef(s, T.ensurePath(s, segs), h.alias);
  }
}

const SKIP_DIRS = /^(\.|group_vars$|host_vars$|roles$|playbooks?$|node_modules$|templates?$|files$|molecule$|library$|plugins$|vars$|tasks$|handlers$)/i;
const DIR_FILES = /^(hosts|inventory)(\.(ini|ya?ml|json|cfg))?$/i;   // file inside an inventory folder: use the whole folder (keeps group_vars)
const LOOSE_FILE = /\.(ini|ya?ml|inv)$/i;                            // standalone inventory file

// entries: [{name, isDir}] of one folder. Returns {dirs: names to descend into, inventory: 'dir'|{file}|null}
function classifyFolder(entries) {
  const files = entries.filter((e) => !e.isDir);
  const hasDirFile = files.some((f) => DIR_FILES.test(f.name));
  const loose = files.filter((f) => LOOSE_FILE.test(f.name) && !DIR_FILES.test(f.name) && !/^(ansible|requirements|docker-compose|\.gitlab-ci|.*playbook.*)\./i.test(f.name));
  return {
    dirs: entries.filter((e) => e.isDir && !SKIP_DIRS.test(e.name)).map((e) => e.name),
    asDir: hasDirFile,
    files: hasDirFile ? [] : loose.map((f) => f.name),
  };
}

const baseName = (p) => String(p).replace(/[\\/]+$/, '').split(/[\\/]/).pop();
const stripExt = (n) => n.replace(/\.[^.]+$/, '');

// Lines of an inventory file that mention one of the names: [{line, text}]. Whole names only ("db" is not found in "db-01"),
// case ignored, ranges like web[01:03] count. Passwords and tokens in the shown text are masked.
function findLines(text, names) {
  const want = names.filter(Boolean).map((n) => String(n).toLowerCase());
  const out = [];
  String(text).split(/\r?\n/).forEach((raw, i) => {
    const code = raw.replace(/(^|\s)[#;].*$/, '').toLowerCase();
    const words = code.split(/[^\w.\-[\]:]+/).flatMap((w) => (/\[\w+:\w+\]/.test(w) ? expandRange(w) : w.split(':'))).map((w) => w.replace(/^\[|\]$/g, ''));
    if (!want.some((n) => words.includes(n))) return;
    out.push({ line: i + 1, text: raw.trim().replace(/((?:pass|password|token|secret)\w*\s*[=:]\s*)("[^"]*"|'[^']*'|\S+)/gi, '$1***') });
  });
  return out;
}

// ---- static inventory parsing (fallback when ansible-inventory is unavailable) ----
// Ansible INI parsing runs shlex (outer quotes) then ast.literal_eval (inner quotes), so `"'host.vm'"` becomes `host.vm`.
function unquoteIni(s) {
  let v = String(s);
  for (let i = 0; i < 2 && v.length >= 2; i++) {
    const q = v[0];
    if ((q !== '"' && q !== "'") || v[v.length - 1] !== q) break;
    const inner = v.slice(1, -1);
    if (q === '"' ? inner.replace(/\\./g, '').includes('"') : inner.includes("'")) break;
    v = inner;
  }
  return v;
}
function kvVars(parts) {
  const v = {};
  for (const p of parts) { const m = /^([A-Za-z_][\w]*)=(.*)$/.exec(p); if (m) v[m[1]] = unquoteIni(m[2]); }
  return v;
}
function expandRange(name) { // web[01:03].example.com
  const m = /\[(\d+|[a-z]):(\d+|[a-z])\]/i.exec(name);
  if (!m) return [name];
  const out = [];
  if (/^\d+$/.test(m[1])) { const w = m[1].length; for (let i = +m[1]; i <= +m[2]; i++) out.push(...expandRange(name.replace(m[0], String(i).padStart(w, '0')))); }
  else for (let i = m[1].charCodeAt(0); i <= m[2].charCodeAt(0); i++) out.push(...expandRange(name.replace(m[0], String.fromCharCode(i))));
  return out;
}
function parseIniInventory(text) {
  const json = { _meta: { hostvars: {} } };
  let group = 'ungrouped', mode = 'hosts';
  const ensure = (g) => (json[g] = json[g] || { hosts: [], children: [] });
  for (let line of String(text).split(/\r?\n/)) {
    line = line.replace(/\s[#;].*$/, '').trim();
    if (!line || line[0] === '#' || line[0] === ';') continue;
    let m = /^\[([^\]:]+)(?::(children|vars))?\]$/.exec(line);
    if (m) { group = m[1]; mode = m[2] || 'hosts'; ensure(group); continue; }
    if (mode === 'vars') { const kv = kvVars([line.replace(/\s*=\s*/, '=')]); const gv = ((json._meta.groupVars = json._meta.groupVars || {})[group] = json._meta.groupVars[group] || {}); Object.assign(gv, kv); continue; }
    if (mode === 'children') { ensure(group).children.push(line); ensure(line); continue; }
    const parts = line.match(/(?:[^\s"'\[]+|\[[^\]]*\]|"[^"]*"|'[^']*')+/g) || [];
    if (!parts.length) continue;
    for (const h of expandRange(parts[0])) { ensure(group).hosts.push(h); json._meta.hostvars[h] = { ...(json._meta.hostvars[h] || {}), ...kvVars(parts.slice(1)) }; }
  }
  return json;
}
function parseYamlInventory(doc) {
  const json = { _meta: { hostvars: {} } };
  const walk = (name, node) => {
    const g = (json[name] = json[name] || { hosts: [], children: [] });
    if (!node || typeof node !== 'object') return;
    if (node.vars && typeof node.vars === 'object') { json._meta.groupVars = json._meta.groupVars || {}; json._meta.groupVars[name] = { ...(json._meta.groupVars[name] || {}), ...node.vars }; }
    for (const [h, vars] of Object.entries(node.hosts || {})) { for (const x of expandRange(h)) { g.hosts.push(x); json._meta.hostvars[x] = { ...(json._meta.hostvars[x] || {}), ...(vars || {}) }; } }
    for (const [cn, cdef] of Object.entries(node.children || {})) { g.children.push(cn); walk(cn, cdef); }
  };
  // an inventory is a mapping; a list is a playbook lying next to it (its `hosts: web` is not a host list)
  for (const [top, def] of Object.entries(Array.isArray(doc) ? {} : doc || {})) {
    if (def && typeof def === 'object' && ('hosts' in def || 'children' in def)) walk(top, def);
  }
  return json;
}
function mergeInventoryJson(list) {
  const out = { _meta: { hostvars: {} } };
  for (const j of list) {
    Object.assign(out._meta.hostvars, j._meta && j._meta.hostvars);
    for (const [g, v] of Object.entries((j._meta && j._meta.groupVars) || {})) { out._meta.groupVars = out._meta.groupVars || {}; out._meta.groupVars[g] = { ...(out._meta.groupVars[g] || {}), ...v }; }
    for (const [g, d] of Object.entries(j)) if (g !== '_meta') { out[g] = out[g] || { hosts: [], children: [] }; out[g].hosts.push(...(d.hosts || [])); out[g].children.push(...(d.children || [])); }
  }
  return out;
}

// Resolve effective host variables the way ansible does it (simplified): all < parent groups < child groups < host.
// extraGroup / extraHost come from group_vars/ and host_vars/ files. {{ inventory_hostname }} is substituted.
function applyGroupVars(json, extraGroup = {}, extraHost = {}) {
  const meta = json._meta || {};
  const gv = { ...(meta.groupVars || {}) };
  for (const [g, v] of Object.entries(extraGroup)) gv[g] = { ...(gv[g] || {}), ...v };
  const parents = {};
  for (const [g, d] of Object.entries(json)) if (g !== '_meta' && d && d.children) for (const c of d.children) (parents[c] = parents[c] || []).push(g);
  const ancestors = (g, seen = new Set()) => { for (const p of parents[g] || []) if (!seen.has(p)) { seen.add(p); ancestors(p, seen); } return seen; };
  const depth = (g) => ancestors(g).size;
  const groupsOf = {};
  for (const [g, d] of Object.entries(json)) if (g !== '_meta' && d && d.hosts) for (const h of d.hosts) (groupsOf[h] = groupsOf[h] || []).push(g);
  const names = new Set([...Object.keys(meta.hostvars || {}), ...Object.keys(groupsOf)]);
  const hostvars = {};
  for (const h of names) {
    const chain = new Set();
    for (const g of groupsOf[h] || []) { chain.add(g); for (const a of ancestors(g)) chain.add(a); }
    const ordered = [...chain].sort((a, b) => depth(a) - depth(b));
    let v = { ...(gv.all || {}) };
    for (const g of ordered) v = { ...v, ...(gv[g] || {}) };
    v = { ...v, ...((meta.hostvars || {})[h] || {}), ...(extraHost[h] || {}) };
    for (const k of Object.keys(v)) if (typeof v[k] === 'string') v[k] = v[k].replace(/\{\{\s*inventory_hostname\s*\}\}/g, h).replace(/\{\{\s*inventory_hostname_short\s*\}\}/g, h.split('.')[0]);
    hostvars[h] = v;
  }
  return { ...json, _meta: { ...meta, hostvars } };
}

module.exports = { findLines, placeInventory,applyGroupVars, sshProxy, fromAnsibleJson, applyRules, merge, placeIntoTree, classifyFolder, baseName, stripExt, parseIniInventory, parseYamlInventory, mergeInventoryJson };