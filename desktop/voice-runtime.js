'use strict';
// Manages the private bundled voice Python runtime and optional components
// (Whisper models in ~/.ops-deck/voice/hub and isolated F5-TTS venv in ~/.ops-deck/voice/f5-venv).
// Never runs user-supplied paths for component management.
const { execFile, execFileSync, spawn } = require('node:child_process');
const { existsSync, readFileSync } = require('node:fs');
const os = require('node:os');
const { join } = require('node:path');
const { promisify } = require('node:util');

const MODELS = ['tiny', 'base', 'small', 'medium', 'large-v3'];
const F5_MODES = ['auto', 'cuda', 'cpu'];
const FLAGS = ['-I', '-B', '-X', 'utf8'];

function privateRuntime(resources, platform = process.platform) {
  if (!resources) return null;
  const dir = join(resources, 'voice');
  if (!['win32', 'linux'].includes(platform)) return null;
  const python = platform === 'linux' ? join(dir, 'python', 'bin', 'python3.12') : join(dir, 'python.exe');
  const script = join(dir, 'voice-server.py');
  const f5Script = join(dir, 'install-f5-tts.py');
  if (![python, script].every(existsSync)) return null;
  if (platform === 'win32' && !existsSync(join(dir, 'python312._pth'))) return null;
  return { python, script, f5Script: existsSync(f5Script) ? f5Script : null, dir };
}

function f5VenvPython(homeDir = os.homedir(), platform = process.platform) {
  const venvDir = join(homeDir, '.ops-deck', 'voice', 'f5-venv');
  const marker = join(venvDir, 'opsdeck-f5.json');
  const python = platform === 'win32'
    ? join(venvDir, 'Scripts', 'python.exe')
    : join(venvDir, 'bin', 'python');
  if (!existsSync(marker) || !existsSync(python)) return null;
  try {
    const data = JSON.parse(readFileSync(marker, 'utf8'));
    return data && data.ok ? python : null;
  } catch {
    return null;
  }
}

function killTree(child) {
  if (!child || child.killed || child.exitCode !== null) return;
  try {
    if (process.platform === 'win32' && child.pid) {
      try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); }
      catch { try { child.kill('SIGTERM'); } catch { /* ignore */ } }
    } else {
      child.kill('SIGTERM');
    }
  } catch { /* ignore */ }
}

