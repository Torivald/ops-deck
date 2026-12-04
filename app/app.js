'use strict';
const { sshconfig: SSH, tree: T, sessions: S, inventory: INV, securecrt: CRT } = window.OpsCore;
const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const STATE_PATH = '~/.ops-deck/state.json';

let desktop = null;
let state = T.emptyState();
let filter = { q: '', tags: [], fav: false };
let isWin = false;
let saveTimer = null;
const tabs = [];
let activeTab = null;
let selProj = null; // selected project key in the Claude pane; null = all projects
let noteTimer = null;

function permHint(e) {
  const m = String((e && e.message) || e || '');
  if (/EPERM|not allowed|full-access/i.test(m)) { if (!window.__permShown) { window.__permShown = true; setTimeout(() => permissionsPanel(false), 300); }
  note('Нет разрешения «full-access» для этого приложения. Разрешите его в запросе Claude (появляется при первом запуске и после каждого обновления версии) и перезапустите приложение. Без него терминалы и файлы недоступны.', 20000); return true; }
  return false;
}
function note(text, ms = 6000) {
  const n = $('note'); n.textContent = text; n.classList.add('on');
  clearTimeout(noteTimer); noteTimer = setTimeout(() => n.classList.remove('on'), ms);
}

/* ---------- gate: not inside the installed app ---------- */
async function gate() {
  const g = $('gate'); g.style.display = 'flex';
  const text = $('gate-text'); const btn = $('gate-btn');
  text.textContent = 'Эта страница работает только в установленном приложении Claude: терминалам нужен доступ к вашему компьютеру.';
  let st = 'unavailable';
  try { st = await window.claude?.use && (await (await claude.use('desktop'))?.install?.state()); } catch (e) { st = 'unavailable'; }
  const d = await claude.use('desktop').catch(() => null);
  if (st === 'available' || st === 'installed') {
    btn.style.display = 'inline-block';
    btn.textContent = st === 'installed' ? 'Открыть приложение' : 'Установить как приложение';
    btn.onclick = async () => {
      const r = await d.install[st === 'installed' ? 'open' : 'request']().catch(() => 'failed');
      if (r === 'failed') text.textContent = 'Не получилось. Установите страницу из меню артефакта в приложении Claude.';
    };
  }
}

/* ---------- persistence ---------- */
async function load() {
  try {
    const raw = await desktop.fs.readFile(STATE_PATH, 'utf8');
    const s = JSON.parse(raw);
    if (s && s.v === 1) state = s;
  } catch (e) { if (!String(e.message).startsWith('ENOENT')) note('Не удалось прочитать данные: ' + e.message); }
}
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try {
      await desktop.fs.mkdir('~/.ops-deck', { recursive: true });
      await desktop.fs.writeFile(STATE_PATH, JSON.stringify(state, null, 1), 'utf8');
    } catch (e) { note('Не удалось сохранить: ' + e.message); }
  }, 300);
}

/* ---------- small dialogs (no alert/confirm/prompt in artifacts) ---------- */
function dialog({ title, text, value, ok = 'OK', danger = false }) {
  return new Promise((resolve) => {
    const wrap = el('div'); wrap.style.cssText = 'position:fixed;inset:0;background:rgba(5,6,8,.62);display:flex;justify-content:center;padding-top:140px;z-index:80';
    const box = el('div'); box.style.cssText = 'width:420px;max-width:92%;height:fit-content;background:#161a21;border:1px solid #2f3645;border-radius:12px;padding:16px;display:flex;flex-direction:column;gap:10px';
    box.appendChild(el('div', '', title)).style.fontWeight = '600';
    if (text) box.appendChild(el('div', '', text)).style.color = 'var(--muted)';
    let input = null;
    if (value !== undefined) { input = el('input'); input.value = value; input.setAttribute('aria-label', title); input.style.cssText = 'background:var(--raise);border:1px solid var(--line2);border-radius:6px;color:var(--text);padding:8px 10px'; box.appendChild(input); }
    const row = el('div'); row.style.cssText = 'display:flex;gap:8px;justify-content:flex-end';
    const no = el('button', 'btn', 'Отмена'); const yes = el('button', 'btn primary', ok);
    if (danger) { yes.style.background = '#ff8a80'; yes.style.borderColor = '#ff8a80'; }
    row.append(no, yes); box.appendChild(row); wrap.appendChild(box); document.body.appendChild(wrap);
    const done = (v) => { wrap.remove(); resolve(v); };
    no.onclick = () => done(null);
    yes.onclick = () => done(input ? input.value : true);
    wrap.addEventListener('keydown', (e) => { if (e.key === 'Escape') done(null); if (e.key === 'Enter') yes.click(); });
    (input || yes).focus(); if (input) input.select();
  });
}

/* ---------- tree rendering ---------- */
function render() {
  const rows = T.flatten(state, filter);
  const tree = $('tree'); tree.textContent = '';
  const total = Object.keys(state.hosts).length;
  const shown = rows.filter((r) => r.kind === 'host').length;
  $('count').textContent = total ? `Показано ${shown} из ${total}` : 'Хостов пока нет';
  for (const r of rows) tree.appendChild(r.kind === 'folder' ? folderRow(r) : hostRow(r));
  if (!rows.length) tree.appendChild(el('div', '', total ? 'Ничего не найдено' : 'Нажмите «Импорт ssh», чтобы взять хосты из ~/.ssh/config')).style.cssText = 'color:var(--muted);padding:12px';
  renderChips();
}

function folderRow(r) {
  const d = el('div', 'row folder'); d.style.paddingLeft = 6 + r.depth * 14 + 'px'; d.setAttribute('role', 'treeitem');
  d.append(el('span', 'chev', r.collapsed ? '▸' : '▾'), el('span', '', r.name), el('span', 'n', String(r.count)));
  d.onclick = () => { T.toggleFolder(state, r.id); save(); render(); };
  d.oncontextmenu = (e) => { e.preventDefault(); folderMenu(r); };
  if (!r.virtual) {
    d.draggable = true;
    d.ondragstart = (e) => { e.dataTransfer.setData('text/plain', 'f:' + r.id); e.dataTransfer.effectAllowed = 'move'; };
  }
  if (!r.virtual) {
    d.ondragover = (e) => { e.preventDefault(); d.classList.add('drop'); };
    d.ondragleave = () => d.classList.remove('drop');
    d.ondrop = (e) => { e.preventDefault(); d.classList.remove('drop'); handleDrop(e, r.id, null); };
  }
  return d;
}

function hostRow(r) {
  const h = state.hosts[r.alias];
  const d = el('div', 'row host'); d.style.paddingLeft = 6 + r.depth * 14 + 'px'; d.setAttribute('role', 'treeitem'); d.draggable = true;
  const dot = el('span', 'dot'); if (h.tags.includes('prod')) dot.style.background = '#ff8a80';
  const name = el('span', 'name mono', (h.fav ? '★ ' : '') + r.alias); name.title = h.hostName || r.alias;
  d.append(dot, name);
  for (const t of h.tags.slice(0, 2)) d.appendChild(el('span', 'tag' + (t === 'prod' ? ' prod' : ''), t));
  d.ondblclick = () => openSsh(r.alias);
  d.oncontextmenu = (e) => { e.preventDefault(); hostMenu(r); };
  d.ondragstart = (e) => { e.dataTransfer.setData('text/plain', `h:${r.alias}:${r.folderId || ''}`); e.dataTransfer.effectAllowed = 'copyMove'; };
  d.ondragover = (e) => { if (r.folderId) { e.preventDefault(); d.classList.add('drop'); } };
  d.ondragleave = () => d.classList.remove('drop');
  d.ondrop = (e) => {
    e.preventDefault(); d.classList.remove('drop');
    if (!r.folderId) return;
    const idx = state.folders[r.folderId].items.findIndex((i) => i.t === 'h' && i.alias === r.alias);
    handleDrop(e, r.folderId, idx);
  };
  return d;
}

function handleDrop(e, toFolder, index) {
  const data = e.dataTransfer.getData('text/plain');
  const copy = e.ctrlKey || e.altKey;
  if (data.startsWith('h:')) {
    const [, alias, from] = data.split(':');
    T.placeHost(state, alias, copy || !from ? null : from, toFolder, index);
  } else if (data.startsWith('f:')) {
    if (!T.moveFolder(state, data.slice(2), toFolder, index)) note('Папку нельзя переместить внутрь самой себя.');
  }
  save(); render();
}

