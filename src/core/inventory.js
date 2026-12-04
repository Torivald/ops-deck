'use strict';
// Turns `ansible-inventory --list` JSON into host records, applies user rules,
// and places hosts into one top-level folder per inventory (source).

// Collect hosts of all groups reachable from `all`; returns [{alias, vars, groups[]}]
function fromAnsibleJson(json) {
  const hostvars = (json._meta && json._meta.hostvars) || {};
  const groupsOf = {};
  for (const [g, def] of Object.entries(json)) {
    if (g === '_meta' || !def || typeof def !== 'object') continue;
    for (const h of def.hosts || []) (groupsOf[h] = groupsOf[h] || []).push(g);
  }
  const names = new Set([...Object.keys(hostvars), ...Object.keys(groupsOf)]);
  return [...names].map((alias) => {
    const v = hostvars[alias] || {};
    return {
      alias,
      hostName: v.ansible_host || undefined,
      user: v.ansible_user || undefined,
      port: v.ansible_port || undefined,
      groups: (groupsOf[alias] || []).filter((g) => g !== 'all' && g !== 'ungrouped'),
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

module.exports = { fromAnsibleJson, applyRules, merge, placeIntoTree, classifyFolder, baseName, stripExt };