function createComponents(resources, optsOrRun = {}) {
  const isFn = typeof optsOrRun === 'function';
  const run = isFn ? optsOrRun : (optsOrRun.run || promisify(execFile));
  const spawnProc = isFn ? null : (optsOrRun.spawn || spawn);
  const onProgress = isFn ? () => {} : (optsOrRun.onProgress || (() => {}));
  const homeDir = isFn ? os.homedir() : (optsOrRun.homeDir || os.homedir());
  const platform = isFn ? process.platform : (optsOrRun.platform || process.platform);
  const bundle = privateRuntime(resources, platform);

  let activeOp = null; // { kind, target, child, canceled, progress }

  function emitProgress(patch) {
    if (activeOp) activeOp.progress = { ...(activeOp.progress || {}), ...patch };
    try { onProgress({ ...(activeOp ? { kind: activeOp.kind, target: activeOp.target } : {}), ...patch }); } catch { /* ignore */ }
  }

  function runStreamed(exe, args, cwd, timeoutMs, parseLine) {
    if (!spawnProc) {
      return run(exe, args, {
        cwd, windowsHide: true, timeout: timeoutMs, maxBuffer: 2 * 1024 * 1024,
        env: { ...process.env, HF_HUB_DISABLE_TELEMETRY: '1', PYTHONUTF8: '1' },
      });
    }
    return new Promise((resolve, reject) => {
      const child = spawnProc(exe, args, {
        cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, HF_HUB_DISABLE_TELEMETRY: '1', PYTHONUTF8: '1' },
      });
      if (activeOp) activeOp.child = child;
      let stdout = '';
      let stderr = '';
      let errBuf = '';
      const timer = setTimeout(() => {
        killTree(child);
        reject(new Error('Превышено время ожидания операции'));
      }, timeoutMs);
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (d) => { stdout += d; });
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (d) => {
        stderr += d;
        errBuf += d;
        const lines = errBuf.split(/\r?\n/);
        errBuf = lines.pop() || '';
        for (const line of lines) parseLine(line);
      });
      child.on('error', (e) => { clearTimeout(timer); reject(e); });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (errBuf) parseLine(errBuf);
        if (activeOp && activeOp.canceled) return reject(new Error('Операция отменена пользователем'));
        if (code !== 0) {
          const e = new Error('exit code ' + code);
          e.stderr = stderr;
          return reject(e);
        }
        resolve({ stdout, stderr });
      });
    });
  }

  async function queryF5Status() {
    if (!bundle || !bundle.f5Script) return null;
    try {
      const res = await run(bundle.python, [...FLAGS, bundle.f5Script, '--status'], {
        cwd: bundle.dir, windowsHide: true, timeout: 10000, maxBuffer: 1024 * 1024,
        env: { ...process.env, PYTHONUTF8: '1' },
      });
      return JSON.parse(String(res.stdout || '').trim());
    } catch {
      return null;
    }
  }

  function normalizeRequest(req) {
    if (req == null || req === '') return { action: 'status' };
    if (typeof req === 'string') return { action: 'install-model', model: req };
    if (typeof req === 'object') return req;
    throw new Error('Некорректный запрос к голосовым компонентам');
  }

  async function components(req = '') {
    const r = normalizeRequest(req);
    if (r.action === 'cancel') {
      if (!activeOp) return { canceled: false };
      activeOp.canceled = true;
      killTree(activeOp.child);
      return { canceled: true };
    }
    if (!bundle) {
      return { bundled: false, f5Active: !!f5VenvPython(homeDir, platform) };
    }

    const stateFields = () => ({
      bundled: true,
      override: !!process.env.OPSDECK_VOICE_PYTHON,
      f5Active: !!f5VenvPython(homeDir, platform),
      installing: activeOp && activeOp.kind === 'model' ? activeOp.target : '',
      installingOp: activeOp ? { kind: activeOp.kind, target: activeOp.target, progress: activeOp.progress || null } : null,
    });

    if (r.action === 'status') {
      try {
        const res = await run(bundle.python, [...FLAGS, bundle.script, '--components'], {
          cwd: bundle.dir, windowsHide: true, timeout: 15000, maxBuffer: 1024 * 1024,
          env: { ...process.env, HF_HUB_DISABLE_PROGRESS_BARS: '1', HF_HUB_DISABLE_TELEMETRY: '1', PYTHONUTF8: '1' },
        });
        const data = JSON.parse(String(res.stdout || '').trim());
        const f5Info = await queryF5Status();
        return { ...stateFields(), ...data, ...(f5Info ? { f5Info } : {}) };
      } catch (e) {
        const detail = String(e.stderr || e.message).trim().split(/\r?\n/).pop().slice(0, 260);
        throw new Error('Ошибка проверки голосового модуля: ' + detail);
      }
    }

    if (r.action === 'install-model') {
      const model = r.model;
      if (typeof model !== 'string' || !MODELS.includes(model)) throw new Error('Недопустимая модель Whisper');
      if (activeOp) throw new Error('Уже выполняется операция: ' + activeOp.target);
      activeOp = { kind: 'model', target: model, child: null, canceled: false, progress: { pct: 0 } };
      try {
        const res = await runStreamed(
          bundle.python,
          [...FLAGS, bundle.script, '--install-model', model],
          bundle.dir,
          3600000,
          (line) => {
            if (!line.startsWith('PROGRESS ')) return;
            try { emitProgress(JSON.parse(line.slice(9))); } catch { /* ignore */ }
          }
        );
        const data = JSON.parse(String(res.stdout || '').trim());
        const f5Info = await queryF5Status();
        return { ...stateFields(), installing: '', installingOp: null, ...data, ...(f5Info ? { f5Info } : {}) };
      } catch (e) {
        if (activeOp && activeOp.canceled) throw new Error('Загрузка Whisper ' + model + ' отменена');
        const detail = String(e.stderr || e.message).trim().split(/\r?\n/).pop().slice(0, 260);
        throw new Error('Не удалось скачать Whisper ' + model + ': ' + detail);
      } finally {
        activeOp = null;
      }
    }

    if (r.action === 'remove-model') {
      const model = r.model;
      if (typeof model !== 'string' || !MODELS.includes(model)) throw new Error('Недопустимая модель Whisper');
      if (activeOp) throw new Error('Дождитесь завершения текущей операции: ' + activeOp.target);
      try {
        const res = await run(bundle.python, [...FLAGS, bundle.script, '--remove-model', model], {
          cwd: bundle.dir, windowsHide: true, timeout: 60000, maxBuffer: 1024 * 1024,
          env: { ...process.env, HF_HUB_DISABLE_TELEMETRY: '1', PYTHONUTF8: '1' },
        });
        const data = JSON.parse(String(res.stdout || '').trim());
        const f5Info = await queryF5Status();
        return { ...stateFields(), ...data, ...(f5Info ? { f5Info } : {}) };
      } catch (e) {
        const detail = String(e.stderr || e.message).trim().split(/\r?\n/).pop().slice(0, 260);
        throw new Error('Не удалось удалить Whisper ' + model + ': ' + detail);
      }
    }

    if (r.action === 'install-f5') {
      if (!bundle.f5Script) throw new Error('Установщик F5-TTS не найден в пакете Ops Deck');
      const mode = r.mode || 'auto';
      if (!F5_MODES.includes(mode)) throw new Error('Недопустимый режим установки F5-TTS');
      if (activeOp) throw new Error('Уже выполняется операция: ' + activeOp.target);
      activeOp = { kind: 'f5', target: 'f5-tts', child: null, canceled: false, progress: { pct: 2, label: 'Подготовка установки F5-TTS…' } };
      try {
        const res = await runStreamed(
          bundle.python,
          [...FLAGS, bundle.f5Script, '--install', mode],
          bundle.dir,
          3600000,
          (line) => {
            if (!line.startsWith('STAGE ')) return;
            try { emitProgress(JSON.parse(line.slice(6))); } catch { /* ignore */ }
          }
        );
        const f5Info = JSON.parse(String(res.stdout || '').trim());
        return { ...stateFields(), installing: '', installingOp: null, f5Active: !!f5Info.installed, f5Info };
      } catch (e) {
        if (activeOp && activeOp.canceled) throw new Error('Установка F5-TTS отменена');
        const detail = String(e.stderr || e.message).trim().split(/\r?\n/).pop().slice(0, 260);
        throw new Error('Не удалось установить F5-TTS: ' + detail);
      } finally {
        activeOp = null;
      }
    }

    if (r.action === 'remove-f5') {
      if (!bundle.f5Script) throw new Error('Установщик F5-TTS не найден в пакете Ops Deck');
      if (activeOp) throw new Error('Дождитесь завершения текущей операции: ' + activeOp.target);
      try {
        const res = await run(bundle.python, [...FLAGS, bundle.f5Script, '--remove'], {
          cwd: bundle.dir, windowsHide: true, timeout: 120000, maxBuffer: 1024 * 1024,
          env: { ...process.env, PYTHONUTF8: '1' },
        });
        const f5Info = JSON.parse(String(res.stdout || '').trim());
        return { ...stateFields(), f5Active: !!f5Info.installed, f5Info };
      } catch (e) {
        const detail = String(e.stderr || e.message).trim().split(/\r?\n/).pop().slice(0, 260);
        throw new Error('Не удалось удалить F5-TTS: ' + detail);
      }
    }

    throw new Error('Неизвестное действие для голосовых компонентов');
  }

  return components;
}

module.exports = { privateRuntime, f5VenvPython, createComponents, FLAGS, MODELS, F5_MODES };
