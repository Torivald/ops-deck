'use strict';
// Hybrid review: standard and custom linters planning, output parsing, static security signals,
// and Markdown bundle generation for AI code review (local repositories and GitLab MRs).

const REPO_CONFIG_FILE = '.ops-deck-linters.json';
const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;

function stripAnsi(s) {
  return String(s || '').replace(ANSI_RE, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

function normPath(p) {
  return String(p || '').trim().replace(/\\/g, '/').replace(/^\.\//, '');
}

function globToRegex(pattern) {
  const pat = normPath(pattern);
  if (!pat) return null;
  let re = '';
  for (let i = 0; i < pat.length; i++) {
    const ch = pat[i];
    if (ch === '*') {
      if (pat[i + 1] === '*') {
        if (pat[i + 2] === '/') { re += '(?:.*/)?'; i += 2; }
        else { re += '.*'; i += 1; }
      } else {
        re += '[^/]*';
      }
    } else if (ch === '?') {
      re += '[^/]';
    } else if (/[.+^${}()|[\]\\]/.test(ch)) {
      re += '\\' + ch;
    } else {
      re += ch;
    }
  }
  return new RegExp('^' + re + '$', 'i');
}

function matchPattern(filePath, pattern) {
  const rel = normPath(filePath);
  const pat = normPath(pattern);
  if (!rel || !pat) return false;
  if (pat === '*' || pat === '**' || pat === '**/*') return true;
  const rx = globToRegex(pat);
  if (!rx) return false;
  if (pat.includes('/')) return rx.test(rel);
  const base = rel.split('/').pop();
  return rx.test(base) || rx.test(rel);
}

function splitPatterns(raw) {
  if (Array.isArray(raw)) return raw.map((x) => String(x || '').trim()).filter(Boolean);
  return String(raw || '').split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean);
}

function matchAny(filePath, patterns) {
  const list = splitPatterns(patterns);
  if (!list.length) return true;
  return list.some((p) => matchPattern(filePath, p));
}

function isAnsibleFile(rel) {
  const p = normPath(rel).toLowerCase();
  if (!/\.ya?ml$/.test(p)) return false;
  return /(^|\/)(playbooks?|roles|tasks|handlers|group_vars|host_vars|vars|defaults|meta|molecule)\//.test(p)
    || /(^|\/)(site|main|playbook[^/]*|deploy[^/]*|setup[^/]*)\.ya?ml$/.test(p);
}

function commonDir(files) {
  const dirs = files.map((f) => {
    const parts = normPath(f).split('/');
    parts.pop();
    return parts;
  });
  if (!dirs.length) return '.';
  let prefix = dirs[0];
  for (let i = 1; i < dirs.length; i++) {
    let j = 0;
    while (j < prefix.length && j < dirs[i].length && prefix[j] === dirs[i][j]) j++;
    prefix = prefix.slice(0, j);
  }
  return prefix.length ? prefix.join('/') : '.';
}

const STANDARD_LINTERS = [
  {
    id: 'ansible-lint',
    name: 'ansible-lint',
    binary: 'ansible-lint',
    probeArgs: ['--version'],
    patterns: ['*.yml', '*.yaml'],
    preferAnsibleRunner: true,
    matchFiles(files, ctx) {
      const yaml = files.filter((f) => matchAny(f, ['*.yml', '*.yaml']));
      if (!yaml.length) return [];
      if (ctx && ctx.isAnsibleRepo) return yaml;
      return yaml.filter(isAnsibleFile);
    },
    buildArgv(files) { return ['ansible-lint', '--nocolor', '-p', ...files]; },
  },
  {
    id: 'yamllint',
    name: 'yamllint',
    binary: 'yamllint',
    probeArgs: ['--version'],
    patterns: ['*.yml', '*.yaml'],
    buildArgv(files) { return ['yamllint', '-f', 'parsable', ...files]; },
  },
  {
    id: 'hadolint',
    name: 'hadolint',
    binary: 'hadolint',
    probeArgs: ['--version'],
    patterns: ['Dockerfile', 'Dockerfile.*', '*.dockerfile'],
    buildArgv(files) { return ['hadolint', '--no-color', ...files]; },
  },
  {
    id: 'shellcheck',
    name: 'shellcheck',
    binary: 'shellcheck',
    probeArgs: ['--version'],
    patterns: ['*.sh', '*.bash', '*.ksh'],
    buildArgv(files) { return ['shellcheck', '-f', 'gcc', ...files]; },
  },
  {
    id: 'trivy-config',
    name: 'trivy config',
    binary: 'trivy',
    probeArgs: ['--version'],
    patterns: [
      'Dockerfile', 'Dockerfile.*', '*.dockerfile',
      'docker-compose*.yml', 'docker-compose*.yaml', 'compose*.yml', 'compose*.yaml',
      '*.tf', '*.tfvars', 'Chart.yaml', 'values*.yaml', '*.k8s.yml', '*.k8s.yaml',
    ],
    buildArgv(files) {
      const target = files.length === 1 ? files[0] : commonDir(files);
      return ['trivy', 'config', '--quiet', '--format', 'table', target];
    },
  },
];

function splitCommand(cmd) {
  const s = String(cmd || '').trim();
  if (!s) return [];
  const out = [];
  let cur = '';
  let quote = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quote) {
      if (ch === quote) quote = '';
      else if (ch === '\\' && quote === '"' && i + 1 < s.length) cur += s[++i];
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (cur) { out.push(cur); cur = ''; }
    } else {
      cur += ch;
    }
  }
  if (cur) out.push(cur);
  return out;
}

