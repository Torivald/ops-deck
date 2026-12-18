'use strict';
// Ansible panel core: inventory (ini) parser, command builder, runner wrappers
// (local / docker image / wsl / ssh host), prod protection, output parser. No I/O.

const q = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";

// ---- inventory (ini) ----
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
    if (kind === 'vars') { const i = line.indexOf('='); if (i > 0) (groupVars[cur] = groupVars[cur] || {})[line.slice(0, i).trim()] = unquoteIni(line.slice(i + 1).trim()); continue; }
    const parts = line.match(/(?:[^\s"'\[]+|\[[^\]]*\]|"[^"]*"|'[^']*')+/g) || [];
    const name = parts[0]; if (!name) continue;
    if (!g(cur).hosts.includes(name)) g(cur).hosts.push(name);
    const v = hostVars[name] || (hostVars[name] = {});
    for (const kv of parts.slice(1)) { const i = kv.indexOf('='); if (i > 0) v[kv.slice(0, i)] = unquoteIni(kv.slice(i + 1)); }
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
// What each tag means: the tasks, roles and plays it is attached to, or the comment on the tags line
// (`tags: [nginx]  # только конфиг nginx`). Returns {tag: ['задача «…»', 'роль x', 'комментарий'], ...}.
function tagInfo(text) {
  const lines = String(text || '').split(/\r?\n/); const info = {};
  const add = (t, w) => { const a = (info[t] = info[t] || []); if (w && !a.includes(w) && a.length < 6) a.push(w); };
  const keyIndent = (l) => { const m = /^(\s*)(-\s+)?/.exec(l); return m[1].length + (m[2] ? m[2].length : 0); };
  const unq = (s) => String(s || '').trim().replace(/^["']|["']$/g, '').trim();
  lines.forEach((line, i) => {
    if (/^\s*#/.test(line)) return;
    const m = /\btags:\s*(\[[^\]]*\]|"[^"]*"|'[^']*'|[^\n}#,]+(?:,[^\n}#,]+)*)/.exec(line); if (!m) return;
    const tags = m[1].replace(/^[\["']|[\]"']$/g, '').split(',').map((t) => t.trim().replace(/^["']|["']$/g, '')).filter((t) => t && /^[\w.-]+$/.test(t));
    if (!tags.length) return;
    const whats = [];
    const cm = /#\s*(.+)$/.exec(line.slice(m.index)); if (cm) whats.push(cm[1].trim());
    const inl = /\brole:\s*([\w.\/-]+)/.exec(line); if (inl) whats.push('роль ' + inl[1]);
    if (!inl) {
      const I = keyIndent(line);
      for (let j = i - 1, n = 0; j >= 0 && n < 40; j--, n++) {
        const l = lines[j]; if (!l.trim() || /^\s*#/.test(l)) continue;
        const k = keyIndent(l); if (k < I) break;
        if (k !== I) continue;
        let x;
        if ((x = /^\s*(?:-\s+)?name:\s*(.+)$/.exec(l))) whats.push('«' + unq(x[1]) + '»');
        else if ((x = /^\s*(?:-\s+)?(?:role|include_role|import_role):\s*(\S.*)$/.exec(l))) whats.push('роль ' + unq(x[1]));
        else if ((x = /^\s*(?:-\s+)?(?:include_tasks|import_tasks|import_playbook):\s*(\S.*)$/.exec(l))) whats.push('файл ' + unq(x[1]));
        if (/^\s*-\s/.test(l)) break; // start of this list item
      }
    }
    for (const t of tags) { add(t, null); for (const w of whats) add(t, w); }
  });
  return info;
}
// `ansible-playbook --list-tags`: every tag of the playbook, including the ones inside roles.
function parseListTags(out) {
  const set = new Set();
  for (const m of String(out || '').matchAll(/TAGS:\s*\[([^\]]*)\]/g)) for (const t of m[1].split(',')) { const x = t.trim(); if (x && /^[\w.-]+$/.test(x)) set.add(x); }
  return [...set].sort();
}
// A playbook whose plays all run on this machine (hosts: localhost) needs neither an inventory nor --limit.
function localOnly(text) {
  const vals = [...String(text || '').matchAll(/^\s*-?\s*hosts:\s*(.+?)\s*(?:#.*)?$/gm)].map((m) => m[1].trim().replace(/^["']|["']$/g, '').trim().toLowerCase());
  return vals.length > 0 && vals.every((v) => /^(localhost|127\.0\.0\.1|::1)$/.test(v));
}
// `inventory = ...` from the [defaults] section of ansible.cfg (used when no inventory is picked)
function cfgInventory(text) {
  let sect = '';
  for (const raw of String(text || '').split(/\r?\n/)) {
    const l = raw.replace(/\s[#;].*$/, '').trim(); if (!l || /^[#;]/.test(l)) continue;
    const s = /^\[([^\]]+)\]$/.exec(l); if (s) { sect = s[1].trim(); continue; }
    const m = /^inventory\s*=\s*(.+)$/.exec(l); if (m && sect === 'defaults') return m[1].trim();
  }
  return '';
}
// Several inventories at once (ansible merges them the same way): groups with the same name are combined.
function mergeInventories(list) {
  const out = { groups: { ungrouped: { hosts: [], children: [] } }, hostVars: {}, groupVars: {} };
  for (const inv of list || []) {
    if (!inv) continue;
    for (const [g, v] of Object.entries(inv.groups || {})) { const o = out.groups[g] || (out.groups[g] = { hosts: [], children: [] }); for (const h of v.hosts) if (!o.hosts.includes(h)) o.hosts.push(h); for (const c of v.children) if (!o.children.includes(c)) o.children.push(c); }
    for (const [h, v] of Object.entries(inv.hostVars || {})) out.hostVars[h] = Object.assign({}, out.hostVars[h] || {}, v);
    for (const [g, v] of Object.entries(inv.groupVars || {})) out.groupVars[g] = Object.assign({}, out.groupVars[g] || {}, v);
  }
  return out;
}
// Top-level groups (not a child of another group) for a tree view: [{name, children:[...], hosts:[...]}]
function topGroups(inv) {
  const kids = new Set(Object.values(inv.groups || {}).flatMap((g) => g.children));
  return Object.keys(inv.groups || {}).filter((g) => g !== 'all' && g !== 'ungrouped' && !kids.has(g)).sort();
}
// "hosts: '{{ hosts_target | default([]) }}'" -> variable the user must supply
function requiredVars(text) {
  const m = /^\s*-?\s*hosts:\s*['"]?\{\{\s*([A-Za-z_]\w*)/m.exec(String(text || ''));
  return m ? [m[1]] : [];
}
// ready-made command lines kept in comments ("# ansible-playbook ..."), joining trailing `\` continuations
function howtoLines(text) {
  const raw = String(text || '').split(/\r?\n/);
  const out = [];
  for (let i = 0; i < raw.length; i++) {
    let l = raw[i].replace(/^\s*#\s?/, '').trim();
    if (!/^ansible-playbook\s/.test(l)) continue;
    while (l.endsWith('\\') && i + 1 < raw.length) {
      l = l.slice(0, -1).trim() + ' ' + raw[++i].replace(/^\s*#\s?/, '').trim();
    }
    out.push(l.replace(/\s+/g, ' ').trim());
  }
  return out;
}
// Extra-var hints found in playbook comments (`--extra-vars "..."`, `--extra-vars=@file`) and `when: x is defined`.
function scanVarHints(text, exclude = []) {
  const skip = new Set(exclude || []);
  const seen = new Set(); const out = [];
  const add = (expr) => {
    const s = String(expr || '').trim();
    if (!s || seen.has(s)) return;
    const key = s[0] === '@' ? s : s.split('=')[0].trim();
    if (skip.has(key)) return;
    seen.add(s); out.push(s);
  };
  for (const line of howtoLines(text)) {
    const p = parseHowtoLine(line);
    for (const f of p.extraVarsFiles) add('@' + f);
    for (const [k, v] of Object.entries(p.extraVars)) add(k + '=' + v);
  }
  // Inline comments like `# --extra-vars "prometheus_install=true"` on role lines
  for (const m of String(text || '').matchAll(/--extra-vars(?:\s+|=)(?:"([^"]+)"|'([^']+)'|(\S+))/g)) {
    const val = m[1] !== undefined ? m[1] : m[2] !== undefined ? m[2] : m[3];
    const p = parseExtraVarsText(val);
    for (const f of p.files) add('@' + f);
    for (const [k, v] of Object.entries(p.vars)) add(k + '=' + v);
  }
  for (const m of String(text || '').matchAll(/\bwhen:\s*[^\n]*?\b([A-Za-z_]\w*)\s+is\s+defined\b/g)) {
    const k = m[1];
    if (!skip.has(k) && !out.some((x) => x.startsWith(k + '='))) add(k + '=true');
  }
  return out.slice(0, 16);
}

// ---- command ----
const MODES = ['run', 'check', 'checkdiff'];
function validToken(s) { return typeof s === 'string' && s !== '' && !/[\r\n\0]/.test(s); }
// p: {playbook, inventory, limit, tags[], skipTags[], mode, verbosity 0-4, extraVars{}, extraVarsFiles[], startAt, step, forks, become, serial, vaultFile, askVault, askBecome}
// Format one extra var for ansible-playbook `-e`: JSON arrays/objects become `-e '{"k":[...]}'` so Ansible parses them as real lists/dicts instead of strings.
function formatExtraVar(k, v) {
  const s = String(v);
  if (/^\s*[\[{]/.test(s)) {
    try {
      const parsed = JSON.parse(s);
      if (parsed && typeof parsed === 'object') return JSON.stringify({ [k]: parsed });
    } catch (e) { /* pass as plain string */ }
  }
  return k + '=' + s;
}
// Parse multiline extra-vars text:
// - `KEY=value` (including JSON values like `DOMAINS=["nau.im"]`, or multiple `a=1 b=2` pairs on one line)
// - JSON object lines (`{"DOMAINS":["nau.im"]}`)
// - `@path/to/vars.yml` (extra-vars file)
function parseExtraVarsText(text) {
  const out = {}; const files = []; const errors = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line[0] === '#') continue;
    if (line[0] === '@') {
      const f = line.slice(1).trim();
      if (f) files.push(f); else errors.push('пустой путь после @');
      continue;
    }
    if (line[0] === '{') {
      try {
        const obj = JSON.parse(line);
        if (!obj || typeof obj !== 'object' || Array.isArray(obj)) { errors.push('ожидался JSON-объект: ' + line.slice(0, 60)); continue; }
        for (const [k, v] of Object.entries(obj)) {
          if (!/^[A-Za-z_]\w*$/.test(k)) { errors.push('недопустимое имя переменной: ' + k); continue; }
          out[k] = typeof v === 'string' ? v : JSON.stringify(v);
        }
      } catch (e) { errors.push('ошибка JSON: ' + line.slice(0, 60)); }
      continue;
    }
    // Single key=JSON value (e.g. DOMAINS=["nau.im", "nau.team"]) stays intact; otherwise split multiple `k1=v1 k2=v2` pairs.
    const i = line.indexOf('=');
    if (i <= 0) { errors.push('ожидалось ИМЯ=значение: ' + line.slice(0, 60)); continue; }
    const k0 = line.slice(0, i).trim(), v0 = line.slice(i + 1).trim();
    if (/^[A-Za-z_]\w*$/.test(k0) && (/^[\[{]/.test(v0) || !/\s+[A-Za-z_]\w*=/.test(v0))) {
      if (v0) out[k0] = v0;
      continue;
    }
    const pairs = line.match(/[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|\S+)/g);
    if (pairs && pairs.length) {
      for (const pair of pairs) {
        const j = pair.indexOf('=');
        const k = pair.slice(0, j).trim(), v = pair.slice(j + 1).trim().replace(/^["']|["']$/g, '');
        if (/^[A-Za-z_]\w*$/.test(k) && v) out[k] = v;
      }
    } else errors.push('недопустимое имя переменной: ' + k0);
  }
  return { vars: out, files: [...new Set(files)], errors };
}
// Parse a comment example (`# ansible-playbook ... --tags ... --extra-vars ... -b -kK`) to prefill the launch form.
function parseHowtoLine(line) {
  const tokens = []; const re = /"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g; let m;
  while ((m = re.exec(String(line || '')))) tokens.push(m[1] !== undefined ? m[1].replace(/\\"/g, '"') : m[2] !== undefined ? m[2] : m[3]);
  const res = { tags: [], skipTags: [], limit: '', extraVars: {}, extraVarsFiles: [], become: false, askVault: false, askBecome: false, askPass: false };
  const addEv = (val) => {
    const p = parseExtraVarsText(val);
    Object.assign(res.extraVars, p.vars);
    for (const f of p.files) if (!res.extraVarsFiles.includes(f)) res.extraVarsFiles.push(f);
  };
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i], next = tokens[i + 1];
    if ((t === '--tags' || t === '-t') && next) { res.tags.push(...next.split(',').map((x) => x.trim()).filter(Boolean)); i++; }
    else if (t === '--skip-tags' && next) { res.skipTags.push(...next.split(',').map((x) => x.trim()).filter(Boolean)); i++; }
    else if ((t === '--limit' || t === '-l') && next) { res.limit = next; i++; }
    else if ((t === '--extra-vars' || t === '-e') && next) { addEv(next); i++; }
    else if (t.startsWith('--extra-vars=')) addEv(t.slice(13));
    else if (t.startsWith('-e') && t.length > 2) addEv(t.slice(2));
    else if (t === '-b' || t === '--become') res.become = true;
    else if (t === '--ask-vault-pass') res.askVault = true;
    else if (t === '--ask-become-pass') res.askBecome = true;
    else if (t === '--ask-pass') res.askPass = true;
    else if (/^-[bkK]+$/.test(t)) {
      if (t.includes('b')) res.become = true;
      if (t.includes('k')) res.askPass = true;
      if (t.includes('K')) res.askBecome = true;
    }
  }
  res.tags = [...new Set(res.tags)];
  res.skipTags = [...new Set(res.skipTags)];
  return res;
}
function buildArgv(p) {
  if (!p || !validToken(p.playbook)) throw new Error('playbook required');
  const a = ['ansible-playbook', p.playbook];
  for (const i of [].concat(p.inventory || [])) if (validToken(i)) a.push('-i', i);
  const limit = Array.isArray(p.limit) ? p.limit.join(',') : p.limit;
  if (limit) a.push('--limit', limit);
  if (p.tags && p.tags.length) a.push('--tags', p.tags.join(','));
  if (p.skipTags && p.skipTags.length) a.push('--skip-tags', p.skipTags.join(','));
  if (p.mode === 'check') a.push('--check');
  else if (p.mode === 'checkdiff') a.push('--check', '--diff');
  else if (p.mode === 'diff') a.push('--diff');
  if (p.verbosity > 0) a.push('-' + 'v'.repeat(Math.min(4, p.verbosity)));
  for (const [k, v] of Object.entries(p.extraVars || {})) { if (!/^[A-Za-z_]\w*$/.test(k) || !validToken(String(v))) throw new Error('bad extra var ' + k); a.push('-e', formatExtraVar(k, v)); }
  for (const f of p.extraVarsFiles || []) a.push('-e', '@' + f);
  if (p.startAt) a.push('--start-at-task', p.startAt);
  if (p.step) a.push('--step');
  if (p.forks) a.push('--forks', String(parseInt(p.forks, 10)));
  if (p.become) a.push('--become');
  if (p.serial) a.push('-e', 'serial=' + p.serial);
  if (p.vaultFile) a.push('--vault-password-file', p.vaultFile);
  if (p.askVault) a.push('--ask-vault-pass');
  if (p.askBecome) a.push('--ask-become-pass');
  if (p.askPass) a.push('--ask-pass');
  return a;
}
const invArgs = (inv) => [].concat(inv || []).filter(Boolean).flatMap((i) => ['-i', i]);
const listTagsArgv = (p) => ['ansible-playbook', p.playbook].concat(invArgs(p.inventory), p.extraVars ? Object.entries(p.extraVars).flatMap(([k, v]) => ['-e', k + '=' + v]) : [], ['--list-tags']);
const listHostsArgv = (p) => ['ansible-playbook', p.playbook].concat(invArgs(p.inventory), p.limit ? ['--limit', [].concat(p.limit).join(',')] : [], p.extraVars ? Object.entries(p.extraVars).flatMap(([k, v]) => ['-e', k + '=' + v]) : [], ['--list-hosts']);
const syntaxArgv = (p) => ['ansible-playbook', p.playbook].concat(invArgs(p.inventory), ['--syntax-check']);
const lintArgv = (p) => ['ansible-lint', p.playbook];
const galaxyArgv = (file) => ['ansible-galaxy', 'install', '-r', file || 'requirements.yml'];
const graphArgv = (inv) => ['ansible-inventory', '-i', inv, '--graph'];

// display line, secrets never appear in it
function shellLine(argv) { return argv.map((x) => (/^[\w@%+=:,./-]+$/.test(x) ? x : q(x))).join(' '); }

// runner wrapping: returns {file,args,cwd?} or a shell string for ssh
// runner: {kind:'local'|'docker'|'wsl'|'ssh', host?, image?, workdir?, mounts?[]}
const SSH_PREP = 'H="${HOME:-/root}"; mkdir -p "$H/.ssh" && chmod 700 "$H/.ssh" && cp /tmp/.opsdeck/id_key "$H/.ssh/id_rsa" && chmod 600 "$H/.ssh/id_rsa"; '
  + 'O="-i $H/.ssh/id_rsa -o IdentitiesOnly=yes"; '
  + 'if [ -f /tmp/.opsdeck/known_hosts ]; then cp /tmp/.opsdeck/known_hosts "$H/.ssh/known_hosts"; O="$O -o UserKnownHostsFile=$H/.ssh/known_hosts"; else O="$O -o StrictHostKeyChecking=accept-new"; fi; '
  + 'export GIT_SSH_COMMAND="ssh $O" ANSIBLE_PRIVATE_KEY_FILE="$H/.ssh/id_rsa"; '
  + 'case "$1" in ansible|ansible-playbook) set -- "$@" -e "ansible_ssh_private_key_file=$H/.ssh/id_rsa" -e "ansible_private_key_file=$H/.ssh/id_rsa" ;; esac; exec "$@"';
// The vault password file: a folder mounted from Windows (Docker, WSL) shows every file as executable, and Ansible then
// tries to run the password file as a script ("Exec format error"). It is copied to /tmp with mode 600 first. It is
// handed over as ANSIBLE_VAULT_PASSWORD_FILE, which also replaces a `vault_password_file` from ansible.cfg that may not
// exist on this computer ("The vault password file .vault was not found").
const vaultPrep = (src) => 'cp ' + q(src) + ' /tmp/.opsdeck-vault && chmod 600 /tmp/.opsdeck-vault && export ANSIBLE_VAULT_PASSWORD_FILE=/tmp/.opsdeck-vault; ';
function wrap(runner, argv, workdir) {
  const r = runner || { kind: 'local' };
  const vf = r.vaultFile && /^\.opsdeck-vault-[a-z0-9]+$/.test(r.vaultFile) ? r.vaultFile : '';
  if (r.kind === 'local') return Object.assign({ file: argv[0], args: argv.slice(1), cwd: workdir }, vf ? { env: { ANSIBLE_VAULT_PASSWORD_FILE: r.vaultPath || vf } } : {});
  if (r.kind === 'docker') {
    if (!r.image) throw new Error('docker image is not set');
    const mounts = (r.mounts || []).flatMap((m) => ['-v', m]);
    // The container sees none of this computer's environment: no colour/cursor codes, and the repo's ansible.cfg is named explicitly (a folder mounted from Windows looks world-writable, and Ansible then ignores ansible.cfg in it).
    const env = ['-e', 'ANSIBLE_NOCOLOR=1', '-e', 'ANSIBLE_FORCE_COLOR=0', '-e', 'PYTHONUNBUFFERED=1'].concat(r.cfg ? ['-e', 'ANSIBLE_CONFIG=/app/ansible.cfg'] : []);
    // The key: `~` is not expanded without a shell and a Windows mount shows wide permissions that ssh refuses, so the key (and known_hosts) is mounted aside and copied with proper rights before the command runs.
    const keyMounts = r.sshKey ? ['-v', r.sshKey + ':/tmp/.opsdeck/id_key:ro'].concat(r.knownHosts ? ['-v', r.knownHosts + ':/tmp/.opsdeck/known_hosts:ro'] : []) : [];
    const prep = (vf ? vaultPrep('/app/' + vf) : '') + (r.sshKey ? SSH_PREP : 'exec "$@"');
    const prefix = r.sshKey || vf ? ['sh', '-c', prep, 'sh'] : [];
    return { file: 'docker', args: ['run', '--rm', '--network', 'host', '-v', workdir + ':/app', '-w', '/app'].concat(env, mounts, keyMounts, [r.image], prefix, argv) };
  }
  if (r.kind === 'wsl') return { file: 'wsl.exe', args: ['--cd', workdir, '--'].concat(vf ? ['sh', '-c', vaultPrep('./' + vf) + 'exec "$@"', 'sh'] : [], argv) };
  if (r.kind === 'ssh') return { file: 'ssh', args: ['-t', r.host, 'cd ' + q(r.workdir || workdir) + ' && ' + shellLine(argv)] };
  throw new Error('unknown runner ' + r.kind);
}

// ---- prod detection: tag, name token or group token matching the markers (default prod, prd); unknown hosts are flagged ----
const DEFAULT_PROD = ['prod', 'prd'];
function tokens(s) { return String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean); }
// h: {name, tags, known}, groups: group names the host belongs to
function isProd(h, groups, markers) {
  const m = (markers && markers.length ? markers : DEFAULT_PROD).map((x) => String(x).toLowerCase());
  if ((h.tags || []).some((t) => m.includes(String(t).toLowerCase()))) return true;
  if (tokens(h.name).some((t) => m.includes(t))) return true;
  return (groups || []).some((g) => tokens(g).some((t) => m.includes(t)));
}
function groupsOf(inv, host) { return Object.keys(inv.groups).filter((g) => inv.groups[g].hosts.includes(host)); }
// builds the host list the policy needs from inventory names; lookup(name) -> ssh host record or null
// inv may be null (no inventory found by the scan, ansible.cfg still supplies one): the --limit names are then
// checked on their own, so a prod host or group named in the limit is never missed.
function hostsForPolicy(inv, limit, lookup, markers) {
  inv = inv || { groups: {}, hostVars: {} };
  const names = limit ? limit.split(/[,:]/).map((x) => x.trim()).filter(Boolean).flatMap((x) => (inv.groups[x] ? groupHosts(inv, x) : [x])) : Object.keys(inv.hostVars);
  return [...new Set(names)].map((n) => {
    const rec = lookup(n) || lookup((inv.hostVars[n] || {}).ansible_ssh_host) || null;
    const h = { name: n, tags: rec ? rec.tags || [] : [], known: !!rec };
    if (isProd(h, groupsOf(inv, n), markers)) h.tags = [...h.tags.filter((t) => t !== 'prod'), 'prod'];
    return h;
  });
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
  const hvVal = p.hostsVar && p.extraVars ? String(p.extraVars[p.hostsVar] || '').trim() : '';
  const scoped = !!(p.limit || (hvVal && hvVal !== 'all' && hvVal !== '*'));
  if (!scoped && !p.localOnly) out.needs.push('nolimit');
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
// Terminal control sequences (colours, cursor moves, clear screen, window title) and Docker's trailing advice are not part of the log.
const TERM_SEQ = /\x1b\[[0-9;?]*[ -\/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][A-Za-z0-9]|\x1b[=>]/g;
function stripTerminal(text) {
  return String(text || '').replace(/\x1b\[\d*(?:;\d*)?[Hf]/g, '\n').replace(TERM_SEQ, '').replace(/\r(?!\n)/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/\n*What's next:[\s\S]*?(?:docker ai[^\n]*)?\s*$/, '\n').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
}
// A readable cause and a way out for the failures people hit most.
function explainFailure(text) {
  const t = stripTerminal(text); const out = []; let m;
  if ((m = /lookup plugin '([\w.]+)' was not found/.exec(t))) out.push(m[1] === 'ara_api' || /ara/.test(m[1])
    ? 'Нет плагина «' + m[1] + '»: он приходит из ARA (Python-пакет ara и коллекция recordsansible.ara), а в этом окружении ARA не установлен или не подключён. Это не ошибка плейбука. Нужен образ или окружение, где есть ARA, либо не запускайте этот плейбук здесь.'
    : 'Нет плагина lookup «' + m[1] + '»: нужная коллекция не установлена. Попробуйте «galaxy install» (requirements.yml) или образ, где она есть.');
  if ((m = /couldn't resolve module\/action '([\w.]+)'/i.exec(t)) || (m = /Could not find or access|no module named '?([\w.]+)/i.exec(t))) out.push('Не найден модуль или коллекция' + (m[1] ? ' «' + m[1] + '»' : '') + '. Установите коллекцию через «galaxy install» или возьмите образ, где она есть.');
  if (/ModuleNotFoundError: No module named '([\w.]+)'/.test(t)) out.push('Не хватает Python-пакета «' + /No module named '([\w.]+)'/.exec(t)[1] + '» в окружении, где запущен Ansible (pip install в образе).');
  if (/world writable directory/i.test(t)) out.push('Ansible игнорирует ansible.cfg, потому что папка доступна всем на запись. Ops Deck указывает конфиг явно; если предупреждение осталось, запустите из папки с правами 755.');
  if (/Could not read from remote repository|Permission denied \(publickey\)/i.test(t) && /git clone|git@|ssh:\/\//i.test(t)) out.push('Не удалось клонировать по SSH: ключ не попал в контейнер или у него нет доступа к репозиторию. Укажите SSH-ключ в «Запуск» (полный путь, лучше без ~), проверьте, что он без пароля и добавлен в GitLab.');
  else if (/Permission denied \(publickey|Host key verification failed/i.test(t)) out.push('Хост не пускает по ключу: ключ не передан или хост не в known_hosts. Проверьте SSH-ключ в настройках запуска.');
  if ((m = /The role '([^']+)' was not found/i.exec(t))) out.push('Не найдена роль «' + m[1] + '»: установите роли через «galaxy install» (requirements.yml).');
  if (/Data could not be sent to remote host/i.test(t)) out.push('Не удалось подключиться к хосту по SSH: проверьте SSH-ключ в настройках запуска (и что ключ в group_vars не зашифрован Ansible Vault) и доступность хоста.');
  if (/Could not match supplied host pattern|Specified inventory.*not found|No inventory was parsed/i.test(t)) out.push('Inventory не нашёл хосты: проверьте выбранный inventory и --limit.');
  if (/skipping:\s*no hosts matched/i.test(t)) out.push('Плейбук не нашёл ни одного подходящего хоста (no hosts matched): проверьте выбранный inventory, хосты/группы и переменную hosts в плейбуке.');
  if ((m = /vault password file (\S+?) was not found/i.exec(t))) out.push('В ansible.cfg указан файл пароля vault «' + m[1].split('/').pop() + '», а в папке репозитория его нет. Включите «Спросить пароль vault»: Ops Deck подставит пароль вместо этого файла.');
  else if (/Problem running vault password script[\s\S]{0,200}Exec format error/i.test(t)) out.push('Файл пароля vault запустился как скрипт (папка с Windows выглядит исполняемой). Обновите Ops Deck: теперь файл копируется с правами 600 перед запуском.');
  else if (/vault.*(password|secret).*(not found|incorrect|wrong)|Decryption failed/i.test(t)) out.push('Пароль Ansible Vault не подошёл или не задан.');
  return out;
}
const ANSI = TERM_SEQ;
function parseOutput(text) {
  text = stripTerminal(text);
  const plays = []; let play = null; let task = null; const recap = {}; let inRecap = false; const errors = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(ANSI, '');
    let m;
    if ((m = /^PLAY \[(.*)\] \*+/.exec(line))) { play = { name: m[1], tasks: [] }; plays.push(play); task = null; continue; }
    if ((m = /^(?:TASK|RUNNING HANDLER) \[(.*)\] \*+/.exec(line))) { if (!play) { play = { name: '', tasks: [] }; plays.push(play); } task = { name: m[1], results: [] }; play.tasks.push(task); continue; }
    if (/^PLAY RECAP \*+/.test(line)) { inRecap = true; continue; }
    if (inRecap) { if ((m = /^(\S+)\s*:\s*ok=(\d+)\s+changed=(\d+)\s+unreachable=(\d+)\s+failed=(\d+)(?:\s+skipped=(\d+))?(?:\s+rescued=(\d+))?(?:\s+ignored=(\d+))?/.exec(line))) recap[m[1]] = { ok: +m[2], changed: +m[3], unreachable: +m[4], failed: +m[5], skipped: +(m[6] || 0), rescued: +(m[7] || 0), ignored: +(m[8] || 0) }; continue; }
    if (task && (m = /^(ok|changed|skipping|fatal|failed|unreachable): \[([^\]]+)\](?:\s*:\s*[A-Z!]+)?(?:\s*=>\s*(.*))?/.exec(line))) {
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
function historyEntry(p, hosts, result, log, now, by) {
  const safe = Object.assign({}, p, { extraVars: {} });
  for (const [k, v] of Object.entries(p.extraVars || {})) safe.extraVars[k] = /pass|token|secret|key|vault/i.test(k) ? '***' : v;
  delete safe.vaultPassword; delete safe.becomePassword;
  return { at: now || Date.now(), params: safe, hosts, failed: !!(result && result.failed), changed: result ? result.changed : 0, by: by || 'вы', log: String(log || '').slice(-200000) };
}
// Params of a past run for «повторить»: masked values (***) are cleared so the run never replays a fake secret.
function replayParams(p) { const r = Object.assign({}, p, { extraVars: {} }); for (const [k, v] of Object.entries(p.extraVars || {})) r.extraVars[k] = v === '***' ? '' : v; return r; }
function filterHistory(list, f) { const q = String((f && f.q) || '').toLowerCase(); return (list || []).filter((e) => (!f || !f.onlyFailed || e.failed) && (!f || !f.by || (e.by || 'вы') === f.by) && (!q || (e.params.playbook + ' ' + (e.hosts || []).join(' ') + ' ' + (e.params.limit || '')).toLowerCase().includes(q))); }
function pruneHistory(list, now, days) { const lim = (now || Date.now()) - (days || 30) * 86400e3; return (list || []).filter((e) => e.at >= lim); }

// ---- playbook repository list ----
function repoKey(p) {
  let s = String(p || '').trim().replace(/\\/g, '/');
  if (!s) return '';
  if (/^\/+$/.test(s)) return '/';
  s = s.replace(/\/+$/, '');
  if (/^[A-Za-z]:$/.test(s)) return s.toLowerCase() + '/';
  if (/^[A-Za-z]:\//.test(s)) return s.toLowerCase();
  return s;
}
function sameRepoPath(a, b) { const ka = repoKey(a); return !!ka && ka === repoKey(b); }
function repoBaseName(p) { const parts = String(p || '').trim().split(/[\\/]/).filter(Boolean); return parts.pop() || String(p || '').trim(); }
function dedupeRepos(repos) {
  const out = []; const seen = new Set();
  for (const r of repos || []) {
    if (!r || !r.path) continue;
    const path = String(r.path).trim(); const k = repoKey(path);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push({ name: String(r.name || '').trim() || repoBaseName(path), path });
  }
  return out;
}
function addRepo(repos, path, name) {
  const list = dedupeRepos(repos);
  const p = String(path || '').trim();
  if (!p) return { repos: list, repo: null, added: false };
  const existing = list.find((r) => sameRepoPath(r.path, p));
  if (existing) return { repos: list, repo: existing, added: false };
  const item = { name: String(name || '').trim() || repoBaseName(p), path: p };
  return { repos: [...list, item], repo: item, added: true };
}
function removeRepo(repos, path) { return dedupeRepos(repos).filter((r) => !sameRepoPath(r.path, path)); }
function repoLabels(repos) {
  const list = repos || [];
  const counts = {};
  for (const r of list) { const n = (r && r.name) || ''; counts[n] = (counts[n] || 0) + 1; }
  const out = list.map((r) => (r && r.name) || '');
  const segs = (p) => String(p || '').trim().replace(/\\/g, '/').replace(/\/+$/, '').split('/').filter(Boolean);
  for (const [name, cnt] of Object.entries(counts)) {
    if (cnt < 2) continue;
    const idxs = [];
    list.forEach((r, i) => { if (((r && r.name) || '') === name) idxs.push(i); });
    const parts = idxs.map((i) => segs(list[i].path));
    const maxLen = Math.max(0, ...parts.map((a) => a.length));
    let k = 2;
    while (k <= maxLen) {
      const cand = parts.map((a) => a.slice(-k).join('/'));
      if (new Set(cand.map((s) => s.toLowerCase())).size === cand.length) {
        idxs.forEach((i, j) => { out[i] = cand[j]; });
        break;
      }
      k++;
    }
    if (k > maxLen) idxs.forEach((i) => { out[i] = list[i].path || out[i]; });
  }
  return out;
}

module.exports = { tagInfo, parseListTags, localOnly, cfgInventory, mergeInventories, topGroups, stripTerminal, explainFailure, replayParams, filterHistory, DEFAULT_PROD, isProd, groupsOf, hostsForPolicy, parseInventory, groupHosts, graph, scanTags, requiredVars, howtoLines, scanVarHints, formatExtraVar, parseExtraVarsText, parseHowtoLine, MODES, buildArgv, listTagsArgv, listHostsArgv, syntaxArgv, lintArgv, galaxyArgv, graphArgv, shellLine, wrap, runPolicy, sameParams, claudePolicy, parseOutput, compareRuns, historyEntry, pruneHistory, repoKey, sameRepoPath, dedupeRepos, addRepo, removeRepo, repoLabels };
