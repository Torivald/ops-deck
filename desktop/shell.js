'use strict';
// OS integration of the Ops Deck window: tray, global hotkey, taskbar badge / progress, jump list and dock menu,
// opsdeck:// links, notifications with buttons, keep-awake, autostart, encrypted secrets (safeStorage), crash dumps.
// main.js calls init() once; the page talks to it through the 'shell:*' channels (preload: desktop.shell).
const { app, BrowserWindow, ipcMain, Menu, Tray, Notification, nativeImage, globalShortcut, powerSaveBlocker, powerMonitor, safeStorage, crashReporter, systemPreferences, shell, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const DL = require('./app/deeplink.js'); // copied from src/core/deeplink.js by scripts/build-desktop.js

const SCHEME = 'opsdeck';
const DEFAULTS = { tray: true, closeToTray: false, hotkey: 'CommandOrControl+Alt+O', autostart: false, keepAwake: true };
const isTest = () => !!(process.env.OPSDECK_TEST_HOME || process.env.OPSDECK_SMOKE || process.env.OPSDECK_SHOT);

let getWin = () => null; let dlog = () => {}; let wrap = null;
let prefs = { ...DEFAULTS };
let tray = null; let pageReady = false; const queue = [];
let attention = { count: 0, text: '' }; let recent = { hosts: [], projects: [] };
let blocker = -1; let busyWhy = '';
let hotkeyState = { key: '', ok: true };

const prefsFile = () => path.join(app.getPath('userData'), 'shell.json');
function loadPrefs() { try { prefs = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(prefsFile(), 'utf8')) }; } catch (e) { prefs = { ...DEFAULTS }; } }
function savePrefs() { try { fs.writeFileSync(prefsFile(), JSON.stringify(prefs, null, 1)); } catch (e) { dlog('shell', 'настройки не сохранены: ' + e.message); } }

/* ---------- icons drawn in code: red dot for the taskbar overlay and the tray ---------- */
function dotBitmap(size, buf) {
  // buf: BGRA (Windows/Linux) of size x size; draws a red dot in the lower right quarter (or the whole image for the overlay)
  const out = buf || Buffer.alloc(size * size * 4);
  const r = buf ? size * 0.22 : size / 2 - 0.5; const cx = buf ? size - r - 0.5 : size / 2 - 0.5; const cy = cx;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const d = Math.hypot(x - cx, y - cy); const a = Math.max(0, Math.min(1, r + 0.5 - d)); if (!a) continue;
    const i = (y * size + x) * 4; const keep = 1 - a;
    out[i] = Math.round(out[i] * keep + 0x45 * a); out[i + 1] = Math.round(out[i + 1] * keep + 0x45 * a); out[i + 2] = Math.round(out[i + 2] * keep + 0xe5 * a); out[i + 3] = Math.max(out[i + 3], Math.round(255 * a));
  }
  return out;
}
const overlayDot = () => nativeImage.createFromBitmap(dotBitmap(16), { width: 16, height: 16 });
function appIcon(size) { return nativeImage.createFromPath(path.join(__dirname, 'build', 'icon.png')).resize({ width: size, height: size, quality: 'best' }); }
function trayImage(withDot) {
  const size = process.platform === 'darwin' ? 18 : process.platform === 'win32' ? 16 : 24;
  const img = appIcon(size); if (!withDot) return img;
  try { const bmp = Buffer.from(img.toBitmap()); return nativeImage.createFromBitmap(dotBitmap(size, bmp), { width: size, height: size }); } catch (e) { return img; }
}

/* ---------- window ---------- */
function showWindow() {
  const win = getWin(); if (!win) return;
  if (win.isMinimized()) win.restore();
  if (!win.isVisible()) win.show();
  win.focus(); win.flashFrame(false);
}
function toggleWindow() { const win = getWin(); if (!win) return; if (win.isVisible() && win.isFocused()) win.hide(); else showWindow(); }

/* ---------- actions (links, jump list, tray, notification buttons) go to the page ---------- */
function dispatch(action) {
  if (!action) return;
  dlog('shell', 'действие: ' + JSON.stringify(action));
  showWindow();
  if (action.type === 'show') return;
  const win = getWin();
  if (!pageReady || !win) { queue.push(action); return; }
  win.webContents.send('shell:action', action);
}
function fromArgv(argv) { dispatch(DL.fromArgv(argv)); }

