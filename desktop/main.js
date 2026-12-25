'use strict';
// Ops Deck desktop shell: a window that loads the Ops Deck page and gives it the `desktop` API
// (files, terminals, commands, menus) that Claude's installed-app runtime provides to the artifact version.
const { app, BrowserWindow, ipcMain, Menu, Notification, nativeImage, dialog, screen, clipboard, shell, session } = require('electron');
const path = require('path');
const KH = require('./kdbx-helper');
const { createVoiceManager } = require('./voice-manager');
// Screenshots and checks next to a running Ops Deck: own Electron profile (so the single-instance lock does not hand over
// to the real window) and own home folder (~/.ops-deck with a test state.json), never the user's data.
if (process.env.OPSDECK_TEST_HOME) {
  const th = process.env.OPSDECK_TEST_HOME;
  app.setPath('userData', path.join(th, 'electron'));
  process.env.USERPROFILE = th; process.env.HOME = th;
}
const { fsApi, osApi, childProcess, expand } = require('./api');
// wsl.exe writes UTF-16 to pipes by default, which arrives as garbage in a UTF-8 reader (Components, wizard, ansible via WSL).
if (process.platform === 'win32' && !process.env.WSL_UTF8) process.env.WSL_UTF8 = '1';

let pty = null; let ptyError = '';
// node-pty's message joins paths with a doubled slash ("linux-x64//pty.node"); collapse it before it reaches the user.
try { pty = require('node-pty'); } catch (e) { ptyError = String((e && e.message) || e).replace(/\/{2,}/g, '/'); }

let win = null;
// Tray, hotkey, badge, jump list, opsdeck:// links, notifications with buttons, keep-awake, autostart, safeStorage, crash dumps.
const SH = require('./shell');
SH.early();
const ptys = new Map(); let ptySeq = 0;

/* ---------- debug build: everything the app does goes to ~/.ops-deck/debug/*.log (secrets masked) ---------- */
const DL = require('./debuglog');
const DEBUG = process.env.OPSDECK_DEBUG === '1' || process.argv.includes('--debug') || require('fs').existsSync(path.join(__dirname, 'debug.flag'));
let dbg = null;
if (DEBUG) { try { dbg = DL.createLogger(); } catch (e) { console.error('debug log:', e.message); } }
const dlog = (kind, msg, extra) => { if (dbg) dbg.write(kind, msg, extra); };
if (dbg) {
  dlog('start', 'Ops Deck ' + app.getVersion() + ' (debug) · ' + process.platform + ' ' + require('os').release() + ' · electron ' + process.versions.electron + ' · node-pty ' + (pty ? 'ok' : 'нет: ' + ptyError));
  dlog('start', 'home ' + require('os').homedir() + ' · PATH ' + DL.clip(process.env.PATH || process.env.Path || '', 2000));
  process.on('uncaughtException', (e) => dlog('crash', String((e && e.stack) || e)));
  process.on('unhandledRejection', (e) => dlog('crash', 'unhandled rejection: ' + String((e && e.stack) || e)));
}
const ms = (t) => (Date.now() - t) + ' мс';

