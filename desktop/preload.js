'use strict';
// Preload: exposes `claude.use('desktop')` with the same surface the Ops Deck page uses in Claude's installed app.
// Nothing else is exposed to the page; contextIsolation stays on.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const unwrap = (r) => {
  if (r && r.error) { const e = new Error(r.error.message); e.code = r.error.code; throw e; }
  return r ? r.value : undefined;
};
const call = (ch, ...args) => ipcRenderer.invoke(ch, ...args).then(unwrap);

/* ---------- terminals (pty): spawn is synchronous like in Claude's runtime, then events stream in ---------- */
const ptys = new Map();
ipcRenderer.on('pty:data', (_e, id, chunk) => { const h = ptys.get(id); if (h) h._cbs.data.forEach((cb) => cb(chunk)); });
ipcRenderer.on('pty:exit', (_e, id, info) => { const h = ptys.get(id); if (h) { ptys.delete(id); h._cbs.exit.forEach((cb) => cb(info)); } });
ipcRenderer.on('pty:error', (_e, id, err) => { const h = ptys.get(id); if (h) h._cbs.error.forEach((cb) => cb(Object.assign(new Error(err.message), { code: err.code }))); });

function ptySpawn(file, args, opts) {
  const r = ipcRenderer.sendSync('pty:spawn', file, args, opts); // synchronous: the page relies on spawn throwing
  if (!r || r.error) { const e = new Error(r ? r.error : 'pty spawn failed'); if (r && r.error && r.code) e.code = r.code; throw e; }
  const h = {
    _cbs: { data: [], exit: [], error: [] },
    onData(cb) { this._cbs.data.push(cb); },
    onExit(cb) { this._cbs.exit.push(cb); },
    onError(cb) { this._cbs.error.push(cb); },
    write(d) { return call('pty:write', r.id, d); },
    resize(cols, rows) { return call('pty:resize', r.id, cols, rows); },
    kill() { return call('pty:kill', r.id); },
  };
  ptys.set(r.id, h);
  return h;
}

/* ---------- context menus: clicks come back by index ---------- */
const menuCbs = new Map();
ipcRenderer.on('menu:click', (_e, key) => { const cb = menuCbs.get(key); if (cb) { menuCbs.delete(key); try { cb(); } catch (e) { console.error(e); } } });
function menuPopup(items) {
  const flat = [];
  const walk = (arr, prefix) => arr.map((it, i) => {
    const key = prefix + String(i);
    const out = { ...it };
    if (typeof it.click === 'function') { menuCbs.set(key, it.click); out.click = key; }
    if (Array.isArray(it.submenu)) out.submenu = walk(it.submenu, key + '/');
    flat.push(key);
    return out;
  });
  return call('menu:popup', walk(items || [], ''));
}

/* ---------- the desktop object ---------- */
const fsProxy = {};
for (const op of ['readFile', 'writeFile', 'appendFile', 'readdir', 'stat', 'lstat', 'exists', 'mkdir', 'rm', 'rename'])
  fsProxy[op] = (p, ...rest) => call('fsCall', op, [p, ...rest]);

