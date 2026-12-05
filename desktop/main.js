'use strict';
// Ops Deck desktop shell: a window that loads the Ops Deck page and gives it the `desktop` API
// (files, terminals, commands, menus) that Claude's installed-app runtime provides to the artifact version.
const { app, BrowserWindow, ipcMain, Menu, Notification, nativeImage, dialog, screen } = require('electron');
const path = require('path');
const { fsApi, osApi, childProcess, expand } = require('./api');

let pty = null; let ptyError = '';
try { pty = require('node-pty'); } catch (e) { ptyError = String((e && e.message) || e); }

let win = null;
const ptys = new Map(); let ptySeq = 0;

const wrap = async (fn) => { try { return { value: await fn() }; } catch (e) { return { error: { message: String((e && e.message) || e), code: e && e.code } }; } };
ipcMain.handle('fsCall', (_e, op, args) => wrap(() => { if (!fsApi[op]) throw new Error('unknown fs op ' + op); return fsApi[op](...args); }));
ipcMain.handle('osCall', (_e, op) => wrap(() => { if (!osApi[op]) throw new Error('unknown os op ' + op); return osApi[op](); }));
ipcMain.handle('cpCall', (_e, op, args) => wrap(() => { if (!childProcess[op]) throw new Error('unknown childProcess op ' + op); return childProcess[op](...args); }));

/* ---------- terminals ---------- */
ipcMain.on('pty:spawn', (e, file, args, opts) => {
  if (!pty) { e.returnValue = { error: 'node-pty недоступен: ' + ptyError }; return; }
  try {
    const id = ++ptySeq;
    const o = opts || {};
    const p = pty.spawn(file, args || [], {
      name: 'xterm-256color', cols: o.cols || 100, rows: o.rows || 30,
      cwd: o.cwd ? expand(o.cwd) : require('os').homedir(),
      env: { ...process.env, ...(o.env || {}), TERM: 'xterm-256color' },
    });
    ptys.set(id, p);
    const send = (ch, ...a) => { if (!e.sender.isDestroyed()) e.sender.send(ch, id, ...a); };
    p.onData((d) => send('pty:data', d));
    p.onExit((x) => { ptys.delete(id); send('pty:exit', { exitCode: x && x.exitCode !== undefined ? x.exitCode : 0 }); });
    e.returnValue = { id };
  } catch (e2) { e.returnValue = { error: String((e2 && e2.message) || e2), code: e2 && e2.code }; }
});
ipcMain.handle('pty:write', (_e, id, data) => wrap(() => { const p = ptys.get(Number(id)); if (!p) throw new Error('pty ' + id + ' закрыт'); p.write(data); }));
ipcMain.handle('pty:resize', (_e, id, cols, rows) => wrap(() => { const p = ptys.get(Number(id)); if (p) p.resize(cols, rows); }));
ipcMain.handle('pty:kill', (_e, id) => wrap(() => { const p = ptys.get(Number(id)); if (p) p.kill(); ptys.delete(Number(id)); }));

/* ---------- context menus: {click: key} comes back as an event ---------- */
ipcMain.handle('menu:popup', (e, items) => wrap(async () => {
  const build = (arr) => (arr || []).map((it) => {
    const out = {};
    for (const k of ['label', 'type', 'checked', 'enabled', 'role', 'accelerator']) if (it[k] !== undefined) out[k] = it[k];
    if (it.type === 'separator') return { type: 'separator' };
    if (typeof it.click === 'string') out.click = () => { if (!e.sender.isDestroyed()) e.sender.send('menu:click', it.click); };
    if (Array.isArray(it.submenu)) out.submenu = build(it.submenu);
    return out;
  });
  const menu = Menu.buildFromTemplate(build(items));
  menu.popup({ window: win });
}));

