'use strict';
// External programs the app relies on. Nothing is pinned to one version: each component has a minimum (if any) and, when it is missing or too old,
// the app shows the exact install command for this system and runs it in a terminal tab after the user confirms (so sudo / UAC prompts work).

const CATALOG = {
  curl: { title: 'curl', why: 'запросы к Jira, GitLab, GitHub; закрепление сертификата (нужна 7.88 или новее)', check: ['curl', ['--version']], min: '7.88', install: { winget: 'cURL.cURL', apt: 'curl', dnf: 'curl', brew: 'curl', pacman: 'curl' } },
  git: { title: 'Git', why: 'работа с репозиториями', check: ['git', ['--version']], install: { winget: 'Git.Git', apt: 'git', dnf: 'git', brew: 'git', pacman: 'git' } },
  ssh: { title: 'OpenSSH (ssh)', why: 'подключения к хостам', check: ['ssh', ['-V']], install: { windowsCapability: 'OpenSSH.Client~~~~0.0.1.0', apt: 'openssh-client', dnf: 'openssh-clients', brew: 'openssh', pacman: 'openssh' } },
  scp: { title: 'scp', why: 'копирование файлов (идёт вместе с OpenSSH)', check: ['scp', ['-h']], okOnAnyOutput: true, install: { windowsCapability: 'OpenSSH.Client~~~~0.0.1.0', apt: 'openssh-client', dnf: 'openssh-clients', brew: 'openssh', pacman: 'openssh' } },
  rsync: { title: 'rsync', why: 'синхронизация файлов с хостами', check: ['rsync', ['--version']], install: { winget: null, apt: 'rsync', dnf: 'rsync', brew: 'rsync', pacman: 'rsync' }, windowsNote: 'В Windows rsync ставится вместе с WSL или Git for Windows; проще запускать его в WSL.' },
  python: { title: 'Python 3', why: 'скрипты, ansible, часть плагинов', check: ['python3', ['--version']], altChecks: [['python', ['--version']], ['py', ['-3', '--version']]], min: '3.8', install: { winget: 'Python.Python.3.12', apt: 'python3', dnf: 'python3', brew: 'python', pacman: 'python' } },
  docker: { title: 'Docker', why: 'контейнерные профили терминалов', check: ['docker', ['--version']], install: { winget: 'Docker.DockerDesktop', apt: 'docker.io', dnf: 'docker', brew: 'docker', pacman: 'docker' } },
  ansible: { title: 'Ansible', why: 'чтение inventory и запуск плейбуков', check: ['ansible', ['--version']], install: { winget: null, apt: 'ansible', dnf: 'ansible', brew: 'ansible', pacman: 'ansible' }, windowsNote: 'В Windows ansible работает только внутри WSL: установите его в WSL (sudo apt install ansible).' },
  code: { title: 'VS Code', why: 'открытие папок, сессий и хостов в редакторе', check: ['code', ['--version']], install: { winget: 'Microsoft.VisualStudioCode', apt: null, dnf: null, brew: 'visual-studio-code', pacman: null }, manualUrl: 'https://code.visualstudio.com/' },
  node: { title: 'Node.js', why: 'установка и запуск claude CLI и MCP-серверов', check: ['node', ['--version']], min: '18', install: { winget: 'OpenJS.NodeJS.LTS', apt: 'nodejs', dnf: 'nodejs', brew: 'node', pacman: 'nodejs' } },
  agy: { title: 'Antigravity CLI (agy)', why: 'сессии Antigravity CLI, модели Gemini и работа по API-ключу', check: ['agy', ['--help']], okOnAnyOutput: true, install: { winget: null, apt: null, dnf: null, brew: null, pacman: null }, manualUrl: 'https://antigravity.google/docs/getting-started' },
  opencode: { title: 'OpenCode CLI (opencode)', why: 'агентные AI-сессии с любыми провайдерами, включая локальные Ollama и OpenAI-серверы', check: ['opencode', ['--version']], okOnAnyOutput: true, install: { winget: null, apt: null, dnf: null, brew: 'anomalyco/tap/opencode', pacman: null }, manualUrl: 'https://opencode.ai/docs' },
};

const parseVersion = (text) => { const m = /(\d+)\.(\d+)(?:\.(\d+))?/.exec(String(text || '')); return m ? [+m[1], +m[2], +(m[3] || 0)].join('.') : ''; };
function cmpVersion(a, b) {
  const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d < 0 ? -1 : 1; }
  return 0;
}
// out/err: what the check command printed; ran: false when the program could not be started at all
function status(id, { ran, out = '', err = '' }) {
  const c = CATALOG[id]; if (!c) return { state: 'unknown' };
  const text = String(out) + '\n' + String(err);
  if (!ran) return { state: 'missing' };
  if (c.okOnAnyOutput) return { state: 'ok', version: '' };
  const version = parseVersion(text);
  if (!version) return { state: /not found|не удается найти|не является внутренней|command not found|ENOENT/i.test(text) ? 'missing' : 'ok', version: '' };
  if (c.min && cmpVersion(version, c.min) < 0) return { state: 'old', version, min: c.min };
  return { state: 'ok', version };
}

// platform: 'win32' | 'linux' | 'darwin'; have: which package managers are available (e.g. ['winget'], ['apt']); returns how to install or why it cannot be automated
function installPlan(id, platform, have = []) {
  const c = CATALOG[id]; if (!c) return { error: 'неизвестный компонент' };
  const q = (s) => /^[A-Za-z0-9._+~:-]+$/.test(s) ? s : null;
  if (platform === 'win32') {
    if (c.install.windowsCapability) return { manager: 'powershell', admin: true, command: 'Add-WindowsCapability -Online -Name ' + c.install.windowsCapability, note: 'Потребуется запуск от администратора.' };
    if (c.install.winget && have.includes('winget') && q(c.install.winget)) return { manager: 'winget', command: 'winget install --id ' + c.install.winget + ' -e --accept-source-agreements --accept-package-agreements' };
    return { manual: c.windowsNote || (c.manualUrl ? 'Установите вручную: ' + c.manualUrl : have.includes('winget') ? 'Для Windows автоматической установки нет.' : 'Нужен winget (App Installer из Microsoft Store) или ручная установка.') };
  }
  const order = platform === 'darwin' ? ['brew'] : ['apt', 'dnf', 'pacman'];
  for (const m of order) {
    if (!have.includes(m)) continue; const pkg = c.install[m]; if (!pkg || !q(pkg)) continue;
    if (m === 'brew') return { manager: m, command: 'brew install ' + pkg };
    if (m === 'apt') return { manager: m, admin: true, command: 'sudo apt-get install -y ' + pkg, note: 'Спросит пароль sudo.' };
    if (m === 'dnf') return { manager: m, admin: true, command: 'sudo dnf install -y ' + pkg, note: 'Спросит пароль sudo.' };
    return { manager: m, admin: true, command: 'sudo pacman -S --noconfirm ' + pkg, note: 'Спросит пароль sudo.' };
  }
  return { manual: c.manualUrl ? 'Установите вручную: ' + c.manualUrl : 'Не нашёл менеджер пакетов (' + order.join(', ') + '): установите «' + c.title + '» вручную.' };
}

module.exports = { CATALOG, parseVersion, cmpVersion, status, installPlan };