$('tree').ondragover = (e) => e.preventDefault();
$('tree').ondrop = (e) => {
  if (e.target !== $('tree')) return;
  const data = e.dataTransfer.getData('text/plain');
  if (data.startsWith('f:')) { T.moveFolder(state, data.slice(2), null); save(); render(); }
  else if (data.startsWith('h:')) { const [, , from] = data.split(':'); if (from) { T.removeHostRef(state, data.split(':')[1], from); save(); render(); } }
};
$('tree').oncontextmenu = (e) => { if (e.target === $('tree')) { e.preventDefault(); emptyMenu(); } };

function renderChips() {
  const c = $('chips'); c.textContent = '';
  const mk = (label, on, fn) => { const b = el('button', 'chip' + (on ? ' on' : ''), label); b.onclick = fn; c.appendChild(b); };
  mk('Все', !filter.tags.length && !filter.fav, () => { filter.tags = []; filter.fav = false; render(); });
  for (const t of ['prod', 'dev', 'личное']) mk(t, filter.tags.includes(t), () => { filter.tags = filter.tags.includes(t) ? filter.tags.filter((x) => x !== t) : [...filter.tags, t]; render(); });
  mk('★', filter.fav, () => { filter.fav = !filter.fav; render(); });
}

/* ---------- menus ---------- */
async function newFolder(parentId) {
  const name = await dialog({ title: parentId ? 'Новый подсписок' : 'Новая папка', value: '', ok: 'Создать' });
  if (name && name.trim()) { const id = T.createFolder(state, parentId, name.trim()); if (parentId) state.folders[parentId].collapsed = false; save(); render(); return id; }
}
function folderMenu(r) {
  if (r.virtual) return emptyMenu();
  desktop.Menu.popup([
    { label: 'Новый подсписок…', click: () => newFolder(r.id) },
    { label: 'Переименовать…', click: async () => { const n = await dialog({ title: 'Переименовать', value: r.name, ok: 'Сохранить' }); if (n) { T.renameFolder(state, r.id, n); save(); render(); } } },
    { type: 'separator' },
    { label: 'Свернуть всё', click: () => { T.setAllCollapsed(state, true); save(); render(); } },
    { label: 'Развернуть всё', click: () => { T.setAllCollapsed(state, false); save(); render(); } },
    { type: 'separator' },
    { label: 'Удалить список (хосты останутся)', click: async () => { if (await dialog({ title: 'Удалить «' + r.name + '»?', text: 'Список и его подсписки будут удалены. Сами хосты останутся в разделе «Без списка».', ok: 'Удалить', danger: true })) { T.deleteFolder(state, r.id); save(); render(); } } },
  ]).catch(() => {});
}
function emptyMenu() {
  desktop.Menu.popup([
    { label: 'Новая папка…', click: () => newFolder(null) },
    { label: 'Свернуть всё', click: () => { T.setAllCollapsed(state, true); save(); render(); } },
    { label: 'Развернуть всё', click: () => { T.setAllCollapsed(state, false); save(); render(); } },
    { type: 'separator' },
    { label: 'Импорт из ~/.ssh/config', click: importSsh },
    { label: 'Обновить из ansible…', click: updateFromAnsible },
    { label: 'SSH-правила (маски, knock)…', click: sshRules },
    { label: 'Импорт из SecureCRT…', click: importSecureCrt },
  ]).catch(() => {});
}
function hostMenu(r) {
  const h = state.hosts[r.alias];
  const tagItem = (t) => ({ label: 'Тег: ' + t, type: 'checkbox', checked: h.tags.includes(t), click: () => { h.tags = h.tags.includes(t) ? h.tags.filter((x) => x !== t) : [...h.tags, t]; save(); render(); } });
  const items = [
    { label: 'Открыть SSH', click: () => openSsh(r.alias) },
    { label: h.fav ? 'Убрать из избранного' : 'В избранное', click: () => { h.fav = !h.fav; save(); render(); } },
    { type: 'separator' }, tagItem('prod'), tagItem('dev'), tagItem('личное'),
  ];
  if (r.folderId) items.push({ type: 'separator' }, { label: 'Убрать из этого списка', click: () => { T.removeHostRef(state, r.alias, r.folderId); save(); render(); } });
  desktop.Menu.popup(items).catch(() => {});
}