/* ---------- window / icon / notifications ---------- */
ipcMain.handle('win:setOptions', (_e, o) => wrap(async () => {
  if (!win) return;
  if (o.minWidth || o.minHeight) win.setMinimumSize(o.minWidth || 200, o.minHeight || 120);
  const [w, h] = win.getSize();
  if ((o.width && w < o.width) || (o.height && h < o.height)) win.setSize(Math.max(o.width || w, w), Math.max(o.height || h, h));
}));
ipcMain.handle('win:zoom', (_e, f) => wrap(async () => { if (win) win.webContents.setZoomFactor(Math.min(2, Math.max(0.5, Number(f) || 1))); }));
// The work area is in device-independent pixels, so Windows scaling is already included: this is what the page has at zoom 1.
const displayInfo = () => { const d = screen.getDisplayMatching(win ? win.getBounds() : screen.getPrimaryDisplay().bounds); return { id: String(d.id), width: Math.round(d.workArea.width), height: Math.round(d.workArea.height), factor: d.scaleFactor }; };
ipcMain.handle('win:display', () => wrap(async () => displayInfo()));
ipcMain.handle('app:setIcon', (_e, dataUrl) => wrap(async () => {
  const img = nativeImage.createFromDataURL(String(dataUrl || ''));
  if (win) { try { win.setIcon(img); } catch (er) { /* not on every platform */ } }
  if (app.dock) { try { app.dock.setIcon(img); } catch (er) { /* mac only */ } }
}));
ipcMain.handle('notify', (_e, n) => wrap(async () => {
  if (!Notification.isSupported()) throw new Error('уведомления не поддерживаются системой');
  new Notification({ title: (n && n.title) || 'Ops Deck', body: (n && n.body) || '' }).show();
}));

/* ---------- window ---------- */
const boundsFile = () => path.join(app.getPath('userData'), 'window.json');
function loadBounds() { try { return JSON.parse(require('fs').readFileSync(boundsFile(), 'utf8')); } catch (e) { return null; } }

