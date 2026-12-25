'use strict';
// Manages the local Ops Deck voice HTTP server (scripts/voice-server.py) lifecycle:
// auto-starts with Ops Deck, reports /health status, and stops cleanly when Ops Deck exits.

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { privateRuntime, f5VenvPython, createComponents, FLAGS } = require('./voice-runtime');
const { spawn, execFileSync } = require('child_process');

const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 8880;

function parseUrlParts(rawUrl) {
  try {
    const u = new URL(String(rawUrl || `http://${DEFAULT_HOST}:${DEFAULT_PORT}`));
    const host = u.hostname || DEFAULT_HOST;
    const port = Number(u.port) || (u.protocol === 'https:' ? 443 : 80);
    return { host, port, base: `${u.protocol}//${host}:${port}` };
  } catch {
    return { host: DEFAULT_HOST, port: DEFAULT_PORT, base: `http://${DEFAULT_HOST}:${DEFAULT_PORT}` };
  }
}

function isLocalHost(host) {
  return host === '127.0.0.1' || host === 'localhost' || host === '::1';
}

function probeHealth(baseUrl, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const { host, port } = parseUrlParts(baseUrl);
    const req = http.get({ host, port, path: '/health', timeout: timeoutMs }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; });
      res.on('end', () => {
        if (res.statusCode !== 200) return resolve({ ok: false, status: res.statusCode });
        try { resolve({ ok: true, data: JSON.parse(body) }); }
        catch { resolve({ ok: false, status: res.statusCode }); }
      });
    });
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, timeout: true }); });
    req.on('error', () => resolve({ ok: false }));
  });
}

function resolvePython(customPath, homeDir = os.homedir(), platform = process.platform, bundled = null) {
  const candidates = [];
  if (customPath && String(customPath).trim()) candidates.push(String(customPath).trim());
  if (process.env.OPSDECK_VOICE_PYTHON) candidates.push(process.env.OPSDECK_VOICE_PYTHON.trim());
  const f5Py = f5VenvPython(homeDir, platform);
  if (f5Py) candidates.push(f5Py);
  if (bundled) candidates.push(bundled.python);
  const voiceDir = path.join(homeDir, '.ops-deck', 'voice');
  if (platform === 'win32') {
    candidates.push(
      path.join(voiceDir, 'venv', 'Scripts', 'python.exe'),
      path.join(voiceDir, '.venv', 'Scripts', 'python.exe')
    );
  } else {
    candidates.push(
      path.join(voiceDir, 'venv', 'bin', 'python3'),
      path.join(voiceDir, 'venv', 'bin', 'python'),
      path.join(voiceDir, '.venv', 'bin', 'python3')
    );
  }
  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p;
  }
  return platform === 'win32' ? 'python' : 'python3';
}

function resolveScript(baseDir = __dirname, homeDir = os.homedir()) {
  const userDir = path.join(homeDir, '.ops-deck', 'voice');
  const userScript = path.join(userDir, 'voice-server.py');
  const bundled = path.join(baseDir, 'app', 'voice-server.py');
  const devScript = path.join(baseDir, '..', 'scripts', 'voice-server.py');

  // Prefer dev checkout script when running from source, else bundled script (extracted out of asar if needed).
  const source = fs.existsSync(devScript) ? devScript : (fs.existsSync(bundled) ? bundled : (fs.existsSync(userScript) ? userScript : ''));
  if (!source) return '';
  if (source.includes('.asar')) {
    try {
      const content = fs.readFileSync(source, 'utf8');
      fs.mkdirSync(userDir, { recursive: true });
      const prev = fs.existsSync(userScript) ? fs.readFileSync(userScript, 'utf8') : '';
      if (prev !== content) fs.writeFileSync(userScript, content, 'utf8');
      return userScript;
    } catch {
      return userScript;
    }
  }
  return source;
}