/* ---------- import from ~/.ssh/config ---------- */
async function importSsh() {
  try {
    const base = '~/.ssh';
    const texts = [];
    const main = await desktop.fs.readFile(base + '/config', 'utf8').catch(() => '');
    texts.push(['config', main]);
    const inc = SSH.parseConfig(main).includes;
    for (const pat of inc) {
      const rel = pat.replace(/^~\/\.ssh\//, '');
      const slash = rel.lastIndexOf('/');
      const dir = slash >= 0 ? rel.slice(0, slash) : '';
      const filePat = slash >= 0 ? rel.slice(slash + 1) : rel;
      const rx = SSH.globToRegExp(filePat);
      const list = await desktop.fs.readdir(base + (dir ? '/' + dir : '')).catch(() => []);
      for (const f of list) if (f.isFile && rx.test(f.name)) texts.push([f.name, await desktop.fs.readFile(base + '/' + (dir ? dir + '/' : '') + f.name, 'utf8').catch(() => '')]);
    }
    let added = 0, skipped = 0;
    for (const [file, text] of texts) {
      for (const e of SSH.parseConfig(text, file).entries) {
        for (const alias of e.patterns) {
          if (/[*?!]/.test(alias)) { skipped++; continue; }
          const o = e.options;
          if (T.addHost(state, { alias, hostName: o.hostname, user: o.user, port: o.port, proxyJump: o.proxyjump })) added++;
        }
      }
    }
    save(); render();
    note(`Импорт: добавлено хостов ${added}, пропущено масок ${skipped}. Масками покрываются хосты из ansible при обновлении.`);
  } catch (e) { note('Импорт не удался: ' + e.message); }
}


/* ---------- clipboard and file attachments ---------- */
async function copyText(text) {
  if (!text) return false;
  try { await navigator.clipboard.writeText(text); return true; } catch (e) { /* fall back */ }
  const t = document.createElement('textarea'); t.value = text; t.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(t); t.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch (e) { ok = false; } t.remove(); return ok;
}
// Clipboard image (screenshot) -> file -> its path typed into the terminal. Returns true if an image was found.
let shotErr = '';
// Fallback when the browser clipboard API refuses: let the OS write the clipboard image to a file.
async function nativeClipboardImage() {
  const home = ((await resolveHome()) || '').replace(/[\\/]+$/, '');
  if (!home) return '';
  const name = 'screenshot-' + new Date().toISOString().replace(/[:.]/g, '-') + '.png';
  await desktop.fs.mkdir('~/.ops-deck/drops', { recursive: true }).catch(() => {});
  const path = isWin ? home + '\\.ops-deck\\drops\\' + name : home + '/.ops-deck/drops/' + name;
  let r;
  if (isWin) {
    const ps = "Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $i=[System.Windows.Forms.Clipboard]::GetImage(); if($i){$i.Save('" + path.replace(/'/g, "''") + "',[System.Drawing.Imaging.ImageFormat]::Png); 'OK'} else {'NOIMG'}";
    r = await runCmd('powershell', ['-NoProfile', '-STA', '-Command', ps]);
    if (!/OK/.test(r.out)) { shotErr += ' powershell: ' + (/NOIMG/.test(r.out) ? 'в буфере нет изображения' : firstLine(r.err) || 'нет ответа'); return ''; }
  } else {
    r = await runCmd('sh', ['-c', 'wl-paste --type image/png > "' + path + '" 2>/dev/null || xclip -selection clipboard -t image/png -o > "' + path + '" 2>/dev/null']);
  }
  const st = await desktop.fs.stat(path).catch(() => null);
  if (st && st.size > 0) return path;
  shotErr += ' нативный способ не сработал';
  return '';
}
async function pasteScreenshot(tab) {
  tab = tab || activeTab; shotErr = '';
  if (!tab || !tab.alive) { note('Откройте терминал, куда вставить скриншот.'); return false; }
  try {
    const items = await navigator.clipboard.read();
    for (const it of items) {
      const type = it.types.find((t) => t.startsWith('image/'));
      if (!type) continue;
      const blob = await it.getType(type);
      const ext = type.split('/')[1].replace('jpeg', 'jpg') || 'png';
      const f = new File([blob], 'screenshot-' + new Date().toISOString().replace(/[:.]/g, '-') + '.' + ext, { type });
      await attachFiles([f], tab); return true;
    }
    shotErr = 'браузерный буфер: изображения нет';
  } catch (e) { permHint(e); shotErr = 'браузерный буфер: ' + (e.message || e); }
  const p = await nativeClipboardImage();
  if (p) { tab.term.paste((/\s/.test(p) ? '"' + p + '"' : p) + ' '); tab.term.focus(); note('Скриншот сохранён и вставлен: ' + p, 8000); return true; }
  return false;
}
async function pasteInto(tab) {
  if (await pasteScreenshot(tab)) return;
  try { const t = await navigator.clipboard.readText(); if (t && tab.alive) tab.term.paste(t); } catch (e) { note('Вставка из буфера недоступна: нажмите Ctrl+V в терминале.'); }
}
let homeDir = null;
async function resolveHome() {
  if (homeDir !== null) return homeDir;
  try { homeDir = (await desktop.os.homedir()) || ''; } catch (e) { homeDir = ''; }
  return homeDir;
}
// Saves a dropped/pasted/picked file next to the app data (if the browser gives no real path) and returns a path to type.
async function materialize(file) {
  if (file.path) return file.path;
  const safe = file.name.replace(/[^\p{L}\p{N}._ -]/gu, '_') || 'file';
  const rel = '~/.ops-deck/drops/' + Date.now() + '-' + safe;
  await desktop.fs.mkdir('~/.ops-deck/drops', { recursive: true });
  await desktop.fs.writeFile(rel, new Uint8Array(await file.arrayBuffer()));
  const home = await resolveHome();
  if (!home) return rel;
  const full = home.replace(/[\\/]+$/, '') + '/' + rel.slice(2);
  return isWin ? full.replace(/\//g, '\\') : full;
}
async function attachFiles(files, tab) {
  tab = tab || activeTab;
  if (!tab || !tab.alive) return note('Откройте терминал, куда вставить путь к файлу.');
  const paths = [];
  for (const f of files) { try { paths.push(await materialize(f)); } catch (e) { permHint(e) || note('Не удалось сохранить файл ' + f.name + ': ' + e.message); } }
  if (paths.length) { tab.term.paste(paths.map((p) => (/\s/.test(p) ? '"' + p + '"' : p)).join(' ') + ' '); tab.term.focus(); note('Вставлено путей: ' + paths.length + '. Claude прочитает файл по этому пути.'); }
}
function pickFiles() {
  const i = document.createElement('input'); i.type = 'file'; i.multiple = true;
  i.onchange = () => attachFiles([...i.files]); i.click();
}

/* ---------- terminals ---------- */
const isAbs = (p) => /^([A-Za-z]:|[\\/]|~)/.test(p || '');
function shellCandidates() {
  return isWin
    ? [{ file: 'cmd.exe', args: [], kind: 'cmd' }, { file: 'C:\\Windows\\System32\\cmd.exe', args: [], kind: 'cmd' }, { file: 'powershell.exe', args: ['-NoLogo'], kind: 'ps' }, { file: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', args: ['-NoLogo'], kind: 'ps' }]
    : [{ file: 'bash', args: ['-i'], kind: 'sh' }, { file: '/bin/bash', args: ['-i'], kind: 'sh' }, { file: '/bin/sh', args: [], kind: 'sh' }];
}
// lineFor(kind) -> text typed into the shell after it starts (optional)
function addTab(title, kind, candidates, cwd, lineFor) {
  const host = el('div', 'term'); $('terms').appendChild(host);
  const term = new Terminal({ fontFamily: "'JetBrains Mono', monospace", fontSize: 13, cursorBlink: true, scrollback: 5000, theme: { background: '#0b0d11', foreground: '#d3d8e2', cursor: '#4cc9b0' } });
  const fit = new FitAddon.FitAddon(); term.loadAddon(fit); term.open(host);
  const tab = { id: Math.random().toString(36).slice(2), title, kind, host, term, fit, pty: null, alive: true, got: false };
  tab.projKey = kind === 'claude' ? S.projectKey(cwd) : null; tab.projDir = cwd || '';
  tabs.push(tab); activate(tab);
  try { fit.fit(); } catch (e) { /* ignore */ }
  term.attachCustomKeyEventHandler((ev) => {
    if (ev.type !== 'keydown' || !ev.ctrlKey) return true;
    const k = ev.key.toLowerCase();
    if ((k === 'c' && (term.hasSelection() || ev.shiftKey))) { copyText(term.getSelection()); return false; }
    if (k === 'v' && ev.shiftKey) { pasteInto(tab); return false; }
    if (k === 'v' && !ev.shiftKey) { pasteScreenshot(tab).then((ok) => { if (!ok) pasteInto(tab); }); return false; }
    return true;
  });
  host.addEventListener('mouseup', () => { if (term.hasSelection()) copyText(term.getSelection()); });
  host.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    desktop.Menu.popup([
      { label: 'Копировать', enabled: term.hasSelection(), click: () => copyText(term.getSelection()) },
      { label: 'Вставить (текст или скриншот)', click: () => pasteInto(tab) },
      { label: 'Вставить скриншот из буфера', click: () => pasteScreenshot(tab).then((ok) => { if (!ok) note('Картинку из буфера получить не удалось.' + shotErr, 15000); }) },
      { label: 'Прикрепить файл…', click: pickFiles },
      { label: 'Очистить экран', click: () => term.clear() },
    ]).catch(() => {});
  });
  host.addEventListener('paste', (e) => { const fs = e.clipboardData && e.clipboardData.files; if (fs && fs.length) { e.preventDefault(); e.stopPropagation(); attachFiles([...fs], tab); } }, true);
  // Absolute cwd goes to the pty; a relative one is applied by `cd` in the shell (shells start in the home folder).
  const realCwd = cwd && isAbs(cwd) ? cwd : undefined;
  const attempts = candidates.map((c) => ({ ...c, cwd: realCwd, size: true }));
  if (realCwd) attempts.push({ ...candidates[0], cwd: undefined, size: false });
  let n = 0;
  const next = () => {
    const at = attempts[n++];
    if (!at) { term.write('\r\n\x1b[31m[не удалось запустить ни один вариант]\x1b[0m\r\n'); tab.alive = false; renderTabs(); return; }
    tab.got = false; tab.alive = true;
    const opts = { cols: at.size ? (term.cols || 100) : 120, rows: at.size ? (term.rows || 30) : 30 };
    if (at.cwd) opts.cwd = at.cwd;
    let p;
    try { p = desktop.pty.spawn(at.file, at.args, opts); } catch (e) { if (permHint(e)) { term.write('\r\n\x1b[31m' + e.message + '\x1b[0m\r\n'); tab.alive = false; renderTabs(); return; } term.write('\x1b[90m[spawn ' + at.file + ': ' + e.message + ']\x1b[0m\r\n'); return next(); }
    tab.pty = p;
    p.onData((d) => { tab.got = true; term.write(d); });
    p.onExit((e) => {
      tab.alive = false;
      const code = e && e.exitCode !== undefined ? e.exitCode : '?';
      if (!tab.got && n < attempts.length) { term.write('\x1b[90m[' + at.file + ' сразу завершился, код ' + code + (at.cwd ? ', папка ' + at.cwd : '') + ' — следующий вариант]\x1b[0m\r\n'); return next(); }
      term.write('\r\n\x1b[90m[процесс завершён, код ' + code + ']\x1b[0m\r\n'); renderTabs();
    });
    p.onError((e) => { permHint(e); term.write('\r\n\x1b[31m' + e.message + '\x1b[0m\r\n'); });
    if (lineFor) setTimeout(() => { if (tab.alive && tab.pty === p) p.write(lineFor(at.kind) + '\r').catch(() => {}); }, 700);
  };
  term.onData((d) => { if (tab.alive && tab.pty) tab.pty.write(d).catch(() => {}); });
  term.onResize(({ cols, rows }) => { if (tab.alive && tab.pty) tab.pty.resize(cols, rows).catch(() => {}); });
  next();
  return tab;
}
// Tabs belong to a workspace: ssh/shell tabs to "hosts", claude tabs to their project. Hidden tabs keep running.
function visibleTabs() {
  return state.ui.mode === 'claude' ? tabs.filter((t) => t.kind === 'claude' && (selProj === null || t.projKey === selProj)) : tabs.filter((t) => t.kind !== 'claude');
}
function showTab(tab) {
  activeTab = tab;
  for (const t of tabs) t.host.classList.toggle('on', t === tab);
  $('empty').style.display = tab ? 'none' : 'flex';
  renderTabs();
  if (tab) setTimeout(() => { try { tab.fit.fit(); tab.term.focus(); } catch (e) { /* hidden */ } }, 30);
}
function pickVisible() {
  const v = visibleTabs();
  showTab(v.includes(activeTab) ? activeTab : v[v.length - 1] || null);
}
function activate(tab) {
  const want = tab.kind === 'claude' ? 'claude' : 'hosts';
  if (state.ui.mode !== want) setMode(want, true);
  if (want === 'claude' && selProj !== null && selProj !== tab.projKey) { selProj = tab.projKey; renderSessions(); }
  showTab(tab);
}
function closeTab(tab) {
  if (tab.alive && tab.pty) tab.pty.kill().catch(() => {});
  tab.term.dispose(); tab.host.remove();
  tabs.splice(tabs.indexOf(tab), 1);
  if (activeTab === tab) activeTab = null;
  pickVisible(); if (state.ui.mode === 'claude') renderSessions();
}
function renderTabs() {
  const bar = $('tabs'); bar.textContent = '';
  for (const t of visibleTabs()) {
    const b = el('button', 'tab' + (t === activeTab ? ' on' : ''));
    b.append(el('span', '', (t.alive ? '' : '○ ') + t.title));
    const x = el('button', 'x', '×'); x.setAttribute('aria-label', 'Закрыть вкладку'); x.onclick = (e) => { e.stopPropagation(); closeTab(t); };
    b.appendChild(x); b.onclick = () => activate(t); bar.appendChild(b);
  }
  $('st1').textContent = activeTab ? activeTab.title : 'Нет открытых вкладок';
}
// ssh runs inside a shell: connection errors and password prompts stay visible, the tab survives a disconnect.
function openSsh(alias) { addTab('ssh · ' + alias, 'ssh', shellCandidates(), undefined, () => 'ssh ' + q(alias)); }
async function openClaude(command, label) {
  const cwd = await dialog({ title: label + ': папка проекта', text: 'Рабочая папка для claude. Пусто — домашняя.', value: state.ui.lastCwd || '', ok: 'Запустить' });
  if (cwd === null) return;
  state.ui.lastCwd = cwd; save();
  const dir = cwd.trim() || undefined;
  const name = (dir || '~').replace(/\\/g, '/').split('/').filter(Boolean).pop() || '~';
  runClaude(command, [], dir, label + ' · ' + name);
}
function openShell() { addTab('терминал', 'shell', shellCandidates()); }

/* ---------- palette ---------- */
let palItems = []; let palIdx = 0;
function openPalette() { $('modal').classList.add('on'); $('mi').value = ''; palette(); $('mi').focus(); }
function closePalette() { $('modal').classList.remove('on'); if (activeTab) activeTab.term.focus(); }
function palette() {
  const q = $('mi').value.trim().toLowerCase();
  const actions = [
    ['Действие', 'Новый claude', () => openClaude('claude', 'claude')],
    ['Действие', 'Новый nauclaude', () => openClaude(providerCmd('nauclaude'), 'nauclaude')],
    ['Действие', 'Новый терминал', openShell],
    ['Действие', 'Новая папка', () => newFolder(null)],
    ['Действие', 'Импорт из ~/.ssh/config', importSsh],
    ['Действие', 'SSH-правила (маски, knock)', sshRules],
    ['Действие', 'Импорт из SecureCRT', importSecureCrt],
  ].filter((a) => !q || a[1].toLowerCase().includes(q));
  const hosts = Object.values(state.hosts).filter((h) => !q || (h.alias + ' ' + (h.hostName || '') + ' ' + h.tags.join(' ')).toLowerCase().includes(q)).slice(0, 30)
    .map((h) => ['Хост', h.alias + (h.tags.length ? '  · ' + h.tags.join(', ') : ''), () => openSsh(h.alias)]);
  palItems = [...hosts, ...actions]; palIdx = 0; drawPalette();
}
function drawPalette() {
  const r = $('res'); r.textContent = '';
  palItems.forEach((it, i) => {
    const b = el('button', 'res' + (i === palIdx ? ' on' : '')); b.append(el('span', 'k', it[0]), el('span', 'mono', it[1]));
    b.onclick = () => { closePalette(); it[2](); }; r.appendChild(b);
  });
  if (!palItems.length) r.appendChild(el('div', '', 'Ничего не найдено')).style.cssText = 'color:var(--muted);padding:10px';
}
$('mi').oninput = palette;
$('mi').onkeydown = (e) => {
  if (e.key === 'Escape') closePalette();
  else if (e.key === 'ArrowDown') { palIdx = Math.min(palIdx + 1, palItems.length - 1); drawPalette(); e.preventDefault(); }
  else if (e.key === 'ArrowUp') { palIdx = Math.max(palIdx - 1, 0); drawPalette(); e.preventDefault(); }
  else if (e.key === 'Enter' && palItems[palIdx]) { const it = palItems[palIdx]; closePalette(); it[2](); }
};
$('modal').onclick = (e) => { if (e.target === $('modal')) closePalette(); };


/* ---------- Claude: projects and session history ---------- */
let sessionsAll = [];
let sessionQ = '';
const CLAUDE_DIR = '~/.claude/projects';

function setMode(mode, keepTab) {
  state.ui.mode = mode; save();
  $('hostpane').style.display = mode === 'hosts' ? 'contents' : 'none';
  $('claudepane').style.display = mode === 'claude' ? 'flex' : 'none';
  $('m-hosts').classList.toggle('on', mode === 'hosts');
  $('m-claude').classList.toggle('on', mode === 'claude');
  if (mode === 'claude') { if (!sessionsAll.length) scanSessions(); else renderSessions(); }
  if (!keepTab) pickVisible();
}

async function scanSessions() {
  $('scount').textContent = 'Читаю историю…';
  const found = [];
  state.ui.sessCache = state.ui.sessCache || {};
  let fresh = 0;
  try {
    const dirs = await desktop.fs.readdir(CLAUDE_DIR).catch(() => []);
    for (const d of dirs) {
      if (!d.isDirectory && d.isDirectory !== undefined) continue;
      const files = await desktop.fs.readdir(CLAUDE_DIR + '/' + d.name).catch(() => []);
      for (const f of files) {
        if (!f.isFile || !f.name.endsWith('.jsonl')) continue;
        const p = CLAUDE_DIR + '/' + d.name + '/' + f.name;
        const st = await desktop.fs.stat(p).catch(() => ({}));
        const id = f.name.slice(0, -6);
        const c = state.ui.sessCache[id];
        if (c && c.mtime === (st.mtimeMs || 0) && c.size === (st.size || 0)) { found.push(c); continue; }
        if ((st.size || 0) > 60e6) { found.push({ id, cwd: '', title: '(очень большой файл)', started: 0, size: st.size, mtime: st.mtimeMs || 0 }); continue; }
        const text = await desktop.fs.readFile(p, 'utf8').catch(() => '');
        const s = S.parseSession(text, f.name, st.size, st.mtimeMs);
        if (s) { found.push(s); state.ui.sessCache[id] = s; fresh++; }
        if (fresh % 5 === 0) $('scount').textContent = 'Читаю историю… ' + found.length;
      }
    }
  } catch (e) { note('История недоступна: ' + e.message); }
  sessionsAll = found; if (fresh) save(); renderSessions();
}

function ago(ms) {
  if (!ms) return '';
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 60) return m + ' мин'; if (m < 1440) return Math.round(m / 60) + ' ч'; return Math.round(m / 1440) + ' дн';
}