// First start: about 80% of the work area, never smaller than the minimum and never absurdly large (about 2200 x 1300).
function defaultSize(saved) {
  const wa = screen.getPrimaryDisplay().workArea;
  const fit = (v, lo, hi, max) => Math.min(max, Math.max(lo, Math.min(hi, v)));
  if (saved && saved.width && saved.height) return { width: fit(saved.width, 900, 4000, wa.width), height: fit(saved.height, 560, 2400, wa.height) };
  return { width: fit(Math.round(wa.width * 0.8), 1100, 2200, wa.width), height: fit(Math.round(wa.height * 0.82), 700, 1300, wa.height) };
}
function createWindow() {
  const saved = loadBounds();
  const opts = {
    ...defaultSize(saved),
    minWidth: 900, minHeight: 560,
    show: false, autoHideMenuBar: process.platform !== 'darwin',
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, spellcheck: false, webviewTag: true },
    ...(saved && saved.x !== undefined ? { x: saved.x, y: saved.y } : {}),
  };
  win = new BrowserWindow(opts);
  win.once('ready-to-show', () => win.show());
  // No menu bar on Windows and Linux: the same actions stay on the keyboard.
  if (process.platform !== 'darwin') {
    win.setMenuBarVisibility(false);
    win.webContents.on('before-input-event', (ev, i) => {
      if (i.type !== 'keyDown') return;
      const c = i.control || i.meta, k = (i.key || '').toLowerCase();
      if (c && !i.shift && !i.alt && (k === '0')) { win.webContents.send('ui:zoom', 'reset'); ev.preventDefault(); }
      else if (c && !i.alt && (k === '+' || k === '=')) { win.webContents.send('ui:zoom', 'in'); ev.preventDefault(); }
      else if (c && !i.alt && !i.shift && k === '-') { win.webContents.send('ui:zoom', 'out'); ev.preventDefault(); }
      else if (k === 'f11') { win.setFullScreen(!win.isFullScreen()); ev.preventDefault(); }
      else if (k === 'f12' || (c && i.shift && k === 'i')) { win.webContents.toggleDevTools(); ev.preventDefault(); }
    });
  }
  win.on('close', () => { try { const b = win.getBounds(); require('fs').writeFileSync(boundsFile(), JSON.stringify({ x: b.x, y: b.y, width: b.width, height: b.height })); } catch (e) { /* ignore */ } });
  let lastDisplay = ''; let dispTimer = null;
  const checkDisplay = () => { clearTimeout(dispTimer); dispTimer = setTimeout(() => { if (!win) return; const d = displayInfo(); const k = d.id + ':' + d.width + ':' + d.factor; if (k !== lastDisplay) { lastDisplay = k; if (!win.webContents.isDestroyed()) win.webContents.send('display:changed', d); } }, 250); };
  win.on('moved', checkDisplay); win.on('resized', checkDisplay); screen.on('display-metrics-changed', checkDisplay);
  win.on('closed', () => { win = null; for (const p of ptys.values()) { try { p.kill(); } catch (e) { /* already gone */ } } ptys.clear(); });

  // Web tabs (Jira, GitLab, GitHub): a <webview> with its own persistent partition, no Node, no preload, only http(s).
  win.webContents.on('will-attach-webview', (e, webPrefs, params) => {
    delete webPrefs.preload; delete webPrefs.preloadURL;
    webPrefs.nodeIntegration = false; webPrefs.nodeIntegrationInSubFrames = false; webPrefs.contextIsolation = true; webPrefs.sandbox = true; webPrefs.webSecurity = true; webPrefs.allowRunningInsecureContent = false;
    if (!/^https?:\/\//i.test(String(params.src || '')) || !/^persist:web-[\w.-]+$/.test(String(params.partition || ''))) e.preventDefault();
  });
  app.on('web-contents-created', (ev, wc) => {
    if (wc.getType() !== 'webview') return;
    wc.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//i.test(url)) require('electron').shell.openExternal(url); return { action: 'deny' }; });
  });

  // The shell only shows our own local page: no navigation elsewhere, no child windows.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file://')) e.preventDefault(); });

  win.loadFile(path.join(__dirname, 'app', 'index.html'));
  if (process.env.OPSDECK_SMOKE) smoke();
  if (process.env.OPSDECK_SHOT) win.webContents.once('did-finish-load', () => setTimeout(async () => {
    if (process.env.OPSDECK_SHOT_JS) { try { console.log('SHOT_JS ->', await win.webContents.executeJavaScript(process.env.OPSDECK_SHOT_JS)); } catch (e) { console.error('SHOT_JS', e.message); } await new Promise((r) => setTimeout(r, 2500)); }
    const img = await win.webContents.capturePage(); require('fs').writeFileSync(process.env.OPSDECK_SHOT, img.toPNG()); app.exit(0);
  }, 4000));
}

function setAppMenu() {
  if (process.platform !== 'darwin') { Menu.setApplicationMenu(null); return; }
  const label = (ru) => ru; // Russian labels, native behaviour via roles
  const template = [
    { label: label('Правка'), submenu: [
      { role: 'undo', label: 'Отменить' }, { role: 'redo', label: 'Повторить' }, { type: 'separator' },
      { role: 'cut', label: 'Вырезать' }, { role: 'copy', label: 'Копировать' }, { role: 'paste', label: 'Вставить' }, { role: 'selectAll', label: 'Выделить всё' },
    ] },
    { label: label('Вид'), submenu: [
      { role: 'reload', label: 'Перезагрузить' }, { role: 'toggleDevTools', label: 'Инструменты разработчика' }, { type: 'separator' },
      { label: 'Масштаб интерфейса: сбросить', accelerator: 'CmdOrCtrl+0', click: () => win && win.webContents.send('ui:zoom', 'reset') }, { label: 'Масштаб интерфейса: крупнее', accelerator: 'CmdOrCtrl+Plus', click: () => win && win.webContents.send('ui:zoom', 'in') }, { label: 'Масштаб интерфейса: мельче', accelerator: 'CmdOrCtrl+-', click: () => win && win.webContents.send('ui:zoom', 'out') }, { type: 'separator' },
      { role: 'togglefullscreen', label: 'Полный экран' },
    ] },
    { label: label('Справка'), submenu: [
      { label: 'О программе', click: () => dialog.showMessageBox(win, { type: 'info', title: 'Ops Deck', message: 'Ops Deck ' + app.getVersion() + '\nТерминалы, SSH-хосты и сессии Claude в одном окне.', buttons: ['OK'] }) },
    ] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

if (process.env.OPSDECK_SMOKE || process.env.OPSDECK_SHOT) app.disableHardwareAcceleration(); // must run before app.ready
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.setAppUserModelId('io.github.torivald.opsdeck');
  app.whenReady().then(() => { setAppMenu(); createWindow(); app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); }); });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}

