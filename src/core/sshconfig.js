'use strict';
// Pure logic for generating the managed ssh config block.
// Rule: a host that is already covered by an existing `Host` pattern
// (exact name or wildcard such as *.lab.test) is NOT added again.

/** OpenSSH-style glob: * and ? only. Case-insensitive. */
function globToRegExp(pattern, exactCase) {
  const esc = (exactCase ? pattern : pattern.toLowerCase()).replace(/[.+^${}()|[\]\\]/g, '\\$&');
  return new RegExp('^' + esc.replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
}

/** Does `host` match one Host line (list of patterns, `!x` = negation)?
 *  `exactCase`: the way ssh itself reads a Host line (`Host zabbix` says nothing about `Zabbix`). */
function matchesHostLine(host, patterns, exactCase) {
  const h = exactCase ? host : host.toLowerCase();
  let positive = false;
  for (const p of patterns) {
    if (p.startsWith('!')) {
      if (globToRegExp(p.slice(1), exactCase).test(h)) return false;
    } else if (p !== '*' && globToRegExp(p, exactCase).test(h)) {
      positive = true; // a bare `*` is a catch-all of defaults and does not count as coverage
    }
  }
  return positive;
}

/** Parse config text into Host entries. `Match` blocks are reported, not interpreted. */
function parseConfig(text, file = '') {
  const entries = [];
  const includes = [];
  const includeAt = [];
  const matches = [];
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
      matches.push({ text: value, file, line: i + 1 });
      cur = null;
    } else if (cur && key !== 'include') {
      if (!(key in cur.options)) cur.options[key] = value;
    }
    if (key === 'include') {
      includes.push(...value.split(/\s+/));
      includeAt.push({ at: entries.length, values: value.split(/\s+/) }); // ssh reads the included files at this point
    }
  });
  return { entries, includes, includeAt, hasMatch, matches };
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
    if (h.keyFile) out.push(`    IdentityFile ${h.keyFile}`);
    if (h.certFile) out.push(`    CertificateFile ${h.certFile}`);
    out.push('');
  }
  return out.join('\n');
}

// ---- masks, knock ----
/** Is port knocking already configured for this alias (a Host block option or a Match exec line)? */
function knockPresent(alias, entries, matches = []) {
  for (const e of entries) {
    if (!matchesHostLine(alias, e.patterns)) continue;
    const o = e.options || {};
    if (/knock/i.test((o.proxycommand || '') + ' ' + (o.localcommand || ''))) return true;
  }
  for (const m of matches) {
    if (!/knock/i.test(m.text)) continue;
    const h = /(?:^|\s)(?:original)?host\s+("?)([^"\s]+)\1/i.exec(m.text);
    if (!h) return true; // Match without a host criterion applies to everything
    if (matchesHostLine(alias, h[2].split(','))) return true;
  }
  return false;
}

/** Host patterns of a `Match` line (`host`/`originalhost` criteria), or null when it has none. */
function matchHostPatterns(text) {
  const h = /(?:^|\s)(?:original)?host\s+("?)([^"\s]+)\1/i.exec(text || '');
  return h ? h[2].split(',') : null;
}
/** Does the user's own config (Host names and masks, Match host criteria) cover this alias? A bare `Host *` does not. */
function userCovers(alias, entries = [], matches = []) {
  if (entries.some((e) => matchesHostLine(alias, e.patterns))) return true;
  return matches.some((m) => { const p = matchHostPatterns(m.text); return !!p && matchesHostLine(alias, p); });
}

/** Suggest `*.suffix` masks for aliases sharing a domain suffix (at least `min` hosts). */
function suggestMasks(aliases, min = 3) {
  const count = {};
  for (const a of aliases) {
    const parts = a.split('.');
    for (let i = 1; i < parts.length - 1 + (parts.length > 2 ? 0 : 0); i++) {
      const suffix = parts.slice(i).join('.');
      if (suffix.includes('.')) count[suffix] = (count[suffix] || 0) + 1;
    }
  }
  const all = Object.entries(count).filter(([, n]) => n >= min).map(([s, n]) => ({ mask: '*.' + s, count: n }));
  // narrowest first; a broader mask is kept only if it covers hosts the narrower kept masks do not
  all.sort((a, b) => b.mask.length - a.mask.length);
  const kept = [];
  for (const m of all) {
    const inside = kept.filter((k) => k.mask.endsWith(m.mask.slice(1))).reduce((s, k) => s + k.count, 0);
    if (m.count > inside) kept.push({ ...m, count: m.count - inside });
  }
  return kept.sort((a, b) => a.mask.localeCompare(b.mask));
}