const wrap = async (fn) => { try { return { value: await fn() }; } catch (e) { return { error: { message: String((e && e.message) || e), code: e && e.code } }; } };
ipcMain.handle('fsCall', async (_e, op, args) => {
  const t = Date.now(); const r = await wrap(() => { if (!fsApi[op]) throw new Error('unknown fs op ' + op); return fsApi[op](...args); });
  if (dbg) {
    const p = String((args || [])[0]); const v = r.value;
    const what = op === 'writeFile' || op === 'appendFile' ? ' (' + String((args || [])[1] == null ? '' : (args[1].length !== undefined ? args[1].length : '?')) + ' символов' + (DL.secretPath(p) ? ', секретный файл' : '') + ')'
      : op === 'readFile' ? (r.error ? '' : ' (' + (v && v.length !== undefined ? v.length : '?') + ')') : op === 'readdir' ? (r.error ? '' : ' (' + (v || []).length + ' записей)') : op === 'exists' ? ' → ' + v : op === 'rm' || op === 'mkdir' ? ' ' + JSON.stringify((args || [])[1] || {}) : '';
    dlog('fs', op + ' ' + p + what + (r.error ? '  ОШИБКА: ' + r.error.message : '') + '  ' + ms(t));
  }
  return r;
});
ipcMain.handle('osCall', (_e, op) => wrap(() => { if (!osApi[op]) throw new Error('unknown os op ' + op); return osApi[op](); }));
let cpSeq = 0;
ipcMain.handle('cpCall', async (_e, op, args) => {
  const id = ++cpSeq; const t = Date.now();
  if (dbg) { const cmd = op === 'exec' ? String(args[0]) : String(args[0]) + ' ' + DL.maskArgs(args[1] || []).map((x) => (/[\s"]/.test(x) ? JSON.stringify(x) : x)).join(' '); const o = (op === 'exec' ? args[1] : args[2]) || {}; dlog('run #' + id, cmd + (o.cwd ? '   [в ' + o.cwd + ']' : '')); }
  const r = await wrap(() => { if (!childProcess[op]) throw new Error('unknown childProcess op ' + op); return childProcess[op](...args); });
  if (dbg) {
    const v = r.value || {}; const secret = DL.secretCommand(args[0], op === 'exec' ? [] : args[1]);
    const body = secret ? '[вывод скрыт: команда работает с паролем или токеном]' : [v.stdout ? 'stdout:\n' + DL.clip(v.stdout) : '', v.stderr ? 'stderr:\n' + DL.clip(v.stderr) : ''].filter(Boolean).join('\n');
    dlog('done #' + id, 'код ' + (r.error ? 'ОШИБКА ' + r.error.message : v.code) + (v.error ? ' (' + v.error.message + ')' : '') + '  ' + ms(t), body);
  }
  return r;
});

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
    let buf = ''; let flushT = null; const flush = () => { flushT = null; if (buf) { dlog('term ' + id, 'вывод', DL.clip(buf, 8000)); buf = ''; } };
    if (dbg) dlog('term ' + id, 'запуск ' + file + ' ' + DL.maskArgs(args || []).join(' ') + (o.cwd ? '   [в ' + o.cwd + ']' : ''));
    p.onData((d) => { send('pty:data', d); if (dbg) { buf += d; if (!flushT) flushT = setTimeout(flush, 400); } });
    p.onExit((x) => { ptys.delete(id); if (dbg) { flush(); dlog('term ' + id, 'завершён, код ' + (x && x.exitCode)); } send('pty:exit', { exitCode: x && x.exitCode !== undefined ? x.exitCode : 0 }); });
    e.returnValue = { id };
  } catch (e2) { dlog('term', 'не запустился: ' + file + ' ' + DL.maskArgs(args || []).join(' ') + ': ' + ((e2 && e2.message) || e2)); e.returnValue = { error: String((e2 && e2.message) || e2), code: e2 && e2.code }; }
});
// What is typed is never logged (passwords): only its length and whether Enter was pressed.
ipcMain.handle('pty:write', (_e, id, data) => wrap(() => { if (dbg) { const s = String(data); dlog('term ' + id, 'ввод: ' + s.length + ' симв.' + (/[\r\n]/.test(s) ? ' + Enter' : '')); } const p = ptys.get(Number(id)); if (!p) throw new Error('pty ' + id + ' закрыт'); p.write(data); }));
ipcMain.handle('pty:resize', (_e, id, cols, rows) => wrap(() => { const p = ptys.get(Number(id)); if (p) p.resize(cols, rows); }));
ipcMain.handle('pty:kill', (_e, id) => wrap(() => { dlog('term ' + id, 'закрыт приложением'); const p = ptys.get(Number(id)); if (p) p.kill(); ptys.delete(Number(id)); }));

/* ---------- debug: the page reports its own actions; the user opens the log folder from the menu ---------- */
ipcMain.on('debug:state', (e) => { e.returnValue = dbg ? { on: true, file: dbg.file, dir: dbg.dir } : { on: false }; });
ipcMain.on('debug:log', (_e, kind, msg, extra) => dlog(String(kind || 'ui').slice(0, 10), String(msg || '').slice(0, 4000), extra ? DL.clip(String(extra), 8000) : undefined));
// Native folder picker: <input webkitdirectory> shows the system dialog titled «Upload» (GTK) and reads every file of the folder.
ipcMain.handle('dialog:pickDir', (e, o) => wrap(async () => {
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender) || win, { title: String((o && o.title) || 'Выберите папку'), buttonLabel: 'Выбрать', defaultPath: (o && o.defaultPath) || undefined, properties: ['openDirectory', 'createDirectory', 'showHiddenFiles'] });
  return r.canceled || !r.filePaths.length ? null : r.filePaths[0];
}));
ipcMain.handle('dialog:pickFile', (e, o) => wrap(async () => {
  const multi = !!(o && o.multi);
  const props = ['openFile', 'showHiddenFiles', ...(multi ? ['multiSelections'] : [])];
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender) || win, { title: String((o && o.title) || 'Выберите файл'), buttonLabel: 'Выбрать', defaultPath: (o && o.defaultPath) || undefined, properties: props });
  if (r.canceled || !r.filePaths.length) return null;
  return multi ? r.filePaths : r.filePaths[0];
}));
ipcMain.handle('debug:open', () => wrap(async () => { if (dbg) await require('electron').shell.openPath(dbg.dir); }));