function createVoiceManager({ baseDir = __dirname, resources = process.resourcesPath, homeDir = os.homedir(), log = () => {}, onProgress = () => {} } = {}) {
  const bundled = privateRuntime(resources);
  const components = createComponents(resources, { homeDir, onProgress });
  const pythonFor = (opts) => resolvePython(opts.pythonPath, homeDir, process.platform, bundled);
  const scriptFor = () => bundled ? bundled.script : resolveScript(baseDir, homeDir);
  let proc = null;
  let activeBase = `http://${DEFAULT_HOST}:${DEFAULT_PORT}`;
  let activePython = '';
  let activeScript = '';
  let lastError = '';
  const recentLog = [];
  const pushLog = (line) => {
    const clean = String(line || '').trim();
    if (!clean) return;
    recentLog.push(clean);
    if (recentLog.length > 40) recentLog.shift();
    log('voice-server', clean);
  };

  function killProc(p) {
    if (!p || p.killed || p.exitCode !== null) return;
    try {
      if (process.platform === 'win32' && p.pid) {
        try { execFileSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); }
        catch { try { p.kill('SIGTERM'); } catch { /* ignore */ } }
      } else {
        p.kill('SIGTERM');
      }
    } catch { /* ignore */ }
  }

  async function status(opts = {}) {
    const { base } = parseUrlParts(opts.url || activeBase);
    const h = await probeHealth(base, 1200);
    const managedAlive = !!(proc && proc.exitCode === null);
    return {
      running: !!h.ok,
      managed: managedAlive,
      external: !!h.ok && !managedAlive,
      pid: managedAlive ? proc.pid : null,
      url: base,
      health: h.ok ? h.data : null,
      python: activePython || pythonFor(opts),
      script: activeScript || scriptFor(),
      lastError,
      recentLog: recentLog.slice(-12),
    };
  }

  async function start(opts = {}) {
    const { host, port, base } = parseUrlParts(opts.url || activeBase);
    if (!isLocalHost(host)) {
      return { ok: false, error: 'Автозапуск доступен только для локального адреса (127.0.0.1 / localhost).' };
    }
    activeBase = base;
    const pre = await probeHealth(base, 1000);
    if (pre.ok) {
      return {
        ok: true,
        alreadyRunning: true,
        managed: !!(proc && proc.exitCode === null),
        external: !(proc && proc.exitCode === null),
        pid: proc && proc.exitCode === null ? proc.pid : null,
        url: base,
        health: pre.data,
      };
    }

    if (proc && proc.exitCode === null) {
      killProc(proc);
      proc = null;
    }

    const script = scriptFor();
    if (!script) {
      lastError = 'Не найден scripts/voice-server.py';
      return { ok: false, error: lastError };
    }
    const py = pythonFor(opts);
    const embedded = !!bundled && py === bundled.python;
    activePython = py;
    activeScript = script;
    lastError = '';
    recentLog.length = 0;

    const env = {
      ...process.env,
      PYTHONIOENCODING: 'utf-8',
      OPSDECK_VOICE_HOST: host,
      OPSDECK_VOICE_PORT: String(port),
    };
    if (opts.whisperModel) env.OPSDECK_WHISPER_MODEL = String(opts.whisperModel);
    if (opts.lang && opts.lang !== 'auto') env.OPSDECK_WHISPER_LANG = String(opts.lang);

    let child;
    try {
      child = spawn(py, embedded ? [...FLAGS, script] : [script], { env, ...(embedded ? { cwd: bundled.dir } : {}), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      lastError = 'Не удалось запустить Python (' + py + '): ' + ((e && e.message) || e);
      return { ok: false, error: lastError };
    }
    proc = child;
    let spawnErr = '';
    child.on('error', (e) => {
      spawnErr = String((e && e.message) || e);
      lastError = 'Ошибка запуска Python (' + py + '): ' + spawnErr;
      pushLog(lastError);
    });
    if (child.stdout) {
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (d) => String(d).split(/\r?\n/).forEach(pushLog));
    }
    if (child.stderr) {
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (d) => String(d).split(/\r?\n/).forEach(pushLog));
    }
    child.on('exit', (code, sig) => {
      pushLog(`exited code=${code} signal=${sig || ''}`);
      if (proc === child) proc = null;
    });

    const until = Date.now() + 9000;
    while (Date.now() < until) {
      if (spawnErr || child.exitCode !== null) {
        const tail = recentLog.slice(-4).join(' | ');
        lastError = spawnErr || ('voice-server.py завершился с кодом ' + child.exitCode + (tail ? ': ' + tail : ''));
        return { ok: false, error: lastError, recentLog: recentLog.slice(-10) };
      }
      const h = await probeHealth(base, 600);
      if (h.ok) {
        return { ok: true, managed: true, pid: child.pid, url: base, python: py, script, health: h.data };
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    lastError = 'Голосовой сервер не ответил за 9 с (' + base + ')';
    return { ok: false, error: lastError, recentLog: recentLog.slice(-10) };
  }

  async function stop() {
    const had = !!(proc && proc.exitCode === null);
    if (had) {
      killProc(proc);
      proc = null;
      await new Promise((r) => setTimeout(r, 200));
      return { ok: true, stopped: true };
    }
    const h = await probeHealth(activeBase, 800);
    if (h.ok) {
      return { ok: false, stopped: false, external: true, error: 'Сервер запущен вручную вне Ops Deck (остановите его там, где запускали).' };
    }
    return { ok: true, stopped: false };
  }

  function stopSync() {
    if (proc && proc.exitCode === null) {
      killProc(proc);
      proc = null;
    }
  }

  return { components, status, start, stop, stopSync };
}

module.exports = { parseUrlParts, isLocalHost, resolvePython, resolveScript, createVoiceManager };