/** Text <-> rules. One rule per line: `*.lab.test | User=ops | ProxyJump=pam | knock=knock {host} 7000 8000` */
function parseRulesText(text) {
  const rules = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const [mask, ...rest] = line.split('|').map((s) => s.trim());
    if (!mask) continue;
    const rule = { mask, options: {}, knock: '' };
    for (const part of rest) {
      const i = part.indexOf('='); if (i < 1) continue;
      const k = part.slice(0, i).trim(); const v = part.slice(i + 1).trim();
      if (k.toLowerCase() === 'knock') rule.knock = v; else rule.options[k] = v;
    }
    rules.push(rule);
  }
  return rules;
}
function rulesToText(rules) {
  return (rules || []).map((r) => [r.mask, ...Object.entries(r.options || {}).map(([k, v]) => k + '=' + v), ...(r.knock ? ['knock=' + r.knock] : [])].join(' | ')).join('\n');
}

/**
 * Managed config: mask blocks first (with knock via `Match originalhost MASK exec`, only when the existing config has none),
 * then single hosts that no existing pattern and no mask covers.
 */
function renderManaged({ rules = [], hosts = [], existing = [], matches = [] }) {
  const out = ['# Managed by Ops Deck. Do not edit by hand; use "Update from ansible" in the app.', ''];
  const knockAdded = []; const knockExisting = [];
  // Hosts whose real address differs from the name (inventory/SecureCRT knows the IP) get their own block FIRST:
  // ssh takes the first value of every option, so HostName is already set when the knock `Match exec` and ProxyCommand run.
  const emitted = new Set();
  for (const h of hosts) {
    if (!h.alias || /[*?!\s]/.test(h.alias) || !h.hostName || String(h.hostName).toLowerCase() === String(h.alias).toLowerCase()) continue;
    if (userCovers(h.alias, existing, matches)) continue; // the user's own config (a name or a mask such as *.uni.vm) wins
    out.push(`Host ${h.alias}`, `    HostName ${h.hostName}`);
    if (h.user) out.push(`    User ${h.user}`);
    if (h.port && Number(h.port) !== 22) out.push(`    Port ${h.port}`);
    if (h.proxyJump) out.push(`    ProxyJump ${h.proxyJump}`);
    if (h.keyFile) out.push(`    IdentityFile ${h.keyFile}`);
    if (h.certFile) out.push(`    CertificateFile ${h.certFile}`);
    out.push('');
    emitted.add(h.alias);
  }
  for (const r of rules) {
    if (r.knock) {
      const rep = r.mask.replace(/[*?]/g, 'x');
      if (knockPresent(rep, existing, matches)) knockExisting.push(r.mask);
      else {
        const cmd = r.knock.replace(/\{host\}/g, '%h').replace(/"/g, '\\"');
        out.push(`Match originalhost ${r.mask} exec "${cmd}"`, '');
        knockAdded.push(r.mask);
      }
    }
    // Options the user's own config already sets for these hosts stay theirs: ssh would otherwise take ours (this file is read first).
    const rep = r.mask.replace(/[*?]/g, 'x');
    const own = existing.filter((e) => matchesHostLine(rep, e.patterns)).reduce((s, e) => Object.assign({}, e.options || {}, s), {});
    const opts = Object.entries(r.options || {}).filter(([k]) => !(k.toLowerCase() in own));
    if (!opts.length) continue;
    out.push(`Host ${r.mask}`);
    for (const [k, v] of opts) out.push(`    ${k} ${v}`);
    out.push('');
  }
  const virtual = rules.map((r) => ({ patterns: [r.mask], file: '(rules)', line: 0, text: 'Host ' + r.mask }));
  const byMatch = matches.map((m) => matchHostPatterns(m.text)).filter(Boolean).map((p) => ({ patterns: p, file: '(match)', line: 0, text: 'Match host ' + p.join(',') }));
  const plan = planHosts(hosts, [...existing, ...byMatch, ...virtual]);
  for (const h of plan.toAdd) {
    if (emitted.has(h.alias)) continue;
    out.push(`Host ${h.alias}`);
    if (h.hostName) out.push(`    HostName ${h.hostName}`);
    if (h.user) out.push(`    User ${h.user}`);
    if (h.port && Number(h.port) !== 22) out.push(`    Port ${h.port}`);
    if (h.proxyJump) out.push(`    ProxyJump ${h.proxyJump}`);
    if (h.keyFile) out.push(`    IdentityFile ${h.keyFile}`);
    if (h.certFile) out.push(`    CertificateFile ${h.certFile}`);
    out.push('');
  }
  return { text: out.join('\n'), toAdd: plan.toAdd, skipped: plan.skipped, knockAdded, knockExisting };
}

/**
 * Masks worth adding for hosts that the user's config does not cover: at least `min` uncovered hosts share a domain suffix AND
 * identical settings (user, port, jump host, key). Hosts that differ stay as single blocks. Returns rules ready for the rules text.
 */
function suggestHostMasks(hosts, existing = [], min = 3) {
  const plan = planHosts(hosts, existing);
  const open = plan.toAdd.filter((h) => h.alias && !/[*?!\s]/.test(h.alias) && h.alias.includes('.') && (!h.hostName || String(h.hostName).toLowerCase() === h.alias.toLowerCase()));
  const out = [];
  for (const m of suggestMasks(open.map((h) => h.alias), min)) {
    const suffix = m.mask.slice(1);
    const group = open.filter((h) => h.alias.toLowerCase().endsWith(suffix.toLowerCase()));
    const sig = (h) => JSON.stringify([h.user || '', h.port && Number(h.port) !== 22 ? Number(h.port) : '', h.proxyJump || '', h.keyFile || '']);
    if (new Set(group.map(sig)).size !== 1) continue;
    const h = group[0]; const options = {};
    if (h.user) options.User = h.user; if (h.port && Number(h.port) !== 22) options.Port = String(h.port);
    if (h.proxyJump) options.ProxyJump = h.proxyJump; if (h.keyFile) options.IdentityFile = h.keyFile;
    out.push({ mask: m.mask, count: group.length, options, hosts: group.map((x) => x.alias) });
  }
  return out;
}

// Options for a background ssh/scp/rsync call (BatchMode, no terminal) so it reaches the host exactly like the
// interactive tab does: what ~/.ssh/config already says is left to ssh, what only Ops Deck knows (login asked once,
// address, port, key and jump host from inventory or SecureCRT) is passed as `-o Key=Value`, which ssh, scp, sftp and
// rsync -e all understand. info: sshInfo() result ({user, hostName, port, proxyJump, keyFile}); host: state.hosts record.
function targetOpts(alias, info, host, fallbackUser, defaultKey) {
  const i = info || {}; const h = host || {}; const o = [];
  const ok = (v) => v !== undefined && v !== null && String(v) !== '' && !/[\s"'\0]/.test(String(v));
  const user = h.user || fallbackUser;
  if (!i.user && ok(user)) o.push('-o', 'User=' + user);
  if (!i.hostName && ok(h.hostName) && h.hostName !== alias) o.push('-o', 'HostName=' + h.hostName);
  if (!i.port && ok(h.port) && String(h.port) !== '22') o.push('-o', 'Port=' + h.port);
  const effKey = h.authMode === 'password' ? '' : (h.keyFile || defaultKey || '');
  if (!i.keyFile && effKey && !/[\r\n"'\0]/.test(String(effKey)) && !/\.ppk$/i.test(effKey)) {
    o.push('-o', 'IdentityFile=' + effKey, '-o', 'IdentitiesOnly=yes');
  }
  const effCert = h.authMode === 'password' ? '' : (h.certFile || '');
  if (!i.certFile && effCert && !/[\r\n"'\0]/.test(String(effCert))) {
    o.push('-o', 'CertificateFile=' + effCert);
  }
  if (!i.proxyJump && ok(h.proxyJump)) o.push('-o', 'ProxyJump=' + h.proxyJump);
  return o;
}
// The same options as one `ssh ...` string for rsync -e and terminal lines. -o values are free of spaces and quotes;
// the -F path may hold spaces (a home folder such as C:\Users\Ivan Petrov) and is double-quoted, which rsync -e understands.
function sshCommand(opts) { return ['ssh'].concat(opts || []).map((x) => (/\s/.test(x) ? '"' + x + '"' : x)).join(' '); }

/**
 * The config Ops Deck passes to ssh, scp and rsync with `-F`. Ops Deck never edits ~/.ssh/config or ~/.ssh/config.d:
 * this file reads the user's own config first (its Includes such as config.d/* resolve from ~/.ssh as usual), then
 * what Ops Deck generated for hosts that config does not cover, then the system config that -F would otherwise skip.
 * ssh takes the first value of every option, so the user's settings always win.
 */
function wrapperConfig({ managed = '~/.ops-deck/ssh/managed', win = false } = {}) {
  return [
    '# Written by Ops Deck. Ops Deck runs ssh, scp and rsync with -F <this file>; your ~/.ssh/config is never changed.',
    '# Order: your ~/.ssh/config (with its Includes), then hosts Ops Deck knows that your config does not cover' + (win ? '.' : ', then the system config.'),
    'Include ~/.ssh/config',
    'Match all',
    'Include ' + managed,
    ...(win ? [] : ['Match all', 'Include /etc/ssh/ssh_config']),
    '',
  ].join('\n');
}
// Win32 OpenSSH validates the wrapper and every included configuration file.
// Only these two generated files are eligible for repair.
function windowsManagedAclScript(home) {
  const folder = String(home).replace(/[\\/]+$/, '').replace(/'/g, "''");
  return [
    "$ErrorActionPreference = 'Stop'",
    "$folder = Join-Path '" + folder + "' '.ops-deck\\ssh'",
    '$userSid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User',
    "foreach ($file in @('managed', 'config')) {",
    '  $path = Join-Path $folder $file',
    '  $item = Get-Item -LiteralPath $path -Force',
    '  if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {',
    "    throw 'Expected a regular Ops Deck configuration file'",
    '  }',
    '  $acl = [IO.File]::GetAccessControl($path)',
    '  $acl.SetAccessRuleProtection($true, $false)',
    '  foreach ($rule in $acl.Access) { $acl.RemoveAccessRuleSpecific($rule) }',
    '  if ($acl.GetOwner([System.Security.Principal.SecurityIdentifier]) -ne $userSid) { $acl.SetOwner($userSid) }',
    "  $acl.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new($userSid, 'FullControl', 'Allow'))",
    '  [IO.File]::SetAccessControl($path, $acl)',
    '}',
  ].join('\n');
}
/** `ssh -G` output: does ssh itself know no address for the alias although a file Ops Deck read names one?
 *  (a config.d file nothing includes, an Include that sits inside another Host block) */
function sshMissesHostName(alias, hostName, dump) {
  const m = /^hostname (\S+)\s*$/m.exec(String(dump || ''));
  const a = String(alias).toLowerCase();
  return !!m && !!hostName && String(hostName).toLowerCase() !== a && m[1].toLowerCase() === a;
}
/** Is this file one Ops Deck generated (safe to move or delete)? */
function isManagedText(text) { return /^# Managed by Ops Deck\./.test(String(text || '')); }

module.exports = { sshMissesHostName, wrapperConfig, windowsManagedAclScript, isManagedText, userCovers, matchHostPatterns, targetOpts, sshCommand, suggestHostMasks, globToRegExp, matchesHostLine, parseConfig, planHosts, render, knockPresent, suggestMasks, parseRulesText, rulesToText, renderManaged };