/* ---------- closing: the page confirms or cancels ---------- */
let closeOk = false, closeTimer = null, quitting = false;
app.on('before-quit', () => { quitting = true; });
ipcMain.on('app:close-ack', () => clearTimeout(closeTimer));
ipcMain.on('app:close-cancel', () => { clearTimeout(closeTimer); quitting = false; });
ipcMain.handle('app:close-confirmed', () => wrap(async () => {
  closeOk = true; clearTimeout(closeTimer);
  setImmediate(() => { if (quitting || process.platform !== 'darwin') app.quit(); else if (win) win.close(); });
}));

/* ---------- in-app update (electron-updater) ----------
   Windows installer and AppImage download only the changed blocks (blockmap) and install over the current version, settings stay.
   Linux: AppImage the same way; .deb and .rpm download the whole package and install it with pkexec (the system asks for the password).
   Portable, unsigned macOS and the debug build cannot replace themselves. */
const { installPlan, installLinuxPackage } = require('./linux-update');
let updater = null;
let linuxUpdateFile = '';
let linuxInstallBusy = false;
function linuxPackageKind() {
  if (process.platform !== 'linux' || process.env.APPIMAGE) return '';
  try { return require('fs').readFileSync(path.join(process.resourcesPath, 'package-type'), 'utf8').trim(); } catch { return ''; }
}
function updateSupport() {
  if (!app.isPackaged) return { ok: false, why: 'Запуск из исходников: обновлять нечего.' };
  if (process.env.PORTABLE_EXECUTABLE_DIR) return { ok: false, why: 'Переносная версия (Portable) не обновляет себя: скачайте новый файл со страницы релиза.' };
  if (process.platform === 'darwin') return { ok: false, why: 'На macOS приложение без подписи Apple не может обновить себя: скачайте новый .dmg со страницы релиза.' };
  if (require('fs').existsSync(path.join(__dirname, 'debug.flag'))) return { ok: false, why: 'Отладочная сборка обновляется установщиком Ops Deck Debug.' };
  if (process.platform === 'linux' && !process.env.APPIMAGE) {
    const kind = linuxPackageKind();
    if (kind === 'deb' || kind === 'rpm') {
      try { installPlan(kind, '/update.' + kind); } catch (e) { return { ok: false, why: e.message }; }
    } else return { ok: false, why: 'Эта установка не из пакета и не из AppImage: скачайте .deb, .rpm или AppImage со страницы релиза.' };
  }
  if (!process.env.OPSDECK_UPDATE_URL && !require('fs').existsSync(path.join(process.resourcesPath, 'app-update.yml'))) return { ok: false, why: 'В этой сборке нет данных для обновления: поставьте новую версию со страницы релиза один раз, дальше кнопка будет работать.' };
  return { ok: true, packageKind: linuxPackageKind() };
}
function getUpdater() {
  if (updater) return updater;
  const { autoUpdater } = require('electron-updater');
  // Testing and mirrors: OPSDECK_UPDATE_URL points to a folder with latest*.yml and the installers (generic provider).
  if (process.env.OPSDECK_UPDATE_URL) autoUpdater.setFeedURL({ provider: 'generic', url: process.env.OPSDECK_UPDATE_URL });
  autoUpdater.autoDownload = false; autoUpdater.autoInstallOnAppQuit = false; autoUpdater.allowPrerelease = false;
  autoUpdater.logger = { info: (m) => dlog('update', String(m)), warn: (m) => dlog('update', String(m)), error: (m) => dlog('update', String(m)), debug: () => {} };
  const send = (ev) => { try { if (win) win.webContents.send('update:event', ev); } catch (e) { /* window gone */ } };
  autoUpdater.on('download-progress', (p) => send({ type: 'progress', percent: Math.round(p.percent || 0), transferred: p.transferred, total: p.total }));
  autoUpdater.on('update-downloaded', (i) => send({ type: 'downloaded', version: i && i.version }));
  autoUpdater.on('error', (e) => { closeOk = false; }); // a refused password leaves the app running: closing asks again
  autoUpdater.on('error', (e) => send({ type: 'error', message: String((e && e.message) || e).split(/\r?\n/)[0] }));
  updater = autoUpdater; return updater;
}
ipcMain.handle('update:support', () => wrap(async () => updateSupport()));
ipcMain.handle('update:check', () => wrap(async () => {
  const s = updateSupport(); if (!s.ok) throw new Error(s.why);
  const r = await getUpdater().checkForUpdates();
  const v = r && r.updateInfo && r.updateInfo.version;
  return { version: v || '', available: !!(r && (r.isUpdateAvailable !== undefined ? r.isUpdateAvailable : v && v !== app.getVersion())) };
}));
ipcMain.handle('update:download', () => wrap(async () => {
  linuxUpdateFile = '';
  const downloaded = await getUpdater().downloadUpdate();
  const kind = linuxPackageKind();
  if (kind === 'deb' || kind === 'rpm') {
    linuxUpdateFile = downloaded.find(file => path.isAbsolute(file) && path.extname(file) === '.' + kind) || '';
  }
  return true;
}));
ipcMain.handle('update:install', () => wrap(async () => {
  const kind = linuxPackageKind();
  if (kind === 'deb' || kind === 'rpm') {
    if (linuxInstallBusy) throw new Error('Пакет уже устанавливается.');
    linuxInstallBusy = true;
    try {
      await installLinuxPackage(kind, linuxUpdateFile);
      require('fs').accessSync(process.execPath, require('fs').constants.X_OK);
      closeOk = true; clearTimeout(closeTimer);
      app.relaunch();
      setImmediate(() => app.quit());
    } finally { linuxInstallBusy = false; }
    return;
  }
  closeOk = true; clearTimeout(closeTimer);
  setImmediate(() => getUpdater().quitAndInstall(true, true)); // silent install over the current version, then start it again
}));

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
ipcMain.handle('clipboard:readText', (_e, type) => wrap(async () => {
  const mode = type === 'selection' && process.platform === 'linux' ? 'selection' : 'clipboard';
  return clipboard.readText(mode);
}));
ipcMain.handle('clipboard:writeText', (_e, text) => wrap(async () => {
  clipboard.writeText(String(text == null ? '' : text));
  return true;
}));
let secretClipTimer = null;
ipcMain.handle('clipboard:writeSecret', (_e, text, clearSec) => wrap(async () => {
  const val = String(text == null ? '' : text);
  clipboard.writeText(val);
  if (secretClipTimer) { clearTimeout(secretClipTimer); secretClipTimer = null; }
  const sec = Math.max(0, Math.min(300, Number(clearSec ?? 30) || 0));
  if (sec > 0 && val) {
    secretClipTimer = setTimeout(() => {
      try { if (clipboard.readText() === val) clipboard.writeText(''); } catch (er) { /* ignore */ }
      secretClipTimer = null;
    }, sec * 1000);
    if (secretClipTimer.unref) secretClipTimer.unref();
  }
  return true;
}));
/* ---------- Secrets subsystem (KeePass kdbxweb in-memory + Vault OIDC localhost callback) ---------- */
ipcMain.handle('secrets:kdbxUnlock', (_e, o) => wrap(() => KH.unlock(o)));
ipcMain.handle('secrets:kdbxCreateDb', (_e, o) => wrap(() => KH.createDb(o)));
ipcMain.handle('secrets:kdbxLock', (_e, id) => wrap(async () => KH.lock(id)));
ipcMain.handle('secrets:kdbxLockAll', () => wrap(async () => KH.lockAll()));
ipcMain.handle('secrets:kdbxStatus', () => wrap(async () => KH.status()));
ipcMain.handle('secrets:kdbxSearch', (_e, o) => wrap(async () => KH.search(o)));
ipcMain.handle('secrets:kdbxGet', (_e, o) => wrap(async () => KH.getEntry(o)));
ipcMain.handle('secrets:kdbxCreateEntry', (_e, o) => wrap(() => KH.createEntry(o)));
ipcMain.handle('secrets:oidcWait', (_e, o) => wrap(() => KH.oidcWait({
  ...(o || {}),
  onReady: () => {
    if (o && o.authUrl && /^https?:\/\//i.test(String(o.authUrl))) {
      shell.openExternal(String(o.authUrl)).catch(() => {});
    }
  },
})));
ipcMain.handle('secrets:dvlsWebLogout', (_e, o) => wrap(async () => {
  const safeId = String((o && o.storageId) || 'default').replace(/[^a-z0-9._-]+/gi, '-').slice(0, 60);
  const ses = session.fromPartition('persist:dvls-' + safeId);
  await ses.clearStorageData({ storages: ['cookies', 'localstorage', 'sessionstorage'] }).catch(() => {});
  return true;
}));
ipcMain.handle('secrets:dvlsWebLogin', (_e, o) => wrap(() => new Promise((resolve, reject) => {
  const rawUrl = String((o && o.url) || '').trim();
  if (!/^https?:\/\//i.test(rawUrl)) return reject(new Error('некорректный URL Devolutions Server'));
  let parsedUrl;
  try { parsedUrl = new URL(rawUrl); } catch (er) { return reject(new Error('некорректный URL Devolutions Server')); }
  const origin = parsedUrl.origin;
  const safeId = String((o && o.storageId) || 'default').replace(/[^a-z0-9._-]+/gi, '-').slice(0, 60);
  const ses = session.fromPartition('persist:dvls-' + safeId);

  let settled = false;
  let capturedToken = '';
  let capturedCsrf = '';
  let capturedSessionKey = '';
  let capturedUser = '';
  let capturedRepos = [];
  let seenAuthedApi = false;
  let pollTimer = null;
  let settleTimer = null;
  let timeoutTimer = null;

  const loginWin = new BrowserWindow({
    width: 1020,
    height: 760,
    parent: win || undefined,
    title: String((o && o.title) || 'Вход в Devolutions Server (SSO)'),
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      partition: 'persist:dvls-' + safeId,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  const cleanup = () => {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    if (settleTimer) { clearTimeout(settleTimer); settleTimer = null; }
    if (timeoutTimer) { clearTimeout(timeoutTimer); timeoutTimer = null; }
    try { ses.webRequest.onBeforeSendHeaders(null); } catch (er) { /* ignore */ }
    try { ses.webRequest.onHeadersReceived(null); } catch (er) { /* ignore */ }
  };
  const doneOk = async () => {
    if (settled) return;
    settled = true;
    cleanup();
    let cookieHeader = '';
    try {
      const cookies = await ses.cookies.get({ url: rawUrl });
      cookieHeader = (cookies || []).filter((c) => c && c.name).map((c) => c.name + '=' + c.value).join('; ');
    } catch (er) { /* ignore */ }
    try { if (!loginWin.isDestroyed()) loginWin.close(); } catch (er) { /* ignore */ }
    resolve({
      tokenId: capturedToken,
      csrfToken: capturedCsrf,
      cookieHeader,
      sessionKey: capturedSessionKey,
      userName: capturedUser,
      repositories: capturedRepos,
    });
  };
  const doneErr = (msg) => {
    if (settled) return;
    settled = true;
    cleanup();
    try { if (!loginWin.isDestroyed()) loginWin.close(); } catch (er) { /* ignore */ }
    reject(new Error(msg));
  };
  const hasLoginSignal = () => Boolean(
    capturedToken
    || (capturedCsrf && (capturedSessionKey || seenAuthedApi))
    || (capturedSessionKey && seenAuthedApi)
  );
  const scheduleFinish = () => {
    if (settled || settleTimer || !hasLoginSignal()) return;
    settleTimer = setTimeout(() => {
      inspectStorage().finally(() => { if (hasLoginSignal()) doneOk(); });
    }, 800);
  };

  const inspectStorage = async () => {
    if (settled || loginWin.isDestroyed()) return;
    try {
      const cur = loginWin.webContents.getURL() || '';
      if (!cur.startsWith(origin)) return;
      const data = await loginWin.webContents.executeJavaScript(`(() => {
        const out = { tokenId: '', csrfToken: '', sessionKey: '', userName: '', repositories: [] };
        const scan = (st) => {
          if (!st) return;
          for (let i = 0; i < st.length; i++) {
            const k = st.key(i);
            const v = st.getItem(k);
            if (!v) continue;
            if (/tokenid|access_token/i.test(k) && v.length > 12 && !v.startsWith('{') && !out.tokenId) out.tokenId = v.replace(/^"|"$/g, '');
            if (/csrf|antiforgery/i.test(k) && v.length > 8 && !v.startsWith('{') && !out.csrfToken) out.csrfToken = v.replace(/^"|"$/g, '');
            if (v.startsWith('{') && v.length < 500000) {
              try {
                const j = JSON.parse(v);
                if (j && typeof j === 'object') {
                  if (j.tokenId && typeof j.tokenId === 'string' && !out.tokenId) out.tokenId = j.tokenId;
                  if (j._tokenId && typeof j._tokenId === 'string' && !out.tokenId) out.tokenId = j._tokenId;
                  if (j.access_token && typeof j.access_token === 'string' && !out.tokenId) out.tokenId = j.access_token;
                  const sk = j._sessionKey || j.sessionKey;
                  if (sk && typeof sk === 'string' && !out.sessionKey) out.sessionKey = sk;
                  const ue = j._userEntity || j.userEntity;
                  if (ue && (ue.name || ue.userName) && !out.userName) out.userName = String(ue.name || ue.userName);
                  const reps = j._repositories || j.repositories;
                  if (Array.isArray(reps) && reps.length && !out.repositories.length) {
                    out.repositories = reps.map((r) => ({ id: String(r.id || r.idString || r.repositoryId || r.ID || ''), name: String(r.name || r.Name || '') })).filter((r) => r.id);
                  }
                }
              } catch (e) {}
            }
          }
        };
        try { scan(window.localStorage); } catch (e) {}
        try { scan(window.sessionStorage); } catch (e) {}
        return out;
      })()`, true);
      if (data && data.tokenId && !capturedToken) capturedToken = String(data.tokenId);
      if (data && data.csrfToken && !capturedCsrf) capturedCsrf = String(data.csrfToken);
      if (data && data.sessionKey) capturedSessionKey = String(data.sessionKey);
      if (data && data.userName) capturedUser = String(data.userName);
      if (data && Array.isArray(data.repositories) && data.repositories.length) capturedRepos = data.repositories;
      if (capturedSessionKey && (capturedToken || capturedCsrf) && seenAuthedApi) { doneOk(); return; }
      if (hasLoginSignal()) scheduleFinish();
    } catch (er) { /* page navigating */ }
  };

  ses.webRequest.onHeadersReceived({ urls: [origin + '/*'] }, (details, callback) => {
    try {
      const hdrs = details.responseHeaders || {};
      for (const [hk, hv] of Object.entries(hdrs)) {
        if (hk.toLowerCase() === 'x-csrf-token') {
          const val = Array.isArray(hv) ? String(hv[0] || '') : String(hv || '');
          if (val.length >= 8 && val !== 'null' && val !== 'undefined') capturedCsrf = val;
        }
      }
      if (hasLoginSignal()) scheduleFinish();
    } catch (er) { /* ignore */ }
    callback({ responseHeaders: details.responseHeaders });
  });

  ses.webRequest.onBeforeSendHeaders({ urls: [origin + '/*'] }, (details, callback) => {
    try {
      const reqUrl = String(details.url || '');
      if (/\/api\/(?:v3\/vaults|v1\/vault|connections\/partial\/|security\/current-user-repositories)/i.test(reqUrl)) {
        seenAuthedApi = true;
      }
      const hdrs = details.requestHeaders || {};
      for (const [hk, hv] of Object.entries(hdrs)) {
        const lk = hk.toLowerCase();
        const val = Array.isArray(hv) ? String(hv[0] || '') : String(hv || '');
        if (!val || val === 'null' || val === 'undefined') continue;
        if (lk === 'x-csrf-token' && val.length >= 8) {
          capturedCsrf = val;
        } else if (lk === 'tokenid' && val.length >= 16) {
          capturedToken = val;
        } else if (lk === 'authorization' && /^Bearer\s+\S{16,}/i.test(val) && !capturedToken) {
          capturedToken = val.replace(/^Bearer\s+/i, '').trim();
        }
      }
      if (hasLoginSignal()) {
        inspectStorage();
        scheduleFinish();
      }
    } catch (er) { /* ignore */ }
    callback({ requestHeaders: details.requestHeaders });
  });

  loginWin.webContents.setWindowOpenHandler(({ url: popUrl }) => {
    if (/^https?:\/\//i.test(popUrl)) return { action: 'allow' };
    return { action: 'deny' };
  });
  loginWin.on('closed', () => {
    if (!settled) doneErr('Вход в Devolutions Server отменён');
  });

  pollTimer = setInterval(inspectStorage, 700);
  timeoutTimer = setTimeout(() => doneErr('Истекло время ожидания входа в Devolutions Server (3 мин).'), 180000);
  loginWin.loadURL(rawUrl).catch((er) => doneErr('Не удалось открыть ' + rawUrl + ': ' + ((er && er.message) || er)));
})));
const voiceMgr = createVoiceManager({
  baseDir: __dirname,
  log: (k, m) => dlog(k, m),
  onProgress: (ev) => { try { if (win && !win.isDestroyed()) win.webContents.send('voice:progress', ev); } catch { /* ignore */ } },
});
ipcMain.handle('voice:status', (_e, o) => wrap(() => voiceMgr.status(o || {})));
ipcMain.handle('voice:start', (_e, o) => wrap(() => voiceMgr.start(o || {})));
ipcMain.handle('voice:stop', () => wrap(() => voiceMgr.stop()));
ipcMain.handle('voice:components', (_e, req) => wrap(() => voiceMgr.components(req)));
app.on('will-quit', () => {
  try { voiceMgr.stopSync(); } catch (e) { /* ignore */ }
  try { KH.lockAll(); } catch (e) { /* ignore */ }
});
process.on('exit', () => { try { voiceMgr.stopSync(); } catch (e) { /* ignore */ } });
const activeMainNotes = new Map();
ipcMain.handle('notify', (_e, n) => wrap(async () => {
  if (!Notification.isSupported()) throw new Error('уведомления не поддерживаются системой');
  const key = n && n.tag ? String((n.group || 'ops-deck') + ':' + n.tag) : '';
  if (key && activeMainNotes.has(key)) { try { activeMainNotes.get(key).close(); } catch (er) { /* ignore */ } activeMainNotes.delete(key); }
  const nOpts = { title: (n && n.title) || 'Ops Deck', body: (n && n.body) || '', silent: !!(n && n.silent) };
  if (process.platform === 'linux' && n && n.persist) nOpts.timeoutType = 'never';
  const note = new Notification(nOpts);
  if (key) {
    note.on('close', () => { if (activeMainNotes.get(key) === note) activeMainNotes.delete(key); });
    activeMainNotes.set(key, note);
  }
  note.show();
}));
ipcMain.handle('notify:close', (_e, o) => wrap(async () => {
  const key = o && o.tag ? String((o.group || 'ops-deck') + ':' + o.tag) : '';
  if (key) {
    const prev = activeMainNotes.get(key);
    if (prev) { activeMainNotes.delete(key); try { prev.close(); } catch (er) { /* ignore */ } }
  } else {
    for (const [k, prev] of [...activeMainNotes.entries()]) { activeMainNotes.delete(k); try { prev.close(); } catch (er) { /* ignore */ } }
  }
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
  if (dbg) {
    win.setTitle('Ops Deck · DEBUG'); win.on('page-title-updated', (ev) => ev.preventDefault());
    const lv = ['log', 'warn', 'error', 'error'];
    win.webContents.on('console-message', (_ev, level, message, line, source) => dlog('console', lv[level] + ': ' + message + (source ? '  (' + String(source).split(/[\\/]/).pop() + ':' + line + ')' : '')));
    win.webContents.on('render-process-gone', (_ev, d) => dlog('crash', 'страница упала: ' + (d && d.reason)));
    win.webContents.on('unresponsive', () => dlog('crash', 'страница не отвечает'));
    win.webContents.on('did-fail-load', (_ev, code, desc) => dlog('crash', 'страница не загрузилась: ' + code + ' ' + desc));
    win.on('closed', () => { dlog('stop', 'окно закрыто'); });
  }
  win.once('ready-to-show', () => { if (!SH.startHidden()) win.show(); }); // --hidden (autostart): only the tray icon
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
  // Closing asks the page first: it warns about live sessions and remembers what was open (offered back on the next start).
  // A page that does not answer in 2.5 s (hung, crashed) does not keep the window open.
  closeOk = !!(process.env.OPSDECK_SMOKE || process.env.OPSDECK_SHOT);
  // after a page crash the processes of its tabs are closed: a reloaded page cannot reach them any more
  const tw = SH.attachWindow(win, { onReload: () => { for (const p of ptys.values()) { try { p.kill(); } catch (e) { /* already gone */ } } ptys.clear(); } });
  win.on('close', (e) => {
    if (closeOk) return;
    // «Закрывать в трей»: the window hides, terminals and Claude keep running; «Выйти» in the tray quits for real.
    if (!quitting && tw.closeToTray()) { e.preventDefault(); tw.hideToTray(); return; }
    e.preventDefault();
    try { win.webContents.send('app:close-request'); } catch (x) { closeOk = true; return; }
    clearTimeout(closeTimer); closeTimer = setTimeout(() => { closeOk = true; if (win) win.close(); }, 2500);
  });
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
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) require('electron').shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });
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
  // A second start brings this window up; its arguments may carry an opsdeck:// link or a jump-list action.
  // Silent actions (e.g. clicking "Отклонить" on a Windows toast) must not steal focus from the user's current app.
  app.on('second-instance', (_e, argv) => {
    const act = SH.parseArgv(argv);
    if (win && !SH.isSilentAction(act)) { if (win.isMinimized()) win.restore(); if (!win.isVisible()) win.show(); win.focus(); }
    if (act) SH.dispatch(act);
  });
  app.setAppUserModelId('io.github.torivald.opsdeck');
  app.whenReady().then(() => { setAppMenu(); createWindow(); SH.init({ getWin: () => win, dlog, wrap }); app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); else SH.showWindow(); }); });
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
