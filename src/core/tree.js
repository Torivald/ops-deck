'use strict';
// Inventory tree model. Pure functions over a plain state object (JSON-serializable).
// A host may be referenced from several lists; the host record itself exists once.

let seq = 0;
const uid = () => 'f' + Date.now().toString(36) + (seq++).toString(36);

function emptyState() {
  return { v: 1, hosts: {}, folders: {}, root: [], ui: {} };
}

function addHost(s, h) {
  if (!h.alias || s.hosts[h.alias]) return false;
  delete h.force;
  s.hosts[h.alias] = { tags: [], fav: false, ...h };
  return true;
}

function createFolder(s, parentId, name) {
  const id = uid();
  s.folders[id] = { id, name: name || 'Новая папка', collapsed: false, items: [] };
  if (parentId) s.folders[parentId].items.push({ t: 'f', id });
  else s.root.push(id);
  return id;
}

function parentOf(s, id) {
  if (s.root.includes(id)) return null;
  for (const f of Object.values(s.folders)) if (f.items.some((i) => i.t === 'f' && i.id === id)) return f.id;
  return undefined;
}

function descendants(s, id, acc = new Set()) {
  acc.add(id);
  for (const i of s.folders[id].items) if (i.t === 'f') descendants(s, i.id, acc);
  return acc;
}

function renameFolder(s, id, name) {
  if (s.folders[id] && name.trim()) s.folders[id].name = name.trim();
}

function detach(s, id) {
  const p = parentOf(s, id);
  if (p === null) s.root = s.root.filter((x) => x !== id);
  else if (p) s.folders[p].items = s.folders[p].items.filter((i) => !(i.t === 'f' && i.id === id));
}

/** Deletes a list and its sub-lists. Hosts are never deleted: they fall back to "no list". */
function deleteFolder(s, id) {
  if (!s.folders[id]) return;
  const all = descendants(s, id);
  detach(s, id);
  for (const x of all) delete s.folders[x];
}

/** Removes hosts from the inventory and from every list. Imports bring them back: an import is an explicit action. */
function deleteHosts(s, aliases) {
  const set = new Set(aliases);
  for (const a of set) delete s.hosts[a];
  for (const f of Object.values(s.folders)) f.items = f.items.filter((i) => !(i.t === 'h' && set.has(i.alias)));
  return set.size;
}

/** Hosts referenced from a list and all its sub-lists. */
function hostsIn(s, id) {
  const out = new Set();
  if (!s.folders[id]) return [];
  for (const f of descendants(s, id)) for (const i of s.folders[f].items) if (i.t === 'h' && s.hosts[i.alias]) out.add(i.alias);
  return [...out];
}

/** Deletes a list, its sub-lists and every host in them. */
function deleteFolderWithHosts(s, id) {
  const hs = hostsIn(s, id);
  deleteHosts(s, hs);
  deleteFolder(s, id);
  return hs.length;
}

/** Hosts that are in no list ("Без списка"). */
function looseHosts(s) {
  const inList = new Set();
  for (const f of Object.values(s.folders)) for (const i of f.items) if (i.t === 'h') inList.add(i.alias);
  return Object.keys(s.hosts).filter((a) => !inList.has(a));
}

/** Finds or creates a nested list by names ['ai','postgres'] under the root; returns the id of the last one. */
function ensurePath(s, names) {
  let parent = null;
  for (const name of names) {
    const siblings = parent ? s.folders[parent].items.filter((i) => i.t === 'f').map((i) => i.id) : s.root;
    let id = siblings.find((x) => s.folders[x] && s.folders[x].name === name);
    if (!id) id = createFolder(s, parent, name);
    parent = id;
  }
  return parent;
}

/** Puts a reference to the host into the list (once). */
function addRef(s, folderId, alias) {
  const f = s.folders[folderId];
  if (f && !f.items.some((i) => i.t === 'h' && i.alias === alias)) f.items.push({ t: 'h', alias });
}

/** Does any list that is not the given one reference the host? */
function folderNamed(s, name) {
  return Object.values(s.folders).find((f) => f.name === name && s.root.includes(f.id));
}

/** Renames the host record and every reference to it. */
function renameHost(s, oldAlias, newAlias) {
  if (!s.hosts[oldAlias] || s.hosts[newAlias] || oldAlias === newAlias) return false;
  s.hosts[newAlias] = { ...s.hosts[oldAlias], aliasNames: [...new Set([...(s.hosts[oldAlias].aliasNames || []), oldAlias])].filter((n) => n.toLowerCase() !== newAlias.toLowerCase()) };
  delete s.hosts[oldAlias];
  for (const f of Object.values(s.folders)) for (const i of f.items) if (i.t === 'h' && i.alias === oldAlias) i.alias = newAlias;
  return true;
}

/** Wipes every list and host (the "Сбросить" action). */
function clearAll(s) { const n = Object.keys(s.hosts).length; s.hosts = {}; s.folders = {}; s.root = []; return n; }

