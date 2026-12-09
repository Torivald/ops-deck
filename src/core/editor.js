'use strict';
// Repository editor helpers: diagnostics from external tools and parsers, completion data, diff and search parsing. No I/O.

// js-yaml error -> marker; load is jsyaml.load
function yamlDiagnostics(text, load) {
  const out = [];
  try { load(String(text), { json: false }); } catch (e) {
    const m = e && e.mark; out.push({ line: m ? m.line + 1 : 1, col: m ? m.column + 1 : 1, level: 'error', msg: 'YAML: ' + String(e.reason || e.message).split('\n')[0], source: 'js-yaml' });
  }
  return out;
}
// `yamllint -f parsable`: file:line:col: [level] message (rule)
function parseYamllint(text) {
  const out = [];
  for (const l of String(text || '').split(/\r?\n/)) { const m = /^.+?:(\d+):(\d+): \[(error|warning)\] (.*)$/.exec(l); if (m) out.push({ line: +m[1], col: +m[2], level: m[3] === 'error' ? 'error' : 'warn', msg: m[4], source: 'yamllint' }); }
  return out;
}
// `ansible-lint -p`: file:line: [rule] message   (or file:line: rule message)
function parseAnsibleLint(text) {
  const out = [];
  for (const l of String(text || '').split(/\r?\n/)) { const m = /^(.+?):(\d+): (?:\[?([\w\-.\[\]]+)\]? )?(.*)$/.exec(l); if (m && !/^\s/.test(l)) out.push({ file: m[1], line: +m[2], col: 1, level: 'warn', msg: (m[3] ? '[' + m[3] + '] ' : '') + m[4], source: 'ansible-lint' }); }
  return out;
}
// `git diff -U0` -> {added:[lines], modified:[lines], deleted:[lines]} (lines of the new file)
function parseDiffHunks(text) {
  const r = { added: [], modified: [], deleted: [] };
  for (const l of String(text || '').split(/\r?\n/)) {
    const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(l); if (!m) continue;
    const oldN = m[2] === undefined ? 1 : +m[2]; const newStart = +m[3]; const newN = m[4] === undefined ? 1 : +m[4];
    if (newN === 0) { r.deleted.push(Math.max(1, newStart)); continue; }
    const arr = oldN === 0 ? r.added : r.modified; for (let i = 0; i < newN; i++) arr.push(newStart + i);
  }
  return r;
}
// `git grep -n -I`: path:line:text
function parseGrep(text, limit) {
  const out = [];
  for (const l of String(text || '').split(/\r?\n/)) { const m = /^(.+?):(\d+):(.*)$/.exec(l); if (m) { out.push({ file: m[1], line: +m[2], text: m[3].trim().slice(0, 200) }); if (out.length >= (limit || 300)) break; } }
  return out;
}
// language by file name (".j2" and ".tpl" are looked through)
function languageFor(name) {
  const n = String(name || '').toLowerCase().replace(/\.(j2|jinja2?|tpl|tmpl)$/, '');
  if (/(^|\/)dockerfile[^/]*$/.test(n)) return 'dockerfile';
  const ext = (/\.([a-z0-9]+)$/.exec(n) || [])[1] || '';
  return ({ yml: 'yaml', yaml: 'yaml', json: 'json', sh: 'shell', bash: 'shell', ini: 'ini', cfg: 'ini', conf: 'ini', py: 'python', md: 'markdown', xml: 'xml', js: 'javascript', sql: 'sql', toml: 'ini', env: 'ini' })[ext] || (/(^|\/)(hosts|inventory)[^/.]*$/.test(n) ? 'ini' : 'plaintext');
}
const ANSIBLE_KEYWORDS = ['name', 'hosts', 'become', 'become_user', 'become_method', 'gather_facts', 'vars', 'vars_files', 'vars_prompt', 'roles', 'tasks', 'pre_tasks', 'post_tasks', 'handlers', 'tags', 'when', 'loop', 'loop_control', 'with_items', 'register', 'notify', 'listen', 'block', 'rescue', 'always', 'delegate_to', 'run_once', 'ignore_errors', 'ignore_unreachable', 'changed_when', 'failed_when', 'until', 'retries', 'delay', 'environment', 'no_log', 'check_mode', 'diff', 'serial', 'throttle', 'remote_user', 'connection', 'any_errors_fatal', 'max_fail_percentage', 'collections', 'module_defaults', 'timeout'];
const ANSIBLE_MODULES = { 'ansible.builtin.apt': 'пакеты Debian/Ubuntu', 'ansible.builtin.yum': 'пакеты RHEL', 'ansible.builtin.dnf': 'пакеты Fedora/RHEL', 'ansible.builtin.package': 'пакеты любой ОС', 'ansible.builtin.copy': 'копировать файл или текст', 'ansible.builtin.template': 'шаблон Jinja2 в файл', 'ansible.builtin.file': 'права, папки, ссылки', 'ansible.builtin.lineinfile': 'строка в файле', 'ansible.builtin.blockinfile': 'блок текста в файле', 'ansible.builtin.replace': 'замена по regexp', 'ansible.builtin.service': 'служба', 'ansible.builtin.systemd': 'systemd: unit, enabled, state', 'ansible.builtin.user': 'пользователь', 'ansible.builtin.group': 'группа', 'ansible.builtin.command': 'команда без shell', 'ansible.builtin.shell': 'команда через shell', 'ansible.builtin.script': 'выполнить локальный скрипт на хосте', 'ansible.builtin.debug': 'вывести сообщение или переменную', 'ansible.builtin.set_fact': 'задать переменную', 'ansible.builtin.stat': 'информация о файле', 'ansible.builtin.uri': 'HTTP-запрос', 'ansible.builtin.get_url': 'скачать файл', 'ansible.builtin.unarchive': 'распаковать архив', 'ansible.builtin.git': 'git clone/pull', 'ansible.builtin.cron': 'задание cron', 'ansible.builtin.wait_for': 'ждать порт или файл', 'ansible.builtin.fail': 'остановить с ошибкой', 'ansible.builtin.assert': 'проверка условий', 'ansible.builtin.include_role': 'подключить роль динамически', 'ansible.builtin.import_role': 'подключить роль статически', 'ansible.builtin.include_tasks': 'подключить файл задач динамически', 'ansible.builtin.import_tasks': 'подключить файл задач статически', 'ansible.builtin.pip': 'пакеты Python', 'ansible.builtin.fetch': 'забрать файл с хоста', 'ansible.builtin.setup': 'собрать факты', 'ansible.builtin.pause': 'пауза или ввод', 'ansible.builtin.reboot': 'перезагрузка', 'ansible.posix.sysctl': 'параметры ядра', 'ansible.posix.synchronize': 'rsync', 'ansible.posix.authorized_key': 'ssh-ключ пользователя', 'community.docker.docker_container': 'контейнер Docker', 'community.general.ufw': 'файрвол ufw', 'community.hashi_vault.vault_read': 'читать секрет из Vault' };
const JINJA_FILTERS = ['default', 'join', 'to_json', 'to_nice_json', 'to_yaml', 'to_nice_yaml', 'from_json', 'regex_replace', 'regex_search', 'regex_findall', 'replace', 'lower', 'upper', 'title', 'trim', 'length', 'list', 'unique', 'sort', 'map', 'select', 'selectattr', 'reject', 'rejectattr', 'first', 'last', 'min', 'max', 'int', 'float', 'string', 'bool', 'b64encode', 'b64decode', 'basename', 'dirname', 'quote', 'combine', 'dict2items', 'items2dict', 'flatten', 'difference', 'intersect', 'union', 'ipaddr', 'password_hash', 'hash', 'split', 'mandatory', 'ternary', 'version', 'json_query', 'zip', 'batch'];
const TASK_SNIPPETS = [
  ['task', '- name: ${1:описание}\n  ${2:ansible.builtin.command}: ${3:cmd}\n', 'Задача'],
  ['task-template', '- name: ${1:Шаблон}\n  ansible.builtin.template:\n    src: ${2:file.j2}\n    dest: ${3:/etc/app/file}\n    owner: root\n    group: root\n    mode: "0644"\n  notify: ${4:handler}\n', 'Задача: шаблон'],
  ['task-service', '- name: ${1:Служба}\n  ansible.builtin.systemd:\n    name: ${2:name}\n    state: ${3|started,restarted,stopped,reloaded|}\n    enabled: true\n', 'Задача: служба'],
  ['task-block', '- name: ${1:Блок}\n  block:\n    - name: ${2:шаг}\n      ${3:ansible.builtin.debug}:\n        msg: ${4:text}\n  rescue:\n    - name: ${5:при ошибке}\n      ansible.builtin.debug:\n        msg: failed\n', 'Блок с rescue'],
  ['play', '- name: ${1:Play}\n  hosts: ${2:all}\n  become: true\n  tasks:\n    - name: ${3:шаг}\n      ansible.builtin.debug:\n        msg: ${4:hello}\n', 'Play'],
];