/* ---------- tray ---------- */
function trayMenu() {
  const hosts = (recent.hosts || []).slice(0, 8);
  const items = [
    { label: 'Показать Ops Deck', click: showWindow },
    { type: 'separator' },
    { label: 'Новый Claude…', click: () => dispatch({ type: 'new-claude' }) },
    { label: 'Терминал', click: () => dispatch({ type: 'terminal' }) },
  ];
  if (hosts.length) items.push({ label: 'Хосты', submenu: hosts.map((h) => ({ label: h.title && h.title !== h.alias ? h.title + ' (' + h.alias + ')' : h.alias, click: () => dispatch({ type: 'ssh', alias: h.alias }) })) });
  if (attention.count) items.push({ type: 'separator' }, { label: attention.text || ('Ждут вашего ответа: ' + attention.count), click: () => dispatch({ type: 'attention' }) });
  items.push({ type: 'separator' },
    { label: 'Закрывать в трей', type: 'checkbox', checked: !!prefs.closeToTray, click: (mi) => setPrefs({ closeToTray: mi.checked }, true) },
    { label: 'Запускать при входе в систему', type: 'checkbox', checked: !!prefs.autostart, click: (mi) => setPrefs({ autostart: mi.checked }, true) },
    { type: 'separator' },
    { label: 'Выйти из Ops Deck', click: () => app.quit() });
  return Menu.buildFromTemplate(items);
}
function refreshTray() {
  if (!prefs.tray) { if (tray) { tray.destroy(); tray = null; } return; }
  if (!tray) {
    try { tray = new Tray(trayImage(false)); } catch (e) { dlog('shell', 'трей недоступен: ' + e.message); return; }
    tray.on('click', toggleWindow);
    tray.on('double-click', showWindow);
  }
  tray.setImage(trayImage(attention.count > 0));
  tray.setToolTip('Ops Deck' + (attention.count ? ' · ' + (attention.text || 'ждут ответа: ' + attention.count) : ''));
  tray.setContextMenu(trayMenu());
}

/* ---------- global hotkey ---------- */
function refreshHotkey() {
  if (hotkeyState.key) { try { globalShortcut.unregister(hotkeyState.key); } catch (e) { /* not registered */ } }
  hotkeyState = { key: '', ok: true };
  const k = String(prefs.hotkey || '').trim(); if (!k || process.env.OPSDECK_SMOKE || process.env.OPSDECK_SHOT) return;
  let ok = false; try { ok = globalShortcut.register(k, toggleWindow); } catch (e) { ok = false; }
  hotkeyState = { key: ok ? k : '', ok, wanted: k };
  if (!ok) dlog('shell', 'сочетание занято или неверно: ' + k);
}

/* ---------- jump list (Windows), dock menu (macOS) ---------- */
function exeTask(title, description, action) {
  return { type: 'task', title, description, program: process.execPath, args: (app.isPackaged ? '' : '"' + path.resolve(process.argv[1] || '.') + '" ') + '--action=' + action, iconPath: process.execPath, iconIndex: 0 };
}
function refreshJumpList() {
  const hosts = (recent.hosts || []).slice(0, 6);
  if (process.platform === 'win32' && !isTest()) {
    try {
      const list = [{ type: 'tasks', items: [exeTask('Новый Claude…', 'Открыть диалог «Новый Claude»', 'new-claude'), exeTask('Терминал', 'Локальный терминал', 'terminal')] }];
      if (hosts.length) list.unshift({ type: 'custom', name: 'Хосты', items: hosts.map((h) => exeTask(h.alias, 'SSH: ' + (h.title || h.alias), 'ssh/' + encodeURIComponent(h.alias))) });
      const r = app.setJumpList(list); if (r !== 'ok') dlog('shell', 'jump list: ' + r);
    } catch (e) { dlog('shell', 'jump list: ' + e.message); }
  }
  if (process.platform === 'darwin' && app.dock) {
    const items = [{ label: 'Новый Claude…', click: () => dispatch({ type: 'new-claude' }) }, { label: 'Терминал', click: () => dispatch({ type: 'terminal' }) }];
    if (hosts.length) items.push({ type: 'separator' }, ...hosts.map((h) => ({ label: h.alias, click: () => dispatch({ type: 'ssh', alias: h.alias }) })));
    try { app.dock.setMenu(Menu.buildFromTemplate(items)); } catch (e) { /* old macOS */ }
  }
}