const baseOf = (p) => String(p || '').replace(/\\/g, '/').split('/').filter(Boolean).pop() || '~';
function projectViews() {
  const map = new Map();
  const ensure = (key, dir, name) => { if (!map.has(key)) map.set(key, { key, dir, name, user: null, sessions: [], live: 0, last: 0 }); return map.get(key); };
  for (const s of sessionsAll) { const v = ensure(S.projectKey(s.cwd), s.cwd, baseOf(s.cwd)); v.sessions.push(s); v.last = Math.max(v.last, s.mtime || 0); }
  for (const p of Object.values(state.projects || {})) { const v = ensure(S.projectKey(p.dir), p.dir, p.name); v.user = p; v.name = p.name; v.dir = p.dir; }
  for (const t of tabs) if (t.kind === 'claude') { const v = ensure(t.projKey, t.projDir, baseOf(t.projDir)); v.live++; }
  for (const v of map.values()) v.sessions.sort((a, b) => (state.pinned?.[b.id] ? 1 : 0) - (state.pinned?.[a.id] ? 1 : 0) || (b.mtime || 0) - (a.mtime || 0));
  return [...map.values()].sort((a, b) => b.live - a.live || b.last - a.last);
}
function selectProject(key) { selProj = key; renderSessions(); pickVisible(); }