// ---- Q3: outline of a playbook / tasks file (plain indentation scan, no YAML parser) ----
function outline(text) {
  const out = []; const lines = String(text || '').split(/\r?\n/); let playIndent = null;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]; let m = /^(\s*)-\s+(name|role|import_role|include_role|import_playbook|include_tasks|import_tasks):\s*(.*?)\s*$/.exec(l); if (!m) { m = /^(\s*)(role|import_playbook):\s*(.*?)\s*$/.exec(l); if (!m) continue; }
    const ind = m[1].length; const key = m[2]; const val = m[3].replace(/^["']|["']$/g, '');
    if (key === 'name') { const pk = lines.slice(i + 1, i + 8).some((x) => /^\s*hosts:/.test(x) && x.search(/\S/) === ind + 2); if (pk) { playIndent = ind; out.push({ line: i + 1, kind: 'play', depth: 0, label: val }); } else out.push({ line: i + 1, kind: 'task', depth: playIndent === null ? 0 : 1 + Math.max(0, Math.floor((ind - playIndent - 4) / 4)), label: val }); }
    else out.push({ line: i + 1, kind: key.includes('role') ? 'role' : 'include', depth: playIndent === null ? 0 : 1, label: key.replace(/_/g, ' ') + ': ' + val });
  }
  return out;
}
// ---- Q5: secrets ----
const SECRET_RULES = [
  [/-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY(?: BLOCK)?-----/, 'приватный ключ'],
  [/\bAKIA[0-9A-Z]{16}\b/, 'ключ AWS'],
  [/\bglpat-[A-Za-z0-9_\-]{16,}/, 'токен GitLab'],
  [/\bgh[pousr]_[A-Za-z0-9]{30,}/, 'токен GitHub'], [/\bgithub_pat_[A-Za-z0-9_]{30,}/, 'токен GitHub'],
  [/\bxox[abprs]-[A-Za-z0-9\-]{10,}/, 'токен Slack'],
  [/\beyJ[A-Za-z0-9_\-]{10,}\.eyJ[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{5,}/, 'JWT'],
  [/\b[a-z][a-z0-9+.\-]*:\/\/[^\s:\/@]+:[^\s@\/{$]{4,}@/i, 'пароль в адресе'],
];
const SECRET_KEY = /(?:^|[\s\-_.])(?:pass(?:word|wd)?|secret|token|api[_-]?key|private[_-]?key|access[_-]?key|auth[_-]?key)\s*[:=]\s*(["']?)([^\s"'#]{8,})\1\s*(?:#.*)?$/i;
function findSecrets(text) {
  const out = []; const lines = String(text || '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]; if (/^\s*#/.test(l) && !/BEGIN/.test(l)) continue; if (/(?:noqa:\s*secret|ops-deck:ignore-secret)/i.test(l)) continue; let hit = null;
    for (const [re, kind] of SECRET_RULES) if (re.test(l)) { hit = kind; break; }
    if (!hit) { const m = SECRET_KEY.exec(l); if (m) { const v = m[2]; if (!/\{\{|\{%|^\$|^!vault|lookup\(|^<|^\*+$|^x{4,}$|^(?:changeme|password|secret|example|null|none|true|false|vault_[\w]+)$/i.test(v) && !/^\$ANSIBLE_VAULT/.test(v)) hit = 'похоже на пароль или токен'; } }
    if (hit) out.push({ line: i + 1, col: 1, level: 'warn', msg: 'Секрет в файле (' + hit + '): значение не показываю. Вынесите в vault или переменную окружения.', source: 'secrets' });
  }
  return out;
}
const SECRET_FILE = /(^|\/)(\.env(\..*)?|id_(rsa|dsa|ecdsa|ed25519)|[^/]*\.(pem|key|p12|pfx|kdbx)|\.?vault[^/]*|[^/]*vault[^/]*\.(ya?ml|txt|pass)|[^/]*\.vault|\.?vault_pass[^/]*|cred(s|entials)?[^/]*|secrets?[^/]*\.(ya?ml|json|txt)|\.netrc|\.pgpass)$/i;
function isSecretFile(rel, text) { return SECRET_FILE.test(String(rel || '')) || /^\$ANSIBLE_VAULT;/.test(String(text || '')); }
// ---- Q2: full hunks, revert a block, log ----
function parseHunksFull(text) {
  const hs = []; let cur = null;
  for (const l of String(text || '').split(/\r?\n/)) {
    const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(l);
    if (m) { cur = { oldStart: +m[1], oldN: m[2] === undefined ? 1 : +m[2], newStart: +m[3], newN: m[4] === undefined ? 1 : +m[4], oldLines: [] }; hs.push(cur); continue; }
    if (cur && l[0] === '-' && !l.startsWith('---')) cur.oldLines.push(l.slice(1));
  }
  return hs;
}
function hunkAt(hunks, line) { return hunks.find((h) => (h.newN === 0 ? line === Math.max(1, h.newStart) : line >= h.newStart && line < h.newStart + h.newN)) || null; }
function revertHunk(text, h) {
  const lines = String(text).split('\n'); const at = h.newN === 0 ? h.newStart : h.newStart - 1; lines.splice(at, h.newN, ...h.oldLines); return lines.join('\n');
}
// git log --format=%h%x09%an%x09%at%x09%s
function parseLog(text) { return String(text || '').split(/\r?\n/).filter(Boolean).map((l) => { const p = l.split('\t'); return { hash: p[0], author: p[1], time: (+p[2] || 0) * 1000, subject: p.slice(3).join('\t') }; }); }
// ---- Q1: built-in schemas (no network) ----
const GITLAB_JOB = ['script', 'before_script', 'after_script', 'stage', 'image', 'services', 'variables', 'rules', 'only', 'except', 'needs', 'dependencies', 'artifacts', 'cache', 'tags', 'when', 'allow_failure', 'retry', 'timeout', 'environment', 'extends', 'trigger', 'parallel', 'resource_group', 'coverage', 'interruptible', 'release', 'inherit', 'secrets', 'id_tokens', 'dast_configuration', 'identity', 'manual_confirmation', 'pages', 'run', 'start_in', 'hooks', 'publish'];
const GITLAB_TOP = ['stages', 'workflow', 'include', 'default', 'variables', 'image', 'services', 'cache', 'before_script', 'after_script', 'spec'];
const COMPOSE_TOP = ['services', 'networks', 'volumes', 'configs', 'secrets', 'version', 'name', 'include'];
const COMPOSE_SERVICE = ['image', 'build', 'command', 'entrypoint', 'container_name', 'environment', 'env_file', 'ports', 'expose', 'volumes', 'networks', 'depends_on', 'restart', 'healthcheck', 'labels', 'deploy', 'user', 'working_dir', 'hostname', 'extra_hosts', 'cap_add', 'cap_drop', 'devices', 'dns', 'logging', 'privileged', 'tty', 'stdin_open', 'profiles', 'secrets', 'configs', 'ulimits', 'sysctls', 'tmpfs', 'network_mode', 'pull_policy', 'platform', 'stop_grace_period', 'stop_signal', 'security_opt', 'read_only', 'init', 'shm_size', 'mem_limit', 'cpus', 'links', 'pid', 'ipc', 'extends', 'scale'];
function schemaKind(rel) { const n = String(rel || '').toLowerCase(); if (/(^|\/)\.gitlab-ci(\.[\w-]+)?\.ya?ml$|(^|\/)\.gitlab\/.+\.ya?ml$/.test(n)) return 'gitlab'; if (/(^|\/)(docker-)?compose([.\-][\w.-]+)?\.ya?ml$/.test(n)) return 'compose'; return null; }
// returns top-level and second-level key positions: [{key, line, indent, parent}]
function yamlKeys(text) {
  const out = []; const stack = []; const lines = String(text || '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) { const m = /^(\s*)([A-Za-z0-9_.\-/"']+):(?:\s|$)/.exec(lines[i]); if (!m || /^\s*-/.test(lines[i])) continue; const ind = m[1].length; while (stack.length && stack[stack.length - 1].indent >= ind) stack.pop(); const key = m[2].replace(/^["']|["']$/g, ''); out.push({ key, line: i + 1, indent: ind, parent: stack.length ? stack[stack.length - 1].key : null, parent2: stack.length > 1 ? stack[stack.length - 2].key : null, depth: stack.length }); stack.push({ key, indent: ind }); }
  return out;
}
function schemaDiagnostics(rel, text) {
  const kind = schemaKind(rel); if (!kind) return []; const ks = yamlKeys(text); const out = []; const warn = (k, msg) => out.push({ line: k.line, col: k.indent + 1, level: 'warn', msg, source: 'schema:' + kind });
  if (kind === 'gitlab') {
    const jobs = new Set(); for (const k of ks) if (k.depth === 0 && !GITLAB_TOP.includes(k.key) && !k.key.startsWith('.')) jobs.add(k.key);
    for (const k of ks) { if (k.depth === 0 && !jobs.has(k.key) && !GITLAB_TOP.includes(k.key) && !k.key.startsWith('.')) warn(k, 'Неизвестный ключ верхнего уровня'); if (k.depth === 1 && (jobs.has(k.parent) || (k.parent || '').startsWith('.')) && !GITLAB_JOB.includes(k.key)) warn(k, 'Неизвестный ключ задания GitLab CI: ' + k.key); }
    const stages = []; let inSt = false; for (const l of String(text).split(/\r?\n/)) { if (/^stages:\s*$/.test(l)) { inSt = true; continue; } if (inSt) { const m = /^\s+-\s+(\S+)/.exec(l); if (m) stages.push(m[1]); else if (/^\S/.test(l)) inSt = false; } }
    if (stages.length) for (const k of ks) if (k.depth === 1 && k.key === 'stage' && jobs.has(k.parent)) { const v = (/^\s*stage:\s*["']?([^\s"'#]+)/.exec(String(text).split(/\r?\n/)[k.line - 1]) || [])[1]; if (v && !stages.includes(v) && !['.pre', '.post'].includes(v) && !/\$/.test(v)) warn(k, 'Стадии «' + v + '» нет в stages'); }
  } else {
    for (const k of ks) { if (k.depth === 0 && !COMPOSE_TOP.includes(k.key) && !k.key.startsWith('x-')) warn(k, 'Неизвестный ключ верхнего уровня compose: ' + k.key); if (k.depth === 2 && k.parent2 === 'services' && !COMPOSE_SERVICE.includes(k.key) && !k.key.startsWith('x-')) warn(k, 'Неизвестный ключ сервиса compose: ' + k.key); }
  }
  return out.sort((a, b) => a.line - b.line);
}
function schemaKeys(rel, ctx) { const kind = schemaKind(rel); if (kind === 'gitlab') return ctx === 'top' ? GITLAB_TOP : GITLAB_JOB; if (kind === 'compose') return ctx === 'top' ? COMPOSE_TOP : ctx === 'service' ? COMPOSE_SERVICE : []; return []; }
// optional strict check for Ansible: unknown play/task keywords
const PLAY_KEYS = ['name', 'hosts', 'become', 'become_user', 'become_method', 'gather_facts', 'gather_subset', 'vars', 'vars_files', 'vars_prompt', 'roles', 'tasks', 'pre_tasks', 'post_tasks', 'handlers', 'tags', 'serial', 'strategy', 'remote_user', 'connection', 'environment', 'collections', 'module_defaults', 'any_errors_fatal', 'max_fail_percentage', 'order', 'port', 'check_mode', 'diff', 'ignore_errors', 'ignore_unreachable', 'no_log', 'run_once', 'throttle', 'timeout', 'force_handlers', 'fact_path', 'debugger', 'when'];
const TASK_KEYS = ['name', 'when', 'tags', 'register', 'notify', 'listen', 'loop', 'loop_control', 'with_items', 'with_dict', 'with_fileglob', 'with_first_found', 'with_together', 'with_nested', 'with_sequence', 'delegate_to', 'delegate_facts', 'run_once', 'ignore_errors', 'ignore_unreachable', 'changed_when', 'failed_when', 'until', 'retries', 'delay', 'environment', 'no_log', 'check_mode', 'diff', 'become', 'become_user', 'become_method', 'vars', 'args', 'async', 'poll', 'remote_user', 'connection', 'throttle', 'timeout', 'any_errors_fatal', 'module_defaults', 'collections', 'debugger', 'block', 'rescue', 'always', 'local_action', 'action', 'port', 'no_log'];
function ansibleStrict(text) {
  const out = []; const warn = (line, msg) => out.push({ line, col: 1, level: 'warn', msg: 'Строгая проверка: ' + msg, source: 'strict' });
  const lines = String(text || '').split(/\r?\n/); const short = {}; for (const m of Object.keys(ANSIBLE_MODULES)) short[m.split('.').pop()] = m;
  const SECT = /^(\s*)(tasks|pre_tasks|post_tasks|handlers|block|rescue|always):\s*$/; const isPlaybook = lines.some((l) => /^-\s+hosts:|^\s{2}hosts:/.test(l));
  if (isPlaybook) for (let i = 0; i < lines.length; i++) { const m = /^(?:-\s+|\s{2})([a-z_]+):/.exec(lines[i]); if (!m) continue; if (/^\s{2}/.test(lines[i]) || /^-\s/.test(lines[i])) { const play = lines.slice(Math.max(0, i - 40), i + 1).reverse().findIndex((x) => /^-\s/.test(x)) >= 0; if (play && !PLAY_KEYS.includes(m[1])) warn(i + 1, 'неизвестное свойство play «' + m[1] + '»'); } }
  const sections = []; for (let i = 0; i < lines.length; i++) { const m = SECT.exec(lines[i]); if (m) sections.push({ line: i, indent: m[1].length }); }
  for (const sec of sections) {
    let itemInd = -1; let keys = null; const flush = () => { if (!keys) return; const mods = keys.filter((k) => !TASK_KEYS.includes(k.key) && !/^(with_|ansible_)/.test(k.key)); if (mods.length > 1) warn(mods[1].line, 'в задаче два действия: ' + mods.map((x) => x.key).join(', ')); for (const k of mods) if (!k.key.includes('.') && short[k.key]) warn(k.line, 'модуль «' + k.key + '» лучше писать полным именем ' + short[k.key]); else if (!k.key.includes('.') && !short[k.key] && !/^(include_tasks|import_tasks|include_role|import_role|include_vars|meta|set_fact|debug)$/.test(k.key) && mods.length) warn(k.line, 'неизвестное имя модуля «' + k.key + '»'); keys = null; };
    for (let i = sec.line + 1; i < lines.length; i++) {
      const l = lines[i]; if (!l.trim() || /^\s*#/.test(l)) continue; const ind = l.search(/\S/); if (ind < sec.indent || (ind === sec.indent && !/^\s*-\s/.test(l))) break;
      const it = /^(\s*)-\s+([A-Za-z_.]+):/.exec(l); if (it && (itemInd < 0 || it[1].length === itemInd)) { flush(); itemInd = it[1].length; keys = [{ key: it[2], line: i + 1 }]; continue; }
      if (keys && ind === itemInd + 2) { const k = /^\s*([A-Za-z_.]+):/.exec(l); if (k) keys.push({ key: k[1], line: i + 1 }); }
    }
    flush();
  }
  const seen = new Set(); return out.filter((o) => { const k = o.line + o.msg; if (seen.has(k)) return false; seen.add(k); return true; });
}
// ---- Q4: .editorconfig and path suggestions ----
function parseEditorConfig(text, rel) {
  const res = {}; let apply = false; const name = String(rel || '').split('/').pop();
  const globRe = (g) => { let s = g.replace(/[.+^$()|\\]/g, '\\$&'); s = s.replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*').replace(/\?/g, '[^/]'); s = s.replace(/\{([^}]+)\}/g, (_, a) => '(?:' + a.split(',').join('|') + ')'); return new RegExp('^' + s + '$'); };
  for (const raw of String(text || '').split(/\r?\n/)) { const l = raw.trim(); if (!l || l[0] === '#' || l[0] === ';') continue; const sec = /^\[(.+)\]$/.exec(l); if (sec) { const g = sec[1]; apply = g === '*' || globRe(g.includes('/') ? g.replace(/^\//, '') : g).test(g.includes('/') ? rel : name); continue; } if (!apply) continue; const kv = /^([\w]+)\s*=\s*(.+)$/.exec(l); if (kv) res[kv[1].toLowerCase()] = kv[2].trim().toLowerCase(); }
  return { indentStyle: res.indent_style, indentSize: res.indent_size && /^\d+$/.test(res.indent_size) ? +res.indent_size : (res.indent_size === 'tab' ? 'tab' : undefined), eol: res.end_of_line === 'crlf' ? '\r\n' : res.end_of_line === 'lf' ? '\n' : undefined, trim: res.trim_trailing_whitespace === undefined ? undefined : res.trim_trailing_whitespace === 'true', finalNewline: res.insert_final_newline === undefined ? undefined : res.insert_final_newline === 'true' };
}
// suggestions for a path being typed after `src:`/`include_tasks:` ...; relative to the file's dir and the repo root
function pathSuggestions(allFiles, curRel, typed) {
  const dir = String(curRel || '').split('/').slice(0, -1).join('/'); const t = String(typed || '').replace(/^["']/, ''); const out = new Set();
  for (const f of allFiles) { if (f === curRel) continue; if (dir && f.startsWith(dir + '/')) out.add(f.slice(dir.length + 1)); out.add(f); const roleM = /^(roles\/[^/]+)\/(?:files|templates|tasks|vars|defaults)\/(.+)$/.exec(f); if (roleM && String(curRel).startsWith(roleM[1] + '/')) out.add(f.slice(roleM[1].length + 1).replace(/^(?:files|templates)\//, '')); }
  return [...out].filter((p) => !t || p.toLowerCase().includes(t.toLowerCase())).sort((a, b) => a.length - b.length || a.localeCompare(b)).slice(0, 80);
}
// final text normalisation on save by .editorconfig rules
function applyEditorConfig(text, ec) {
  let t = String(text); if (ec.trim) t = t.replace(/[ \t]+$/gm, ''); if (ec.eol) t = t.replace(/\r\n|\n/g, ec.eol); if (ec.finalNewline === true && t && !/\n$/.test(t)) t += ec.eol || '\n'; if (ec.finalNewline === false) t = t.replace(/(\r?\n)+$/, ''); return t;
}
// ---- line endings: keep what the repository stores ----
// On Windows with core.autocrlf=true the files on disk have CRLF while git keeps LF; a file written with the disk's
// CRLF can end up committed as CRLF (no autocrlf on another machine, -text files) and breaks scripts in GitLab CI and
// on Linux hosts. So the editor writes what git stores for the file, not what the checkout shows.
// `git ls-files --eol` lines: "i/lf    w/crlf  attr/text=auto   path"
function gitEol(out) {
  const c = { lf: 0, crlf: 0, mixed: 0 };
  for (const m of String(out || '').matchAll(/^i\/(lf|crlf|mixed)\b/gm)) c[m[1]]++;
  return c;
}
function detectEol(text) { const t = String(text || ''); const crlf = (t.match(/\r\n/g) || []).length; const lf = (t.match(/\n/g) || []).length - crlf; return crlf > lf ? '\r\n' : '\n'; }
// .editorconfig wins, then what git stores for this file, then what most files of the repository use, then the file itself.
// Returns {eol: '\n'|'\r\n', why}.
function pickEol(o) {
  const p = o || {};
  if (p.ec === '\n' || p.ec === '\r\n') return { eol: p.ec, why: '.editorconfig' };
  const f = gitEol(p.fileIndex);
  if (f.lf || f.crlf) return { eol: f.crlf > f.lf ? '\r\n' : '\n', why: 'как в git' };
  const r = p.repo || { lf: 0, crlf: 0 };
  if (r.lf || r.crlf) return { eol: r.crlf > r.lf ? '\r\n' : '\n', why: 'как в репозитории' };
  if (p.text && /\n/.test(p.text)) return { eol: detectEol(p.text), why: 'как в файле' };
  return { eol: '\n', why: 'по умолчанию' };
}
const eolName = (e) => (e === '\r\n' ? 'CRLF' : 'LF');
// ---- Q6: request for Claude (suggestions only) ----
function claudeAsk(o) {
  const lines = ['# Запрос из редактора Ops Deck', '', 'Файл: ' + o.file + (o.range ? ' (строки ' + o.range + ')' : ''), 'Папка репозитория: ' + o.root, '', 'ВАЖНО: ничего не меняй, не запускай команд, не делай commit и push. Только предложи правки текстом (до/после), применит человек.', '', '## Вопрос', o.question || 'Объясни фрагмент и найди проблемы.', ''];
  if (o.problems && o.problems.length) { lines.push('## Ошибки и предупреждения редактора'); for (const p of o.problems.slice(0, 60)) lines.push('- строка ' + p.line + ': ' + p.msg + (p.source ? ' [' + p.source + ']' : '')); lines.push(''); }
  if (o.code) { lines.push('## Фрагмент', '```', o.code.slice(0, 20000), '```'); }
  return lines.join('\n');
}
// ---- whole-repository scan (same checks as the editor, no I/O): used by the CLI and by «Проверить весь репозиторий» ----
const SCANNABLE = /\.(ya?ml|json|j2|conf|ini|cfg|tpl|env)$|(^|\/)(hosts|inventory)[^/.]*$/i;
function scanFile(rel, text, load, opts) {
  const VAL = require('./validate.js'); let issues = VAL.check(rel, text).map((i) => ({ line: i.line, level: i.level, msg: i.msg, source: 'ops-deck' }));
  if (/\.ya?ml$/.test(rel) && load) issues = issues.concat(yamlDiagnostics(text, load));
  issues = issues.concat(schemaDiagnostics(rel, text)); if (opts && opts.strict && /\.ya?ml$/.test(rel)) issues = issues.concat(ansibleStrict(text));
  if (!isSecretFile(rel, text)) issues = issues.concat(findSecrets(text)); else if (/vault/i.test(rel) && String(text).trim() && !/^\$ANSIBLE_VAULT;/.test(text)) issues.push({ line: 1, level: 'warn', msg: 'Файл похож на vault, но не зашифрован', source: 'secrets' });
  const yl = new Set(issues.filter((i) => i.source === 'js-yaml').map((i) => i.line)); return issues.filter((i) => !(i.source === 'ops-deck' && /повторяется/.test(i.msg) && yl.has(i.line)));
}
// files: [{rel, issues}] -> text report without any secret values
function scanReport(files) {
  const by = {}; let total = 0; const lines = [];
  for (const f of files) for (const i of f.issues) { const k = i.source + ' · ' + i.msg.replace(/«[^»]*»/g, '«…»').replace(/\d+/g, 'N').slice(0, 70); (by[k] = by[k] || []).push(f.rel + ':' + i.line); total++; }
  lines.push('Файлов проверено: ' + files.length + ', с замечаниями: ' + files.filter((f) => f.issues.length).length + ', всего замечаний: ' + total, '');
  for (const [k, v] of Object.entries(by).sort((a, b) => b[1].length - a[1].length)) lines.push(v.length + '  ' + k, '      напр.: ' + v.slice(0, 3).join(', '));
  return lines.join('\n');
}
// ---- integrations next to the editor (same rules as the VS Code companion in vscode/lib.js) ----
function parseRemote(url) {
  const t = String(url || '').trim(); let m;
  if ((m = /^[\w.-]+@([\w.-]+):(?!\/\/)(.+?)(?:\.git)?\/?$/.exec(t))) return { host: m[1].toLowerCase(), project: m[2] };
  if ((m = /^(?:https?|ssh|git):\/\/(?:[^@/]+@)?([\w.-]+)(?::\d+)?\/(.+?)(?:\.git)?\/?$/.exec(t))) return { host: m[1].toLowerCase(), project: m[2] };
  return null;
}
function keyFromText(text, prefixes = []) {
  const re = /\b([A-Z][A-Z0-9]{1,9})-(\d{1,6})\b/g; let m;
  while ((m = re.exec(String(text || '')))) { if (!prefixes.length || prefixes.includes(m[1])) return m[1] + '-' + m[2]; }
  return '';
}
function integrationFor(items, host) {
  const list = (items || []).filter((i) => !i.revoked); const h = String(host || '').toLowerCase();
  return list.find((i) => { try { return new URL(i.url).host.toLowerCase() === h; } catch (e) { return false; } }) || (list.length === 1 ? list[0] : null);
}
// Tabs of the repositories that have open files, in opening order. Folders with the same name get their parent added.
function repoTabs(files) {
  const m = new Map();
  for (const f of files) { const t = m.get(f.root) || { root: f.root, count: 0, dirty: false }; t.count++; if (f.dirty) t.dirty = true; m.set(f.root, t); }
  const parts = (p) => String(p).split(/[\\/]+/).filter(Boolean);
  const list = [...m.values()];
  for (const t of list) {
    const own = parts(t.root); const others = list.filter((o) => o !== t).map((o) => parts(o.root));
    let n = 1; while (n < own.length && others.some((p) => p.slice(-n).join('/') === own.slice(-n).join('/'))) n++;
    t.label = own.slice(-n).join('/');
  }
  return list;
}

module.exports = { repoTabs, gitEol, detectEol, pickEol, eolName, parseRemote, keyFromText, integrationFor,  scanFile, scanReport, SCANNABLE,  outline, findSecrets, isSecretFile, parseHunksFull, hunkAt, revertHunk, parseLog, schemaKind, yamlKeys, schemaDiagnostics, schemaKeys, ansibleStrict, parseEditorConfig, pathSuggestions, applyEditorConfig, claudeAsk,  yamlDiagnostics, parseYamllint, parseAnsibleLint, parseDiffHunks, parseGrep, languageFor, ANSIBLE_KEYWORDS, ANSIBLE_MODULES, JINJA_FILTERS, TASK_SNIPPETS };