/* ---------- taskbar: attention badge and progress ---------- */
function setAttention(a) {
  const prev = attention.count;
  attention = { count: Math.max(0, Number(a && a.count) || 0), text: String((a && a.text) || '').slice(0, 120) };
  const win = getWin();
  if (win && process.platform === 'win32') { try { win.setOverlayIcon(attention.count ? overlayDot() : null, attention.count ? attention.text || 'Ждут ответа' : ''); } catch (e) { /* no taskbar */ } }
  if (process.platform !== 'win32') { try { app.setBadgeCount(attention.count); } catch (e) { /* unsupported desktop */ } }
  if (win && attention.count > prev && !win.isFocused()) { try { win.flashFrame(true); } catch (e) { /* ignore */ } }
  if (process.platform === 'darwin' && app.dock && attention.count > prev) { try { app.dock.bounce('informational'); } catch (e) { /* ignore */ } }
  refreshTray();
}
function setProgress(p) {
  const win = getWin(); if (!win) return;
  const v = p && typeof p.value === 'number' ? p.value : -1;
  try { win.setProgressBar(v < 0 ? -1 : Math.min(1, v), { mode: (p && p.mode) || 'normal' }); } catch (e) { /* ignore */ }
}

/* ---------- notifications with buttons ---------- */
const xmlEsc = (s) => String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
function notify(n) {
  if (!Notification.isSupported()) throw new Error('уведомления не поддерживаются системой');
  const title = String((n && n.title) || 'Ops Deck'); const body = String((n && n.body) || '');
  const req = n && n.request && /^[\w.-]{1,100}$/.test(n.request) ? n.request : '';
  const action = n && n.action ? n.action : req ? { type: 'request', id: req, act: 'open' } : null;
  let note;
  if (req && process.platform === 'win32') {
    // Windows: buttons only through toast XML; each button opens an opsdeck:// link, which comes back as a second instance.
    const link = (act) => xmlEsc(DL.linkFor({ type: 'request', id: req, act }));
    const xml = '<toast activationType="protocol" launch="' + link('open') + '" scenario="reminder"><visual><binding template="ToastGeneric"><text>' + xmlEsc(title) + '</text><text>' + xmlEsc(body) + '</text></binding></visual>'
      + '<actions><action content="Открыть" activationType="protocol" arguments="' + link('open') + '"/><action content="Отклонить" activationType="protocol" arguments="' + link('deny') + '"/></actions><audio src="ms-winsoundevent:Notification.Reminder"/></toast>';
    note = new Notification({ toastXml: xml });
  } else if (req && process.platform === 'darwin') {
    note = new Notification({ title, body, actions: [{ type: 'button', text: 'Отклонить' }], closeButtonText: 'Позже' });
    note.on('action', () => dispatch({ type: 'request', id: req, act: 'deny' }));
  } else {
    note = new Notification({ title, body, urgency: req ? 'critical' : 'normal' });
  }
  note.on('click', () => dispatch(action || { type: 'show' }));
  note.show();
}

/* ---------- keep awake while long work runs ---------- */
function setBusy(why) {
  busyWhy = String(why || '').slice(0, 200);
  const want = !!busyWhy && prefs.keepAwake;
  if (want && blocker < 0) { blocker = powerSaveBlocker.start('prevent-app-suspension'); dlog('shell', 'сон отложен: ' + busyWhy); }
  if (!want && blocker >= 0) { try { powerSaveBlocker.stop(blocker); } catch (e) { /* stopped */ } blocker = -1; dlog('shell', 'сон снова разрешён'); }
}