function renderSessions() {
  state.pinned = state.pinned || {}; state.projects = state.projects || {};
  const views = projectViews();
  const qs = sessionQ.trim().toLowerCase();
  const pl = $('plist'); pl.textContent = '';
  const all = el('div', 'row folder' + (selProj === null ? ' sel' : ''), 'Все проекты');
  all.append(el('span', 'n', String(views.length)));
  all.onclick = () => selectProject(null); pl.appendChild(all);
  for (const v of views) {
    if (qs && !(v.name + ' ' + v.dir).toLowerCase().includes(qs) && !v.sessions.some((s) => s.title.toLowerCase().includes(qs))) continue;
    const r = el('div', 'row host' + (selProj === v.key ? ' sel' : ''));
    r.append(el('span', 'dot'), el('span', 'name', v.name));
    if (v.live) r.appendChild(el('span', 'live', '● ' + v.live));
    r.appendChild(el('span', 'n', String(v.sessions.length)));
    r.title = v.dir + (v.user && v.user.extraDirs.length ? '\n+ ' + v.user.extraDirs.join('\n+ ') : '') + '\nДвойной клик — новый claude в проекте';
    r.onclick = () => selectProject(v.key);
    r.ondblclick = () => launchProject(v.user || { name: v.name, dir: v.dir, extraDirs: [], provider: 'claude' });
    r.oncontextmenu = (e) => { e.preventDefault(); projectMenu(v); };
    pl.appendChild(r);
  }
  const box = $('slist'); box.textContent = '';
  const shown = [];
  for (const v of views) if (selProj === null || v.key === selProj) for (const s of v.sessions) if (!qs || (s.title + ' ' + s.cwd).toLowerCase().includes(qs)) shown.push({ s, v });
  if (selProj === null) shown.sort((a, b) => (b.s.mtime || 0) - (a.s.mtime || 0));
  $('scount').textContent = `Сессий: ${shown.length} из ${sessionsAll.length}`;
  for (const { s, v } of shown.slice(0, 200)) {
    const r = el('div', 'row host');
    const live = tabs.some((t) => t.sessionId === s.id && t.alive);
    r.append(el('span', 'name', (state.pinned[s.id] ? '📌 ' : '') + s.title));
    if (live) r.appendChild(el('span', 'live', '●'));
    if (selProj === null) r.appendChild(el('span', 'tag', v.name));
    r.appendChild(el('span', 'n', ago(s.mtime)));
    r.title = s.title + '\n' + s.cwd + '\n' + s.id + (s.ai ? '' : '\n(название по первому сообщению)');
    r.ondblclick = () => resumeSession(s);
    r.oncontextmenu = (e) => { e.preventDefault(); desktop.Menu.popup([
      { label: live ? 'Перейти к открытой вкладке' : 'Продолжить сессию', click: () => resumeSession(s) },
      { label: state.pinned[s.id] ? 'Открепить' : 'Закрепить', click: () => { state.pinned[s.id] = !state.pinned[s.id]; save(); renderSessions(); } },
      { label: 'Скопировать ID сессии', click: () => copyText(s.id) },
    ]).catch(() => {}); };
    box.appendChild(r);
  }
  if (!shown.length) box.appendChild(el('div', '', 'Ничего нет. Запустите claude или создайте проект.')).style.cssText = 'color:var(--muted);padding:12px';
}

