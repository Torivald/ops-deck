'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const exec = promisify(execFile);

function systemCommand(name) {
  for (const dir of ['/usr/bin', '/bin', '/usr/sbin', '/sbin']) {
    const candidate = path.join(dir, name);
    try { fs.accessSync(candidate, fs.constants.X_OK); return candidate; } catch { /* unavailable */ }
  }
  return '';
}

function installPlan(kind, file, { resolve = systemCommand, uid = process.getuid?.() } = {}) {
  if (!['deb', 'rpm'].includes(kind) || !path.isAbsolute(file) || path.extname(file) !== '.' + kind) {
    throw new Error('Сначала скачайте пакет обновления для этой системы.');
  }
  const managers = kind === 'deb' ? ['apt-get'] : ['dnf', 'zypper', 'yum'];
  const manager = managers.map(resolve).find(Boolean);
  if (!manager) throw new Error('Системный менеджер пакетов не найден. Установите пакет со страницы релиза.');
  const options = path.basename(manager) === 'zypper' ? ['--non-interactive', 'install'] : ['install', '-y'];
  const args = [...options, '--', file];
  if (uid === 0) return { command: manager, args };
  const pkexec = resolve('pkexec');
  if (!pkexec) throw new Error('Для установки из приложения нужен pkexec (polkit). Установите пакет со страницы релиза.');
  return { command: pkexec, args: ['--disable-internal-agent', manager, ...args] };
}

async function installLinuxPackage(kind, file, { run = exec, ...options } = {}) {
  const { command, args } = installPlan(kind, file, options);
  try {
    await run(command, args, { maxBuffer: 8 * 1024 * 1024 });
  } catch (error) {
    const output = String(error.stderr || error.stdout || '').trim().split(/\r?\n/).filter(Boolean).slice(-3).join(' ');
    if (path.basename(command) === 'pkexec' && error.code === 126) {
      throw new Error('Запрос прав администратора отменён.');
    }
    if (path.basename(command) === 'pkexec' && error.code === 127) {
      throw new Error('Не удалось получить права администратора или запустить установщик.' + (output ? ' ' + output : ' Проверьте, работает ли графический агент polkit.'));
    }
    throw new Error(output || error.message || 'Системный менеджер пакетов не завершил установку.');
  }
}

module.exports = { systemCommand, installPlan, installLinuxPackage };