function normalizeCustomLinter(raw, idx) {
  if (!raw || typeof raw !== 'object') return null;
  const command = String(raw.command || raw.cmd || '').trim();
  const name = String(raw.name || raw.id || '').trim() || (splitCommand(command)[0] || ('linter-' + (idx || 1)));
  if (!command) return null;
  const runner = ['local', 'docker', 'wsl', 'ansible'].includes(raw.runner) ? raw.runner : 'local';
  const patterns = splitPatterns(raw.patterns !== undefined ? raw.patterns : raw.mask);
  const id = String(raw.id || ('custom:' + name.toLowerCase().replace(/[^a-z0-9._-]+/g, '-'))).slice(0, 80);
  return {
    id,
    name,
    command,
    patterns: patterns.length ? patterns : ['*'],
    runner,
    image: String(raw.image || '').trim(),
    passFiles: raw.passFiles !== false,
    enabled: raw.enabled !== false,
    source: raw.source || 'user',
  };
}

function parseRepoLintersConfig(text) {
  const s = String(text || '').trim();
  if (!s) return { linters: [], error: null };
  try {
    const parsed = JSON.parse(s);
    const arr = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.linters) ? parsed.linters : null);
    if (!arr) return { linters: [], error: 'ожидался массив или поле linters' };
    const linters = arr.map((x, i) => normalizeCustomLinter(Object.assign({}, x, { source: 'repo' }), i + 1)).filter(Boolean);
    return { linters, error: null };
  } catch (e) {
    return { linters: [], error: e.message };
  }
}

function mergeCustomLinters(repoLinters, userLinters) {
  const byKey = new Map();
  for (const l of (repoLinters || [])) {
    const n = normalizeCustomLinter(Object.assign({}, l, { source: l.source || 'repo' }));
    if (n) byKey.set(n.id.toLowerCase(), n);
  }
  for (const l of (userLinters || [])) {
    const n = normalizeCustomLinter(Object.assign({}, l, { source: l.source || 'user' }));
    if (n) byKey.set(n.id.toLowerCase(), n);
  }
  return [...byKey.values()];
}