function q(x) { return /[\s"&|<>^]/.test(x) ? '"' + x.replace(/"/g, '\\"') + '"' : x; }
// Run claude inside an interactive shell: if it exits or fails, the tab stays and shows why.
function runClaude(command, args, dir, title) {
  const cmd = [command, ...args].map(q).join(' ');
  return addTab(title, 'claude', shellCandidates(), dir, (k) => {
    if (!dir) return cmd;
    if (k === 'cmd') return 'cd /d ' + q(dir) + ' && ' + cmd;
    if (k === 'ps') return "Set-Location -LiteralPath '" + dir.replace(/'/g, "''") + "'; " + cmd;
    return 'cd ' + q(dir) + ' && ' + cmd;
  });
}
function providerCmd(p) {
  if (p === 'nauclaude') return state.ui.nauclaudePath || 'nauclaude';
  return 'claude';
}
async function detectNauclaude() {
  if (state.ui.nauclaudePath || !isWin) return;
  const home = (await resolveHome()) || '';
  for (const rel of ['Documents/Devops/claude-setup/nauclaude.cmd', 'Documents/claude-setup/nauclaude.cmd']) {
    const full = home.replace(/[\\/]+$/, '') + '/' + rel;
    if (await desktop.fs.exists(full).catch(() => false)) { state.ui.nauclaudePath = full.replace(/\//g, '\\'); save(); return; }
  }
}
async function launchProject(p, resumeId, withPrompt) {
  if (p.repo && !(await desktop.fs.exists(p.dir).catch(() => false))) {
    note('Клонирую ' + p.repo + ' в ' + p.dir + '…', 60000);
    const r = await runCmd('git', ['clone', p.repo, p.dir]);
    if (!(await desktop.fs.exists(p.dir).catch(() => false))) return note('Не удалось клонировать: ' + (firstLine(r.err) || 'git не найден'), 15000);
  }
  const args = S.claudeArgs(p, resumeId);
  if (withPrompt && p.promptFile) args.push('Прочитай файл ' + p.promptFile + ' и выполни описанную в нём задачу.');
  const tab = runClaude(providerCmd(p.provider), args, p.dir, p.provider + ' · ' + p.name);
  if (resumeId && tab) tab.sessionId = resumeId;
  renderSessions();
}
function resumeSession(s) {
  const open = tabs.find((t) => t.sessionId === s.id && t.alive);
  if (open) return activate(open);
  const p = Object.values(state.projects || {}).find((x) => x.dir === s.cwd) || { dir: s.cwd, extraDirs: [], provider: 'claude', name: s.cwd.replace(/\\/g, '/').split('/').filter(Boolean).pop() || 'сессия' };
  launchProject(p, s.id);
}
async function addProjectFrom(dir) {
  const name = await dialog({ title: 'Название проекта', value: (dir || '').replace(/\\/g, '/').split('/').filter(Boolean).pop() || '', ok: 'Далее' });
  if (name === null) return;
  const d = await dialog({ title: 'Основная папка', value: dir || state.ui.lastCwd || '', ok: 'Далее' }); if (!d) return;
  const extra = await dialog({ title: 'Дополнительные папки для доступа', text: 'Через ; (необязательно). Claude получит их как --add-dir.', value: '', ok: 'Далее' }); if (extra === null) return;
  const prov = await dialog({ title: 'Провайдер по умолчанию', text: 'claude или nauclaude', value: 'claude', ok: 'Создать' }); if (!prov) return;
  S.addProject(state, { name: name.trim() || d, dir: d.trim(), extraDirs: extra.split(';').map((x) => x.trim()), provider: prov.trim() === 'nauclaude' ? 'nauclaude' : 'claude' });
  save(); renderSessions();
}
function projectMenu(v) {
  const p = v.user;
  if (!p) return desktop.Menu.popup([{ label: 'Новый claude в этой папке', click: () => launchProject({ name: v.name, dir: v.dir, extraDirs: [], provider: 'claude' }) }, { label: 'Сделать проектом (с доп. папками и провайдером)…', click: () => addProjectFrom(v.dir) }]).catch(() => {});
  desktop.Menu.popup([
    { label: 'Запустить', click: () => launchProject(p) },
    ...(p.promptFile ? [{ label: 'Новый чат с задачей (' + p.promptFile.split('/').pop() + ')', click: () => launchProject(p, null, true) }] : []),
    { label: 'Удалить проект (папки не трогаю)', click: async () => { if (await dialog({ title: 'Удалить проект «' + p.name + '»?', ok: 'Удалить', danger: true })) { delete state.projects[p.id]; save(); renderSessions(); } } },
  ]).catch(() => {});
}


/* ---------- ansible inventory -> hosts + managed ssh config ---------- */
const MANAGED = '~/.ssh/config.d/cmss-managed';
async function runCmd(cmd, args) {
  const cp = desktop.childProcess;
  const qa = (x) => (/[\s"&|<>^]/.test(x) ? '"' + String(x).replace(/"/g, '\\"') + '"' : x);
  let r;
  try {
    r = cp?.execFile ? await cp.execFile(cmd, args, { maxBuffer: 64e6 }) : await cp.exec([cmd, ...args].map(qa).join(' '), { maxBuffer: 64e6 });
  } catch (e) { return { out: String(e.stdout || ''), err: String(e.stderr || e.message || e) }; }
  if (typeof r === 'string') return { out: r, err: '' };
  return { out: String(r?.stdout ?? ''), err: String(r?.stderr ?? '') + (r?.error ? ' ' + (r.error.message || r.error) : '') };
}
const tryJson = (s) => { try { return JSON.parse(s); } catch (e) { return null; } };
const firstLine = (s) => String(s).trim().split(/\r?\n/).filter(Boolean).slice(0, 2).join(' | ').slice(0, 220);
// ladder: ansible-inventory -> through WSL -> built-in parser of static ini/yaml files
async function readInventory(path, errors, name) {
  let r = await runCmd('ansible-inventory', ['-i', path, '--list']);
  let j = tryJson(r.out);
  if (j) return { json: j, via: 'ansible' };
  const why = [firstLine(r.err) || 'пустой ответ'];
  if (isWin) {
    const wp = await runCmd('wsl', ['wslpath', '-a', path]);
    const lp = wp.out.trim();
    if (lp) { r = await runCmd('wsl', ['ansible-inventory', '-i', lp, '--list']); j = tryJson(r.out); if (j) return { json: j, via: 'wsl' }; why.push('wsl: ' + (firstLine(r.err) || 'пустой ответ')); }
  }
  const st = await desktop.fs.stat(path).catch(() => null);
  const files = [];
  if (st && (st.isDirectory === true || st.isDirectory?.())) {
    for (const f of await desktop.fs.readdir(path).catch(() => [])) if (f.isFile && /^(hosts|inventory)|\.(ini|ya?ml|inv)$/i.test(f.name)) files.push(path.replace(/[\\/]+$/, '') + (path.includes('\\') && !path.includes('/') ? '\\' : '/') + f.name);
  } else files.push(path);
  const parts = [];
  for (const f of files) {
    const text = await desktop.fs.readFile(f, 'utf8').catch(() => '');
    if (!text) continue;
    if (/\.(ya?ml)$/i.test(f)) { try { parts.push(INV.parseYamlInventory(window.jsyaml.load(text))); } catch (e) { /* not a yaml inventory */ } }
    else parts.push(INV.parseIniInventory(text));
  }
  const merged = INV.mergeInventoryJson(parts);
  if (INV.fromAnsibleJson(merged).length) return { json: merged, via: 'встроенный разбор (без ansible, без group_vars)' };
  errors.push(name + ': ' + why.join('; '));
  return null;
}
async function readExisting() {
  const entries = []; const matches = [];
  const add = (t, f) => { const p = SSH.parseConfig(t, f); entries.push(...p.entries); matches.push(...p.matches); };
  add(await desktop.fs.readFile('~/.ssh/config', 'utf8').catch(() => ''), 'config');
  const list = await desktop.fs.readdir('~/.ssh/config.d').catch(() => []);
  for (const f of list) {
    if (!f.isFile || f.name === 'cmss-managed') continue; // managed file is ours: never counts as coverage
    add(await desktop.fs.readFile('~/.ssh/config.d/' + f.name, 'utf8').catch(() => ''), f.name);
  }
  return { entries, matches };
}
const SKIP_COPY = /(^|[\\/])(\.git|node_modules|\.idea|\.vscode)([\\/]|$)/;
// Folder picker: a browser folder input. If the page gets no real path from it, the picked tree is copied into ~/.ops-deck/inventories.
function pickDirectory() {
  return new Promise((resolve) => {
    const i = document.createElement('input'); i.type = 'file'; i.webkitdirectory = true; i.multiple = true;
    i.onchange = async () => {
      const files = [...i.files]; if (!files.length) return resolve(null);
      const rel0 = files[0].webkitRelativePath; const top = rel0.split('/')[0];
      if (files[0].path) { const p = files[0].path; return resolve({ path: p.slice(0, p.length - (rel0.length - top.length)), snapshot: false }); }
      const home = await resolveHome();
      const root = '~/.ops-deck/inventories/' + top.replace(/[^\p{L}\p{N}._ -]/gu, '_');
      let n = 0;
      note('Копирую файлы inventory…', 60000);
      for (const f of files) {
        const rel = f.webkitRelativePath.slice(top.length + 1);
        if (!rel || SKIP_COPY.test(rel) || f.size > 2e6 || n > 5000) continue;
        const dest = root + '/' + rel; const dir = dest.slice(0, dest.lastIndexOf('/'));
        try { await desktop.fs.mkdir(dir, { recursive: true }); await desktop.fs.writeFile(dest, new Uint8Array(await f.arrayBuffer())); n++; } catch (e) { if (permHint(e)) return resolve(null); }
      }
      const full = home ? home.replace(/[\\/]+$/, '') + '/' + root.slice(2) : root;
      resolve({ path: isWin ? full.replace(/\//g, '\\') : full, snapshot: true, count: n });
    };
    i.addEventListener('cancel', () => resolve(null));
    i.click();
  });
}
// Walk a folder (depth <= 5) and find everything that looks like an ansible inventory.
async function discoverInventories(dir) {
  const sep = dir.includes('\\') && !dir.includes('/') ? '\\' : '/';
  const join = (a, b) => a.replace(/[\\/]+$/, '') + sep + b;
  const found = [];
  const walk = async (path, depth) => {
    const list = await desktop.fs.readdir(path).catch(() => null);
    if (!list) return;
    const entries = list.map((x) => ({ name: x.name, isDir: !!(x.isDirectory || x.type === 'dir' || x.isDir) }));
    const c = INV.classifyFolder(entries);
    if (c.asDir) found.push({ name: INV.baseName(path), path });
    for (const f of c.files) found.push({ name: path === dir ? INV.stripExt(f) : INV.baseName(path) + '-' + INV.stripExt(f), path: join(path, f) });
    if (depth < 5) for (const d of c.dirs) await walk(join(path, d), depth + 1);
  };
  await walk(dir, 0);
  const uniq = new Map(); for (const f of found) if (!uniq.has(f.path)) uniq.set(f.path, f);
  return [...uniq.values()];
}
function inventoryDialog(initial) {
  return new Promise((resolve) => {
    const wrap = el('div'); wrap.style.cssText = 'position:fixed;inset:0;background:rgba(5,6,8,.62);display:flex;justify-content:center;padding-top:140px;z-index:80';
    const box = el('div'); box.style.cssText = 'width:520px;max-width:92%;height:fit-content;background:#161a21;border:1px solid #2f3645;border-radius:12px;padding:16px;display:flex;flex-direction:column;gap:10px';
    box.appendChild(el('div', '', 'Обновить хосты из ansible')).style.fontWeight = '600';
    box.appendChild(el('div', '', 'Выберите папку с репозиториями inventory — приложение само найдёт в ней все inventory, прочитает хосты и разложит по папкам (имя папки = имя inventory).')).style.color = 'var(--muted)';
    const row = el('div'); row.style.cssText = 'display:flex;gap:8px';
    const input = el('input'); input.value = initial || ''; input.placeholder = 'C:\\path\\to\\inventories  или  /path/to/inventories'; input.setAttribute('aria-label', 'Папка с inventory');
    input.style.cssText = 'flex:1;background:var(--raise);border:1px solid var(--line2);border-radius:6px;color:var(--text);padding:8px 10px';
    const browse = el('button', 'btn', 'Обзор…');
    row.append(input, browse); box.appendChild(row);
    const hint = el('div', '', ''); hint.style.cssText = 'color:var(--muted);font-size:12px'; box.appendChild(hint);
    const btns = el('div'); btns.style.cssText = 'display:flex;gap:8px;justify-content:flex-end';
    const no = el('button', 'btn', 'Отмена'); const yes = el('button', 'btn primary', 'Найти и добавить');
    btns.append(no, yes); box.appendChild(btns); wrap.appendChild(box); document.body.appendChild(wrap);
    const done = (v) => { wrap.remove(); resolve(v); };
    browse.onclick = async () => { const r = await pickDirectory(); if (r) { input.value = r.path; hint.textContent = r.snapshot ? `Выбрана папка, скопировано файлов: ${r.count}. Копия лежит в ~/.ops-deck/inventories — после изменений в репозитории выберите папку заново.` : ''; } };
    no.onclick = () => done(null); yes.onclick = () => done(input.value.trim());
    wrap.addEventListener('keydown', (e) => { if (e.key === 'Escape') done(null); if (e.key === 'Enter') yes.click(); });
    input.focus();
  });
}
async function updateFromAnsible() {
  state.ui.inventoryDir = state.ui.inventoryDir || '';
  state.ui.inventories = state.ui.inventories || '';
  const dir = await inventoryDialog(state.ui.inventoryDir);
  if (dir === null) return;
  state.ui.inventoryDir = dir; save();
  const rules = state.ui.rules || {};
  const lists = []; const errors = [];
  const sources = [];
  if (state.ui.inventoryDir) {
    try { sources.push(...await discoverInventories(state.ui.inventoryDir)); } catch (e) { errors.push(e.message); }
    if (!sources.length && !errors.length) errors.push('в папке не нашёл ни одного inventory (ищу hosts/inventory/*.ini/*.yml на глубину до 5 уровней)');
    else if (sources.length) note('Найдено inventory: ' + sources.map((s) => s.name).join(', '), 8000);
  }
  for (const line of state.ui.inventories.split('\n')) { const i = line.indexOf('='); if (i > 0) sources.push({ name: line.slice(0, i).trim(), path: line.slice(i + 1).trim() }); }
  const vias = [];
  for (const { name, path } of sources) {
    try {
      const got = await readInventory(path, errors, name);
      if (got) { lists.push(INV.applyRules(INV.fromAnsibleJson(got.json), name, rules)); vias.push(name + ' ← ' + got.via); }
    } catch (e) { errors.push(name + ': ' + (e.message || e)); }
  }
  if (vias.length) note('Источник данных: ' + vias.join('; '), 12000);
  if (!lists.length) return note('Не получилось прочитать инвентари. ' + errors.join('; '), 12000);
  const { hosts, conflicts } = INV.merge(lists);
  const placed = INV.placeIntoTree(T, state, hosts);
  await writeManagedConfig(hosts);
  save(); render();
  note(`Хостов добавлено в дерево: ${placed.added}; конфликтов источников: ${conflicts.length}${errors.length ? '; ошибки: ' + errors.join('; ') : ''}`, 12000);
}


async function writeManagedConfig(hosts) {
  const ex = await readExisting();
  const rules = SSH.parseRulesText(state.ui.sshRulesText || '');
  const r = SSH.renderManaged({ rules, hosts, existing: ex.entries, matches: ex.matches });
  const text = `Масок из правил: ${rules.length}. Knock добавится для: ${r.knockAdded.join(', ') || '—'}; уже настроен в вашем конфиге для: ${r.knockExisting.join(', ') || '—'}. Одиночных хостов: ${r.toAdd.length}; уже покрыто масками или дублями: ${r.skipped.length}. Файл целиком принадлежит приложению.`;
  if (!(await dialog({ title: 'Обновить ~/.ssh/config.d/cmss-managed?', text, ok: 'Записать' }))) return;
  await desktop.fs.mkdir('~/.ssh/config.d', { recursive: true });
  await desktop.fs.writeFile(MANAGED, r.text, 'utf8');
  const main = await desktop.fs.readFile('~/.ssh/config', 'utf8').catch(() => '');
  if (!/^\s*Include\s+.*config\.d\/\*/mi.test(main) && !/cmss-managed/.test(main)) {
    if (await dialog({ title: 'Добавить Include в ~/.ssh/config?', text: 'Строка «Include ~/.ssh/config.d/cmss-managed» будет добавлена в начало файла (копия — config.bak-opsdeck).', ok: 'Добавить' })) {
      await desktop.fs.writeFile('~/.ssh/config.bak-opsdeck', main, 'utf8');
      await desktop.fs.writeFile('~/.ssh/config', 'Include ~/.ssh/config.d/cmss-managed\n\n' + main, 'utf8');
    }
  }
  note('ssh-конфиг записан.');
}
function sshRulesDialog() {
  return new Promise((resolve) => {
    const wrap = el('div'); wrap.style.cssText = 'position:fixed;inset:0;background:rgba(5,6,8,.62);display:flex;justify-content:center;padding-top:70px;z-index:80';
    const box = el('div'); box.style.cssText = 'width:760px;max-width:94%;height:fit-content;background:#161a21;border:1px solid #2f3645;border-radius:12px;padding:16px;display:flex;flex-direction:column;gap:10px';
    box.appendChild(el('div', '', 'SSH-правила по маскам')).style.fontWeight = '600';
    box.appendChild(el('div', '', 'Одна маска на строку: маска | Опция=значение | … | knock=команда. В команде {host} заменится на адрес хоста. Пример: *.uni.vm | User=ops | ProxyJump=pam | knock=knock {host} 7000 8000 9000. Knock добавляется только если в вашем конфиге его для этой маски ещё нет.')).style.cssText = 'color:var(--muted);line-height:1.5';
    const ta = el('textarea'); ta.value = state.ui.sshRulesText || ''; ta.rows = 10; ta.spellcheck = false; ta.setAttribute('aria-label', 'SSH-правила');
    ta.style.cssText = 'background:#0b0d11;border:1px solid var(--line2);border-radius:8px;color:var(--text);padding:10px;font:12px "JetBrains Mono",monospace;resize:vertical';
    box.appendChild(ta);
    const row = el('div'); row.style.cssText = 'display:flex;gap:8px;justify-content:space-between';
    const sug = el('button', 'btn', 'Предложить маски из хостов');
    sug.onclick = () => {
      const have = new Set(SSH.parseRulesText(ta.value).map((r) => r.mask));
      const add = SSH.suggestMasks(Object.keys(state.hosts)).filter((m) => !have.has(m.mask)).map((m) => m.mask);
      ta.value = (ta.value.trim() ? ta.value.trim() + '\n' : '') + add.join('\n'); note(add.length ? 'Добавлено масок: ' + add.length + '. Допишите опции и knock.' : 'Новых масок не нашлось.');
    };
    const right = el('div'); right.style.cssText = 'display:flex;gap:8px';
    const no = el('button', 'btn', 'Отмена'); const save1 = el('button', 'btn', 'Сохранить'); const wr = el('button', 'btn primary', 'Сохранить и записать конфиг');
    right.append(no, save1, wr); row.append(sug, right); box.appendChild(row); wrap.appendChild(box); document.body.appendChild(wrap);
    const done = (v) => { wrap.remove(); resolve(v); };
    no.onclick = () => done(null);
    save1.onclick = () => { state.ui.sshRulesText = ta.value; save(); done('saved'); };
    wr.onclick = () => { state.ui.sshRulesText = ta.value; save(); done('write'); };
    wrap.addEventListener('keydown', (e) => { if (e.key === 'Escape') done(null); });
    ta.focus();
  });
}
async function sshRules() {
  const r = await sshRulesDialog();
  if (r === 'write') await writeManagedConfig(Object.entries(state.hosts).map(([alias, h]) => ({ alias, hostName: h.hostName, user: h.user, port: h.port, proxyJump: h.proxyJump })));
}

/* ---------- SecureCRT import ---------- */
async function importSecureCrt() {
  const home = ((await resolveHome()) || '').replace(/[\\/]+$/, '');
  const guess = isWin ? home + '\\AppData\\Roaming\\VanDyke\\Config\\Sessions' : home + '/.vandyke/SecureCRT/Config/Sessions';
  const dir = await dialog({ title: 'Папка сессий SecureCRT', text: 'Обычно Config\\Sessions внутри папки данных SecureCRT. Пароли не читаются.', value: state.ui.crtDir || guess, ok: 'Дальше' });
  if (!dir) return;
  const rulesText = await dialog({ title: 'Правила импорта (JSON)', text: 'drop — маски адресов/имён, которые не брать; forceSource — [{match, source}] куда относить; proxyJump — {inventory: jump-хост}. Пустые массивы допустимы.', value: JSON.stringify(state.ui.rules || { drop: [], forceSource: [] }), ok: 'Импортировать' });
  if (rulesText === null) return;
  let rules; try { rules = JSON.parse(rulesText); } catch (e) { return note('Правила: неверный JSON — ' + e.message, 10000); }
  state.ui.crtDir = dir; state.ui.rules = rules; save();
  const list = await desktop.fs.readdir(dir).catch(() => null);
  if (!list) return note('Не удалось прочитать папку: ' + dir, 10000);
  const sessions = [];
  for (const f of list) {
    if (!f.isFile || !CRT.isSessionFile(f.name)) continue;
    const s = CRT.parseSession(await desktop.fs.readFile(dir.replace(/[\\/]+$/, '') + (dir.includes('\\') && !dir.includes('/') ? '\\' : '/') + f.name, 'utf8').catch(() => ''), f.name);
    if (s) sessions.push(s);
  }
  const { matched, fresh } = CRT.matchExisting(sessions, state.hosts);
  for (const m of matched) { const h = state.hosts[m.alias]; if (h && !h.crt) h.crt = m.session.name; }
  const hosts = INV.applyRules(fresh, 'Неразобранные', rules);
  const placed = INV.placeIntoTree(T, state, hosts);
  save(); render();
  note(`SecureCRT: сессий ${sessions.length}; уже были в inventory ${matched.length}; добавлено новых ${placed.added} (в «Неразобранные» и по правилам); отброшено правилами ${fresh.length - hosts.length}.`, 15000);
}

/* ---------- settings / permissions ---------- */
function apiSurface(obj, prefix = 'desktop', depth = 0, out = []) {
  if (!obj || depth > 2) return out;
  for (const k of Object.keys(obj)) {
    let v; try { v = obj[k]; } catch (e) { continue; }
    out.push(prefix + '.' + k + (typeof v === 'function' ? '()' : ''));
    if (v && typeof v === 'object') apiSurface(v, prefix + '.' + k, depth + 1, out);
  }
  return out;
}
async function permCall(name, ...tries) {
  const P = desktop.permissions; if (!P || typeof P[name] !== 'function') return name + ': нет в API';
  for (const args of tries) { try { return name + '(' + args.map((x) => JSON.stringify(x)).join(',') + ') = ' + JSON.stringify(await P[name](...args)); } catch (e) { var last = name + ' ошибка: ' + e.message; } }
  return last;
}
async function permissionsPanel(action) {
  const log = [];
  if (action === 'request') {
    log.push(await permCall('request', ['full-access'], [['full-access']], [{ permission: 'full-access' }], []));
  } else if (action === 'manage') {
    log.push(await permCall('manage', [], ['full-access']));
  }
  log.push('Состояние: ' + await permCall('state', [], ['full-access']));
  for (const [name, fn] of [['чтение ~/.ops-deck', () => desktop.fs.readdir('~/.ops-deck')], ['запись ~/.ops-deck/test', async () => { await desktop.fs.mkdir('~/.ops-deck', { recursive: true }); await desktop.fs.writeFile('~/.ops-deck/test.txt', 'ok', 'utf8'); return 'ok'; }]]) {
    try { await fn(); log.push('✓ ' + name); } catch (e) { log.push('✗ ' + name + ': ' + e.message); }
  }
  const wrap = el('div'); wrap.style.cssText = 'position:fixed;inset:0;background:rgba(5,6,8,.7);display:flex;justify-content:center;padding-top:60px;z-index:90';
  const box = el('div'); box.style.cssText = 'width:720px;max-width:94%;height:fit-content;max-height:80vh;overflow:auto;background:#161a21;border:1px solid #2f3645;border-radius:12px;padding:16px;display:flex;flex-direction:column;gap:10px';
  box.appendChild(el('div', '', 'Настройки · разрешения')).style.fontWeight = '600';
  box.appendChild(el('div', '', 'Если стоят ✗ с EPERM, разрешение «full-access» не выдано. «Запросить» показывает системный запрос, «Управлять» открывает список разрешений приложения.')).style.color = 'var(--muted)';
  const pre = el('pre', 'mono', log.join('\n')); pre.style.cssText = 'background:#0b0d11;border:1px solid var(--line);border-radius:8px;padding:10px;font-size:12px;white-space:pre-wrap;user-select:text;margin:0';
  box.appendChild(pre);
  const row = el('div'); row.style.cssText = 'display:flex;gap:8px;justify-content:flex-end';
  const again = el('button', 'btn primary', 'Запросить'); const close = el('button', 'btn', 'Закрыть'); const cp = el('button', 'btn', 'Копировать'); cp.onclick = async () => note((await copyText(pre.textContent)) ? 'Скопировано.' : 'Не удалось скопировать: выделите текст мышью.');
  again.onclick = () => { wrap.remove(); permissionsPanel('request'); }; close.onclick = () => wrap.remove();
  const mg = el('button', 'btn', 'Управлять'); mg.onclick = () => { wrap.remove(); permissionsPanel('manage'); };
  row.append(cp, close, mg, again); box.appendChild(row); wrap.appendChild(box); document.body.appendChild(wrap);
}

async function seedProjects() {
  state.projects = state.projects || {};
  if (Object.values(state.projects).some((p) => p.repo === 'https://github.com/Torivald/ops-deck')) return;
  const home = ((await resolveHome()) || '').replace(/[\\/]+$/, '');
  const dir = home ? (home + '/Documents/ops-deck').replace(/\//g, isWin ? '\\' : '/') : '';
  if (!dir) return;
  S.addProject(state, { name: 'Ops Deck (разработка)', dir, provider: 'claude', repo: 'https://github.com/Torivald/ops-deck', promptFile: 'docs/handoff/0001-fixes-and-next.md', notes: 'Исправление ошибок приложения' });
  save();
}

/* ---------- wiring ---------- */
function icon() {
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d');
  g.fillStyle = '#4cc9b0'; g.beginPath(); g.roundRect(16, 16, 224, 224, 52); g.fill();
  g.strokeStyle = '#0d0f13'; g.lineWidth = 22; g.lineCap = 'round'; g.lineJoin = 'round';
  g.beginPath(); g.moveTo(70, 92); g.lineTo(116, 128); g.lineTo(70, 164); g.moveTo(138, 176); g.lineTo(186, 176); g.stroke();
  return c.toDataURL('image/png');
}

async function main() {
  desktop = await claude.use('desktop').catch(() => null);
  if (!desktop?.fs || !desktop?.pty) return gate();
  isWin = (await desktop.os.platform().catch(() => '')) === 'win32';
  desktop.app.dock.setIcon(icon()).catch(() => {});
  desktop.window.setOptions({ width: 1280, height: 800, minWidth: 900, minHeight: 560 }).catch(() => {});
  await load();
  await detectNauclaude();
  await seedProjects();
  render(); renderTabs();
  $('q').oninput = (e) => { filter.q = e.target.value; render(); };
  $('b-new').onclick = () => newFolder(null);
  $('b-imp').onclick = importSsh;
  $('b-ans').onclick = updateFromAnsible;
  $('b-rules').onclick = sshRules;
  $('b-crt').onclick = importSecureCrt;
  $('b-claude').onclick = () => openClaude('claude', 'claude');
  $('b-nau').onclick = () => openClaude(providerCmd('nauclaude'), 'nauclaude');
  $('b-shell').onclick = openShell;
  $('b-k').onclick = openPalette;
  $('b-set').onclick = () => permissionsPanel(false);
  $('b-file').onclick = pickFiles;
  $('b-shot').onclick = () => pasteScreenshot().then((ok) => { if (!ok) note('Картинку из буфера получить не удалось.' + shotErr + ' Win+Shift+S копирует в буфер; если уже копировали — пришлите этот текст.', 15000); });
  $('note').onclick = async () => { if (window.getSelection().toString()) return; if (await copyText($('note').textContent)) $('note').style.borderColor = '#4cc9b0'; };
  $('terms').addEventListener('dragover', (e) => { e.preventDefault(); });
  $('terms').addEventListener('drop', (e) => { e.preventDefault(); if (e.dataTransfer.files.length) attachFiles([...e.dataTransfer.files]); });
  $('m-hosts').onclick = () => setMode('hosts'); $('m-claude').onclick = () => setMode('claude');
  $('sq').oninput = (e) => { sessionQ = e.target.value; renderSessions(); };
  $('b-proj').onclick = () => addProjectFrom('');
  $('b-rescan').onclick = scanSessions;
  if (state.ui.mode === 'claude') setMode('claude');
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); }
    else if (e.key === '/' && !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName) && !document.activeElement?.classList.contains('xterm-helper-textarea')) { e.preventDefault(); $('q').focus(); }
  });
  new ResizeObserver(() => { if (activeTab) try { activeTab.fit.fit(); } catch (e) { /* hidden */ } }).observe($('terms'));
  if (!Object.keys(state.hosts).length) note('Начните с «Импорт ssh»: хосты возьмутся из вашего ~/.ssh/config.', 10000);
}
main().catch((e) => note('Ошибка запуска: ' + e.message, 15000));
