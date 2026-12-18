'use strict';
// One pipeline for every source of hosts (ansible inventory, ~/.ssh/config, SecureCRT, PuTTY, MobaXterm...).
// A record is { alias, names?, hostName?, ip?, user?, port?, proxyJump?, keyFile?, origin, paths?, vip? }.
// Same IP / same name / same FQDN (score >= 95) is the same machine and is merged; "similar" ones are kept apart and listed for review.
const ID = require('./identity');

// Which source wins when two disagree (higher wins). The first matching ssh-config entry is what really works, so it is first.
const RANK = { 'ssh-config': 6, securecrt: 5, putty: 5, mobaxterm: 5, 'ansible-host': 4, ansible: 3 };
const FIELDS = ['hostName', 'ip', 'user', 'port', 'proxyJump', 'keyFile'];

// Marks records whose address is used by several records of the same source (bastions, port-forwarding gateways).
function markShared(records) {
  const count = new Map();
  for (const r of records) if (r.hostName) count.set(r.hostName.toLowerCase(), (count.get(r.hostName.toLowerCase()) || 0) + 1);
  for (const r of records) if (r.hostName && count.get(r.hostName.toLowerCase()) > 1) r.shared = true;
  return records;
}
// ~/.ssh/config: several aliases for one machine are normal (same address, same port) and are merged; one address with
// different ports is a NAT/port-forwarding gateway (web-01 -> 10.0.0.1:2201, web-02 -> 10.0.0.1:2202): different machines.
function markSharedByPort(records) {
  const ports = new Map();
  for (const r of records) if (r.hostName) { const k = r.hostName.toLowerCase(); if (!ports.has(k)) ports.set(k, new Set()); ports.get(k).add(String(r.port || 22)); }
  for (const r of records) if (r.hostName && ports.get(r.hostName.toLowerCase()).size > 1) r.shared = true;
  return records;
}
const UNPAIRED ='SecureCRT (без пары)';

const cleanVal = (v) => (v === undefined || v === null || v === '' ? undefined : v);

function candidates(s) {
  return Object.entries(s.hosts).map(([alias, h]) => ({ ...h, alias, names: [...(h.aliasNames || []), h.crt].filter(Boolean) }));
}

// "Probably the same machine, ask the user": same short name (case, _ and - ignored) and compatible domains.
// pg-01 and pg-02, or litellm.ai.ops.test and litellm.dev.ops.test, are different machines and never show up here.
const splitName = (n) => { const x = String(n).trim().toLowerCase().replace(/\s+/g, '-').replace(/_/g, '-'); const i = x.indexOf('.'); return i < 0 ? [x, ''] : [x.slice(0, i), x.slice(i + 1)]; };
const isIp = (n) => /^\d{1,3}(\.\d{1,3}){3}$/.test(n);
function reviewWorthy(names, cand) {
  const other = [cand.alias, ...(cand.aliasNames || [])].filter((n) => n && !isIp(n));
  for (const a of names.filter((n) => !isIp(n))) for (const b of other) {
    const [sa, da] = splitName(a), [sb, db] = splitName(b);
    if (sa.length < 3 || sa !== sb) continue;
    if (!da || !db || da.endsWith(db) || db.endsWith(da)) { if (a.toLowerCase() !== b.toLowerCase()) return a + ' ≈ ' + b; }
  }
  return null;
}

function mergeFields(h, rec, rank, conflicts, alias) {
  h.rk = h.rk || {};
  let changed = 0;
  for (const f of FIELDS) {
    const v = cleanVal(rec[f]);
    if (v === undefined) continue;
    const cur = cleanVal(h[f]);
    if (cur === undefined) { h[f] = v; h.rk[f] = rank; changed++; continue; }
    if (String(cur) === String(v)) { h.rk[f] = Math.max(h.rk[f] || 0, rank); continue; }
    if (f === 'hostName' || f === 'ip') {
      // Repair a previously imported address that still carries stray quotes (e.g. "'host.vm'").
      if (/^['"].*['"]$/.test(String(cur)) && !/['"]/.test(String(v))) { h[f] = v; h.rk[f] = rank; changed++; }
      continue; // addresses of one machine may legitimately differ (name vs IP)
    }
    const curRank = h.rk[f] || 0;
    if (rank > curRank) { conflicts.push({ alias, field: f, kept: v, other: cur, from: rec.origin }); h[f] = v; h.rk[f] = rank; changed++; }
    else if (rank < curRank) conflicts.push({ alias, field: f, kept: cur, other: v, from: rec.origin });
  }
  return changed;
}

/**
 * Adds or merges one record. Returns { action: 'new' | 'merged', alias, review?: {a, b, score, why} }.
 * `ctx` = { T, s, conflicts: [], review: [], cands (cache) }.
 */