function buildCustomArgv(linter, matchedFiles) {
  const tokens = splitCommand(linter.command);
  if (!tokens.length) return [];
  const files = (matchedFiles || []).map(normPath).filter(Boolean);
  let substituted = false;
  const out = [];
  for (const t of tokens) {
    if (t === '{files}') {
      out.push(...files);
      substituted = true;
    } else if (t.includes('{files}')) {
      out.push(t.replace(/\{files\}/g, files.join(' ')));
      substituted = true;
    } else {
      out.push(t);
    }
  }
  if (!substituted && linter.passFiles !== false && files.length) out.push(...files);
  return out;
}

function runnerConfig(linter, ansibleRunner) {
  const r = (linter && linter.runner) || 'local';
  if (r === 'ansible') return ansibleRunner || { kind: 'local' };
  if (r === 'docker') {
    const img = (linter && linter.image) || (ansibleRunner && ansibleRunner.image) || '';
    return Object.assign({}, ansibleRunner || {}, { kind: 'docker', image: img });
  }
  if (r === 'wsl') return { kind: 'wsl' };
  return { kind: 'local' };
}

function planLinters(opts) {
  const o = opts || {};
  const changed = [...new Set((o.changedFiles || []).map(normPath).filter(Boolean))];
  if (!changed.length) return [];
  const plan = [];
  for (const std of STANDARD_LINTERS) {
    const matched = std.matchFiles ? std.matchFiles(changed, o) : changed.filter((f) => matchAny(f, std.patterns));
    if (!matched.length) continue;
    plan.push({
      id: std.id,
      name: std.name,
      kind: 'standard',
      binary: std.binary,
      probeArgs: std.probeArgs,
      runner: std.preferAnsibleRunner ? 'ansible' : 'local',
      preferAnsibleRunner: !!std.preferAnsibleRunner,
      matchedFiles: matched,
      argv: std.buildArgv(matched),
    });
  }
  for (const raw of (o.customLinters || [])) {
    const c = normalizeCustomLinter(raw);
    if (!c || !c.enabled) continue;
    const matched = changed.filter((f) => matchAny(f, c.patterns));
    if (!matched.length) continue;
    const argv = buildCustomArgv(c, matched);
    if (!argv.length) continue;
    plan.push({
      id: c.id,
      name: c.name,
      kind: 'custom',
      source: c.source,
      binary: argv[0],
      probeArgs: null,
      runner: c.runner,
      image: c.image,
      matchedFiles: matched,
      argv,
    });
  }
  return plan;
}

function parseChangedFilesFromDiff(diffText) {
  const files = [];
  const seen = new Set();
  const lines = String(diffText || '').split(/\r?\n/);
  let current = '';
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const m = /^diff --git a\/(.+?) b\/(.+)$/.exec(l);
    if (m) { current = normPath(m[2]); continue; }
    if (l === '+++ /dev/null') { current = ''; continue; }
    const p = /^\+\+\+ b\/(.+)$/.exec(l);
    if (p) {
      const f = normPath(p[1]);
      if (f && !seen.has(f)) { seen.add(f); files.push(f); }
      current = '';
    } else if (current && l.startsWith('@@ ')) {
      if (!seen.has(current)) { seen.add(current); files.push(current); }
      current = '';
    }
  }
  return files;
}

function formatGitLabChangesDiff(changes) {
  const chunks = [];
  const files = [];
  for (const c of (changes || [])) {
    const p = normPath(c.new_path || c.old_path);
    if (!p) continue;
    if (!c.deleted_file) files.push(p);
    const oldP = normPath(c.old_path || p);
    chunks.push('diff --git a/' + oldP + ' b/' + p + '\n--- ' + (c.new_file ? '/dev/null' : 'a/' + oldP) + '\n+++ ' + (c.deleted_file ? '/dev/null' : 'b/' + p) + '\n' + String(c.diff || '').trimEnd());
  }
  return { diff: chunks.join('\n\n'), files: [...new Set(files)] };
}

function isMissingBinary(exitCode, stdout, stderr) {
  if (exitCode === 127) return true;
  const txt = (String(stderr || '') + '\n' + String(stdout || '')).toLowerCase();
  return /enoent|not recognized as an internal or external command|command not found|executable file not found|no such file or directory.*exec/.test(txt);
}

