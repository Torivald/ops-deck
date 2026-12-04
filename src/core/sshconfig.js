'use strict';
// Pure logic for generating the managed ssh config block.
// Rule: a host that is already covered by an existing `Host` pattern
// (exact name or wildcard such as *.uni.vm) is NOT added again.

/** OpenSSH-style glob: * and ? only. Case-insensitive. */
function globToRegExp(pattern) {
  const esc = pattern.toLowerCase().replace(/[.+^${}()|[\]\\]/g, '\\$&');
  return new RegExp('^' + esc.replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
}

/** Does `host` match one Host line (list of patterns, `!x` = negation)? */
function matchesHostLine(host, patterns) {
  const h = host.toLowerCase();
  let positive = false;
  for (const p of patterns) {
    if (p.startsWith('!')) {
      if (globToRegExp(p.slice(1)).test(h)) return false;
    } else if (p !== '*' && globToRegExp(p).test(h)) {
      positive = true; // a bare `*` is a catch-all of defaults and does not count as coverage
    }
  }
  return positive;
}

/** Parse config text into Host entries. `Match` blocks are reported, not interpreted. */
function parseConfig(text, file = '') {
  const entries = [];
  const includes = [];
  let hasMatch = false;
  let cur = null;
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) return;
    const m = /^(\S+?)(?:\s*=\s*|\s+)(.+)$/.exec(line);
    if (!m) return;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (key === 'host') {
      cur = { patterns: value.split(/\s+/).map((s) => s.replace(/^"|"$/g, '')), file, line: i + 1, text: line, options: {} };
      entries.push(cur);
    } else if (key === 'match') {
      hasMatch = true;
      cur = null;
    } else if (cur && key !== 'include') {
      if (!(key in cur.options)) cur.options[key] = value;
    }
    if (key === 'include') {
      includes.push(...value.split(/\s+/));
    }
  });
  return { entries, includes, hasMatch };
}

/**
 * wanted: [{ alias, hostName?, user?, port?, proxyJump?, group? }]
 * existing: Host entries from the user's config and its Includes, WITHOUT the managed file.
 * Returns { toAdd, skipped: [{alias, reason, by, file, line}] }.
 */
function planHosts(wanted, existing) {
  const toAdd = [];
  const skipped = [];
  const seen = new Set();
  for (const w of wanted) {
    const key = w.alias.toLowerCase();
    if (seen.has(key)) { skipped.push({ alias: w.alias, reason: 'duplicate-in-source' }); continue; }
    seen.add(key);
    const hit = existing.find((e) => matchesHostLine(w.alias, e.patterns));
    if (hit) {
      skipped.push({ alias: w.alias, reason: 'covered', by: hit.text, file: hit.file, line: hit.line });
    } else {
      toAdd.push(w);
    }
  }
  return { toAdd, skipped };
}

function render(hosts, header = '# Managed by Ops Deck. Do not edit by hand; use "Update from ansible" in the app.') {
  const out = [header, ''];
  for (const h of hosts) {
    out.push(`Host ${h.alias}`);
    if (h.hostName) out.push(`    HostName ${h.hostName}`);
    if (h.user) out.push(`    User ${h.user}`);
    if (h.port && Number(h.port) !== 22) out.push(`    Port ${h.port}`);
    if (h.proxyJump) out.push(`    ProxyJump ${h.proxyJump}`);
    out.push('');
  }
  return out.join('\n');
}

module.exports = { globToRegExp, matchesHostLine, parseConfig, planHosts, render };