/* ---------- CI smoke test: exercises the page-facing API from inside the page ---------- */
function smoke() {
  // Diagnostics and a watchdog: a hang must fail the step with a reason, not run forever.
  const t0 = Date.now();
  const el = (ms) => Math.round((Date.now() - t0) / 1000) + 's';
  setTimeout(() => {
    console.log('SMOKE-WATCHDOG no result; url=' + (win && win.webContents.getURL()) + ' loading=' + (win && win.webContents.isLoading()) + ' crashed=' + (win && win.webContents.isCrashed()) + ' after=' + el(0));
    app.exit(3);
  }, 90000).unref();
  if (win) {
    win.webContents.on('did-fail-load', (_e, code, desc, url) => console.log('SMOKE-LOAD-FAIL ' + code + ' ' + desc + ' ' + url));
    win.webContents.on('render-process-gone', (_e, d) => console.log('SMOKE-RENDER-GONE ' + (d && d.reason)));
    win.webContents.on('unresponsive', () => console.log('SMOKE-UNRESPONSIVE ' + el(0)));
  }
  const script = `(async () => {
    const out = {};
    try {
      const d = await claude.use('desktop');
      out.platform = await d.os.platform();
      await d.fs.mkdir('~/.ops-deck-smoke', { recursive: true });
      await d.fs.writeFile('~/.ops-deck-smoke/a.txt', 'ok', 'utf8');
      out.fs = await d.fs.readFile('~/.ops-deck-smoke/a.txt', 'utf8');
      out.list = (await d.fs.readdir('~/.ops-deck-smoke')).map((e) => e.name + ':' + e.isFile);
      await d.fs.rm('~/.ops-deck-smoke', { recursive: true, force: true });
      out.cp = (await (out.platform === 'win32' ? d.childProcess.execFile('cmd.exe', ['/c', 'echo 42']) : d.childProcess.execFile('/bin/sh', ['-c', 'echo 42']))).stdout.trim();
      out.pty = await new Promise((res) => {
        const isWin = out.platform === 'win32';
        let p;
        try { p = d.pty.spawn(isWin ? 'cmd.exe' : '/bin/sh', [], { cols: 80, rows: 24 }); } catch (e) { res('spawn-error: ' + e.message); return; }
        let buf = '';
        p.onData((x) => { buf += x; if (buf.includes('PTY_OK')) { res('PTY_OK'); p.kill(); } });
        p.onExit(() => { if (!buf.includes('PTY_OK')) res('early-exit: ' + buf.slice(0, 80)); });
        p.write('echo PTY_OK\\r');
        setTimeout(() => res('timeout:' + buf.slice(0, 80)), 8000);
      });
      out.page = !!document.getElementById('app');
    } catch (e) { out.error = String((e && e.message) || e); }
    return out;
  })()`;
  win.webContents.once('did-finish-load', () => {
    win.webContents.executeJavaScript(script).then((r) => {
      console.log('SMOKE ' + JSON.stringify(r));
      app.exit(r && r.fs === 'ok' && r.pty === 'PTY_OK' && r.cp === '42' ? 0 : 1);
    }).catch((e) => { console.log('SMOKE-ERROR ' + e.message); app.exit(2); });
  });
}