function parseLinterOutput(linter, exitCode, stdout, stderr, opts) {
  const id = typeof linter === 'string' ? linter : (linter && linter.id) || 'linter';
  const name = typeof linter === 'string' ? linter : (linter && linter.name) || id;
  const out = stripAnsi(stdout).trim();
  const err = stripAnsi(stderr).trim();
  const combined = [out, err].filter(Boolean).join('\n').trim();
  if ((opts && opts.missing) || isMissingBinary(exitCode, out, err)) {
    return {
      id,
      name,
      status: 'missing',
      exitCode: exitCode == null ? 127 : exitCode,
      count: 0,
      output: '',
      note: 'Не установлен в текущем окружении',
    };
  }
  const lines = combined ? combined.split('\n').filter((l) => l.trim()) : [];
  // Count structured issue lines if recognizable, else fall back to non-empty lines on non-zero exit
  const issueLines = lines.filter((l) => /^[^:\s][^:]*:\d+(?::\d+)?:/.test(l) || /^(?:WARNING|ERROR|CRITICAL|HIGH|MEDIUM|LOW)\b/i.test(l) || /│\s*(?:CRITICAL|HIGH|MEDIUM|LOW)\s*│/i.test(l));
  const code = Number(exitCode || 0);
  if (code === 0 && issueLines.length === 0) {
    return { id, name, status: 'clean', exitCode: 0, count: 0, output: combined.slice(0, 4000), note: 'Замечаний нет' };
  }
  const count = issueLines.length || (code !== 0 ? Math.max(1, Math.min(lines.length, 50)) : 0);
  // Distinguish execution crash (e.g. missing python module / docker daemon error) from actual linter findings
  const isExecError = code !== 0 && issueLines.length === 0 && /traceback \(most recent|cannot connect to the docker daemon|docker: error|permission denied|modulenotfounderror/i.test(combined);
  return {
    id,
    name,
    status: isExecError ? 'error' : 'issues',
    exitCode: code,
    count: isExecError ? 0 : count,
    output: combined.slice(0, 12000),
    note: isExecError ? 'Ошибка запуска линтера' : ('Найдено замечаний: ' + count),
  };
}

function runBuiltinValidate(fileContents, validateCheckFn) {
  if (typeof validateCheckFn !== 'function') return null;
  const lines = [];
  let checked = 0;
  for (const [rel, text] of Object.entries(fileContents || {})) {
    if (typeof text !== 'string') continue;
    const issues = validateCheckFn(rel, text) || [];
    checked++;
    for (const iss of issues) {
      lines.push(rel + ':' + (iss.line || 1) + ': [' + (iss.level || 'error') + '] ' + iss.msg);
    }
  }
  if (!checked) return null;
  return {
    id: 'builtin-validate',
    name: 'Встроенная проверка (YAML/JSON/Jinja/nginx)',
    status: lines.length ? 'issues' : 'clean',
    exitCode: lines.length ? 1 : 0,
    count: lines.length,
    output: lines.join('\n').slice(0, 8000),
    note: lines.length ? ('Найдено замечаний: ' + lines.length) : 'Замечаний нет',
  };
}

const SECURITY_CHECKLIST = [
  {
    id: 'secrets',
    title: 'Секреты и учётные данные',
    items: [
      'Хардкод паролей, API-токенов, приватных ключей или строк подключения с паролем.',
      'Секретные переменные в плейбуках/compose/env без Ansible Vault или внешнего хранилища.',
      'Утечка секретов в логи (отсутствие no_log: true в задачах Ansible с паролями/токенами).',
    ],
  },
  {
    id: 'rbac',
    title: 'Права доступа, RBAC и привилегии',
    items: [
      'Слишком широкие права файлов и каталогов (chmod 777, 666, world-writable конфиги/ключи).',
      'Избыточный become/sudo, запуск сервисов и контейнеров от root без необходимости.',
      'Слишком широкие права ролей, токенов, сервисных аккаунтов или SSH-ключей.',
    ],
  },
  {
    id: 'injections',
    title: 'Инъекции и неэкранированный ввод',
    items: [
      'Command/shell injection (shell: с переменными без quote-фильтра, eval, небезопасные пайпы).',
      'SQL, Jinja2/template или path traversal инъекции при подстановке внешних параметров.',
    ],
  },
  {
    id: 'defaults',
    title: 'Опасные дефолты контейнеров и Ansible',
    items: [
      'Контейнеры с privileged: true, network_mode: host, монтированием /var/run/docker.sock или хостового /.',
      'Незафиксированные теги образов (:latest), отсутствие ограничений памяти/CPU или healthcheck.',
      'Отключённая проверка TLS/SSH (validate_certs: false, StrictHostKeyChecking=no, curl -k, curl | sh).',
    ],
  },
  {
    id: 'network',
    title: 'Сетевая поверхность и открытые порты',
    items: [
      'Публикация внутренних сервисов/БД/админок на 0.0.0.0 вместо 127.0.0.1 или внутренней сети.',
      'Ослабление правил firewall/iptables/security groups, отсутствие TLS или аутентификации.',
    ],
  },
];

const SECURITY_SIGNALS = [
  { id: 'priv', label: 'privileged: true в контейнере', re: /\bprivileged\s*:\s*(?:true|yes)\b/i },
  { id: 'sock', label: 'монтирование docker.sock', re: /\/var\/run\/docker\.sock/i },
  { id: 'chmod777', label: 'широкие права (chmod/mode 777 или 0777)', re: /\b(?:chmod\s+(?:-R\s+)?0?777|mode\s*:\s*['"]?0?777['"]?)\b/i },
  { id: 'nocert', label: 'отключена проверка TLS-сертификатов', re: /\b(?:validate_certs\s*:\s*(?:false|no)|insecure_skip_verify\s*:\s*true|curl\s+[^\n]*\s-(?:k|-insecure)\b)/i },
  { id: 'nohostkey', label: 'отключена проверка SSH host key', re: /StrictHostKeyChecking\s*=\s*no/i },
  { id: 'curlsh', label: 'выполнение скрипта напрямую из сети (curl/wget | sh)', re: /\b(?:curl|wget)\b[^\n|]*\|\s*(?:sudo\s+)?(?:ba)?sh\b/i },
  { id: 'bind0', label: 'публикация порта на 0.0.0.0', re: /['"]?0\.0\.0\.0:\d+:\d+['"]?/ },
  { id: 'latest', label: 'незафиксированный тег образа :latest', re: /\b(?:image\s*:|FROM)\s+[^\s#]+:latest\b/i },
  { id: 'privkey', label: 'приватный ключ в диффе', re: /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----/ },
];

function quickSecurityScan(diffText) {
  const hits = [];
  let curFile = '';
  const seen = new Set();
  for (const raw of String(diffText || '').split(/\r?\n/)) {
    const fm = /^\+\+\+ b\/(.+)$/.exec(raw);
    if (fm) { curFile = normPath(fm[1]); continue; }
    if (!raw.startsWith('+') || raw.startsWith('+++')) continue;
    const line = raw.slice(1);
    for (const sig of SECURITY_SIGNALS) {
      if (sig.re.test(line)) {
        const key = curFile + '|' + sig.id;
        if (!seen.has(key)) {
          seen.add(key);
          hits.push({ file: curFile || '(diff)', id: sig.id, label: sig.label, sample: line.trim().slice(0, 140) });
        }
      }
    }
  }
  return hits;
}

function buildReviewBundle(opts) {
  const o = opts || {};
  const mask = typeof o.maskFn === 'function' ? o.maskFn : (s) => String(s || '');
  const title = String(o.title || 'Ревью изменений');
  const files = (o.changedFiles || []).map(normPath).filter(Boolean);
  const results = Array.isArray(o.linterResults) ? o.linterResults : [];
  const securityAudit = !!o.securityAudit;
  const rawDiff = String(o.diff || '');
  const secHits = securityAudit ? (Array.isArray(o.securityHits) ? o.securityHits : quickSecurityScan(rawDiff)) : [];
  const lines = [];

  lines.push('# ' + title);
  if (o.root) lines.push('- Репозиторий: `' + o.root + '`');
  if (o.sourceMeta) lines.push('- Контекст: ' + o.sourceMeta);
  if (files.length) lines.push('- Изменённые файлы (' + files.length + '): ' + files.slice(0, 40).map((f) => '`' + f + '`').join(', ') + (files.length > 40 ? ' …' : ''));
  lines.push('');

  lines.push('## Задача для ревью');
  lines.push('Проведи техническое ревью изменений: логические ошибки, регрессии, риски при деплое и упущенные краевые случаи. Предложи конкретные правки текстом, не меняй файлы самовольно.');
  if (results.length) {
    lines.push('Ниже приведены результаты локальных линтеров. Опирайся на них: проверь каждую находку, подтверди реальные проблемы и явно отметь ложные срабатывания. Не дублируй мелкие стилевые замечания, уже найденные линтером.');
  }
  if (securityAudit) {
    lines.push('Отдельно выполни Security-аудит по чеклисту ниже и выдели найденные риски безопасности с уровнем критичности (high / medium / low) и способом исправления.');
  }
  lines.push('');

  if (results.length) {
    lines.push('## Результаты линтеров');
    for (const r of results) {
      const badge = r.status === 'clean' ? 'OK' : r.status === 'issues' ? ('ЗАМЕЧАНИЯ (' + r.count + ')') : r.status === 'missing' ? 'НЕ УСТАНОВЛЕН' : 'ОШИБКА ЗАПУСКА';
      lines.push('- **' + r.name + '**: ' + badge + (r.note ? ' (' + r.note + ')' : ''));
    }
    lines.push('');
    for (const r of results) {
      if ((r.status === 'issues' || r.status === 'error') && r.output) {
        lines.push('### Вывод: ' + r.name);
        lines.push('```text');
        lines.push(mask(r.output).slice(0, 8000));
        lines.push('```');
        lines.push('');
      }
    }
  }

  if (securityAudit) {
    lines.push('## Security-аудит: чеклист');
    if (secHits.length) {
      lines.push('### Предварительные сигналы из diff');
      for (const h of secHits) {
        lines.push('- `' + h.file + '`: ' + h.label + ' (`' + mask(h.sample) + '`)');
      }
      lines.push('');
    }
    for (const cat of SECURITY_CHECKLIST) {
      lines.push('### ' + cat.title);
      for (const item of cat.items) lines.push('- [ ] ' + item);
    }
    lines.push('');
  }

  if (o.description) {
    lines.push('## Описание изменений / MR');
    lines.push(mask(String(o.description)).slice(0, 4000));
    lines.push('');
  }

  lines.push('## Diff изменений');
  lines.push('```diff');
  const maskedDiff = mask(rawDiff);
  lines.push(maskedDiff.length > 60000 ? maskedDiff.slice(0, 60000) + '\n... [обрезано, всего ' + maskedDiff.length + ' символов]' : maskedDiff);
  lines.push('```');

  return lines.join('\n');
}

module.exports = {
  REPO_CONFIG_FILE,
  STANDARD_LINTERS,
  SECURITY_CHECKLIST,
  SECURITY_SIGNALS,
  stripAnsi,
  normPath,
  matchPattern,
  splitPatterns,
  matchAny,
  isAnsibleFile,
  splitCommand,
  normalizeCustomLinter,
  parseRepoLintersConfig,
  mergeCustomLinters,
  buildCustomArgv,
  runnerConfig,
  planLinters,
  parseChangedFilesFromDiff,
  formatGitLabChangesDiff,
  parseLinterOutput,
  runBuiltinValidate,
  quickSecurityScan,
  buildReviewBundle,
};