/* ---------- autostart ---------- */
function linuxAutostartFile() { return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'autostart', 'ops-deck.desktop'); }
function applyAutostart() {
  if (isTest() || !app.isPackaged) return;
  try {
    if (process.platform === 'linux') {
      const f = linuxAutostartFile();
      if (prefs.autostart) {
        const exe = process.env.APPIMAGE || process.execPath;
        fs.mkdirSync(path.dirname(f), { recursive: true });
        fs.writeFileSync(f, ['[Desktop Entry]', 'Type=Application', 'Name=Ops Deck', 'Exec="' + exe.replace(/"/g, '\\"') + '" --hidden', 'Icon=ops-deck', 'X-GNOME-Autostart-enabled=true', ''].join('\n'));
      } else if (fs.existsSync(f)) fs.rmSync(f, { force: true });
    } else {
      app.setLoginItemSettings({ openAtLogin: !!prefs.autostart, args: ['--hidden'] });
    }
  } catch (e) { dlog('shell', 'автозапуск: ' + e.message); }
}
function autostartState() {
  if (process.platform === 'linux') return fs.existsSync(linuxAutostartFile());
  try { return app.getLoginItemSettings({ args: ['--hidden'] }).openAtLogin; } catch (e) { return false; }
}

/* ---------- prefs from the page ---------- */
function setPrefs(p, fromTray) {
  const before = { ...prefs };
  for (const k of Object.keys(DEFAULTS)) if (p && p[k] !== undefined) prefs[k] = typeof DEFAULTS[k] === 'boolean' ? !!p[k] : String(p[k]);
  savePrefs();
  if (before.tray !== prefs.tray || before.closeToTray !== prefs.closeToTray) refreshTray();
  if (before.hotkey !== prefs.hotkey) refreshHotkey();
  if (before.autostart !== prefs.autostart) applyAutostart();
  if (before.keepAwake !== prefs.keepAwake) setBusy(busyWhy);
  if (fromTray) { const win = getWin(); if (win) win.webContents.send('shell:prefs', prefs); }
  refreshTray();
  return status();
}
function status() {
  return {
    prefs, hotkey: hotkeyState, tray: !!tray, platform: process.platform,
    protocol: !isTest() && app.isDefaultProtocolClient(SCHEME, ...protoArgs()),
    secrets: secretsInfo(), autostart: autostartState(), crashes: crashDir(),
    accent: accentColor(), keepAwakeNow: blocker >= 0,
  };
}

/* ---------- safeStorage ---------- */
function secretsInfo() {
  let ok = false; let backend = '';
  try { ok = safeStorage.isEncryptionAvailable(); } catch (e) { ok = false; }
  if (process.platform === 'linux') { try { backend = safeStorage.getSelectedStorageBackend(); } catch (e) { backend = ''; } if (backend === 'basic_text' || backend === 'unknown') ok = false; }
  else backend = process.platform === 'win32' ? 'dpapi' : 'keychain';
  return { ok, backend };
}

/* ---------- system accent colour ---------- */
function accentColor() {
  try { if (process.platform === 'win32' || process.platform === 'darwin') { const c = systemPreferences.getAccentColor(); if (/^[0-9a-f]{6,8}$/i.test(c)) return '#' + c.slice(0, 6); } } catch (e) { /* unsupported */ }
  return '';
}

/* ---------- crash dumps ---------- */
function crashDir() { return path.join(os.homedir(), '.ops-deck', 'crashes'); }

/* ---------- protocol registration ---------- */
function protoArgs() { return app.isPackaged ? [] : [process.execPath, [path.resolve(process.argv[1] || '.')]]; }
function registerProtocol() {
  if (isTest()) return;
  try { const ok = app.setAsDefaultProtocolClient(SCHEME, ...protoArgs()); dlog('shell', 'протокол opsdeck:// ' + (ok ? 'зарегистрирован' : 'не зарегистрирован')); } catch (e) { dlog('shell', 'протокол: ' + e.message); }
}

/* ---------- early: before app.ready ---------- */
function early() {
  // Crash dumps stay on this computer (nothing is uploaded): ~/.ops-deck/crashes, for attaching to a bug report.
  try { fs.mkdirSync(crashDir(), { recursive: true }); app.setPath('crashDumps', crashDir()); crashReporter.start({ uploadToServer: false, compress: true }); } catch (e) { /* optional */ }
  // macOS delivers links as an event, possibly before the window exists.
  app.on('open-url', (e, url) => { e.preventDefault(); dispatch(DL.parseLink(url)); });
}
const startHidden = () => process.argv.includes('--hidden') && prefs.tray;

function init(o) {
  getWin = o.getWin; dlog = o.dlog || dlog; wrap = o.wrap;
  loadPrefs();
  registerProtocol();
  refreshTray(); refreshHotkey(); refreshJumpList();
  app.on('will-quit', () => { try { globalShortcut.unregisterAll(); } catch (e) { /* ignore */ } });
  powerMonitor.on('resume', () => { const w = getWin(); if (w) w.webContents.send('shell:power', 'resume'); });
  powerMonitor.on('suspend', () => { const w = getWin(); if (w) w.webContents.send('shell:power', 'suspend'); });
  powerMonitor.on('unlock-screen', () => { const w = getWin(); if (w) w.webContents.send('shell:power', 'unlock'); });

  ipcMain.handle('shell:ready', () => wrap(async () => { pageReady = true; const w = getWin(); while (queue.length && w) w.webContents.send('shell:action', queue.shift()); return status(); }));
  ipcMain.handle('shell:status', () => wrap(async () => status()));
  ipcMain.handle('shell:setPrefs', (_e, p) => wrap(async () => setPrefs(p)));
  ipcMain.handle('shell:attention', (_e, a) => wrap(async () => setAttention(a)));
  ipcMain.handle('shell:progress', (_e, p) => wrap(async () => setProgress(p)));
  ipcMain.handle('shell:recent', (_e, r) => wrap(async () => { recent = { hosts: Array.isArray(r && r.hosts) ? r.hosts.slice(0, 10).map((h) => ({ alias: String(h.alias || ''), title: String(h.title || '') })).filter((h) => DL.parseLink(DL.linkFor({ type: 'ssh', alias: h.alias }))) : [], projects: [] }; refreshJumpList(); refreshTray(); }));
  ipcMain.handle('shell:notify', (_e, n) => wrap(async () => notify(n)));
  ipcMain.handle('shell:busy', (_e, why) => wrap(async () => setBusy(why)));
  ipcMain.handle('shell:openCrashes', () => wrap(async () => { fs.mkdirSync(crashDir(), { recursive: true }); await shell.openPath(crashDir()); }));
  ipcMain.handle('shell:reveal', (_e, p) => wrap(async () => { shell.showItemInFolder(String(p)); return true; }));
  // Opens a file in the program Windows or the system associates with it; programs and scripts are never started from here.
  ipcMain.handle('shell:open', (_e, p) => wrap(async () => { const f = String(p); if (/\.(exe|bat|cmd|com|msi|ps1|vbs|js|jse|wsf|lnk|scr|sh|appimage|app|jar|reg|hta)$/i.test(f)) throw new Error('программы и скрипты отсюда не запускаются'); const e = await shell.openPath(f); if (e) throw new Error(e); return true; }));
  ipcMain.handle('shell:trash', (_e, p) => wrap(async () => shell.trashItem(String(p))));
  ipcMain.handle('shell:encrypt', (_e, s) => wrap(async () => { if (!secretsInfo().ok) throw new Error('шифрование ОС недоступно'); return safeStorage.encryptString(String(s)).toString('base64'); }));
  ipcMain.handle('shell:decrypt', (_e, b) => wrap(async () => { if (!secretsInfo().ok) throw new Error('шифрование ОС недоступно'); return safeStorage.decryptString(Buffer.from(String(b), 'base64')); }));
  ipcMain.handle('shell:copyLink', (_e, a) => wrap(async () => { const l = DL.linkFor(a); if (!l || !DL.parseLink(l)) throw new Error('нет ссылки для этого'); require('electron').clipboard.writeText(l); return l; }));

  // the start itself may be a link or a jump-list action
  fromArgv(process.argv);
}

// The window's own events: close to tray, crashes of the page.
const CRASH_WHY = { crashed: 'страница упала', oom: 'не хватило памяти', killed: 'процесс страницы был завершён', 'launch-failed': 'страница не запустилась', 'integrity-failure': 'повреждены файлы приложения', 'abnormal-exit': 'страница завершилась с ошибкой' };
function attachWindow(win, { onCloseToTray, onReload }) {
  win.webContents.on('render-process-gone', (_e, d) => {
    if (!d || d.reason === 'clean-exit') return;
    pageReady = false;
    dlog('crash', 'страница упала: ' + d.reason);
    dialog.showMessageBox(win, { type: 'error', title: 'Ops Deck', message: 'Окно Ops Deck перестало работать: ' + (CRASH_WHY[d.reason] || d.reason) + '.', detail: 'При перезагрузке открытые вкладки закроются (терминалы, SSH, Claude). Сессии Claude можно продолжить в «Сессиях». Отчёт о падении сохранён в ' + crashDir() + '.', buttons: ['Перезагрузить', 'Закрыть'], defaultId: 0 })
      .then((r) => { if (onReload) onReload(); if (r.response === 0) win.reload(); else win.destroy(); }).catch(() => {});
  });
  win.on('focus', () => { try { win.flashFrame(false); } catch (e) { /* ignore */ } });
  return { closeToTray: () => !!(prefs.tray && prefs.closeToTray && tray), hideToTray: () => { win.hide(); if (onCloseToTray) onCloseToTray(); } };
}

module.exports = { early, init, attachWindow, fromArgv, dispatch, showWindow, startHidden, prefs: () => prefs };
