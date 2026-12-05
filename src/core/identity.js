'use strict';
// Matching the same machine across sources: ansible inventory, ~/.ssh/config, SecureCRT sessions.
// Names differ between sources (proxy.ops.test vs proxy.infra.ops.test vs "proxy 1"), so matching is scored:
//   100 same IP / address, 95 same name or FQDN, 70 same short name or one name's parts contained in the other's,
//   55 mostly the same parts. Weak links (below the threshold) are never applied.
const { matchesHostLine } = require('./sshconfig');

const norm = (s) => String(s || '').trim().toLowerCase().replace(/\.$/, '');
const isIp = (s) => /^\d{1,3}(\.\d{1,3}){3}$/.test(s);
const parts = (s) => norm(s).split(/[.\-_\s]+/).filter(Boolean);
const shortOf = (s) => (isIp(norm(s)) ? norm(s) : norm(s).split('.')[0]);
const hasWild = (p) => /[*?!]/.test(p);

// candidate: { names: [..], hostName, user, port, proxyJump, origin }
function nameSet(x) {
  // a shared endpoint (bastion / port-forwarding gateway: many sessions to one address, told apart by port) says nothing about identity
  const addr = x.shared ? [] : [x.hostName, x.ip];
  return [...new Set([...(x.names || []), ...(x.aliasNames || []), x.alias, ...addr, x.crt].filter(Boolean).map(norm))];
}

function score(host, cand) {
  const hn = nameSet(host), cn = nameSet(cand);
  const hIps = hn.filter(isIp), cIps = cn.filter(isIp);
  if (hIps.some((a) => cIps.includes(a))) return { score: 100, why: 'тот же адрес' };
  const hNames = hn.filter((x) => !isIp(x)), cNames = cn.filter((x) => !isIp(x));
  if (hNames.some((a) => cNames.includes(a))) return { score: 95, why: 'то же имя' };
  let best = { score: 0, why: '' };
  for (const a of hNames) for (const b of cNames) {
    const pa = parts(a), pb = parts(b);
    if (!pa.length || !pb.length) continue;
    const [small, big] = pa.length <= pb.length ? [pa, pb] : [pb, pa];
    const inter = small.filter((x) => big.includes(x));
    let s = 0, why = '';
    if (shortOf(a) === shortOf(b) && shortOf(a).length >= 3) { s = 70; why = 'то же короткое имя'; }
    if (small.length >= 2 && inter.length === small.length && s < 70) { s = 70; why = 'имя входит в другое (схожий домен)'; }
    const jac = inter.length / new Set([...pa, ...pb]).size;
    if (jac >= 0.6 && s < 55) { s = 55; why = 'схожие части имени'; }
    if (s > best.score) best = { score: s, why: a + ' ≈ ' + b };
    if (s > best.score && why) best.why = why + ': ' + a + ' ≈ ' + b;
  }
  return best;
}

// Best candidate for the host (or null). Candidates are objects as described above.
function bestMatch(host, cands, min = 55) {
  let best = null;
  for (const c of cands) {
    const r = score(host, c);
    if (r.score >= min && (!best || r.score > best.score)) best = { cand: c, score: r.score, why: r.why };
  }
  return best;
}

// Options from wildcard `Host` blocks of an ssh config (entries from sshconfig.parseConfig) that match any name of the host.
function maskOptions(host, entries) {
  const out = {};
  for (const n of nameSet(host)) for (const e of entries) {
    if (!e.patterns.some(hasWild) && e.patterns.length === 1 && e.patterns[0].toLowerCase() === n) continue;
    if (!e.patterns.some(hasWild)) continue;
    if (!matchesHostLine(n, e.patterns)) continue;
    for (const [k, v] of Object.entries(e.options || {})) if (!(k in out)) out[k] = v;
  }
  return { user: out.user, port: out.port && +out.port, proxyJump: out.proxyjump };
}

// Fill user / port / ProxyJump the host lacks. Returns the list of changes (nothing is overwritten).
// order of trust: exact entry of the same machine (>= 95), mask in ssh config, similar machine (>= minSimilar)
function enrich(host, cands, sshEntries = [], { minSimilar = 55 } = {}) {
  const changes = [];
  const set = (k, v, from) => { if (v !== undefined && v !== '' && v !== null && !host[k]) { host[k] = v; changes.push({ field: k, value: v, from }); } };
  const exact = bestMatch(host, cands, 95);
  if (exact) { const c = exact.cand; set('user', c.user, c.origin + ' (' + exact.why + ')'); set('port', c.port, c.origin + ' (' + exact.why + ')'); set('proxyJump', c.proxyJump, c.origin + ' (' + exact.why + ')'); if (!host.hostName && c.hostName && c.hostName !== host.alias) set('hostName', c.hostName, c.origin); }
  const m = maskOptions(exact ? { ...host, names: [...(host.names || []), ...(exact.cand.names || [])] } : host, sshEntries);
  set('user', m.user, 'маска в ssh-конфиге'); set('port', m.port, 'маска в ssh-конфиге'); set('proxyJump', m.proxyJump, 'маска в ssh-конфиге');
  const sim = bestMatch(host, cands, minSimilar);
  if (sim) { const c = sim.cand; set('user', c.user, c.origin + ' (' + sim.why + ')'); set('proxyJump', c.proxyJump, c.origin + ' (' + sim.why + ')'); }
  // address from a machine with the same short name / contained domain (>= 70), but never a bare alias copied back
  const near = bestMatch(host, cands, 70);
  if (near && !host.hostName && near.cand.hostName && norm(near.cand.hostName) !== norm(host.alias)) set('hostName', near.cand.hostName, near.cand.origin + ' (' + near.why + ')');
  if (changes.length) host.linked = changes.map((c) => c.field + ' ← ' + c.from).join('; ');
  return changes;
}

// Pairs of different host records that are the same machine (>= 95): [{keep, drop, why}]. `prefer(a,b)` picks the one to keep.
function duplicates(hosts, prefer) {
  const list = Object.entries(hosts).map(([alias, h]) => ({ ...h, alias }));
  const out = []; const used = new Set();
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const a = list[i], b = list[j];
    if (used.has(a.alias) || used.has(b.alias)) continue;
    const r = score(a, b);
    if (r.score < 95) continue;
    const keepA = prefer(a, b) !== b;
    const keep = keepA ? a : b, drop = keepA ? b : a;
    used.add(drop.alias); out.push({ keep: keep.alias, drop: drop.alias, why: r.why });
  }
  return out;
}

module.exports = { norm, isIp, score, bestMatch, maskOptions, enrich, duplicates };