function addRecord(ctx, rec) {
  const { T, s } = ctx;
  const rank = RANK[rec.origin === 'ansible' && rec.hostName ? 'ansible-host' : rec.origin] || 1;
  const names = [...new Set([rec.alias, ...(rec.names || [])].filter(Boolean))];
  const probe = { alias: rec.alias, names, hostName: rec.hostName, ip: rec.ip, shared: rec.shared };
  ctx.cands = ctx.cands || candidates(s);
  const best = ID.bestMatch(probe, ctx.cands.filter((c) => s.hosts[c.alias]), 95);
  let alias, action;
  if (best && best.score >= 95) {
    alias = best.cand.alias; action = 'merged';
    const h = s.hosts[alias];
    mergeFields(h, rec, rank, ctx.conflicts, alias);
    h.aliasNames = [...new Set([...(h.aliasNames || []), ...names.filter((n) => n.toLowerCase() !== alias.toLowerCase())])];
    if (rec.vip) h.vip = true;
    h.from = h.from === rec.origin || !h.from ? rec.origin : h.from + '+' + rec.origin;
    // the inventory name is the canonical one (FQDN): rename an IP-named or session-named record to it
    if (rec.origin === 'ansible' && rec.alias.toLowerCase() !== alias.toLowerCase() && !s.hosts[rec.alias]) { if (T.renameHost(s, alias, rec.alias)) alias = rec.alias; ctx.cands = null; }
  } else {
    alias = rec.alias; action = 'new';
    if (s.hosts[alias]) alias = alias + ' (' + rec.origin + ')';
    T.addHost(s, { alias, tags: [], fav: false, from: rec.origin, aliasNames: names.filter((n) => n.toLowerCase() !== alias.toLowerCase()), vip: rec.vip || undefined });
    const h = s.hosts[alias]; h.rk = {}; if (rec.shared) h.shared = true;
    mergeFields(h, rec, rank, ctx.conflicts, alias);
    if (rec.vip) h.tags = [...new Set([...h.tags, 'VIP'])];
    for (const c of ctx.cands || candidates(s)) { if (c.alias === alias || !s.hosts[c.alias]) continue; const why = reviewWorthy(names, c); if (why) ctx.review.push({ a: c.alias, b: alias, score: 70, why }); }
    ctx.cands = ctx.cands && ctx.cands.concat([{ ...h, alias, names }]);
  }
  // placement: every path is a chain of folder names; SecureCRT sessions without a partner live in their own list until a partner appears
  const paths = rec.paths && rec.paths.length ? rec.paths : null;
  if (paths) {
    for (const p of paths) T.addRef(s, T.ensurePath(s, p), alias);
    const un = T.folderNamed(s, UNPAIRED);
    if (un) T.removeHostRef(s, alias, un.id);
  } else if (action === 'new' && rec.origin !== 'ansible') {
    T.addRef(s, T.ensurePath(s, [rec.folder || UNPAIRED]), alias);
  }
  return { action, alias };
}

// Records of one source. Returns summary { added, merged, review, conflicts }.
function importRecords(T, s, records) {
  const ctx = { T, s, conflicts: [], review: [], cands: null };
  let added = 0, merged = 0;
  for (const r of records) { const x = addRecord(ctx, r); if (x.action === 'new') added++; else merged++; }
  s.ui = s.ui || {};
  const seen = new Set((s.ui.review || []).map((r) => r.a + '|' + r.b));
  s.ui.review = [...(s.ui.review || []), ...ctx.review.filter((r) => !seen.has(r.a + '|' + r.b))].filter((r) => s.hosts[r.a] && s.hosts[r.b]);
  s.ui.conflicts = [...(s.ui.conflicts || []), ...ctx.conflicts].slice(-200);
  return { added, merged, review: ctx.review.length, conflicts: ctx.conflicts.length };
}

// Merges host `drop` into `keep` (used by the review list).
function mergeHosts(T, s, keep, drop) {
  const k = s.hosts[keep], d = s.hosts[drop]; if (!k || !d) return false;
  for (const f of FIELDS) if (!k[f] && d[f]) k[f] = d[f];
  k.aliasNames = [...new Set([...(k.aliasNames || []), drop, ...(d.aliasNames || [])].filter((n) => n.toLowerCase() !== keep.toLowerCase()))];
  k.tags = [...new Set([...(k.tags || []), ...(d.tags || [])])]; k.fav = k.fav || d.fav;
  for (const f of Object.values(s.folders)) for (const i of f.items) if (i.t === 'h' && i.alias === drop) { if (f.items.some((j) => j.t === 'h' && j.alias === keep)) i.dead = true; else i.alias = keep; }
  for (const f of Object.values(s.folders)) f.items = f.items.filter((i) => !i.dead);
  delete s.hosts[drop];
  s.ui = s.ui || {}; s.ui.review = (s.ui.review || []).filter((r) => r.a !== drop && r.b !== drop);
  return true;
}

module.exports = { markShared, markSharedByPort, RANK, UNPAIRED, importRecords, addRecord, mergeHosts };