function moveFolder(s, id, toParent, index) {
  if (!s.folders[id]) return false;
  if (toParent && descendants(s, id).has(toParent)) return false; // no cycles
  detach(s, id);
  if (toParent) {
    const items = s.folders[toParent].items;
    items.splice(index == null ? items.length : index, 0, { t: 'f', id });
  } else {
    s.root.splice(index == null ? s.root.length : index, 0, id);
  }
  return true;
}

/** Move (from set) or add as a reference (from null) a host to a list. */
function placeHost(s, alias, fromFolder, toFolder, index) {
  if (!s.hosts[alias] || !s.folders[toFolder]) return false;
  const to = s.folders[toFolder].items;
  if (fromFolder && s.folders[fromFolder]) {
    s.folders[fromFolder].items = s.folders[fromFolder].items.filter((i) => !(i.t === 'h' && i.alias === alias));
  }
  const at = s.folders[toFolder].items;
  if (at.some((i) => i.t === 'h' && i.alias === alias)) return true; // already there
  at.splice(index == null ? at.length : Math.min(index, at.length), 0, { t: 'h', alias });
  return true;
}

function removeHostRef(s, alias, folderId) {
  const f = s.folders[folderId];
  if (f) f.items = f.items.filter((i) => !(i.t === 'h' && i.alias === alias));
}

function hostMatches(h, q, tags, fav) {
  if (fav && !h.fav) return false;
  if (tags && tags.length && !tags.every((t) => h.tags.includes(t))) return false;
  if (!q) return true;
  const nt = h.notes ? String(h.notes.text || '') + ' ' + (h.notes.items || []).map((i) => i.t).join(' ') : '';
  const hay = [h.alias, h.hostName || '', ...(h.tags || []), nt].join(' ').toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}

/**
 * Flattens the tree into display rows.
 * filter: { q, tags, fav }. With a filter active, only lists containing matches are shown, expanded.
 * Hosts that sit in no list appear under the virtual list "Без списка".
 */
function flatten(s, filter = {}) {
  const { q = '', tags = [], fav = false } = filter;
  const active = !!(q.trim() || tags.length || fav);
  const rows = [];
  const placed = new Set();
  for (const f of Object.values(s.folders)) for (const i of f.items) if (i.t === 'h') placed.add(i.alias);

  function walk(fid, depth) {
    const f = s.folders[fid];
    const mine = [];
    const out = [];
    const seen = new Set();
    for (const it of f.items) {
      if (it.t === 'h') {
        const h = s.hosts[it.alias];
        if (h && hostMatches(h, q, tags, fav)) { mine.push({ kind: 'host', alias: it.alias, depth: depth + 1, folderId: fid }); seen.add(it.alias); }
      } else {
        const sub = walk(it.id, depth + 1);
        if (sub.count > 0 || !active) out.push(sub);
      }
    }
    let count = mine.length;
    for (const sub of out) count += sub.count;
    const node = { kind: 'folder', id: fid, name: f.name, depth, count, collapsed: active ? false : !!f.collapsed, rows: [] };
    if (!node.collapsed) {
      // keep the user's order of items
      for (const it of f.items) {
        if (it.t === 'h') { const m = mine.find((x) => x.alias === it.alias); if (m) node.rows.push(m); }
        else { const sub = out.find((x) => x.id === it.id); if (sub) node.rows.push(sub); }
      }
    }
    return node;
  }
  function emit(node) {
    rows.push({ kind: 'folder', id: node.id, name: node.name, depth: node.depth, count: node.count, collapsed: node.collapsed });
    for (const r of node.rows) (r.kind === 'folder' ? emit(r) : rows.push(r));
  }
  for (const id of s.root) {
    const n = walk(id, 0);
    if (n.count > 0 || !active) emit(n);
  }
  const loose = Object.keys(s.hosts).filter((a) => !placed.has(a) && hostMatches(s.hosts[a], q, tags, fav));
  if (loose.length) {
    const collapsed = active ? false : !!s.ui.looseCollapsed;
    rows.push({ kind: 'folder', id: null, name: 'Без списка', depth: 0, count: loose.length, collapsed, virtual: true });
    if (!collapsed) for (const a of loose.sort()) rows.push({ kind: 'host', alias: a, depth: 1, folderId: null });
  }
  return rows;
}

function toggleFolder(s, id) {
  if (id === null) s.ui.looseCollapsed = !s.ui.looseCollapsed;
  else if (s.folders[id]) s.folders[id].collapsed = !s.folders[id].collapsed;
}

function setAllCollapsed(s, value) {
  for (const f of Object.values(s.folders)) f.collapsed = value;
  s.ui.looseCollapsed = value;
}

module.exports = { emptyState, addHost, deleteHosts, hostsIn, deleteFolderWithHosts, looseHosts, ensurePath, addRef, folderNamed, renameHost, clearAll, createFolder, renameFolder, deleteFolder, moveFolder, placeHost, removeHostRef, flatten, toggleFolder, setAllCollapsed, parentOf };