const desktop = {
  shell: true, // the standalone Electron shell: web tabs are possible here
  install: { state: async () => 'installed', open: async () => ({ ok: true }), request: async () => ({ ok: true }) },
  fs: fsProxy,
  os: {
    platform: () => call('osCall', 'platform'),
    homedir: () => call('osCall', 'homedir'),
    hostname: () => call('osCall', 'hostname'),
    tmpdir: () => call('osCall', 'tmpdir'),
  },
  childProcess: {
    execFile: (cmd, args, opts) => call('cpCall', 'execFile', [cmd, args, opts]),
    exec: (cmd, opts) => call('cpCall', 'exec', [cmd, opts]),
  },
  pty: { spawn: ptySpawn },
  // Debug build only (on: false otherwise): the page writes its own actions to the same log.
  debug: (() => { const st = ipcRenderer.sendSync('debug:state') || { on: false }; return { on: !!st.on, file: st.file || '', log: (kind, msg, extra) => { if (st.on) ipcRenderer.send('debug:log', kind, msg, extra); }, openFolder: () => call('debug:open') }; })(),
  Menu: { popup: menuPopup },
  pickDirectory: (o) => call('dialog:pickDir', o || {}),
  pickFile: (o) => call('dialog:pickFile', o || {}),
  getPathForFile: (f) => { try { return webUtils.getPathForFile(f) || ''; } catch (e) { return ''; } },
  window: {
    setOptions: (o) => call('win:setOptions', o),
    setZoom: (f) => call('win:zoom', f),
    display: () => call('win:display'),
    onDisplay: (cb) => { ipcRenderer.on('display:changed', (_e, d) => { try { cb(d); } catch (x) { console.error(x); } }); },
    onZoomKey: (cb) => { ipcRenderer.on('ui:zoom', (_e, k) => { try { cb(k); } catch (x) { console.error(x); } }); },
  },
  app: {
    dock: { setIcon: (dataUrl) => call('app:setIcon', dataUrl) },
    // The window asks before closing: cb() decides, then confirmClose() or cancelClose().
    onCloseRequest: (cb) => { ipcRenderer.on('app:close-request', () => { ipcRenderer.send('app:close-ack'); Promise.resolve().then(cb).catch((x) => { console.error(x); call('app:close-confirmed'); }); }); },
    confirmClose: () => call('app:close-confirmed'),
    cancelClose: () => ipcRenderer.send('app:close-cancel'),
  },
  update: {
    support: () => call('update:support'),
    check: () => call('update:check'),
    download: () => call('update:download'),
    install: () => call('update:install'),
    onEvent: (cb) => { ipcRenderer.on('update:event', (_e, ev) => { try { cb(ev); } catch (x) { console.error(x); } }); },
  },
  notification: { show: (n) => call('notify', n), close: (o) => call('notify:close', o) },
  clipboard: {
    readText: (type) => call('clipboard:readText', type),
    writeText: (text) => call('clipboard:writeText', text),
    writeSecret: (text, clearSec) => call('clipboard:writeSecret', text, clearSec),
  },
  secrets: {
    kdbxUnlock: (o) => call('secrets:kdbxUnlock', o),
    kdbxCreateDb: (o) => call('secrets:kdbxCreateDb', o),
    kdbxLock: (id) => call('secrets:kdbxLock', id),
    kdbxLockAll: () => call('secrets:kdbxLockAll'),
    kdbxStatus: () => call('secrets:kdbxStatus'),
    kdbxSearch: (o) => call('secrets:kdbxSearch', o),
    kdbxGet: (o) => call('secrets:kdbxGet', o),
    kdbxCreateEntry: (o) => call('secrets:kdbxCreateEntry', o),
    oidcWait: (o) => call('secrets:oidcWait', o),
    dvlsWebLogin: (o) => call('secrets:dvlsWebLogin', o),
    dvlsWebLogout: (o) => call('secrets:dvlsWebLogout', o),
  },
  voiceServer: {
    status: (o) => call('voice:status', o),
    start: (o) => call('voice:start', o),
    stop: () => call('voice:stop'),
    components: (req) => call('voice:components', req),
    onProgress: (fn) => {
      const h = (_e, ev) => fn(ev);
      ipcRenderer.on('voice:progress', h);
      return () => ipcRenderer.removeListener('voice:progress', h);
    },
  },
  // OS integration (desktop/shell.js): tray, hotkey, badge, progress, jump list, links, notifications with buttons, keep-awake, secrets.
  shell: {
    ready: () => call('shell:ready'),
    status: () => call('shell:status'),
    setPrefs: (p) => call('shell:setPrefs', p),
    setAttention: (a) => call('shell:attention', a),
    setProgress: (p) => call('shell:progress', p),
    setRecent: (r) => call('shell:recent', r),
    notify: (n) => call('shell:notify', n),
    closeNotify: (o) => call('shell:notifyClose', o),
    setBusy: (why) => call('shell:busy', why || ''),
    openCrashes: () => call('shell:openCrashes'),
    trash: (p) => call('shell:trash', p),
    reveal: (p) => call('shell:reveal', p),
    open: (p) => call('shell:open', p),
    encrypt: (s) => call('shell:encrypt', s),
    decrypt: (b) => call('shell:decrypt', b),
    copyLink: (a) => call('shell:copyLink', a),
    onAction: (cb) => { ipcRenderer.on('shell:action', (_e, a) => { try { cb(a); } catch (x) { console.error(x); } }); },
    onPrefs: (cb) => { ipcRenderer.on('shell:prefs', (_e, p) => { try { cb(p); } catch (x) { console.error(x); } }); },
    onPower: (cb) => { ipcRenderer.on('shell:power', (_e, k) => { try { cb(k); } catch (x) { console.error(x); } }); },
  },
  // The shell has direct access (it is the app itself); report everything as granted.
  permissions: {
    state: async () => ({ permissions: { 'full-access': 'granted', notifications: 'granted' } }),
    request: async () => ({ ok: true, granted: ['full-access', 'notifications'], note: 'оболочка Ops Deck имеет доступ напрямую' }),
    manage: async () => ({ note: 'права выдаются самим приложением Ops Deck, внешних разрешений нет' }),
  },
};

// Files dragged in from the OS: only the preload can turn a File into a path. The page gets a DOM event on the drop target with a JSON list of paths.
window.addEventListener('drop', (e) => {
  try { const files = e.dataTransfer && e.dataTransfer.files; if (!files || !files.length) return; const paths = []; for (const f of files) { const p = webUtils.getPathForFile(f); if (p) paths.push(p); } if (paths.length && e.target && e.target.dispatchEvent) e.target.dispatchEvent(new CustomEvent('opsdeck-files', { bubbles: true, detail: JSON.stringify(paths) })); } catch (x) { /* ignore */ }
}, true);

contextBridge.exposeInMainWorld('claude', {
  use: (name) => (name === 'desktop' ? Promise.resolve(desktop) : Promise.reject(new Error('unknown capability: ' + name))),
});
