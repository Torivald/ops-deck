'use strict';
const { sshconfig: SSH, tree: T, sessions: S, inventory: INV, securecrt: CRT, broker: BRK, providers: PV, claudecfg: CC, update: UPD, version: APP_VERSION, localmodels: LM, identity: ID, importer: M, otherclients: OC, usage: US, integrations: IG, gitlab: GL, workday: WD, jira: JR, github: GHB, snippets: SN, sessionlog: SL, components: CMP, docker: DK, ansible: AN } = window.OpsCore;
const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const STATE_PATH = '~/.ops-deck/state.json';

let desktop = null;
let state = T.emptyState();
let filter = { q: '', tags: [], fav: false };
let isWin = false;
let saveTimer = null;
const tabs = []; window.__tabs = tabs;
let dockTab = null;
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
function dialog({ title, text, value, ok = 'OK', danger = false, secret = false }) {
  return new Promise((resolve) => {
    const wrap = el('div'); wrap.style.cssText = 'position:fixed;inset:0;background:rgba(5,6,8,.62);display:flex;justify-content:center;padding-top:140px;z-index:80';
    const box = el('div'); box.style.cssText = 'width:440px;max-width:92%;height:fit-content;background:#161a21;border:1px solid #2f3645;border-radius:14px;box-shadow:0 20px 60px rgba(0,0,0,.5);padding:18px;display:flex;flex-direction:column;gap:10px';
    box.appendChild(el('div', '', title)).style.fontWeight = '600';
    if (text) box.appendChild(el('div', '', text)).style.color = 'var(--muted)';
    let input = null;
    if (value !== undefined) { input = el('input'); input.value = value; if (secret) { input.type = 'password'; input.autocomplete = 'off'; } input.setAttribute('aria-label', title); box.appendChild(input); }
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
  if (r.virtual) return emptyMenu(true);
  desktop.Menu.popup([
    { label: 'Новый подсписок…', click: () => newFolder(r.id) },
    { label: 'Переименовать…', click: async () => { const n = await dialog({ title: 'Переименовать', value: r.name, ok: 'Сохранить' }); if (n) { T.renameFolder(state, r.id, n); save(); render(); } } },
    { type: 'separator' },
    { label: 'Свернуть всё', click: () => { T.setAllCollapsed(state, true); save(); render(); } },
    { label: 'Развернуть всё', click: () => { T.setAllCollapsed(state, false); save(); render(); } },
    { type: 'separator' },
    { label: 'Удалить папку (хосты останутся)', click: async () => { if (await dialog({ title: 'Удалить «' + r.name + '»?', text: 'Папка и её подпапки будут удалены. Сами хосты останутся в разделе «Без списка».', ok: 'Удалить папку', danger: true })) { T.deleteFolder(state, r.id); save(); render(); } } },
    { label: 'Удалить папку вместе с хостами (' + T.hostsIn(state, r.id).length + ')', click: async () => { const n = T.hostsIn(state, r.id).length; if (await dialog({ title: 'Удалить «' + r.name + '» и хосты?', text: 'Будут удалены папка, подпапки и ' + n + ' хост(ов) из Ops Deck. Файлы ~/.ssh/config, ansible и SecureCRT не меняются; повторный импорт вернёт их.', ok: 'Удалить всё', danger: true })) { T.deleteFolderWithHosts(state, r.id); save(); render(); note('Удалено хостов: ' + n); } } },
  ]).catch(() => {});
}
function emptyMenu(loose) {
  const lc = T.looseHosts(state).length;
  desktop.Menu.popup([
    ...(loose ? [
      { label: 'Удалить хосты…', click: () => deleteHostsDialog('') },
      { label: 'Удалить все хосты без списка (' + lc + ')', enabled: lc > 0, click: async () => { if (await dialog({ title: 'Удалить ' + lc + ' хост(ов) без списка?', text: 'Хосты исчезнут из Ops Deck. Файлы ~/.ssh/config, ansible и SecureCRT не меняются; повторный импорт вернёт их.', ok: 'Удалить всё', danger: true })) { T.deleteHosts(state, T.looseHosts(state)); save(); render(); note('Удалено хостов: ' + lc); } } },
      { type: 'separator' },
    ] : []),
    { label: 'Новая папка…', click: () => newFolder(null) },
    { label: 'Свернуть всё', click: () => { T.setAllCollapsed(state, true); save(); render(); } },
    { label: 'Развернуть всё', click: () => { T.setAllCollapsed(state, false); save(); render(); } },
    { type: 'separator' },
    { label: 'Импорт из ~/.ssh/config', click: importSsh },
    { label: 'Обновить из ansible…', click: updateFromAnsible },
    { label: 'SSH-правила (маски, knock)…', click: sshRules },
    { label: 'Импорт из SecureCRT…', click: importSecureCrt },
    { type: 'separator' },
    { label: 'Доступ Claude к хостам…', click: () => grantDialog('') },
  ]).catch(() => {});
}
function hostMenu(r) {
  const h = state.hosts[r.alias];
  const tagItem = (t) => ({ label: 'Тег: ' + t, type: 'checkbox', checked: h.tags.includes(t), click: () => { h.tags = h.tags.includes(t) ? h.tags.filter((x) => x !== t) : [...h.tags, t]; save(); render(); } });
  const items = [
    { label: 'Открыть SSH', click: () => openSsh(r.alias) },
    { label: 'Открыть в VS Code (Remote-SSH)…', click: () => openHostInCode(r.alias) },
    { label: 'Дать Claude доступ…', click: () => grantDialog(r.alias) },
    { label: h.fav ? 'Убрать из избранного' : 'В избранное', click: () => { h.fav = !h.fav; save(); render(); } },
    { type: 'separator' }, tagItem('prod'), tagItem('dev'), tagItem('личное'),
  ];
  items.push({ type: 'separator' }, { label: 'Интеграции хоста…', click: () => bindDialog(state.hosts[r.alias] = state.hosts[r.alias] || {}, 'Интеграции для «' + r.alias + '»') }, { label: 'Забыть сохранённый пароль', click: async () => { await deleteToken(hostSecretId(r.alias)); note('Пароль для «' + r.alias + '» удалён.'); } }, { label: 'Удалить хост…', click: async () => { if (await dialog({ title: 'Удалить «' + r.alias + '»?', text: 'Хост исчезнет из всех списков Ops Deck. Файлы ~/.ssh/config, ansible и SecureCRT не меняются; повторный импорт вернёт его.', ok: 'Удалить', danger: true })) { T.deleteHosts(state, [r.alias]); save(); render(); } } });
  if (r.folderId) items.push({ label: 'Убрать из этого списка', click: () => { T.removeHostRef(state, r.alias, r.folderId); save(); render(); } });
  desktop.Menu.popup(items).catch(() => {});
}

/* ---------- import from ~/.ssh/config ---------- */
function deleteHostsDialog(prefill) {
  return modal((box, close) => {
    box.appendChild(el('div', '', 'Удалить хосты')).style.fontWeight = '600';
    box.appendChild(el('div', '', 'Отметьте хосты, которые нужно убрать из Ops Deck. Ваши ssh-config, ansible и SecureCRT не меняются; повторный импорт вернёт их.')).style.cssText = 'color:var(--muted);font-size:12px';
    const f = el('input'); f.placeholder = 'Фильтр по имени или адресу'; f.value = prefill || ''; f.setAttribute('aria-label', 'Фильтр'); box.appendChild(f);
    const bar = el('div'); bar.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap'; box.appendChild(bar);
    const list = el('div'); list.style.cssText = 'max-height:340px;overflow:auto;border:1px solid var(--line);border-radius:8px;padding:4px'; box.appendChild(list);
    const sel = new Set(); let shown = [];
    const del = el('button', 'btn primary', 'Удалить выбранные (0)'); del.style.cssText = 'background:#ff8a80;border-color:#ff8a80';
    const draw = () => {
      const q = f.value.trim().toLowerCase();
      shown = Object.entries(state.hosts).filter(([a, h]) => !q || (a + ' ' + (h.hostName || '')).toLowerCase().includes(q)).map(([a]) => a).sort((x, y) => x.localeCompare(y));
      list.textContent = '';
      for (const a of shown.slice(0, 500)) {
        const row = el('label'); row.style.cssText = 'display:flex;align-items:center;gap:6px;padding:3px 6px;border-radius:6px;cursor:pointer';
        const c = el('input'); c.type = 'checkbox'; c.checked = sel.has(a); c.onchange = () => { if (c.checked) sel.add(a); else sel.delete(a); upd(); };
        const t = el('span', 'mono', a); t.style.fontSize = '12px'; row.append(c, t); list.appendChild(row);
      }
      if (shown.length > 500) list.appendChild(el('div', '', '… ещё ' + (shown.length - 500) + ' — уточните фильтр')).style.cssText = 'color:var(--muted);padding:6px';
      if (!shown.length) list.appendChild(el('div', '', 'Ничего не найдено')).style.cssText = 'color:var(--muted);padding:6px';
      upd();
    };
    const upd = () => { del.textContent = 'Удалить выбранные (' + sel.size + ')'; del.disabled = !sel.size; };
    const mk = (l, fn) => { const b = el('button', 'btn', l); b.onclick = fn; bar.appendChild(b); };
    mk('Отметить все показанные', () => { shown.forEach((a) => sel.add(a)); draw(); });
    mk('Снять отметки', () => { sel.clear(); draw(); });
    mk('Отметить имена-IP', () => { for (const a of Object.keys(state.hosts)) if (/^\d{1,3}(\.\d{1,3}){3}$/.test(a)) sel.add(a); f.value = '.'; draw(); });
    f.oninput = draw;
    const row = el('div'); row.style.cssText = 'display:flex;gap:8px;justify-content:flex-end';
    const no = el('button', 'btn', 'Отмена'); no.onclick = () => close();
    del.onclick = async () => { const n = sel.size; if (!n) return; if (await dialog({ title: 'Удалить ' + n + ' хост(ов)?', text: 'Вернуть хосты можно повторным импортом.', ok: 'Удалить', danger: true })) { T.deleteHosts(state, [...sel]); save(); render(); close(); note('Удалено хостов: ' + n); } };
    row.append(no, del); box.appendChild(row); draw(); f.focus();
  }, 560);
}

async function importSsh() {
  try {
    const entries = await sshEntries();
    const recs = []; let masks = 0;
    for (const e of entries) for (const alias of e.patterns) {
      if (/[*?!]/.test(alias)) { masks++; continue; }
      const o = e.options;
      recs.push({ alias, hostName: o.hostname, user: o.user, port: o.port ? +o.port : undefined, proxyJump: o.proxyjump, keyFile: o.identityfile, origin: 'ssh-config', folder: 'Из ssh-config' });
    }
    const r = M.importRecords(T, state, recs);
    save(); render();
    note(`ssh-config: хостов ${recs.length} (новых ${r.added}, объединено с уже известными ${r.merged}); масок ${masks} остаются в конфиге и применяются сами.` + (r.review ? ' К проверке: ' + r.review + ' (Хосты ▾ → «Проверить совпадения»).' : ''), 12000);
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
  shotErr += isWin ? ' нативный способ не сработал' : ' нет изображения в буфере или не установлен wl-clipboard (Wayland) / xclip (X11)';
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
// Selected text from one terminal goes to another one as a paste (never with Enter, so the user checks it first).
function sendSelection(from, to, what) {
  const t = from && from.term.hasSelection() ? from.term.getSelection() : '';
  if (!t.trim()) return note('Сначала выделите текст в ' + what.from + '.');
  if (!to || !to.alive) return note('Нет открытого терминала: ' + what.to + '.');
  to.term.paste(t.replace(/\s+$/, '')); note('Отправлено: ' + what.to + ' (Enter не нажат).');
}
const toClaude = () => sendSelection(activeTab && !activeTab.docked ? activeTab : null, dockTab, { from: 'терминале хоста', to: 'Claude рядом' });
const toConsole = () => sendSelection(dockTab, activeTab && !activeTab.docked ? activeTab : null, { from: 'окне Claude', to: 'терминал хоста' });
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
function addTab(title, kind, candidates, cwd, lineFor, opts) {
  const host = el('div', 'term'); $('terms').appendChild(host);
  const term = new Terminal({ fontFamily: "'JetBrains Mono', monospace", fontSize: 13, cursorBlink: true, scrollback: 5000, theme: { background: '#0b0d11', foreground: '#d3d8e2', cursor: '#4cc9b0' } });
  const fit = new FitAddon.FitAddon(); term.loadAddon(fit); term.open(host);
  const tab = { id: Math.random().toString(36).slice(2), title, kind, host, term, fit, pty: null, alive: true, got: false };
  tab.projKey = kind === 'claude' ? S.projectKey(cwd) : null; tab.projDir = cwd || '';
  tabs.push(tab);
  if (opts && opts.dock) { tab.docked = true; dockTab = tab; $('dockbody').appendChild(host); state.ui.dockOn = true; syncDock(); } else activate(tab);
  try { fit.fit(); } catch (e) { /* ignore */ }
  term.attachCustomKeyEventHandler((ev) => {
    if (ev.type !== 'keydown' || !ev.ctrlKey) return true;
    const k = ev.key.toLowerCase();
    if (ev.shiftKey && k === 'l') { (tab.docked ? toConsole : toClaude)(); return false; }
    if (ev.shiftKey && k === 'd') { toggleDock(); return false; }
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
      ...(dockTab && state.ui.dockOn ? [{ label: tab.docked ? 'Выделенное → в терминал хоста  (Ctrl+Shift+L)' : 'Выделенное → в Claude рядом  (Ctrl+Shift+L)', enabled: term.hasSelection(), click: tab.docked ? toConsole : toClaude }] : []),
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
    p.onData((d) => {
      tab.got = true; term.write(d);
      if (tab.sshAlias && cfg().sessionLog) logSession(tab, d);
      if (tab.sshAlias && !tab.resolveAsked) {
        tab.buf = ((tab.buf || '') + d).slice(-800);
        if (/Could not resolve hostname|Name or service not known|Temporary failure in name resolution/i.test(tab.buf)) { tab.resolveAsked = true; setTimeout(() => resolveFix(tab), 700); }
      }
      if (tab.sshAlias && !tab.pwAsked && /(?:^|\n|\r)[^\n\r]*[Pp]assword(?: for [^:]+)?:\s*$/.test(d)) { tab.pwAsked = true; setTimeout(() => answerPasswordPrompt(tab), 150); }
    });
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
  const tabs = window.__tabs.filter((t) => !t.docked);
  return state.ui.mode === 'claude' ? tabs.filter((t) => t.kind === 'claude' && (selProj === null || t.projKey === selProj)) : tabs.filter((t) => t.kind !== 'claude');
}
function showTab(tab) {
  activeTab = tab;
  for (const t of tabs) if (!t.docked) t.host.classList.toggle('on', t === tab);
  syncDock();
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
  if (dockTab === tab) { dockTab = null; syncDock(); }
  if (activeTab === tab) activeTab = null;
  pickVisible(); if (state.ui.mode === 'claude') renderSessions();
}
/* ---------- Web tabs (standalone shell only; elsewhere the link opens in the system browser) ---------- */
function openWebTab(url, title, key) {
  if (!/^https?:\/\//i.test(String(url || ''))) return note('Не открываю: адрес должен начинаться с http:// или https://');
  if (!desktop.shell) return openUrl(url);
  const have = tabs.find((t) => t.kind === 'web' && t.url === url); if (have) return activate(have);
  const host = el('div', 'term'); $('terms').appendChild(host);
  const wrap = el('div'); wrap.style.cssText = 'position:absolute;inset:0;display:flex;flex-direction:column;background:#0b0d11'; host.appendChild(wrap);
  const bar = el('div'); bar.style.cssText = 'display:flex;gap:6px;align-items:center;padding:4px 0'; wrap.appendChild(bar);
  const wv = document.createElement('webview'); wv.setAttribute('partition', 'persist:web-' + String(key || 'default').replace(/[^\w.-]/g, '_')); wv.setAttribute('src', url); wv.style.cssText = 'flex:1;min-height:0;background:#fff;border-radius:6px'; wrap.appendChild(wv);
  const addr = el('input'); addr.value = url; addr.readOnly = true; addr.style.cssText = fieldCss + ';flex:1;font-size:12px';
  const mk = (t, tip, f) => { const b = el('button', 'btn', t); b.title = tip; b.style.padding = '2px 9px'; b.onclick = f; bar.appendChild(b); };
  mk('←', 'Назад', () => { try { wv.canGoBack() && wv.goBack(); } catch (e) { /* not ready */ } });
  mk('→', 'Вперёд', () => { try { wv.canGoForward() && wv.goForward(); } catch (e) { /* not ready */ } });
  mk('⟳', 'Обновить', () => { try { wv.reload(); } catch (e) { /* not ready */ } });
  bar.appendChild(addr);
  mk('В браузере', 'Открыть эту страницу в системном браузере', () => openUrl(addr.value));
  wv.addEventListener('did-navigate', (e) => { addr.value = e.url; }); wv.addEventListener('did-navigate-in-page', (e) => { if (e.isMainFrame) addr.value = e.url; });
  const stub = { dispose() { }, focus() { try { wv.focus(); } catch (e) { /* not ready */ } }, paste() { }, hasSelection: () => false, getSelection: () => '', write() { }, clear() { } };
  const tab = { id: Math.random().toString(36).slice(2), title: title || 'web', kind: 'web', host, term: stub, fit: { fit() { } }, pty: null, alive: true, got: true, url };
  tabs.push(tab); activate(tab);
}
const webKey = (i) => i.id;

/* ---------- Session log (opt-in, local only) ---------- */
// What the terminal showed, without colours, appended every few seconds to ~/.ops-deck/logs/<host>-<date>.log
function logSession(tab, d) {
  tab.logBuf = (tab.logBuf || '') + String(d);
  if (tab.logTimer) return;
  tab.logTimer = setTimeout(async () => {
    tab.logTimer = null; const text = SL.prepare(tab.logBuf || '', { maskSecrets: cfg().logMask !== false }); tab.logBuf = ''; if (!text) return;
    try {
      const dir = await opsPath('logs'); await desktop.fs.mkdir(dir, { recursive: true });
      const f = dir + (isWin ? '\\' : '/') + String(tab.sshAlias).replace(/[^\w.-]/g, '_') + '-' + WD.localDay(Date.now()) + '.log';
      const fresh = !(await desktop.fs.exists(f)); await desktop.fs.appendFile(f, text, 'utf8'); if (fresh && !isWin) await runCmd('chmod', ['600', f]);
    } catch (e) { /* the log must never break the terminal */ }
  }, 2500);
}

/* ---------- SSH tunnel (local port forward) ---------- */
async function tunnelDialog() {
  const names = Object.keys(state.hosts || {}).sort(); if (!names.length) return note('Нет хостов.');
  const alias = await pickFrom('Через какой хост открыть туннель?', names); if (!alias) return;
  const spec = await dialog({ title: 'Туннель через ' + alias, text: 'Формат: локальный_порт:адрес:порт, например 5433:localhost:5432. Слушает только 127.0.0.1 этого компьютера.', value: '', ok: 'Открыть' }); if (!spec) return;
  const m = /^(\d{1,5}):([A-Za-z0-9_.-]+):(\d{1,5})$/.exec(spec.trim());
  if (!m || +m[1] < 1 || +m[1] > 65535 || +m[3] < 1 || +m[3] > 65535) return note('Не похоже на локальный_порт:адрес:порт.', 8000);
  if (+m[1] < 1024 && !(await confirmBox('Порт ниже 1024', ['Для него обычно нужны права администратора.'], 'Всё равно открыть'))) return;
  if (!(await confirmBox('Открыть туннель?', ['127.0.0.1:' + m[1] + ' → ' + m[2] + ':' + m[3] + ' через ' + alias, 'Работает, пока открыта вкладка «tunnel». Закройте вкладку, чтобы остановить.'], 'Открыть'))) return;
  await openSsh(alias, null, { spec: '127.0.0.1:' + m[1] + ':' + m[2] + ':' + m[3], local: m[1] });
}

/* ---------- File copy to / from a host (scp in a terminal tab, so key and password prompts work) ---------- */
async function copyFileDialog() {
  const names = Object.keys(state.hosts || {}).sort(); if (!names.length) return note('Нет хостов.');
  const alias = await pickFrom('С каким хостом обменяться файлом?', names); if (!alias) return;
  const dir = await pickFrom('Направление', ['На хост (загрузить)', 'С хоста (скачать)']); if (!dir) return;
  const up = dir.startsWith('На');
  const local = await dialog({ title: up ? 'Локальный файл или папка' : 'Куда сохранить локально', text: up ? 'Полный путь на этом компьютере.' : 'Полный путь папки или файла на этом компьютере.', value: '', ok: 'Дальше' }); if (!local) return;
  const remote = await dialog({ title: up ? 'Куда положить на ' + alias : 'Что скачать с ' + alias, text: 'Путь на хосте, например /tmp/ или /var/log/syslog.', value: up ? '/tmp/' : '', ok: 'Дальше' }); if (!remote) return;
  if (/[\r\n]/.test(local + remote)) return note('В пути нельзя переводы строк.');
  const tool = await pickFrom('Чем копировать?', ['scp (просто и надёжно)', 'rsync (только изменения, докачка)', 'rsync: пробный запуск, ничего не меняет']); if (!tool) return;
  const useRsync = tool.startsWith('rsync'); const dry = tool.includes('пробный');
  if (!(await ensureComponent(useRsync ? 'rsync' : 'scp', useRsync ? 'Для rsync нужна программа rsync и на этом компьютере, и на хосте.' : undefined))) return;
  const recursive = /[\\/]$/.test(local) || (!up && /\/$/.test(remote));
  const from = up ? q(local) : q(alias + ':' + remote), to = up ? q(alias + ':' + remote) : q(local);
  const args = useRsync ? ['rsync', '-avh', '--progress', ...(dry ? ['--dry-run'] : []), from, to] : ['scp', ...(recursive ? ['-r'] : []), from, to];
  if (!(await confirmBox(dry ? 'Пробный запуск rsync' : 'Скопировать файл?', [up ? local + '  →  ' + alias + ':' + remote : alias + ':' + remote + '  →  ' + local, 'Команда: ' + args.join(' '), 'Откроется терминал: пароль или ключ спросит он сам.'], dry ? 'Показать, что изменится' : 'Копировать'))) return;
  const line = args.join(' ');
  const tb = addTab((useRsync ? 'rsync · ' : 'scp · ') + alias, 'scp', shellCandidates(), undefined, () => line); tb.sshAlias = null;
}

/* ---------- Docker panel: this computer or any host over ssh (docker runs on the host, no open daemon port) ---------- */
async function dockerRun(target, argv) {
  const r = target === '' ? await runCmd(argv[0], argv.slice(1)) : await runCmd('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', target, DK.shellLine(argv)]);
  return r;
}
async function dockerGuard(target, kind, what) {
  const p = DK.policy(kind, target ? state.hosts[target] : null);
  if (p.level === 'free') return true;
  const where = target || 'этот компьютер';
  if (!(await confirmBox(p.level === 'strong' ? 'Опасное действие на PROD' : 'Подтвердите действие', [what, 'Где: ' + where + (p.reason.startsWith('prod') ? '  (хост с тегом prod)' : '')], 'Выполнить'))) return false;
  if (p.level === 'strong') { const w = await dialog({ title: 'Введите prod для подтверждения', text: what + ' на ' + where, value: '', ok: 'Подтвердить', danger: true }); return w && w.trim() === 'prod'; }
  return true;
}
function dockerSpark(arr, key, max) {
  const w = 120, h = 24; const vals = (arr || []).map((x) => x[key]); const m = max || Math.max(1, ...vals);
  const pts = vals.map((v, i) => (vals.length < 2 ? 0 : (i / (vals.length - 1)) * w).toFixed(1) + ',' + (h - Math.min(1, v / m) * (h - 2) - 1).toFixed(1)).join(' ');
  return '<svg width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '" style="background:#0b0d11;border-radius:4px"><polyline fill="none" stroke="#4cc9b0" stroke-width="1.5" points="' + pts + '"/></svg>';
}
async function dockerDialog(startTarget) {
  let target = startTarget || ''; let list = []; let fstate = 'all'; let ftext = ''; let grouped = true; let sel = null; let view = 'logs';
  let checkedLocal = false; let logs = []; let logFilter = { text: '', levels: null }; let follow = false; let since = ''; let hist = {}; let timer = null; let statsMap = {};
  return modal((box, close) => {
    box.style.cssText += ';min-height:70vh';
    const top = el('div'); top.style.cssText = 'display:flex;gap:8px;align-items:center;flex-wrap:wrap'; box.appendChild(top);
    const targetBtn = el('button', 'btn', '⌂ ' + (target || 'Этот компьютер') + ' ▾');
    targetBtn.onclick = async () => { const names = ['Этот компьютер', ...Object.keys(state.hosts || {}).sort()]; const p = await pickFrom('Где смотреть Docker?', names); if (p === null || p === undefined) return; target = p === 'Этот компьютер' ? '' : p; targetBtn.textContent = '⌂ ' + (target || 'Этот компьютер') + ' ▾'; sel = null; await load(); };
    const search = el('input'); search.placeholder = 'Поиск: имя, образ, проект, порт'; search.style.cssText = 'flex:1;min-width:160px'; search.oninput = () => { ftext = search.value; draw(); };
    const stSel = el('select'); for (const [v, t] of [['all', 'Все'], ['running', 'Работают'], ['exited', 'Остановлены'], ['paused', 'На паузе']]) { const o = el('option', '', t); o.value = v; stSel.appendChild(o); } stSel.onchange = () => { fstate = stSel.value; draw(); };
    const grpBtn = el('button', 'btn', 'Проекты: вкл'); grpBtn.onclick = () => { grouped = !grouped; grpBtn.textContent = 'Проекты: ' + (grouped ? 'вкл' : 'выкл'); draw(); };
    const refresh = el('button', 'btn', '⟳'); refresh.title = 'Обновить'; refresh.onclick = () => load();
    top.append(targetBtn, search, stSel, grpBtn, refresh);
    const msg = el('div', '', ''); msg.style.cssText = 'font-size:12px;color:var(--muted)'; box.appendChild(msg);
    const listBox = el('div'); listBox.style.cssText = 'display:flex;flex-direction:column;gap:4px;max-height:34vh;overflow:auto;border:1px solid #2a3040;border-radius:8px;padding:6px'; box.appendChild(listBox);
    const tabsRow = el('div'); tabsRow.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;align-items:center'; box.appendChild(tabsRow);
    const detail = el('div'); detail.style.cssText = 'flex:1;display:flex;flex-direction:column;gap:6px;min-height:220px'; box.appendChild(detail);
    const foot = el('div'); foot.style.cssText = 'display:flex;gap:8px;justify-content:space-between'; box.appendChild(foot);
    const inv = el('div'); inv.style.cssText = 'display:flex;gap:6px'; for (const [t, f] of [['Образы', () => dockerList('images')], ['Тома', () => dockerList('volumes')], ['Сети', () => dockerList('networks')], ['События', () => dockerList('events')]]) { const b = el('button', 'btn', t); b.onclick = f; inv.appendChild(b); }
    const cl = el('button', 'btn', 'Закрыть'); cl.onclick = () => { stop(); close(null); };
    foot.append(inv, cl);
    const stop = () => { if (timer) { clearInterval(timer); timer = null; } };
    async function load() {
      msg.textContent = 'Загружаю…';
      if (target === '' && !checkedLocal) { checkedLocal = true; await ensureComponent('docker', 'Для панели на этом компьютере нужен docker.'); }
      const r = await dockerRun(target, DK.cmd('ps'));
      if (!r.out.trim() && r.err.trim()) { list = []; msg.textContent = 'Не получилось: ' + firstLine(r.err) + (target ? ' (в фоне нужен вход по ключу)' : ''); draw(); return; }
      list = DK.parsePs(r.out); msg.textContent = list.length + ' контейнеров, работают: ' + list.filter((c) => c.state === 'running').length; draw();
    }
    function act(c, kind, label) {
      return async () => {
        if (!(await dockerGuard(target, kind, label + ': ' + c.name))) return;
        const r = await dockerRun(target, DK.cmd(kind, { id: c.name }));
        note((r.err && !r.out ? 'Ошибка: ' + firstLine(r.err) : label + ': готово'), 6000); await load();
      };
    }
    function rowFor(c) {
      const r = el('div'); r.style.cssText = 'display:flex;gap:8px;align-items:center;padding:4px 6px;border-radius:6px;cursor:pointer;' + (sel === c.name ? 'background:#1f2633' : '');
      const dot = el('span', 'dot'); dot.style.background = c.state === 'running' ? (c.health === 'unhealthy' ? '#ff8a80' : '#4cc9b0') : c.state === 'paused' ? '#e6c07b' : '#6b7385'; r.appendChild(dot);
      const nm = el('span', 'name', c.name); nm.style.cssText = 'min-width:150px;font-weight:600'; r.appendChild(nm);
      const im = el('span', 'n', c.image); im.style.cssText = 'flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--muted)'; r.appendChild(im);
      r.appendChild(el('span', 'tag', c.state + (c.health ? ' · ' + c.health : '')));
      const st = statsMap[c.name]; if (st) r.appendChild(el('span', 'n', 'CPU ' + st.cpu.toFixed(1) + '%  ' + DK.fmtBytes(st.mem)));
      const ports = el('span', 'n', c.ports.length > 40 ? c.ports.slice(0, 40) + '…' : c.ports); r.appendChild(ports);
      const mk = (t, tip, f) => { const b = el('button', 'btn', t); b.title = tip; b.style.padding = '2px 8px'; b.onclick = (e) => { e.stopPropagation(); f(); }; r.appendChild(b); };
      if (c.state === 'running') { mk('⏹', 'Остановить', act(c, 'stop', 'Остановить')); mk('↻', 'Перезапустить', act(c, 'restart', 'Перезапустить')); mk('>_', 'Открыть оболочку в контейнере', () => dockerShell(c)); }
      else mk('▶', 'Запустить', act(c, 'start', 'Запустить'));
      mk('🗑', 'Удалить', act(c, 'rm', 'Удалить контейнер'));
      r.onclick = () => { sel = c.name; draw(); showDetail(); };
      return r;
    }
    function draw() {
      listBox.textContent = '';
      const items = DK.filterContainers(list, { state: fstate, text: ftext });
      if (!items.length) listBox.appendChild(el('div', 'n', 'Ничего не найдено.'));
      if (!grouped) for (const c of items) listBox.appendChild(rowFor(c));
      else for (const g of DK.groupByProject(items)) {
        const hd = el('div'); hd.style.cssText = 'display:flex;gap:8px;align-items:center;margin-top:4px'; hd.appendChild(el('b', '', g.project || 'Без compose-проекта')); hd.appendChild(el('span', 'n', g.running + '/' + g.items.length));
        if (g.project) for (const [t, k, lb] of [['▶ up', 'composeUp', 'Поднять проект'], ['⟳', 'composeRestart', 'Перезапустить проект'], ['⬇ pull', 'composePull', 'Скачать образы проекта'], ['⏹ down', 'composeDown', 'Остановить и удалить проект']]) { const b = el('button', 'btn', t); b.style.padding = '1px 8px'; b.onclick = async () => { if (!(await dockerGuard(target, k, lb + ': ' + g.project))) return; msg.textContent = lb + '…'; const r = await dockerRun(target, DK.cmd(k, { project: g.project })); note(r.err && !r.out ? firstLine(r.err) : lb + ': готово', 8000); await load(); }; hd.appendChild(b); }
        listBox.appendChild(hd); for (const c of g.items) listBox.appendChild(rowFor(c));
      }
    }
    async function dockerShell(c) {
      if (!(await dockerGuard(target, 'exec', 'Открыть оболочку в ' + c.name))) return;
      const line = target ? 'ssh -t ' + target + ' ' + DK.q(DK.shellLine(DK.cmd('exec', { id: c.name, shell: 'sh -c "command -v bash >/dev/null && exec bash || exec sh"' }))) : DK.shellLine(DK.cmd('exec', { id: c.name })).replace(/'/g, '');
      const tb = addTab('docker · ' + c.name, 'scp', shellCandidates(), undefined, () => line); tb.sshAlias = null; stop(); close(null);
    }
    function showDetail() {
      stop(); tabsRow.textContent = ''; detail.textContent = ''; if (!sel) return;
      for (const [v, t] of [['logs', 'Логи'], ['stats', 'Нагрузка'], ['inspect', 'Inspect'], ['exec', 'Команда']]) { const b = el('button', 'tab pin' + (view === v ? ' on' : ''), t); b.onclick = () => { view = v; showDetail(); }; tabsRow.appendChild(b); }
      if (view === 'logs') logsView(); else if (view === 'stats') statsView(); else if (view === 'inspect') inspectView(); else execView();
    }
    function logsView() {
      const bar = el('div'); bar.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;align-items:center'; detail.appendChild(bar);
      const f = el('input'); f.placeholder = 'Поиск в логе'; f.value = logFilter.text; f.oninput = () => { logFilter.text = f.value; paint(); };
      const lv = el('select'); for (const [v, t] of [['', 'Все уровни'], ['error', 'Только ошибки'], ['error,warn', 'Ошибки и предупреждения']]) { const o = el('option', '', t); o.value = v; lv.appendChild(o); } lv.onchange = () => { logFilter.levels = lv.value ? lv.value.split(',') : null; paint(); };
      const sn = el('select'); for (const [v, t] of [['', 'Последние 500'], ['10m', 'За 10 минут'], ['1h', 'За час'], ['24h', 'За сутки']]) { const o = el('option', '', t); o.value = v; sn.appendChild(o); } sn.value = since; sn.onchange = () => { since = sn.value; pull(); };
      const fo = el('button', 'btn' + (follow ? ' primary' : ''), follow ? '● Следить' : '○ Следить'); fo.onclick = () => { follow = !follow; showDetail(); };
      const sv = el('button', 'btn', 'Сохранить в файл'); sv.onclick = async () => { const p = await dialog({ title: 'Путь файла для лога', text: 'Полный путь на этом компьютере.', value: '', ok: 'Сохранить' }); if (!p) return; try { await desktop.fs.writeFile(p.trim(), logs.map((l) => (l.ts ? l.ts + ' ' : '') + l.msg).join('\n'), 'utf8'); note('Лог сохранён.'); } catch (e) { note('Не сохранилось: ' + e.message, 8000); } };
      bar.append(f, lv, sn, fo, sv);
      const out = el('pre'); out.style.cssText = 'flex:1;overflow:auto;background:#0b0d11;border-radius:8px;padding:8px;margin:0;font-size:12px;max-height:34vh;white-space:pre-wrap'; detail.appendChild(out);
      function paint() { out.textContent = ''; for (const l of DK.filterLogs(logs, logFilter)) { const s = el('div', '', (l.ts ? l.ts.slice(11, 23) + '  ' : '') + l.msg); if (l.level === 'error') s.style.color = '#ff8a80'; else if (l.level === 'warn') s.style.color = '#e6c07b'; out.appendChild(s); } out.scrollTop = out.scrollHeight; }
      async function pull() { const r = await dockerRun(target, DK.cmd('logs', { id: sel, since, tail: 500 })); logs = (r.out + (r.err || '')).split(/\r?\n/).filter(Boolean).map(DK.parseLogLine); paint(); }
      pull(); if (follow) timer = setInterval(pull, 2000);
    }
    function statsView() {
      const t = el('div'); detail.appendChild(t);
      async function tick() {
        const r = await dockerRun(target, DK.cmd('stats')); const s = DK.parseStats(r.out); statsMap = {}; for (const x of s) statsMap[x.name] = x; DK.pushStats(hist, s, Date.now());
        t.textContent = ''; const names = list.filter((c) => statsMap[c.name]).map((c) => c.name);
        for (const n of names) { const x = statsMap[n]; const row = el('div'); row.style.cssText = 'display:flex;gap:10px;align-items:center;padding:3px 0;' + (n === sel ? 'font-weight:600' : ''); row.appendChild(el('span', '', n)).style.minWidth = '150px'; const g = el('span'); g.innerHTML = dockerSpark(hist[n], 'cpu', 100); row.appendChild(g); row.appendChild(el('span', 'n', 'CPU ' + x.cpu.toFixed(1) + '%')); const g2 = el('span'); g2.innerHTML = dockerSpark(hist[n], 'mem', x.memLimit); row.appendChild(g2); row.appendChild(el('span', 'n', DK.fmtBytes(x.mem) + ' / ' + DK.fmtBytes(x.memLimit))); row.appendChild(el('span', 'n', 'сеть ↓' + DK.fmtBytes(x.netIn) + ' ↑' + DK.fmtBytes(x.netOut))); row.appendChild(el('span', 'n', 'диск ' + DK.fmtBytes(x.blkIn) + '/' + DK.fmtBytes(x.blkOut))); t.appendChild(row); }
        if (!names.length) t.appendChild(el('div', 'n', 'Нет работающих контейнеров.')); t.appendChild(el('div', 'n', 'График за последние 5 минут, только в памяти: на диск ничего не пишется.'));
      }
      tick(); timer = setInterval(tick, 2000);
    }
    async function inspectView() { const pre = el('pre'); pre.style.cssText = 'overflow:auto;background:#0b0d11;border-radius:8px;padding:8px;margin:0;font-size:12px;max-height:40vh'; pre.textContent = 'Загружаю…'; detail.appendChild(pre); const r = await dockerRun(target, DK.cmd('inspect', { id: sel })); pre.textContent = r.out || r.err; }
    function execView() {
      const i = el('input'); i.placeholder = 'Команда внутри контейнера, например: ls -la /app'; detail.appendChild(i); const out = el('pre'); out.style.cssText = 'overflow:auto;background:#0b0d11;border-radius:8px;padding:8px;margin:0;font-size:12px;max-height:34vh'; detail.appendChild(out);
      i.onkeydown = async (e) => { if (e.key !== 'Enter' || !i.value.trim()) return; if (!(await dockerGuard(target, 'exec', 'Команда в ' + sel + ': ' + i.value.trim()))) return; out.textContent = 'Выполняю…'; const r = await dockerRun(target, DK.cmd('execCmd', { id: sel, command: i.value.trim() })); out.textContent = r.out + (r.err ? '\n' + r.err : ''); };
    }
    async function dockerList(what) {
      stop(); sel = null; tabsRow.textContent = ''; detail.textContent = ''; const pre = el('pre'); pre.style.cssText = 'overflow:auto;background:#0b0d11;border-radius:8px;padding:8px;margin:0;font-size:12px;max-height:40vh'; pre.textContent = 'Загружаю…'; detail.appendChild(pre);
      const r = await dockerRun(target, DK.cmd(what, { since: '30m' })); const rows = DK.jsonLines(r.out);
      pre.textContent = rows.length ? rows.map((x) => Object.values(x).filter((v) => typeof v !== 'object').join('   ')).join('\n') : (r.err || 'Пусто.');
      if (what !== 'events') { const b = el('button', 'btn', 'Очистить неиспользуемое (prune)…'); b.onclick = async () => { if (!(await dockerGuard(target, 'prune', 'docker ' + (what === 'images' ? 'image' : what === 'volumes' ? 'volume' : 'system') + ' prune -f'))) return; const rr = await dockerRun(target, DK.cmd('prune', { what })); note(firstLine(rr.out || rr.err) || 'Готово', 8000); dockerList(what); }; detail.appendChild(b); }
    }
    load();
  }, 1040);
}

/* ---------- Ansible panel: playbook repos, inventory, check-first runs, structured output, history ---------- */
const acfg = () => { const c = cfg(); return (c.ansible = c.ansible || { repos: [], runner: 'auto', image: '', host: '' }); };
async function ansibleRunner() {
  const a = acfg(); let kind = a.runner;
  if (kind === 'auto') kind = (await checkComponent('ansible')).state === 'ok' && !isWin ? 'local' : a.image ? 'docker' : isWin ? 'wsl' : a.host ? 'ssh' : 'local';
  return { kind, image: a.image, host: a.host };
}
async function ansibleRunnerDialog() {
  const a = acfg();
  return modal((box, close) => {
    box.appendChild(el('div', '', 'Чем запускать Ansible')).style.fontWeight = '600';
    box.appendChild(el('div', 'n', (isWin ? 'Windows' : 'Linux') + ': на Linux берётся установленный ansible, на Windows нужен Docker с образом, WSL или удалённый хост.')).style.cssText = 'font-size:12px;color:var(--muted)';
    const kinds = [['auto', 'Автоматически'], ['local', isWin ? 'Этот компьютер (если ansible есть в PATH)' : 'Этот компьютер'], ['docker', 'Docker-образ с ansible'], ...(isWin ? [['wsl', 'WSL']] : []), ['ssh', 'Удалённый хост по SSH']];
    const sel = el('select'); for (const [v, t] of kinds) { const o = el('option', '', t); o.value = v; sel.appendChild(o); } sel.value = a.runner; labeled(box, 'Способ', sel);
    const img = labeled(box, 'Docker-образ', el('input'), 'Например адрес образа вашей команды в Nexus. В приложении он не зашит: у каждого свой.'); img.value = a.image || '';
    const names = Object.keys(state.hosts || {}).sort(); const host = el('select'); host.appendChild(Object.assign(el('option', '', '—'), { value: '' })); for (const n of names) { const o = el('option', '', n); o.value = n; host.appendChild(o); } host.value = a.host || ''; labeled(box, 'Хост (управляющий сервер)', host);
    const out = el('div', 'n'); out.style.cssText = 'font-size:12px;white-space:pre-wrap;color:var(--muted)'; box.appendChild(out);
    const apply = () => { a.runner = sel.value; a.image = img.value.trim(); a.host = host.value; save(); };
    const row = el('div'); row.style.cssText = 'display:flex;gap:8px;justify-content:flex-end'; box.appendChild(row);
    const t = el('button', 'btn', 'Проверить запуск'); t.onclick = async () => { apply(); out.textContent = 'Проверяю…'; try { const run = AN.wrap(await ansibleRunner(), ['ansible', '--version'], '.'); const r = await runCmd(run.file, run.args); out.textContent = firstLine(r.out || r.err) || 'Нет ответа'; } catch (e) { out.textContent = 'Не получилось: ' + e.message; } };
    const ok = el('button', 'btn primary', 'Сохранить'); ok.onclick = () => { apply(); close(true); };
    const c = el('button', 'btn', 'Отмена'); c.onclick = () => close(null); row.append(t, c, ok);
  }, 560);
}
async function ansibleScan(root) {
  const files = []; const walk = async (dir, rel, d) => {
    if (d > 3) return; let names = []; try { names = await desktop.fs.readdir(dir); } catch (e) { return; }
    for (const n of names) { const nm = typeof n === 'string' ? n : n.name; if (!nm || nm.startsWith('.') || nm === 'roles' || nm === 'node_modules') continue; const full = joinP(dir, nm); const st = await desktop.fs.stat(full).catch(() => null); if (!st) continue;
      if ((typeof st.isDirectory === 'function' ? st.isDirectory() : st.isDirectory === true)) await walk(full, rel ? rel + '/' + nm : nm, d + 1); else files.push({ full, rel: rel ? rel + '/' + nm : nm, size: st.size || 0 }); }
  };
  await walk(root, '', 0);
  const playbooks = []; for (const f of files.filter((x) => /\.ya?ml$/.test(x.rel) && !/^(inventories|group_vars|host_vars|common_files|data)\//.test(x.rel) && x.size < 300000 && /(^|\/)playbook[^/]*\.ya?ml$|^playbooks\//.test(x.rel))) { let t = ''; try { t = await desktop.fs.readFile(f.full, 'utf8'); } catch (e) { continue; } if (!/^\s*-?\s*hosts:/m.test(t)) continue; playbooks.push({ rel: f.rel, tags: AN.scanTags(t), need: AN.requiredVars(t), howto: AN.howtoLines(t) }); }
  const invs = files.filter((x) => /^inventories\//.test(x.rel) && /(^|\/)hosts[^/]*$|\.ini$/.test(x.rel) && x.size < 500000).map((x) => ({ rel: x.rel, full: x.full }));
  return { playbooks: playbooks.sort((a, b) => a.rel.localeCompare(b.rel)), invs };
}
async function ansibleHistory() { try { const p = await opsPath('ansible-history.json'); return AN.pruneHistory(JSON.parse(await desktop.fs.readFile(p, 'utf8')), Date.now(), 30); } catch (e) { return []; } }
async function ansibleSaveHistory(list) { const p = await opsPath('ansible-history.json'); await desktop.fs.writeFile(p, JSON.stringify(AN.pruneHistory(list, Date.now(), 30)), 'utf8'); if (!isWin) await runCmd('chmod', ['600', p]); }
async function ansibleDialog() {
  const a = acfg(); let repo = a.repos[0] || null; let scan = { playbooks: [], invs: [] }; let pb = null; let inv = null; let invData = null;
  const P = { mode: 'checkdiff', verbosity: 0, tags: [], skipTags: [], extraVars: {}, become: false, forks: '', limit: '', startAt: '', step: false }; let lastCheck = null; let lastOut = '';
  return modal((box, close) => {
    box.style.cssText += ';min-height:70vh';
    const top = el('div'); top.style.cssText = 'display:flex;gap:8px;align-items:center;flex-wrap:wrap'; box.appendChild(top);
    const repoBtn = el('button', 'btn', '⌂ ' + (repo ? repo.name : 'Выбрать репозиторий') + ' ▾');
    repoBtn.onclick = async () => { const items = [...a.repos.map((r) => r.name), '+ Добавить локальную папку', '+ Клонировать из git']; const p = await pickFrom('Репозиторий с плейбуками', items); if (!p) return;
      if (p.startsWith('+ Добавить')) { const path = await dialog({ title: 'Папка с плейбуками', text: 'Полный путь к репозиторию на этом компьютере.', value: '', ok: 'Добавить' }); if (!path) return; a.repos.push({ name: path.trim().split(/[\\/]/).filter(Boolean).pop(), path: path.trim() }); save(); repo = a.repos[a.repos.length - 1]; }
      else if (p.startsWith('+ Клонировать')) { const url = await dialog({ title: 'Адрес git-репозитория', text: 'Ключи и пароль берутся из вашей настройки git/ssh.', value: '', ok: 'Клонировать' }); if (!url) return; const name = url.trim().replace(/\.git$/, '').split(/[\\/:]/).pop(); const dest = await opsPath('ansible/' + name); if (!(await ensureComponent('git'))) return; note('Клонирую…', 5000); const r = await runCmd('git', ['clone', '--depth', '1', url.trim(), dest]); if (r.err && !(await desktop.fs.exists(dest))) return note('Не получилось: ' + firstLine(r.err), 10000); a.repos.push({ name, path: dest }); save(); repo = a.repos[a.repos.length - 1]; }
      else repo = a.repos.find((r) => r.name === p); repoBtn.textContent = '⌂ ' + repo.name + ' ▾'; await rescan(); };
    const runBtn = el('button', 'btn', '⚙ Запуск'); runBtn.onclick = () => ansibleRunnerDialog();
    const hist = el('button', 'btn', 'История'); hist.onclick = () => historyView();
    const gal = el('button', 'btn', 'galaxy install'); gal.title = 'Установить роли из requirements.yml'; gal.onclick = async () => { if (!repo) return; const r = await ansibleExec(AN.galaxyArgv('requirements.yml')); showRaw(r.out + r.err); };
    top.append(repoBtn, runBtn, gal, hist);
    const body = el('div'); body.style.cssText = 'display:grid;grid-template-columns:260px 1fr;gap:10px;flex:1;min-height:0'; box.appendChild(body);
    const left = el('div'); left.style.cssText = 'display:flex;flex-direction:column;gap:6px;overflow:auto;max-height:62vh'; const right = el('div'); right.style.cssText = 'display:flex;flex-direction:column;gap:8px;overflow:auto;max-height:62vh'; body.append(left, right);
    const foot = el('div'); foot.style.cssText = 'display:flex;justify-content:flex-end'; const cl = el('button', 'btn', 'Закрыть'); cl.onclick = () => close(null); foot.appendChild(cl); box.appendChild(foot);
    async function ansibleExec(argv, extraTmp) { try { const run = AN.wrap(await ansibleRunner(), argv, repo.path); return await runCmd(run.file, run.args, run.cwd ? { cwd: run.cwd } : undefined); } catch (e) { return { out: '', err: e.message }; } }
    async function rescan() { left.textContent = 'Читаю репозиторий…'; if (!repo) { left.textContent = 'Добавьте репозиторий с плейбуками.'; return; } scan = await ansibleScan(repo.path); inv = scan.invs[0] || null; await loadInv(); drawLeft(); }
    async function loadInv() { invData = null; if (!inv) return; try { invData = AN.parseInventory(await desktop.fs.readFile(inv.full, 'utf8')); } catch (e) { /* unreadable */ } }
    function drawLeft() {
      left.textContent = ''; const f = el('input'); f.placeholder = 'Поиск плейбука'; left.appendChild(f); const lst = el('div'); lst.style.cssText = 'display:flex;flex-direction:column;gap:2px'; left.appendChild(lst);
      const paint = () => { lst.textContent = ''; for (const p of scan.playbooks.filter((x) => x.rel.toLowerCase().includes(f.value.toLowerCase()))) { const r = el('div', '', p.rel); r.style.cssText = 'padding:3px 6px;border-radius:6px;cursor:pointer;font-size:13px;' + (pb && pb.rel === p.rel ? 'background:#1f2633' : ''); r.onclick = () => { pb = p; P.tags = []; P.extraVars = {}; for (const v of p.need) P.extraVars[v] = ''; paint(); drawRight(); }; lst.appendChild(r); } if (!scan.playbooks.length) lst.appendChild(el('div', 'n', 'Плейбуки не найдены (ищу playbook*.yml и playbooks/).')); };
      f.oninput = paint; paint();
    }
    const argvNow = () => AN.buildArgv({ playbook: pb.rel, inventory: inv ? inv.rel : '', limit: P.limit, tags: P.tags, skipTags: P.skipTags, mode: P.mode, verbosity: P.verbosity, extraVars: Object.fromEntries(Object.entries(P.extraVars).filter(([, v]) => v !== '')), startAt: P.startAt, step: P.step, forks: P.forks, become: P.become });
    function drawRight() {
      right.textContent = ''; if (!pb) { right.appendChild(el('div', 'n', 'Выберите плейбук слева.')); return; }
      right.appendChild(el('b', '', pb.rel));
      const sel = el('select'); for (const i of scan.invs) { const o = el('option', '', i.rel); o.value = i.rel; sel.appendChild(o); } sel.value = inv ? inv.rel : ''; sel.onchange = async () => { inv = scan.invs.find((x) => x.rel === sel.value); await loadInv(); drawRight(); }; labeled(right, 'Inventory', sel);
      const lim = labeled(right, 'Хосты / группы (--limit)', el('input'), invData ? 'Группы: ' + Object.keys(invData.groups).filter((g) => g !== 'ungrouped').slice(0, 12).join(', ') : ''); lim.value = P.limit; lim.oninput = () => { P.limit = lim.value.trim(); prev(); };
      for (const v of pb.need) { const i = labeled(right, 'Обязательная переменная ' + v, el('input'), 'Плейбук берёт список хостов из неё (-e ' + v + '=…)'); i.value = P.extraVars[v] || ''; i.oninput = () => { P.extraVars[v] = i.value.trim(); prev(); }; }
      if (pb.tags.length) { const tr = el('div'); tr.style.cssText = 'display:flex;gap:4px;flex-wrap:wrap;align-items:center'; tr.appendChild(el('span', 'n', 'Теги:')); for (const t of pb.tags) { const b = el('button', 'tab pin' + (P.tags.includes(t) ? ' on' : ''), t); b.onclick = () => { P.tags = P.tags.includes(t) ? P.tags.filter((x) => x !== t) : [...P.tags, t]; drawRight(); }; tr.appendChild(b); } right.appendChild(tr); }
      const mr = el('div'); mr.style.cssText = 'display:flex;gap:6px;align-items:center;flex-wrap:wrap'; mr.appendChild(el('span', 'n', 'Режим:')); for (const [m, t] of [['checkdiff', 'Проверка + diff'], ['check', 'Проверка'], ['run', 'Реальный запуск']]) { const b = el('button', 'tab pin' + (P.mode === m ? ' on' : ''), t); b.onclick = () => { P.mode = m; drawRight(); }; mr.appendChild(b); }
      const vs = el('select'); for (const n of [0, 1, 2, 3, 4]) { const o = el('option', '', n ? '-' + 'v'.repeat(n) : 'без -v'); o.value = n; vs.appendChild(o); } vs.value = P.verbosity; vs.onchange = () => { P.verbosity = +vs.value; prev(); }; mr.appendChild(vs);
      const bc = el('label'); const cbx = el('input'); cbx.type = 'checkbox'; cbx.checked = P.become; cbx.onchange = () => { P.become = cbx.checked; prev(); }; bc.append(cbx, document.createTextNode(' --become')); mr.appendChild(bc); right.appendChild(mr);
      const adv = el('div'); adv.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap'; const fk = el('input'); fk.placeholder = '--forks'; fk.style.width = '90px'; fk.value = P.forks; fk.oninput = () => { P.forks = fk.value.replace(/\D/g, ''); prev(); }; const sa = el('input'); sa.placeholder = '--start-at-task'; sa.value = P.startAt; sa.oninput = () => { P.startAt = sa.value.trim(); prev(); }; const sk = el('input'); sk.placeholder = '--skip-tags'; sk.value = P.skipTags.join(','); sk.oninput = () => { P.skipTags = sk.value.split(',').map((x) => x.trim()).filter(Boolean); prev(); }; adv.append(fk, sa, sk); right.appendChild(adv);
      if (pb.howto.length) { const h = el('select'); h.appendChild(Object.assign(el('option', '', 'Готовые команды из плейбука…'), { value: '' })); pb.howto.forEach((x, i) => { const o = el('option', '', x.slice(0, 110)); o.value = i; h.appendChild(o); }); h.onchange = () => { if (h.value !== '') { navigator.clipboard.writeText(pb.howto[+h.value]).catch(() => {}); note('Команда скопирована: перенесите нужные параметры в форму.', 7000); } }; right.appendChild(h); }
      const pv = el('pre'); pv.id = 'an-prev'; pv.style.cssText = 'background:#0b0d11;border-radius:8px;padding:8px;margin:0;font-size:12px;white-space:pre-wrap'; right.appendChild(pv);
      const br = el('div'); br.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap'; for (const [t, f, c] of [['Проверить (check)', () => go('checkdiff'), 'primary'], ['Запустить', () => go(P.mode === 'run' ? 'run' : 'run')], ['Синтаксис', () => tool('syntax')], ['Lint', () => tool('lint')], ['Теги из плейбука', () => tool('tags')], ['Список хостов', () => tool('hosts')], ['Граф inventory', () => tool('graph')]]) { const b = el('button', 'btn' + (c ? ' ' + c : ''), t); b.onclick = f; br.appendChild(b); } right.appendChild(br);
      const out = el('div'); out.id = 'an-out'; out.style.cssText = 'display:flex;flex-direction:column;gap:6px'; right.appendChild(out); prev();
    }
    function prev() { const e = right.querySelector('#an-prev'); if (!e) return; try { e.textContent = AN.shellLine(argvNow()); } catch (x) { e.textContent = 'Ошибка параметров: ' + x.message; } }
    function hostsForPolicy() { if (!invData) return []; const names = P.limit ? P.limit.split(/[,:]/).flatMap((x) => (invData.groups[x] ? AN.groupHosts(invData, x) : [x])) : Object.keys(invData.hostVars); return [...new Set(names)].map((n) => ({ name: n, tags: (state.hosts[n] || state.hosts[(invData.hostVars[n] || {}).ansible_ssh_host] || { tags: [] }).tags || [] })); }
    function showRaw(t) { lastOut = t; const o = right.querySelector('#an-out') || right; o.textContent = ''; const pre = el('pre'); pre.style.cssText = 'background:#0b0d11;border-radius:8px;padding:8px;margin:0;font-size:12px;max-height:36vh;overflow:auto;white-space:pre-wrap'; pre.textContent = t || 'Пусто.'; o.appendChild(pre); }
    function showResult(t) {
      lastOut = t; const o = right.querySelector('#an-out') || right; o.textContent = ''; const r = AN.parseOutput(t); const tabs = el('div'); tabs.style.cssText = 'display:flex;gap:6px'; const area = el('div'); o.append(tabs, area);
      const raw = () => { area.textContent = ''; const f = el('input'); f.placeholder = 'Фильтр по тексту'; const pre = el('pre'); pre.style.cssText = 'background:#0b0d11;border-radius:8px;padding:8px;margin:0;font-size:12px;max-height:36vh;overflow:auto;white-space:pre-wrap'; const paint = () => { pre.textContent = t.split(/\r?\n/).filter((l) => !f.value || l.toLowerCase().includes(f.value.toLowerCase())).join('\n'); }; f.oninput = paint; paint(); area.append(f, pre); };
      const col = { ok: '#4cc9b0', changed: '#e6c07b', failed: '#ff8a80', unreachable: '#ff8a80', skipped: '#6b7385' };
      const st = () => { area.textContent = ''; if (r.errors.length) { const e = el('div'); e.style.cssText = 'border:1px solid #ff8a80;border-radius:8px;padding:6px'; e.appendChild(el('b', '', 'Ошибки (' + r.errors.length + ')')); for (const x of r.errors) e.appendChild(el('div', 'n', x.host + ' · ' + x.task + ' · ' + x.detail.slice(0, 160))); area.appendChild(e); }
        const tb = el('table'); tb.style.cssText = 'font-size:12px;border-collapse:collapse'; tb.innerHTML = '<tr><th align=left>Хост</th><th>ok</th><th>changed</th><th>failed</th><th>unreach.</th><th>skipped</th></tr>'; for (const [h, v] of Object.entries(r.recap)) { const tr = el('tr'); tr.innerHTML = '<td>' + h.replace(/</g, '&lt;') + '</td><td align=center style="color:' + col.ok + '">' + v.ok + '</td><td align=center style="color:' + col.changed + '">' + v.changed + '</td><td align=center style="color:' + (v.failed ? col.failed : '') + '">' + v.failed + '</td><td align=center style="color:' + (v.unreachable ? col.failed : '') + '">' + v.unreachable + '</td><td align=center>' + v.skipped + '</td>'; tb.appendChild(tr); } area.appendChild(tb);
        for (const pl of r.plays) for (const tk of pl.tasks) { const row = el('div'); row.style.cssText = 'font-size:12px'; row.appendChild(el('span', '', tk.name + '  ')); for (const x of tk.results) { const s = el('span', 'tag', x.host + ':' + x.status); s.style.color = col[x.status]; row.appendChild(s); } area.appendChild(row); } };
      for (const [t2, f] of [['Структура', st], ['Лог', raw]]) { const b = el('button', 'tab pin', t2); b.onclick = f; tabs.appendChild(b); } if (r.finished) st(); else raw();
      try { o.scrollIntoView({ block: 'end' }); } catch (e) { /* ignore */ }
    }
    async function tool(kind) {
      if (!pb) return; const o = right.querySelector('#an-out'); o.textContent = 'Выполняю…'; const p = { playbook: pb.rel, inventory: inv ? inv.rel : '', extraVars: Object.fromEntries(Object.entries(P.extraVars).filter(([, v]) => v !== '')) };
      if (kind === 'graph') { if (!invData) return showRaw('Нет inventory.'); return showRaw(AN.graph(invData)); }
      const argv = kind === 'syntax' ? AN.syntaxArgv(p) : kind === 'lint' ? AN.lintArgv(p) : kind === 'tags' ? AN.listTagsArgv(p) : AN.listHostsArgv(p); const r = await ansibleExec(argv); showRaw((r.out + r.err).trim());
    }
    async function go(mode) {
      if (!pb) return; const real = mode === 'run' || P.mode === 'run'; const m = mode === 'run' ? P.mode : mode; const params = Object.assign({}, P, { playbook: pb.rel, inventory: inv ? inv.rel : '', mode: mode === 'run' ? (P.mode === 'run' ? 'run' : 'run') : mode });
      if (mode === 'run') params.mode = 'run';
      let argv; try { argv = AN.buildArgv(Object.assign({}, params, { extraVars: Object.fromEntries(Object.entries(P.extraVars).filter(([, v]) => v !== '')) })); } catch (e) { return note(e.message, 8000); }
      const hs = hostsForPolicy(); const pol = AN.runPolicy(params, hs, lastCheck, Date.now()); const lines = ['Команда: ' + AN.shellLine(argv), 'Хосты: ' + (hs.map((h) => h.name).slice(0, 12).join(', ') || 'все из inventory') + (hs.length > 12 ? ' …(' + hs.length + ')' : '')];
      if (params.mode === 'run') { if (pol.needs.includes('nolimit') && !(await confirmBox('Запуск без --limit', [...lines, 'Это затронет ВСЕ хосты inventory.'], 'Да, на всех'))) return; if (pol.needs.includes('check-or-type-prod')) { const w = await dialog({ title: 'Prod без проверки', text: lines.join('\n') + '\nНа prod сначала нужен успешный check с теми же параметрами. Чтобы запустить без него, введите prod.', value: '', ok: 'Запустить', danger: true }); if (!w || w.trim() !== 'prod') return; } else if (!(await confirmBox('Запустить плейбук?', lines, 'Запустить'))) return; }
      const o = right.querySelector('#an-out'); o.textContent = 'Выполняю… (до конца запуска вывод не показывается)';
      const r = await ansibleExec(argv); const text = (r.out + (r.err ? '\n' + r.err : '')); showResult(text); const res = AN.parseOutput(text);
      if (params.mode !== 'run') lastCheck = { params: Object.assign({}, params, { mode: 'check' }), ok: res.finished && !res.failed, at: Date.now() };
      const h = await ansibleHistory(); h.push(AN.historyEntry(Object.assign({}, params, { limit: P.limit }), hs.map((x) => x.name), res, text, Date.now())); await ansibleSaveHistory(h).catch(() => {});
    }
    async function historyView() { const h = (await ansibleHistory()).reverse(); right.textContent = ''; right.appendChild(el('b', '', 'История запусков (30 дней)')); if (!h.length) right.appendChild(el('div', 'n', 'Пусто.')); h.forEach((e, i) => { const r = el('div'); r.style.cssText = 'display:flex;gap:8px;align-items:center;font-size:12px'; r.appendChild(el('span', '', new Date(e.at).toLocaleString() + '  ' + e.params.playbook + '  [' + e.params.mode + ']  ' + (e.failed ? 'ОШИБКА' : 'ok') + '  changed=' + e.changed)); const b = el('button', 'btn', 'Лог'); b.onclick = () => showResult(e.log); const c = el('button', 'btn', 'Повторить'); c.onclick = () => { pb = scan.playbooks.find((x) => x.rel === e.params.playbook) || pb; Object.assign(P, e.params); drawRight(); }; r.append(b, c); if (h[i + 1] && h[i + 1].params.playbook === e.params.playbook) { const d = el('button', 'btn', 'Сравнить с прошлым'); d.onclick = () => { const cmp = AN.compareRuns(AN.parseOutput(h[i + 1].log), AN.parseOutput(e.log)); showRaw(cmp.map((x) => x.host + ': было ' + (x.before ? 'ok=' + x.before.ok + ' ch=' + x.before.changed + ' fail=' + x.before.failed : '—') + '  →  стало ' + (x.after ? 'ok=' + x.after.ok + ' ch=' + x.after.changed + ' fail=' + x.after.failed : '—')).join('\n')); }; r.appendChild(d); } right.appendChild(r); }); const o = el('div'); o.id = 'an-out'; right.appendChild(o); }
    rescan();
  }, 1080);
}

// Old logs are removed once a day (default: older than 30 days; 0 = keep forever).
async function pruneLogs() {
  const days = cfg().logDays === undefined ? 30 : cfg().logDays; if (!(days > 0)) return;
  try {
    const dir = await opsPath('logs'); if (!(await desktop.fs.exists(dir))) return;
    const names = await desktop.fs.readdir(dir); const entries = [];
    for (const n of names) { const nm = typeof n === 'string' ? n : n.name; const st = await desktop.fs.stat(dir + (isWin ? '\\' : '/') + nm).catch(() => null); if (st) entries.push({ name: nm, mtimeMs: st.mtimeMs || (st.mtime ? +new Date(st.mtime) : Date.now()) }); }
    for (const nm of SL.expired(entries, days)) await desktop.fs.rm(dir + (isWin ? '\\' : '/') + nm).catch(() => {});
  } catch (e) { /* cleaning is optional */ }
}

/* ---------- Components (curl, git, python, docker, ansible, ...): check, offer, install ---------- */
async function checkComponent(id) {
  const c = CMP.CATALOG[id]; const tries = [c.check, ...(c.altChecks || [])]; let last = { ran: false };
  for (const [cmd, args] of tries) {
    const r = await runCmd(cmd, args);
    const notFound = /ENOENT|not found|не удается найти|не является внутренней|spawn .* (failed|ENOENT)|is not recognized/i.test(r.err) && !r.out.trim();
    if (!notFound && (r.out.trim() || r.err.trim())) { const st = CMP.status(id, { ran: true, out: r.out, err: r.err }); if (st.state !== 'missing') return st; last = st; } else last = { state: 'missing' };
  }
  return last.state ? last : { state: 'missing' };
}
async function packageManagers() {
  const have = [];
  for (const [m, args] of [['winget', ['--version']], ['apt-get', ['--version']], ['dnf', ['--version']], ['pacman', ['--version']], ['brew', ['--version']]]) {
    const r = await runCmd(m, args); if (r.out.trim() && !/ENOENT|not found|не удается найти/i.test(r.err)) have.push(m === 'apt-get' ? 'apt' : m);
  }
  return have;
}
// Shows the exact command, runs it in a terminal tab after confirmation (sudo / UAC are answered by the user there). Returns true when started.
async function installComponent(id) {
  const c = CMP.CATALOG[id]; const plat = await desktop.os.platform().catch(() => ''); const have = await packageManagers();
  const plan = CMP.installPlan(id, plat, have);
  if (plan.manual) { await confirmBox('Установите «' + c.title + '» вручную', [plan.manual], 'Понятно'); return false; }
  if (plan.error) return false;
  const line = plat === 'win32' && plan.manager === 'powershell' ? 'powershell -NoProfile -Command "Start-Process powershell -Verb RunAs -ArgumentList \'-NoProfile\',\'-Command\',\'' + plan.command + '\'"' : plan.command;
  if (!(await confirmBox('Установить «' + c.title + '»?', [c.why, '', 'Команда: ' + line, ...(plan.note ? ['', plan.note] : []), '', 'Она откроется в терминале, ход установки будет виден.'], 'Установить'))) return false;
  const tb = addTab('установка · ' + c.title, 'install', shellCandidates(), undefined, () => line); tb.sshAlias = null;
  return true;
}
// For features that need a component: true when it is there; otherwise offers to install it and says to repeat the action afterwards.
async function ensureComponent(id, reason) {
  const st = await checkComponent(id); if (st.state === 'ok') return true;
  const c = CMP.CATALOG[id];
  const go = await confirmBox(st.state === 'old' ? '«' + c.title + '» слишком старый' : 'Не найден «' + c.title + '»', [reason || c.why, st.state === 'old' ? 'Найдена версия ' + st.version + ', нужна ' + st.min + ' или новее.' : '', 'Установить сейчас?'].filter(Boolean), 'Установить…');
  if (go && (await installComponent(id))) note('Когда установка закончится, повторите действие.', 9000);
  return false;
}

/* ---------- Saved commands and broadcast ---------- */
function snippets() { state.snippets = state.snippets || []; return state.snippets; }
// ---- command sources: folders and git repositories with commands, plus a local folder where my own commands are mirrored ----
let sourceSnippets = [];
const allSnippets = () => [...snippets(), ...sourceSnippets];
const sources = () => (state.snippetSources = state.snippetSources || []);
const sep = () => (isWin ? '\\' : '/');
const joinP = (...p) => p.join(sep());
async function commandsRoot() { return opsPath('commands'); }
async function mineDir() { return cfg().commandsDir || joinP(await commandsRoot(), 'local'); }
async function walkSource(dir, rel, depth, out) {
  if (depth > 4 || out.length > 400) return;
  let names = []; try { names = await desktop.fs.readdir(dir); } catch (e) { return; }
  for (const n of names) {
    const nm = typeof n === 'string' ? n : n.name; if (!nm || nm === '.git' || nm === 'node_modules' || nm.startsWith('.')) continue;
    const full = joinP(dir, nm), r = rel ? rel + '/' + nm : nm; const st = await desktop.fs.stat(full).catch(() => null); if (!st) continue;
    if ((typeof st.isDirectory === 'function' ? st.isDirectory() : st.isDirectory === true) || st.type === 'directory') await walkSource(full, r, depth + 1, out);
    else if (SN.SOURCE_FILE_RE.test(nm) && (st.size || 0) < 200000) out.push({ full, rel: r });
  }
}
async function loadSources() {
  const found = [];
  for (const src of sources()) {
    const files = []; await walkSource(src.path, '', 0, files);
    for (const f of files) { try { found.push(...SN.parseSourceFile(f.rel, await desktop.fs.readFile(f.full, 'utf8'), src.name)); } catch (e) { /* unreadable file */ } }
  }
  sourceSnippets = found;
}
// Every change of my own commands is also written to a plain JSON file (default ~/.ops-deck/commands/local/commands.json), so it can live in git.
let mirrorTimer = null;
function mirrorSnippets() {
  clearTimeout(mirrorTimer);
  mirrorTimer = setTimeout(async () => {
    try { const d = await mineDir(); await desktop.fs.mkdir(d, { recursive: true }); await desktop.fs.writeFile(joinP(d, 'commands.json'), JSON.stringify(snippets().map(({ id, ...r }) => r), null, 2), 'utf8'); } catch (e) { /* the mirror is a convenience */ }
  }, 400);
}
async function restoreSnippets() {
  if (snippets().length) return;
  try { const f = joinP(await mineDir(), 'commands.json'); if (!(await desktop.fs.exists(f))) return; const list = JSON.parse(await desktop.fs.readFile(f, 'utf8')); if (!Array.isArray(list)) return;
    for (const r of list) if (r && r.name && r.text) snippets().push({ id: Math.random().toString(36).slice(2), name: String(r.name), text: String(r.text), folder: String(r.folder || ''), tags: SN.parseTags((r.tags || []).join(',')), only: SN.parseTags((r.only || []).join(',')), envFile: String(r.envFile || '') });
    if (snippets().length) save(); } catch (e) { /* ignore */ }
}
async function sourcesDialog() {
  return modal((box, close) => {
    const draw = async () => {
      box.textContent = '';
      box.appendChild(el('div', '', 'Источники команд')).style.fontWeight = '600';
      const h = el('div', '', 'Репозиторий git или папка с командами: файлы .json (список команд) и скрипты .sh, .ps1, .txt (одна команда на файл, подпапка становится папкой команд). Команды из источников только читаются; свои пишутся в локальную папку ниже.'); h.style.cssText = 'font-size:12px;color:var(--muted);line-height:1.5'; box.appendChild(h);
      for (const src of sources()) {
        const r = el('div', 'row'); r.append(el('span', 'name', src.name), el('span', 'tag', src.url ? 'git' : 'папка'), el('span', 'n mono', src.path), el('span', 'tag', sourceSnippets.filter((x) => x.source === src.name).length + ' команд'));
        const b = (t, f) => { const x = el('button', 'btn', t); x.onclick = f; r.appendChild(x); };
        if (src.url) b('Обновить', async () => { const g = await runCmd('git', ['-C', src.path, 'pull', '--ff-only']); note(g.err && !/Already up to date|Fast-forward|up-to-date/i.test(g.out + g.err) ? 'git: ' + firstLine(g.err) : 'Обновлено.', 8000); await loadSources(); draw(); });
        b('Убрать', async () => { if (!(await confirmBox('Убрать источник «' + src.name + '»?', ['Папка на диске не удаляется.'], 'Убрать'))) return; state.snippetSources = sources().filter((x) => x !== src); save(); await loadSources(); draw(); });
        box.appendChild(r);
      }
      if (!sources().length) box.appendChild(el('div', '', 'Источников пока нет.')).style.color = 'var(--muted)';
      const row = el('div'); row.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;margin-top:6px';
      const addGit = el('button', 'btn primary', '+ Репозиторий git'); addGit.onclick = async () => {
        const url = await dialog({ title: 'Адрес репозитория', text: 'https://… или git@… Нужны права чтения: пароль или ключ спросит сам git (ssh-агент, менеджер учётных данных).', value: '', ok: 'Дальше' }); if (!url) return;
        if (!/^(https?:\/\/|ssh:\/\/|git@)[\w.@:\/~+-]+$/.test(url.trim())) return note('Адрес не похож на git-репозиторий.', 8000);
        const base = (url.trim().replace(/\.git$/, '').split(/[\/:]/).pop() || 'commands').replace(/[^\w.-]/g, '_');
        const name = (await dialog({ title: 'Название источника', text: '', value: base, ok: 'Клонировать' })); if (!name) return;
        const dest = joinP(await commandsRoot(), 'repos', name.replace(/[^\w.-]/g, '_'));
        if (await desktop.fs.exists(dest).catch(() => false)) return note('Папка уже есть: ' + dest, 8000);
        await desktop.fs.mkdir(joinP(await commandsRoot(), 'repos'), { recursive: true });
        note('Клонирую…', 4000); const g = await runCmd('git', ['clone', '--depth', '1', '--', url.trim(), dest]);
        if (!(await desktop.fs.exists(dest).catch(() => false))) return note('Не склонировалось: ' + firstLine(g.err), 12000);
        sources().push({ name: name.trim(), path: dest, url: url.trim() }); save(); await loadSources(); draw();
      };
      const addDir = el('button', 'btn', '+ Локальная папка'); addDir.onclick = async () => {
        const p = await dialog({ title: 'Папка с командами', text: 'Полный путь. Можно указать папку, которая уже под git.', value: '', ok: 'Добавить' }); if (!p) return;
        if (!(await desktop.fs.exists(p.trim()).catch(() => false))) return note('Такой папки нет.', 6000);
        sources().push({ name: p.trim().split(/[\\/]/).filter(Boolean).pop() || 'commands', path: p.trim() }); save(); await loadSources(); draw();
      };
      row.append(addGit, addDir); box.appendChild(row);
      const mine = el('div'); mine.style.cssText = 'margin-top:12px;font-size:12px;color:var(--muted);line-height:1.5'; mine.textContent = 'Мои команды записываются в: …'; box.appendChild(mine);
      mineDir().then((d) => { mine.textContent = 'Мои команды записываются в файл commands.json в папке: ' + d; });
      const chg = el('button', 'btn', 'Другая папка для моих команд…'); chg.onclick = async () => { const p = await dialog({ title: 'Папка для моих команд', text: 'Например, папка клона вашего репозитория с командами: тогда файл можно закоммитить. Пусто: стандартная.', value: cfg().commandsDir || '', ok: 'Сохранить' }); if (p === null) return; cfg().commandsDir = p.trim(); save(); mirrorSnippets(); draw(); };
      const x = el('button', 'btn', 'Закрыть'); x.style.marginLeft = 'auto'; x.onclick = () => close(null); const last = el('div'); last.style.cssText = 'display:flex;gap:8px;margin-top:6px'; last.append(chg, x); box.appendChild(last);
    };
    draw();
  }, 760);
}
function sendToTab(t, text, enter) {
  if (!t || !t.alive || !t.pty) return false;
  t.pty.write(text.replace(/\r?\n/g, '\r') + (enter ? '\r' : '')).catch(() => {}); return true;
}
const activeHostInfo = () => { const al = hostOfTab(activeTab); return al ? state.hosts[al] || null : null; };
// Asks for the values of $NAME / {{NAME}} variables (prefilled from the snippet's .env file), returns the final text or null.
async function fillSnippet(s, shell) {
  const names = SN.findVars(s.text); if (!names.length) return s.text;
  let values = {};
  if (s.envFile) { try { values = SN.parseEnv(await desktop.fs.readFile(s.envFile, 'utf8')); } catch (e) { note('Файл переменных не прочитан: ' + e.message, 7000); } }
  return modal((box, close) => {
    box.appendChild(el('div', '', 'Значения для «' + s.name + '»')).style.fontWeight = '600';
    const hint = el('div', '', 'Значения подставятся только в эту команду и нигде не сохраняются. Пароли вводите здесь, а не в тексте команды.'); hint.style.cssText = 'font-size:12px;color:var(--muted)'; box.appendChild(hint);
    const inputs = {};
    for (const n of names) { const i = el('input'); i.value = values[n] || ''; if (/pass|secret|token|key/i.test(n)) i.type = 'password'; inputs[n] = labeled(box, n, i); }
    const row = el('div'); row.style.cssText = 'display:flex;gap:8px;justify-content:space-between';
    const fromFile = el('button', 'btn', 'Подтянуть из файла…'); fromFile.onclick = async () => {
      const p = await dialog({ title: 'Файл с переменными (.env)', text: 'Полный путь. Формат: ИМЯ=значение, по строке на переменную. Путь запомнится в команде.', value: s.envFile || '', ok: 'Прочитать' }); if (!p) return;
      try { const v = SN.parseEnv(await desktop.fs.readFile(p.trim(), 'utf8')); s.envFile = p.trim(); save(); for (const n of names) if (v[n] !== undefined) inputs[n].value = v[n]; } catch (e) { note('Не прочитан: ' + e.message, 7000); }
    };
    const right = el('div'); right.style.cssText = 'display:flex;gap:8px';
    const no = el('button', 'btn', 'Отмена'); no.onclick = () => close(null);
    const ok = el('button', 'btn primary', 'Дальше'); ok.onclick = () => { const v = {}; for (const n of names) v[n] = inputs[n].value; close(SN.applyVars(s.text, v, { shell })); };
    right.append(no, ok); row.append(fromFile, right); box.appendChild(row);
  }, 520);
}
// mode: 'paste' puts the text into the active terminal, 'run' also presses Enter after a confirmation, 'copy' only copies it
async function useSnippet(s, mode) {
  const t = activeTab && !activeTab.docked ? activeTab : null;
  if (mode !== 'copy' && (!t || !t.alive)) return note('Нет открытой вкладки терминала.');
  const text = await fillSnippet(s, t && t.kind !== 'ssh' && isWin ? 'powershell' : 'sh'); if (text === null) return;
  if (mode === 'copy') { if (await copyText(text)) note('Скопировано.'); return; }
  if (mode === 'run' && !(await confirmBox('Выполнить в «' + t.title + '»?', text.split(/\r?\n/).map((l) => l.replace(/^(export \w*(PASS|SECRET|TOKEN|KEY)\w*=).*/i, '$1…')), 'Выполнить'))) return;
  sendToTab(t, text, mode === 'run');
}
async function snippetsDialog() {
  let query = '', tag = '';
  return modal((box, close) => {
    const draw = () => {
      box.textContent = '';
      const top = el('div'); top.style.cssText = 'display:flex;gap:8px;align-items:center'; top.appendChild(el('div', '', 'Сохранённые команды')).style.cssText = 'font-weight:600;flex:1';
      const addB = el('button', 'btn primary', '+ Команда'); addB.onclick = async () => { await editSnippet(null); mirrorSnippets(); draw(); };
      const srcB = el('button', 'btn', 'Источники…'); srcB.onclick = async () => { await sourcesDialog(); draw(); };
      const impB = el('button', 'btn', 'Импорт / экспорт…'); impB.onclick = async () => { await snippetsTransfer(); draw(); };
      top.append(srcB, impB, addB); box.appendChild(top);
      const hint = el('div', '', 'Переменные $ИМЯ, ${ИМЯ} и {{имя}} перед запуском спросят значения или возьмут их из .env-файла. Команда с пометкой «только для» показывается лишь на нужных хостах.'); hint.style.cssText = 'font-size:12px;color:var(--muted);line-height:1.5'; box.appendChild(hint);
      const f = el('input'); f.placeholder = 'Поиск по названию, тексту, тегам, папкам'; f.value = query; f.style.cssText = fieldCss; f.oninput = () => { query = f.value; list(); }; box.appendChild(f);
      const tagsAll = [...new Set(allSnippets().flatMap((x) => x.tags || []))].sort();
      if (tagsAll.length) { const tr = el('div'); tr.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap'; for (const t of ['', ...tagsAll]) { const b = el('button', 'tab pin' + (t === tag ? ' on' : ''), t || 'Все'); b.onclick = () => { tag = t; draw(); }; tr.appendChild(b); } box.appendChild(tr); }
      const body = el('div'); body.style.cssText = 'display:flex;flex-direction:column;gap:4px;max-height:52vh;overflow:auto'; box.appendChild(body);
      const x = el('button', 'btn', 'Закрыть'); x.style.alignSelf = 'flex-end'; x.onclick = () => close(null); box.appendChild(x);
      function list() {
        body.textContent = ''; const host = activeHostInfo(); const groups = SN.grouped(allSnippets(), { query, tag });
        if (!groups.length) body.appendChild(el('div', '', allSnippets().length ? 'Ничего не найдено.' : 'Пока пусто. Нажмите «+ Команда».')).style.color = 'var(--muted)';
        for (const [folder, items] of groups) {
          if (folder) { const h = el('div', '', '▾ ' + folder); h.style.cssText = 'font-size:12px;color:var(--muted);margin-top:8px'; body.appendChild(h); }
          for (const s of items) {
            const r = el('div', 'row'); const ok = SN.appliesTo(s, host); if (!ok) r.style.opacity = '.55';
            r.append(el('span', 'name', s.name), el('span', 'n mono', s.text.split(/\r?\n/)[0].slice(0, 48)));
            if (s.source) { const sb = el('span', 'tag', '↧ ' + s.source); sb.title = 'Команда из источника: изменить можно в самом репозитории'; r.appendChild(sb); }
            for (const t of s.tags || []) r.appendChild(el('span', 'tag', t));
            if ((s.only || []).length) { const o = el('span', 'tag', 'только для ' + s.only.join(', ')); o.title = ok ? 'подходит активному хосту' : 'не подходит активному хосту'; r.appendChild(o); }
            const btn = (t, tip, f) => { const b = el('button', 'btn', t); b.title = tip; b.style.padding = '2px 8px'; b.onclick = f; r.appendChild(b); };
            btn('⧉', 'Копировать в буфер', () => useSnippet(s, 'copy'));
            btn('Вставить', 'Вставить в активный терминал без Enter', () => useSnippet(s, 'paste'));
            btn('▶', 'Выполнить в активном терминале (с подтверждением)', () => useSnippet(s, 'run'));
            btn('⋯', 'Изменить или удалить', () => desktop.Menu.popup(s.source ? [{ label: 'Скопировать в мои команды', click: () => { const { source, ...rest } = s; snippets().push({ ...rest, id: Math.random().toString(36).slice(2) }); save(); mirrorSnippets(); draw(); } }] : [{ label: 'Изменить…', click: async () => { await editSnippet(s); mirrorSnippets(); draw(); } }, { label: 'Дублировать', click: () => { snippets().push({ ...s, id: Math.random().toString(36).slice(2), name: s.name + ' (копия)' }); save(); mirrorSnippets(); draw(); } }, { label: 'Удалить', click: () => { state.snippets = snippets().filter((y) => y !== s); save(); mirrorSnippets(); draw(); } }]).catch(() => {}));
            body.appendChild(r);
          }
        }
      }
      list();
    };
    draw();
  }, 780);
}
function editSnippet(s) {
  return modal((box, close) => {
    box.appendChild(el('div', '', s ? 'Изменить команду' : 'Новая команда')).style.fontWeight = '600';
    const name = labeled(box, 'Название', el('input')); name.value = s ? s.name : '';
    const folders = [...new Set(snippets().map((x) => x.folder).filter(Boolean))];
    const folder = labeled(box, 'Папка', el('input'), folders.length ? 'Уже есть: ' + folders.join(', ') : 'Необязательно: для группировки'); folder.value = s ? s.folder || '' : '';
    const tags = labeled(box, 'Теги', el('input'), 'Через запятую'); tags.value = s ? (s.tags || []).join(', ') : '';
    const only = labeled(box, 'Только для хостов с тегом или группой', el('input'), 'Через запятую, например prod. Пусто: для всех хостов'); only.value = s ? (s.only || []).join(', ') : '';
    const text = labeled(box, 'Текст команды или скрипта', el('textarea'), 'Переменные: $ИМЯ, ${ИМЯ}, {{имя}}'); text.style.minHeight = '140px'; text.style.fontFamily = 'monospace'; text.value = s ? s.text : '';
    const env = labeled(box, 'Файл переменных (.env)', el('input'), 'Необязательно: путь к файлу ИМЯ=значение. Сами значения в команде не хранятся'); env.value = s ? s.envFile || '' : '';
    const row = el('div'); row.style.cssText = 'display:flex;gap:8px;justify-content:flex-end';
    const no = el('button', 'btn', 'Отмена'); no.onclick = () => close(null);
    const ok = el('button', 'btn primary', 'Сохранить'); ok.onclick = () => {
      if (!name.value.trim() || !text.value.trim()) return note('Нужны название и текст.');
      const rec = { name: name.value.trim(), text: text.value.replace(/\s+$/, ''), folder: folder.value.trim(), tags: SN.parseTags(tags.value), only: SN.parseTags(only.value), envFile: env.value.trim() };
      if (s) Object.assign(s, rec); else snippets().push({ id: Math.random().toString(36).slice(2), ...rec });
      save(); close(true);
    };
    row.append(no, ok); box.appendChild(row);
  }, 600);
}
// Export to / import from a JSON file (commands only; .env contents are never exported).
async function snippetsTransfer() {
  const what = await pickFrom('Команды', ['Экспорт в файл', 'Импорт из файла']); if (!what) return;
  const p = await dialog({ title: what.startsWith('Э') ? 'Куда сохранить' : 'Откуда загрузить', text: 'Полный путь к файлу .json', value: '', ok: 'Дальше' }); if (!p) return;
  try {
    if (what.startsWith('Э')) { await desktop.fs.writeFile(p.trim(), JSON.stringify(snippets().map(({ id, ...r }) => r), null, 2), 'utf8'); note('Сохранено: ' + p.trim()); }
    else {
      const list = JSON.parse(await desktop.fs.readFile(p.trim(), 'utf8')); if (!Array.isArray(list)) throw new Error('ожидался список команд');
      let n = 0; for (const r of list) { if (!r || !r.name || !r.text) continue; if (snippets().some((x) => x.name === r.name && x.text === r.text)) continue; snippets().push({ id: Math.random().toString(36).slice(2), name: String(r.name), text: String(r.text), folder: String(r.folder || ''), tags: SN.parseTags((r.tags || []).join(',')), only: SN.parseTags((r.only || []).join(',')), envFile: String(r.envFile || '') }); n++; }
      save(); mirrorSnippets(); note('Добавлено команд: ' + n);
    }
  } catch (e) { note('Не получилось: ' + e.message, 9000); }
}
// One text to all open SSH tabs: always confirmed, with the tab list and the exact text.
async function broadcastDialog(preset) {
  const sshTabs = tabs.filter((t) => t.alive && t.pty && t.kind === 'ssh' && !t.docked);
  if (!sshTabs.length) return note('Нет открытых SSH-вкладок.');
  const text = await dialog({ title: 'Отправить во все SSH-вкладки (' + sshTabs.length + ')', text: 'Текст уйдёт во все открытые SSH-вкладки: ' + sshTabs.map((t) => t.title.replace(/^ssh · /, '')).join(', ') + '.', value: preset || '', ok: 'Дальше' });
  if (!text) return;
  const enter = await confirmBox('Нажать Enter после текста?', ['Без Enter команда только напечатается, и её можно проверить в каждой вкладке.', '', text], 'Да, выполнить');
  if (!(await confirmBox('Отправить в ' + sshTabs.length + ' вкладок?', [...sshTabs.map((t) => '• ' + t.title), '', text, '', enter ? 'С нажатием Enter.' : 'Без Enter.'], 'Отправить'))) return;
  for (const t of sshTabs) sendToTab(t, text, enter);
  note('Отправлено в ' + sshTabs.length + ' вкладок.');
}

/* ---------- Claude docked next to a host terminal ---------- */
function hostOfTab(t) { const m = t && t.kind === 'ssh' ? /^ssh · (.+)$/.exec(t.title) : null; return m ? m[1] : null; }
function syncDock() {
  const show = !!dockTab && state.ui.dockOn && state.ui.mode === 'hosts' && !!activeTab && !activeTab.docked;
  $('dock').classList.toggle('on', show);
  const bottom = state.ui.dockPos === 'bottom';
  $('main').classList.toggle('dockbottom', bottom);
  if (bottom) { $('dock').style.height = (state.ui.dockSize || 40) + '%'; $('dock').style.width = ''; } else { $('dock').style.width = (state.ui.dockSize || 42) + '%'; $('dock').style.height = ''; }
  if (!$('dock').querySelector('.grip-r')) {
    for (const [cls, vertical] of [['grip-r', false], ['grip-b', true]]) {
      const g = el('div', cls); g.id = 'dockgrip'; $('dock').appendChild(g);
      g.onmousedown = (ev) => {
        ev.preventDefault(); const r = $('main').getBoundingClientRect();
        const mv = (e) => { const p = vertical ? (r.bottom - e.clientY) / r.height : (r.right - e.clientX) / r.width; state.ui.dockSize = Math.round(Math.min(75, Math.max(20, p * 100))); $('dock').style[vertical ? 'height' : 'width'] = state.ui.dockSize + '%'; try { dockTab.fit.fit(); activeTab.fit.fit(); } catch (x) { /* hidden */ } };
        const up = () => { document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up); save(); };
        document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
      };
    }
  }
  if (dockTab) dockTab.host.classList.toggle('on', show);
  const bar = $('dockbar'); bar.textContent = '';
  if (show) {
    const host = hostOfTab(activeTab);
    bar.appendChild(el('b', '', 'Claude')).style.fontWeight = '600';
    if (host) {
      const g = BRK.findGrant(grants(), host, Date.now());
      const tag = el('span', 'tag', g ? 'доступ к ' + host + ': ' + (g.mode === 'rw' ? 'чтение и запись' : 'чтение') : 'нет доступа к ' + host); tag.style.cssText = g ? '' : 'color:#f2c14e;background:#3a3017'; bar.appendChild(tag);
      const b = el('button', 'btn', g ? 'Права…' : 'Дать доступ'); b.style.padding = '2px 8px'; b.onclick = () => grantDialog(host); bar.appendChild(b);
    }
    bar.appendChild(el('span')).style.flex = '1';
    const tc = el('button', 'btn', '→ в консоль'); tc.style.padding = '2px 8px'; tc.title = 'Выделенное в окне Claude вставить в терминал хоста (Ctrl+Shift+L)'; tc.onclick = toConsole; bar.appendChild(tc);
    const pos = el('button', 'btn', bottom ? '◨ Справа' : '⬓ Снизу'); pos.style.padding = '2px 8px'; pos.title = 'Где показывать Claude: справа от терминала или под ним'; pos.onclick = () => { state.ui.dockPos = bottom ? 'right' : 'bottom'; state.ui.dockSize = 0; save(); syncDock(); }; bar.appendChild(pos);
    const hide = el('button', 'btn', 'Скрыть'); hide.style.padding = '2px 8px'; hide.onclick = () => { state.ui.dockOn = false; save(); syncDock(); }; bar.appendChild(hide);
    const cl = el('button', 'btn', 'Закрыть claude'); cl.style.padding = '2px 8px'; cl.onclick = () => closeTab(dockTab); bar.appendChild(cl);
    setTimeout(() => { try { dockTab.fit.fit(); activeTab.fit.fit(); } catch (e) { /* hidden */ } }, 60);
  }
}
// "Claude ▸" in the tab bar: show the dock, or start claude in it (choose a project first)
function toggleDock() {
  if (dockTab && dockTab.alive) { state.ui.dockOn = !state.ui.dockOn; save(); syncDock(); return; }
  const projs = Object.values(state.projects || {});
  const start = async (p) => {
    if (dockTab) closeTab(dockTab);
    state.ui.dockOn = true;
    await launchProject(p, null, false, null, { dock: true });
    syncDock();
  };
  desktop.Menu.popup([
    ...projs.map((p) => ({ label: 'Claude рядом · проект ' + p.name, click: () => start(p) })),
    { label: 'Claude рядом · в домашней папке', click: () => start({ name: 'дом', dir: '', extraDirs: [], provider: 'claude' }) },
  ]).catch(() => {});
}

function renderTabs() {
  const bar = $('tabs'); bar.textContent = '';
  for (const t of visibleTabs()) {
    const b = el('button', 'tab' + (t === activeTab ? ' on' : ''));
    b.append(el('span', '', (t.alive ? '' : '○ ') + t.title));
    const x = el('button', 'x', '×'); x.setAttribute('aria-label', 'Закрыть вкладку'); x.onclick = (e) => { e.stopPropagation(); closeTab(t); };
    b.appendChild(x); b.onclick = () => activate(t); bar.appendChild(b);
  }
  const pin = $('tabpin'); pin.textContent = '';
  if (state.ui.mode === 'hosts') {
    const on = !!(dockTab && state.ui.dockOn);
    const d = el('button', 'tab pin' + (on ? ' on' : ''), (on ? '◧ ' : '◨ ') + 'Claude рядом'); d.title = 'Claude справа от терминала хоста (всегда на виду)'; d.onclick = toggleDock; pin.appendChild(d);
  }
  const cur = bar.querySelector('.tab.on'); if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  $('st1').textContent = activeTab ? activeTab.title : 'Нет открытых вкладок';
}
// ssh runs inside a shell: connection errors and password prompts stay visible, the tab survives a disconnect.
async function sshEntries() {
  const main = await desktop.fs.readFile('~/.ssh/config', 'utf8').catch(() => '');
  const parsed = SSH.parseConfig(main, 'config');
  const entries = [...parsed.entries];
  const incl = parsed.includes.some((i) => /config\.d/.test(i));
  for (const f of await desktop.fs.readdir('~/.ssh/config.d').catch(() => [])) {
    if (!f.isFile || (f.name === 'cmss-managed' && !incl)) continue;
    entries.push(...SSH.parseConfig(await desktop.fs.readFile('~/.ssh/config.d/' + f.name, 'utf8').catch(() => ''), f.name).entries);
  }
  return entries;
}
// What ~/.ssh/config says about this alias: covered by a specific entry or mask (not just «Host *»), and the first User/HostName/Port found (ssh takes the first value).
async function sshInfo(alias) {
  const entries = (await sshEntries().catch(() => [])).filter((e) => e.patterns.some((x) => SSH.matchesHostLine(alias, [x])) );
  const specific = entries.filter((e) => e.patterns.some((x) => x !== '*' && SSH.matchesHostLine(alias, [x])));
  const pick = (k) => { for (const e of entries) if (e.options[k]) return e.options[k]; return undefined; };
  return { covered: specific.length > 0, user: pick('user'), hostName: pick('hostname'), port: pick('port'), proxyJump: pick('proxyjump'), keyFile: pick('identityfile') };
}
async function sshCovers(alias) { return (await sshInfo(alias)).covered; }
async function openSsh(alias, force, forward) {
  const h = state.hosts[alias] || {};
  const info = await sshInfo(alias).catch(() => ({ covered: false }));
  const known = state.hosts[alias] ? h : null;
  // Whatever is still unknown (no config entry, no inventory/SecureCRT data) is asked once and remembered.
  let user = info.user || h.user;
  if (!user) {
    const v = await dialog({ title: 'Пользователь для «' + alias + '»', text: 'Не нашёл логин ни в ~/.ssh/config, ни в inventory/SecureCRT. Введите — запомню для этого хоста. Пусто — подключиться с локальным именем.', value: state.ui.lastUser || '', ok: 'Подключиться' });
    if (v === null) return;
    if (v.trim()) { user = v.trim(); state.ui.lastUser = user; if (known) { h.user = user; save(); } }
  }
  let addr = (force && force.addr) || info.hostName || h.hostName;
  if (!info.covered && !addr) {
    const v = await dialog({ title: 'Адрес для «' + alias + '»', text: 'Имя не разрешится: нет записи в ~/.ssh/config и адреса в inventory/SecureCRT. Введите IP или FQDN. Пусто — пробовать как есть.', value: '', ok: 'Дальше' });
    if (v === null) return;
    if (v.trim()) { addr = v.trim(); if (known) { h.hostName = addr; save(); } }
  }
  if (/\.ppk$/i.test(h.keyFile || '')) note('Ключ «' + h.keyFile + '» в формате PuTTY (.ppk): OpenSSH его не читает. Конвертируйте в PuTTYgen: Conversions → Export OpenSSH key.', 12000);
  let line;
  if (info.covered) {
    const a = ['ssh']; if (user && !info.user) a.push('-l', user); if (addr && (!info.hostName || (force && force.addr)) && addr !== alias) a.push('-o', 'HostName=' + addr); if (h.keyFile && !(info.keyFile)) a.push('-i', h.keyFile); a.push(alias); line = a.map(q).join(' ');
  } else {
    const a = ['ssh']; if (h.proxyJump) a.push('-J', h.proxyJump); if (h.port) a.push('-p', String(h.port)); if (h.keyFile) a.push('-i', h.keyFile);
    a.push((user ? user + '@' : '') + (addr || alias)); line = a.map(q).join(' ');
    note('В ~/.ssh/config нет записи для «' + alias + '», подключаюсь по данным inventory' + (h.linked ? ' (' + h.linked + ')' : '') + '. Чтобы работали knock и ключи, запишите конфиг: меню «Хосты» → «SSH-правила».', 12000);
  }
  if (forward) line = line.replace(/^ssh\b/, 'ssh -N -o ExitOnForwardFailure=yes -L ' + forward.spec);
  const tb = addTab((forward ? 'tunnel · ' : 'ssh · ') + alias + (forward ? ' :' + forward.local : ''), forward ? 'tunnel' : 'ssh', shellCandidates(), undefined, () => line); tb.sshAlias = forward ? null : alias; tb.forced = !!force;
}
// ssh could not resolve the name: ask for the real address (suggesting similar hosts that have one), remember it and reconnect.
async function resolveFix(tab) {
  const alias = tab.sshAlias; const h = state.hosts[alias];
  if (h && h.ip && !tab.forced && h.ip !== h.hostName) { note('Имя «' + (h.hostName || alias) + '» не разрешается — подключаюсь по IP ' + h.ip + ' (из inventory).', 8000); closeTab(tab); return openSsh(alias, { addr: h.ip }); }
  const sim = Object.entries(state.hosts).filter(([a, x]) => a !== alias && x.hostName && x.hostName !== a && ID.score({ alias }, { alias: a, hostName: x.hostName }).score >= 55).slice(0, 4).map(([a, x]) => a + ' → ' + x.hostName);
  const v = await dialog({ title: 'Имя «' + alias + '» не разрешается', text: 'Нет DNS-записи (возможно, это виртуальный адрес или имя из inventory). Введите IP или имя, по которому хост доступен — запомню и подключусь заново.' + (sim.length ? ' Похожие хосты: ' + sim.join('; ') + '.' : ''), value: (h && h.hostName && h.hostName !== alias) ? h.hostName : '', ok: 'Подключиться' });
  if (!v || !v.trim()) return;
  if (h) { h.hostName = v.trim(); save(); }
  closeTab(tab);
  if (h) openSsh(alias); else note('Хоста «' + alias + '» нет в списке: адрес не сохранён.');
}
async function openClaude(providerId, opts) {
  const label = provName(providerId);
  const cwd = await dialog({ title: label + ': папка проекта', text: 'Рабочая папка для claude. Пусто — домашняя.', value: state.ui.lastCwd || '', ok: 'Запустить' });
  if (cwd === null) return;
  state.ui.lastCwd = cwd; save();
  const dir = cwd.trim() || undefined;
  const name = (dir || '~').replace(/\\/g, '/').split('/').filter(Boolean).pop() || '~';
  let spec; try { spec = await providerSpec(providerId); } catch (e) { return note('Провайдер: ' + e.message, 12000); }
  runClaude(spec.command, spec.prefix, dir, label + ' · ' + name, opts);
}
function claudeMoreMenu() {
  desktop.Menu.popup(Object.values(providers()).map((p) => ({ label: 'Новый claude · ' + p.name, click: () => openClaude(p.id) }))).catch(() => {});
}
function openShell() { addTab('терминал', 'shell', shellCandidates()); }

/* ---------- palette ---------- */
let palItems = []; let palIdx = 0;
function openPalette() { $('modal').classList.add('on'); $('mi').value = ''; palette(); $('mi').focus(); }
function closePalette() { $('modal').classList.remove('on'); if (activeTab) activeTab.term.focus(); }
function palette() {
  const q = $('mi').value.trim().toLowerCase();
  const actions = [
    ['Действие', 'Настройки', () => settingsDialog()],
    ['Действие', 'Сохранённые команды', () => snippetsDialog()],
    ['Действие', 'Отправить текст во все SSH-вкладки', () => broadcastDialog()],
    ['Действие', 'SSH-туннель (проброс порта)', () => tunnelDialog()],
    ['Действие', 'Копировать файл на хост / с хоста', () => copyFileDialog()],
    ['Действие', 'Новый claude', () => openClaude('claude', 'claude')],
    ['Действие', 'Новый nauclaude', () => openClaude('nauclaude')],
    ['Действие', 'Провайдеры', () => providersDialog()],
    ['Действие', 'Подготовить VS Code (Remote-SSH, Claude Code)', () => prepareVSCode()],
    ['Действие', 'Разрешения приложения', () => permissionsPanel(false)],
    ['Действие', 'Менеджер Claude (MCP, skills, плагины, CLAUDE.md)', () => claudeManager()],
    ['Действие', 'Расход токенов', usageDialog],
    ['Действие', 'Очередь передачи', handoffQueueDialog],
    ['Действие', 'Интеграции (Jira, GitLab, GitHub)', integrationsDialog],
    ['Действие', 'GitLab: пайплайны, файлы, раннеры', () => gitlabDialog()],
    ['Действие', 'Сводка времени и ворклоги Jira', () => worklogDialog()],
    ['Действие', 'Динамика бэклога Jira', backlogDialog],
    ['Действие', 'Локальные модели (Ollama)', () => localModelsDialog()],
    ['Действие', 'Новый терминал', openShell],
    ['Действие', 'Новая папка', () => newFolder(null)],
    ['Действие', 'Удалить хосты', () => deleteHostsDialog('')],
    ['Действие', 'Сбросить хосты и ssh-файлы Ops Deck', resetDialog],
    ['Действие', 'Проверить совпадения хостов', reviewDialog],
    ['Действие', 'Импорт из ~/.ssh/config', importSsh],
    ['Действие', 'SSH-правила (маски, knock)', sshRules],
    ['Действие', 'Импорт из SecureCRT', importSecureCrt],
    ['Действие', 'Импорт из PuTTY', importPutty],
    ['Действие', 'Импорт из MobaXterm', importMobaXterm],
    ['Действие', 'Доступ Claude к хостам', () => grantDialog('')],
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
  syncDock();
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
      { label: 'Продолжить на другом провайдере…', click: () => continueElsewhere(s) },
      { label: 'Отложить в очередь передачи…', click: () => queueForLater(s) },
      ...(s.cwd ? [{ label: 'Открыть папку сессии в VS Code', click: () => openFolderInCode(s.cwd) }] : []),
      { label: 'Скопировать ID сессии', click: () => copyText(s.id) },
    ]).catch(() => {}); };
    box.appendChild(r);
  }
  if (!shown.length) box.appendChild(el('div', '', 'Ничего нет. Запустите claude или создайте проект.')).style.cssText = 'color:var(--muted);padding:12px';
}

// quoting for the line typed into the shell: cmd/PowerShell use double quotes, POSIX shells single quotes
function q(x) {
  if (isWin) return /[\s"&|<>^]/.test(x) ? '"' + x.replace(/"/g, '\\"') + '"' : x;
  return /[^\w@%+=:,./~-]/.test(x) ? "'" + x.replace(/'/g, "'\\''") + "'" : x;
}
// Run claude inside an interactive shell: if it exits or fails, the tab stays and shows why.
function runClaude(command, args, dir, title, opts) {
  const cmd = [command, ...args].map(q).join(' ');
  return addTab(title, 'claude', shellCandidates(), dir, (k) => {
    if (!dir) return cmd;
    if (k === 'cmd') return 'cd /d ' + q(dir) + ' && ' + cmd;
    if (k === 'ps') return "Set-Location -LiteralPath '" + dir.replace(/'/g, "''") + "'; " + cmd;
    return 'cd ' + q(dir) + ' && ' + cmd;
  }, opts);
}
function providerCmd(p) {
  if (p === 'nauclaude') return state.ui.nauclaudePath || 'nauclaude';
  return 'claude';
}
async function detectNauclaude() {
  if (state.ui.nauclaudePath) return;
  if (!isWin) {
    const home = ((await resolveHome()) || '').replace(/[\\/]+$/, '');
    for (const f of [home + '/.local/bin/nauclaude', home + '/bin/nauclaude', home + '/claude-setup/nauclaude.sh', home + '/Documents/Devops/claude-setup/nauclaude.sh']) if (await desktop.fs.exists(f).catch(() => false)) { state.ui.nauclaudePath = f; save(); return; }
    const w = await runCmd('sh', ['-c', 'command -v nauclaude']); if (w.out.trim()) { state.ui.nauclaudePath = w.out.trim().split('\n')[0]; save(); }
    return;
  }
  const home = (await resolveHome()) || '';
  for (const rel of ['Documents/Devops/claude-setup/nauclaude.cmd', 'Documents/claude-setup/nauclaude.cmd']) {
    const full = home.replace(/[\\/]+$/, '') + '/' + rel;
    if (await desktop.fs.exists(full).catch(() => false)) { state.ui.nauclaudePath = full.replace(/\//g, '\\'); save(); return; }
  }
}
/* ---------- providers ---------- */
function providers() {
  if (!state.providers || !state.providers.claude) state.providers = { ...PV.defaultProviders(state.ui.nauclaudePath), ...(state.providers || {}) };
  if (state.providers.nauclaude && state.providers.nauclaude.kind === 'launcher' && state.ui.nauclaudePath) state.providers.nauclaude.cmd = state.ui.nauclaudePath;
  return state.providers;
}
const provName = (id) => (providers()[id] || { name: id }).name;
async function opsPath(rel) { const h = ((await resolveHome()) || '').replace(/[\\/]+$/, ''); const full = h + '/.ops-deck/' + rel; return isWin ? full.replace(/\//g, '\\') : full; }
const secretFile = (id) => opsPath('secrets/' + id + (isWin ? '.dpapi' : '.token'));
async function hasToken(id) { return desktop.fs.exists(await secretFile(id)).catch(() => false); }
async function saveToken(id, token) {
  await desktop.fs.mkdir('~/.ops-deck/secrets', { recursive: true });
  const dest = await secretFile(id);
  if (isWin) {
    // DPAPI: only this Windows user on this PC can decrypt the file. The plain temp file is removed right away.
    const tmp = await opsPath('secrets/.in-' + id);
    await desktop.fs.writeFile(tmp, token, 'utf8');
    const ps = "$t=Get-Content -Raw -LiteralPath '" + tmp.replace(/'/g, "''") + "'; ConvertTo-SecureString $t.Trim() -AsPlainText -Force | ConvertFrom-SecureString | Set-Content -LiteralPath '" + dest.replace(/'/g, "''") + "'";
    const r = await runCmd('powershell', ['-NoProfile', '-Command', ps]);
    await desktop.fs.rm(tmp).catch(() => {});
    if (!(await desktop.fs.exists(dest).catch(() => false))) throw new Error('не удалось зашифровать токен: ' + firstLine(r.err));
  } else {
    await desktop.fs.writeFile(dest, token.trim(), 'utf8');
    await runCmd('chmod', ['600', dest]);
  }
}
async function deleteToken(id) { await desktop.fs.rm(await secretFile(id)).catch(() => {}); }
async function readToken(id) {
  const f = await secretFile(id);
  if (!(await desktop.fs.exists(f).catch(() => false))) return null;
  if (!isWin) return (await desktop.fs.readFile(f, 'utf8').catch(() => '')).trim() || null;
  const ps = "$s=Get-Content -LiteralPath '" + f.replace(/'/g, "''") + "' | ConvertTo-SecureString; $b=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($s); [Runtime.InteropServices.Marshal]::PtrToStringAuto($b)";
  const r = await runCmd('powershell', ['-NoProfile', '-Command', ps]);
  return (r.out || '').replace(/\r?\n$/, '') || null;
}
// Host passwords: stored encrypted on this PC only (never in state.json, never visible to Claude). Used only to answer an ssh «password:» prompt.
const hostSecretId = (alias) => 'host-' + Array.from(new TextEncoder().encode(String(alias).toLowerCase())).map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 80);
async function answerPasswordPrompt(tab) {
  const alias = tab.sshAlias; const h = state.hosts[alias] || {};
  let pw = await readToken(hostSecretId(alias)).catch(() => null);
  if (!pw) {
    const who = (h.user ? h.user + '@' : '') + (h.hostName || alias);
    pw = await dialog({ title: 'Пароль для ' + who, text: 'Ввести в ssh и запомнить на этом компьютере в зашифрованном виде. Отмена — введёте в терминале сами. Лучше ключи; пароль нужен хостам без ключа.', value: '', ok: 'Ввести и запомнить', secret: true });
    if (!pw) { tab.term.focus(); return; }
    await saveToken(hostSecretId(alias), pw).catch((e) => note('Пароль не сохранён: ' + e.message, 9000));
  }
  if (tab.alive && tab.pty) tab.pty.write(pw + '\r').catch(() => {});
  tab.term.focus();
}
async function writeScripts(p) {
  await desktop.fs.mkdir('~/.ops-deck/run', { recursive: true });
  const secretPath = await secretFile(p.id);
  const script = await opsPath('run/' + p.id + (isWin ? '.ps1' : '.sh'));
  await desktop.fs.writeFile(script, PV.renderLauncher(p, { platform: isWin ? 'win32' : 'linux', secretPath }), 'utf8');
  return script;
}
// {command, prefix} for starting claude through provider `id`; endpoint providers go through a generated script.
async function providerSpec(id) {
  const p = providers()[id] || providers().claude;
  if (p.kind === 'endpoint') {
    if (!(await hasToken(p.id))) throw new Error('для «' + p.name + '» не сохранён токен — откройте «Провайдеры»');
    return PV.launchSpec(p, { platform: isWin ? 'win32' : 'linux', scriptPath: await writeScripts(p) });
  }
  return PV.launchSpec(p, { platform: isWin ? 'win32' : 'linux', nauPath: state.ui.nauclaudePath });
}
async function testProvider(p) {
  if (p.kind !== 'endpoint') return { ok: true, text: 'Для этого типа проверка не нужна — проверьте запуском.' };
  if (!(await hasToken(p.id))) return { ok: false, text: 'Токен не сохранён.' };
  const script = await opsPath('run/test-' + p.id + (isWin ? '.ps1' : '.sh'));
  await desktop.fs.mkdir('~/.ops-deck/run', { recursive: true });
  await desktop.fs.writeFile(script, PV.renderTest(p, { platform: isWin ? 'win32' : 'linux', secretPath: await secretFile(p.id) }), 'utf8');
  const r = isWin ? await runCmd('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script]) : await runCmd('sh', [script]);
  await desktop.fs.rm(script).catch(() => {});
  return PV.interpretTest(r.out + '\n' + r.err);
}
const fieldCss = 'width:100%';
// A dialog opened with embed() renders into a pane (settings window) instead of an overlay. Only the first modal() call takes the pane.
let embedTarget = null;
let zTop = 90; // every new dialog goes above the previous ones
function embed(pane, fn) {
  embedTarget = pane; setTimeout(() => { if (embedTarget === pane) embedTarget = null; }, 3000);
  Promise.resolve().then(fn).catch((e) => note('Ошибка: ' + e.message, 9000));
}
function modal(build, width = 560) {
  if (embedTarget) {
    const pane = embedTarget; embedTarget = null;
    return new Promise((resolve) => {
      pane.textContent = '';
      const box = el('div'); box.style.cssText = 'display:flex;flex-direction:column;gap:10px;width:100%'; pane.appendChild(box);
      const close = (v) => { if (pane.__reopen) pane.__reopen(); resolve(v); };
      // A pane has no window to close: hide the dialogs' own «Закрыть» buttons (they get redrawn, so watch for it).
      const hideClose = () => { for (const b of box.querySelectorAll('button')) if (b.textContent === 'Закрыть') b.style.display = 'none'; };
      new MutationObserver(hideClose).observe(box, { childList: true, subtree: true });
      build(box, close); hideClose();
    });
  }
  return new Promise((resolve) => {
    const wrap = el('div'); wrap.style.cssText = 'position:fixed;inset:0;background:rgba(5,6,8,.62);display:flex;justify-content:center;padding-top:60px;z-index:' + (++zTop) + '';
    const box = el('div'); box.style.cssText = 'width:' + width + 'px;max-width:94%;height:fit-content;max-height:86vh;overflow:auto;background:#161a21;border:1px solid #2f3645;border-radius:12px;padding:16px;display:flex;flex-direction:column;gap:10px';
    const close = (v) => { wrap.remove(); resolve(v); };
    wrap.appendChild(box); document.body.appendChild(wrap);
    wrap.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(null); });
    build(box, close);
  });
}
// Hides the modal while another dialog works on top of it, then brings it back.
async function aside(box, f) { const w = box.parentElement; w.style.display = 'none'; try { await f(); } catch (e) { note('Ошибка: ' + e.message, 10000); } finally { w.style.display = 'flex'; } }
function labeled(box, label, input, hint) {
  const l = el('label'); l.style.cssText = 'display:flex;flex-direction:column;gap:4px';
  l.appendChild(el('span', '', label)).style.cssText = 'font-size:12px;color:var(--muted)';
  input.style.cssText = fieldCss; input.setAttribute('aria-label', label); l.appendChild(input);
  if (hint) l.appendChild(el('span', '', hint)).style.cssText = 'font-size:11px;color:var(--muted)';
  box.appendChild(l); return input;
}
async function pickProvider(title, current) {
  return modal((box, close) => {
    box.appendChild(el('div', '', title)).style.fontWeight = '600';
    for (const p of Object.values(providers())) {
      const b = el('button', 'btn' + (p.id === current ? ' primary' : ''), p.name + (p.kind === 'endpoint' ? '  ·  ' + p.baseUrl.replace(/^https?:\/\//, '') : ''));
      b.style.textAlign = 'left'; b.onclick = () => close(p.id); box.appendChild(b);
    }
    const c = el('button', 'btn', 'Отмена'); c.onclick = () => close(null); box.appendChild(c);
  }, 460);
}
async function editProvider(existing) {
  const p0 = existing || { kind: 'endpoint', authVar: 'ANTHROPIC_AUTH_TOKEN', extraEnv: {} };
  return modal((box, close) => {
    box.appendChild(el('div', '', existing ? 'Провайдер: ' + existing.name : 'Новый провайдер')).style.fontWeight = '600';
    box.appendChild(el('div', '', 'Любой Anthropic-совместимый endpoint (GLM, Kimi, свой прокси, LiteLLM, Ollama и т. п.). Настройки действуют только в вкладках, запущенных через этого провайдера.')).style.cssText = 'color:var(--muted);line-height:1.5;font-size:12px';
    const name = labeled(box, 'Название', el('input')); name.value = p0.name || '';
    const url = labeled(box, 'Базовый URL', el('input'), 'Например https://open.bigmodel.cn/api/anthropic — без /v1/messages'); url.value = p0.baseUrl || '';
    const tok = labeled(box, 'Токен', el('input'), existing && existing.hasToken ? 'Токен сохранён. Оставьте пустым, чтобы не менять.' : 'Хранится зашифрованно на этом компьютере, в state.json не попадает.'); tok.type = 'password'; tok.autocomplete = 'off';
    const auth = labeled(box, 'Как передавать токен', el('select'));
    for (const [v, l] of [['ANTHROPIC_AUTH_TOKEN', 'Authorization: Bearer (ANTHROPIC_AUTH_TOKEN)'], ['ANTHROPIC_API_KEY', 'x-api-key (ANTHROPIC_API_KEY)']]) { const o = el('option', '', l); o.value = v; auth.appendChild(o); } auth.value = p0.authVar || 'ANTHROPIC_AUTH_TOKEN';
    const g = el('div'); g.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:8px';
    const mk = (label, key) => { const i = labeled(g, label, el('input')); i.value = p0[key] || ''; return i; };
    const model = mk('Основная модель', 'model'), small = mk('Быстрая модель (small)', 'small'), opus = mk('Вместо opus', 'opus'), sonnet = mk('Вместо sonnet', 'sonnet'), haiku = mk('Вместо haiku', 'haiku');
    box.appendChild(g);
    const extra = labeled(box, 'Доп. переменные окружения', el('textarea'), 'По одной в строке: ИМЯ=значение, например API_TIMEOUT_MS=3000000'); extra.rows = 3; extra.value = Object.entries(p0.extraEnv || {}).map(([k, v]) => k + '=' + v).join('\n');
    const msg = el('div'); msg.style.cssText = 'min-height:18px;font-size:12px;line-height:1.4;white-space:pre-wrap'; box.appendChild(msg);
    const row = el('div'); row.style.cssText = 'display:flex;gap:8px;justify-content:flex-end';
    const no = el('button', 'btn', 'Отмена'); const test = el('button', 'btn', 'Проверить соединение'); const yes = el('button', 'btn primary', 'Сохранить');
    row.append(no, test, yes); box.appendChild(row);
    const collect = () => {
      const extraEnv = {}; for (const ln of extra.value.split('\n')) { const m = /^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*)$/.exec(ln); if (m) extraEnv[m[1]] = m[2].trim(); }
      return PV.normalize({ id: existing ? existing.id : undefined, name: name.value, kind: 'endpoint', baseUrl: url.value, authVar: auth.value, model: model.value, small: small.value, opus: opus.value, sonnet: sonnet.value, haiku: haiku.value, extraEnv });
    };
    const store = async (p) => {
      const errs = PV.validate(p); if (errs.length) { msg.style.color = '#ff8a80'; msg.textContent = errs.join('; '); return false; }
      if (!existing) { let id = p.id, n = 1; while (providers()[id]) id = p.id + '-' + (++n); p.id = id; }
      if (tok.value.trim()) { try { await saveToken(p.id, tok.value); } catch (e) { msg.style.color = '#ff8a80'; msg.textContent = e.message; return false; } tok.value = ''; }
      providers()[p.id] = p; save(); return p;
    };
    test.onclick = async () => { const p = collect(); const s = await store(p); if (!s) return; msg.style.color = 'var(--muted)'; msg.textContent = 'Проверяю…'; const r = await testProvider(s); msg.style.color = r.ok ? '#4cc9b0' : '#ff8a80'; msg.textContent = r.text; };
    yes.onclick = async () => { const s = await store(collect()); if (s) close(s.id); };
    no.onclick = () => close(null);
    name.focus();
  }, 600);
}
async function providersDialog() {
  const render1 = async (box, close) => {
    box.textContent = '';
    box.appendChild(el('div', '', 'Провайдеры')).style.fontWeight = '600';
    box.appendChild(el('div', '', 'Куда claude отправляет запросы. Провайдер выбирается для проекта или для отдельной сессии; окружение задаётся только для вкладки и не меняет остальные.')).style.cssText = 'color:var(--muted);line-height:1.5;font-size:12px';
    for (const p of Object.values(providers())) {
      const r = el('div', 'row host');
      r.append(el('span', 'name', p.name), el('span', 'tag', p.kind === 'official' ? 'официальный' : p.kind === 'launcher' ? 'свой скрипт' : 'endpoint'));
      if (p.kind === 'endpoint') { r.appendChild(el('span', 'n mono', p.baseUrl.replace(/^https?:\/\//, ''))); r.appendChild(el('span', 'tag', (await hasToken(p.id)) ? 'токен есть' : 'нет токена')); }
      if (p.kind === 'launcher') r.appendChild(el('span', 'n mono', p.cmd));
      if (p.kind === 'endpoint') {
        const e = el('button', 'btn', 'Изменить'); e.onclick = async () => { await editProvider({ ...p, hasToken: await hasToken(p.id) }); render1(box, close); };
        const d = el('button', 'btn', 'Удалить'); d.onclick = async () => { if (await dialog({ title: 'Удалить провайдер «' + p.name + '»?', text: 'Сохранённый токен тоже будет удалён.', ok: 'Удалить', danger: true })) { delete providers()[p.id]; await deleteToken(p.id); save(); render1(box, close); } };
        r.append(e, d);
      }
      box.appendChild(r);
    }
    const row = el('div'); row.style.cssText = 'display:flex;gap:8px;justify-content:space-between;margin-top:6px';
    const add = el('button', 'btn primary', '+ Добавить endpoint'); add.onclick = async () => { await editProvider(null); render1(box, close); };
    const done = el('button', 'btn', 'Закрыть'); done.onclick = () => close();
    row.append(add, done); box.appendChild(row);
  };
  return modal((box, close) => { render1(box, close); }, 720);
}
async function findSessionFile(id) {
  const dirs = await desktop.fs.readdir(CLAUDE_DIR).catch(() => []);
  for (const d of dirs) { const f = CLAUDE_DIR + '/' + d.name + '/' + id + '.jsonl'; if (await desktop.fs.exists(f).catch(() => false)) return f; }
  return null;
}
// Handoff: a brief of a session is written to ~/.ops-deck/handoff and tracked in a queue (pending → started → done).
async function makeBrief(s, to) {
  const f = await findSessionFile(s.id);
  if (!f) { note('Файл сессии не найден.'); return null; }
  const text = await desktop.fs.readFile(f, 'utf8').catch(() => '');
  const brief = PV.handoffBrief(text, { title: s.title });
  await desktop.fs.mkdir('~/.ops-deck/handoff', { recursive: true });
  const bp = await opsPath('handoff/' + s.id.slice(0, 8) + '-' + to + '.md');
  await desktop.fs.writeFile(bp, brief, 'utf8');
  return { bp, brief };
}
const handoffProject = (cwd) => Object.values(state.projects || {}).find((x) => x.dir === cwd) || { dir: cwd, extraDirs: [], name: String(cwd || '').replace(/\\/g, '/').split('/').filter(Boolean).pop() || 'сессия' };
function queueAdd(s, to, bp, status) {
  state.ui.handoffQueue = state.ui.handoffQueue || [];
  const e = { id: s.id.slice(0, 8) + '-' + to + '-' + Date.now().toString(36), session: s.id, title: s.title, cwd: s.cwd, to, brief: bp, created: Date.now(), status };
  state.ui.handoffQueue.push(e); save(); return e;
}
async function startHandoff(e) {
  const p = handoffProject(e.cwd);
  await launchProject({ ...p, provider: e.to }, null, false, 'Прочитай файл ' + e.brief + ' — это выжимка предыдущей сессии. Продолжи работу с того места, где она остановилась; если что-то неясно, спроси.');
  e.status = 'started'; e.started = Date.now(); save();
}
// New tab on another provider that starts from a brief of the old session.
async function continueElsewhere(s) {
  const to = await pickProvider('Продолжить «' + s.title + '» на провайдере:', null); if (!to) return;
  const r = await makeBrief(s, to); if (!r) return;
  const e = queueAdd(s, to, r.bp, 'pending');
  await startHandoff(e);
  note('Новая вкладка на «' + provName(to) + '». Выжимка: ' + r.bp, 10000);
}
// Put a session in the queue without starting it (to continue later, on another provider or after a limit resets).
async function queueForLater(s) {
  const to = await pickProvider('Отложить «' + s.title + '». Продолжить на провайдере:', null); if (!to) return;
  const r = await makeBrief(s, to); if (!r) return;
  queueAdd(s, to, r.bp, 'pending'); note('В очереди передачи. Открыть: Меню → Очередь передачи.', 8000);
}
async function handoffQueueDialog() {
  return modal((box, close) => {
    const draw = async () => {
      box.textContent = ''; box.appendChild(el('div', '', 'Очередь передачи')).style.fontWeight = '600';
      const t = el('div', 'tag', 'Сессии, которые вы отложили или передали на другой провайдер. У каждой есть выжимка в ~/.ops-deck/handoff.'); t.style.cssText = 'margin:4px 0 8px;line-height:1.5'; box.appendChild(t);
      const q = (state.ui.handoffQueue || []).slice().reverse();
      if (!q.length) box.appendChild(el('div', 'tag', 'Очередь пуста. «Отложить» и «Продолжить на другом провайдере» есть в меню сессии.'));
      const label = { pending: 'ждёт', started: 'начато', done: 'готово' };
      for (const e of q) {
        const r = el('div', 'row'); r.style.gap = '6px';
        const st = el('span', 'tag', label[e.status] || e.status); if (e.status === 'pending') st.style.color = '#ffd166'; if (e.status === 'done') st.style.color = '#3ecfb0';
        const nm = el('span', 'name', e.title || e.session.slice(0, 8)); nm.style.cssText = 'flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap'; nm.title = e.title || '';
        r.append(st, nm, el('span', 'tag', provName(e.to)), el('span', 'n', new Date(e.created).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })));
        const b = (txt, f) => { const x = el('button', 'btn', txt); x.onclick = f; r.appendChild(x); };
        if (e.status !== 'done') b(e.status === 'pending' ? 'Продолжить' : 'Ещё раз', async () => { await startHandoff(e); draw(); });
        b('Выжимка', async () => { const tx = await readText(e.brief); await confirmBox('Выжимка: ' + (e.title || ''), [(tx || 'файл не найден').slice(0, 6000)], 'Закрыть'); });
        if (e.status !== 'done') b('Готово', () => { e.status = 'done'; save(); draw(); });
        b('Убрать', async () => { state.ui.handoffQueue = state.ui.handoffQueue.filter((x) => x !== e); save(); draw(); });
        box.appendChild(r);
      }
      const cl = el('button', 'btn', 'Закрыть'); cl.style.marginTop = '8px'; cl.onclick = () => close(); box.appendChild(cl);
    };
    draw();
  }, 860);
}

/* ---------- Claude manager: MCP / skills / plugins / CLAUDE.md ---------- */
const withTimeout = (p, ms, fallback) => Promise.race([p, new Promise((r) => setTimeout(() => r(fallback), ms))]);
// `claude` is a .cmd shim on Windows, so it goes through cmd.exe
const claudeRun = (args, ms = 60000) => withTimeout(isWin ? runCmd('cmd.exe', ['/c', 'claude', ...args]) : runCmd('claude', args), ms, { out: '', err: 'нет ответа за ' + ms / 1000 + ' с' });
const claudeHome = async () => ((await resolveHome()) || '').replace(/[\\/]+$/, '') + '/.claude';
async function readText(path) { return desktop.fs.readFile(path, 'utf8').catch(() => null); }
// backup next to the file, then write
async function safeWrite(path, text) {
  const old = await readText(path);
  if (old !== null) await desktop.fs.writeFile(path + '.bak-opsdeck-' + new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19), old, 'utf8');
  await desktop.fs.writeFile(path, text, 'utf8');
}
function diffView(d) {
  const box = el('div'); box.style.cssText = 'font:12px/1.5 ui-monospace,Consolas,monospace;background:#0f1218;border:1px solid var(--line2);border-radius:6px;padding:8px;max-height:260px;overflow:auto;white-space:pre-wrap';
  for (const l of CC.foldDiff(d, 2)) {
    const r = el('div', '', (l.t === '…' ? '⋯' : l.t + ' ' + l.s));
    r.style.color = l.t === '+' ? '#4cc9b0' : l.t === '-' ? '#ff8a80' : 'var(--muted)'; box.appendChild(r);
  }
  if (!d.added && !d.removed) box.textContent = 'Изменений нет.';
  return box;
}
function confirmBox(title, lines, ok) {
  return modal((box, close) => {
    box.appendChild(el('div', '', title)).style.fontWeight = '600';
    for (const l of lines) { const d = el('div', 'mono', l); d.style.cssText = 'background:#0f1218;border-radius:6px;padding:8px;word-break:break-all;font-size:12px'; box.appendChild(d); }
    const row = el('div'); row.style.cssText = 'display:flex;gap:8px;justify-content:flex-end';
    const no = el('button', 'btn', 'Отмена'), yes = el('button', 'btn primary', ok || 'Выполнить');
    no.onclick = () => close(false); yes.onclick = () => close(true); row.append(no, yes); box.appendChild(row);
  }, 560).then((v) => !!v);
}
async function claudeManager(tab0) {
  let tab = tab0 || 'mcp';
  const ch = await claudeHome();
  return modal((box, close) => {
    const body = el('div'); body.style.cssText = 'display:flex;flex-direction:column;gap:8px';
    const draw = async () => {
      box.textContent = '';
      const bar = el('div'); bar.style.cssText = 'display:flex;gap:6px;align-items:center';
      for (const [id, l] of [['mcp', 'MCP-серверы'], ['skills', 'Skills'], ['plugins', 'Плагины'], ['md', 'CLAUDE.md']]) { const b = el('button', 'btn' + (id === tab ? ' primary' : ''), l); b.onclick = () => { tab = id; draw(); }; bar.appendChild(b); }
      const x = el('button', 'btn', 'Закрыть'); x.style.marginLeft = 'auto'; x.onclick = () => close(); bar.appendChild(x);
      box.append(bar, body); body.textContent = '';
      body.appendChild(el('div', '', 'Установка, удаление и правки — только после вашего подтверждения; перед записью файлы копируются в .bak-opsdeck-*.')).style.cssText = 'color:var(--muted);font-size:12px';
      if (tab === 'mcp') await drawMcp(); else if (tab === 'skills') await drawSkills(); else if (tab === 'plugins') await drawPlugins(); else await drawMd();
    };
    const msgBox = () => { const m = el('div'); m.style.cssText = 'font-size:12px;white-space:pre-wrap;min-height:16px'; return m; };
    async function drawMcp() {
      const m = msgBox(); const list = el('div'); body.append(list, m);
      const home = ((await resolveHome()) || '').replace(/[\\/]+$/, '');
      const cj = tryJson((await readText(home + '/.claude.json')) || '') || {};
      const items = [];
      for (const [n, v] of Object.entries(cj.mcpServers || {})) items.push({ name: n, scope: 'user', target: v.url || [v.command, ...(v.args || [])].join(' '), type: v.type || (v.url ? 'http' : 'stdio') });
      for (const [dir, pr] of Object.entries(cj.projects || {})) for (const [n, v] of Object.entries(pr.mcpServers || {})) items.push({ name: n, scope: dir.replace(/\\/g, '/').split('/').filter(Boolean).pop(), target: v.url || [v.command, ...(v.args || [])].join(' '), type: v.type || (v.url ? 'http' : 'stdio') });
      if (!items.length) list.appendChild(el('div', '', 'В ~/.claude.json серверов нет. MCP из плагинов и коннекторов claude.ai здесь не видны.')).style.color = 'var(--muted)';
      const status = {};
      const paint = () => {
        list.textContent = '';
        for (const it of items) {
          const row = el('div', 'row host'); row.append(el('span', 'name', it.name), el('span', 'tag', it.scope === 'user' ? 'везде' : 'проект ' + it.scope), el('span', 'tag', it.type));
          if (status[it.name]) row.appendChild(el('span', 'tag', status[it.name]));
          row.appendChild(el('span', 'n mono', it.target.slice(0, 50))); row.title = it.target;
          if (it.scope === 'user') { const del = el('button', 'btn', 'Удалить'); del.onclick = async () => { if (await confirmBox('Удалить MCP-сервер «' + it.name + '»?', ['claude mcp remove --scope user ' + it.name], 'Удалить')) { const rr = await claudeRun(['mcp', 'remove', '--scope', 'user', it.name]); m.textContent = firstLine(rr.out + rr.err); draw(); } }; row.appendChild(del); }
          list.appendChild(row);
        }
      };
      paint();
      const chk = el('button', 'btn', 'Проверить, какие отвечают'); chk.style.alignSelf = 'flex-start';
      chk.onclick = async () => { m.style.color = 'var(--muted)'; m.textContent = 'Проверяю (до минуты)…'; const rr = await claudeRun(['mcp', 'list']); const parsed = CC.parseMcpList(rr.out); if (!parsed.length) { m.textContent = 'Не получилось: ' + (firstLine(rr.err) || 'пустой ответ'); return; } for (const p of parsed) status[p.name] = { ok: 'работает', fail: 'не отвечает', auth: 'нужна авторизация', unknown: '?' }[p.status]; m.textContent = 'Готово.'; paint(); };
      body.insertBefore(chk, m);
      const f = el('div'); f.style.cssText = 'display:grid;grid-template-columns:130px 100px 1fr auto;gap:8px;margin-top:6px';
      const name = el('input'); name.placeholder = 'имя'; const tr = el('select'); for (const t of ['stdio', 'http', 'sse']) { const o = el('option', '', t); o.value = t; tr.appendChild(o); }
      const tg = el('input'); tg.placeholder = 'команда (npx -y пакет) или URL'; for (const i of [name, tr, tg]) i.style.cssText = fieldCss;
      const add = el('button', 'btn primary', 'Добавить');
      add.onclick = async () => {
        let args; try { args = CC.mcpAddArgs({ name: name.value.trim(), transport: tr.value, target: tg.value.trim() }); } catch (e) { m.style.color = '#ff8a80'; m.textContent = e.message; return; }
        if (!(await confirmBox('Добавить MCP-сервер', ['claude ' + args.join(' '), 'Сервер получит доступ к тому, что умеет сам: проверьте источник.'], 'Добавить'))) return;
        const rr = await claudeRun(args); m.style.color = 'var(--muted)'; m.textContent = firstLine(rr.out + rr.err) || 'Готово.'; draw();
      };
      f.append(name, tr, tg, add); body.insertBefore(f, m);
    }
    async function drawSkills() {
      const list = el('div'); body.appendChild(list); list.textContent = 'Ищу skills…';
      const found = [];
      const scan = async (dir, label) => { for (const d of await desktop.fs.readdir(dir).catch(() => [])) { if (d.isFile) continue; const md = await readText(dir + '/' + d.name + '/SKILL.md'); if (md !== null) found.push({ ...CC.skillInfo(d.name, md), src: label }); } };
      await scan(ch + '/skills', 'личный');
      const pdir = ch + '/plugins';
      for (const base of [pdir + '/cache', pdir + '/marketplaces']) for (const a of await desktop.fs.readdir(base).catch(() => [])) for (const b2 of await desktop.fs.readdir(base + '/' + a.name).catch(() => [])) {
        const pl = base + '/' + a.name + '/' + b2.name;
        await scan(pl + '/skills', b2.name);
        for (const v of await desktop.fs.readdir(pl).catch(() => [])) if (!v.isFile && v.name !== 'skills') await scan(pl + '/' + v.name + '/skills', b2.name);
      }
      for (const p of Object.values(state.projects || {})) if (p.dir && isAbs(p.dir)) await scan(p.dir + '/.claude/skills', 'проект ' + p.name);
      list.textContent = '';
      const seen = new Set();
      for (const k of found) { const key = k.src + '/' + k.name; if (seen.has(key)) continue; seen.add(key); const row = el('div', 'row host'); row.append(el('span', 'name', k.name), el('span', 'tag', k.src), el('span', 'n', k.description.slice(0, 90))); row.title = k.description; list.appendChild(row); }
      if (!found.length) list.appendChild(el('div', '', 'Skills не найдены (искал в ~/.claude/skills, плагинах и папках ваших проектов).')).style.color = 'var(--muted)';
    }
    async function drawPlugins() {
      const path = ch + '/settings.json'; const txt = await readText(path); const m = msgBox();
      if (txt === null) return body.appendChild(el('div', '', 'Файл ~/.claude/settings.json не найден.'));
      const st = CC.parseSettings(txt);
      if (!st.ok) return body.appendChild(el('div', '', 'settings.json не читается: ' + st.error));
      body.appendChild(el('div', '', 'Хуков: ' + st.hooks + ' · правил deny: ' + st.deny.length + ' · allow: ' + st.allow.length + (st.model ? ' · модель: ' + st.model : ''))).style.cssText = 'font-size:12px';
      if (!st.plugins.length) body.appendChild(el('div', '', 'Включённых плагинов нет.')).style.color = 'var(--muted)';
      for (const p of st.plugins) {
        const row = el('div', 'row host'); row.append(el('span', 'name', p.id), el('span', 'tag', p.enabled ? 'включён' : 'выключен'));
        const b = el('button', 'btn', p.enabled ? 'Выключить' : 'Включить');
        b.onclick = async () => { const next = CC.setPluginEnabled(txt, p.id, !p.enabled); if (await confirmBox((p.enabled ? 'Выключить' : 'Включить') + ' плагин ' + p.id + '?', ['Изменится только enabledPlugins в ~/.claude/settings.json', 'Копия: settings.json.bak-opsdeck-…', 'Действует в новых сессиях.'])) { await safeWrite(path, next); draw(); } };
        row.appendChild(b); body.appendChild(row);
      }
      body.appendChild(m);
    }
    async function drawMd() {
      const sel = el('input'); sel.value = state.ui.mdPath || (ch + '/CLAUDE.md'); sel.style.cssText = fieldCss; sel.setAttribute('aria-label', 'Путь к CLAUDE.md');
      const ta = el('textarea'); ta.rows = 16; ta.style.cssText = fieldCss + ';font:12px/1.5 ui-monospace,Consolas,monospace';
      const view = el('div'); const m = msgBox(); let orig = '';
      const load = async () => { const t = await readText(sel.value.trim()); orig = t === null ? '' : t; ta.value = orig; state.ui.mdPath = sel.value.trim(); save(); view.textContent = ''; m.style.color = 'var(--muted)'; m.textContent = t === null ? 'Файла нет — будет создан при сохранении.' : t.split('\n').length + ' строк, ' + t.length + ' знаков.'; };
      const row = el('div'); row.style.cssText = 'display:flex;gap:8px';
      const ld = el('button', 'btn', 'Открыть'), df = el('button', 'btn', 'Показать изменения'), sv = el('button', 'btn primary', 'Сохранить');
      ld.onclick = load;
      df.onclick = () => { view.textContent = ''; view.appendChild(diffView(CC.lineDiff(orig, ta.value))); };
      sv.onclick = async () => { const d = CC.lineDiff(orig, ta.value); if (!d.added && !d.removed) { m.textContent = 'Изменений нет.'; return; } if (!(await confirmBox('Сохранить ' + sel.value.trim() + '?', ['+' + d.added + ' / −' + d.removed + ' строк', 'Предыдущая версия сохранится рядом как .bak-opsdeck-…']))) return; await safeWrite(sel.value.trim(), ta.value); await load(); m.style.color = '#4cc9b0'; m.textContent = 'Сохранено.'; };
      const cands = el('div'); cands.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;font-size:12px';
      const dirs = new Set([...Object.values(state.projects || {}).map((p) => p.dir), ...sessionsAll.map((x) => x.cwd)].filter((d) => d && isAbs(d)));
      const paths = [ch + '/CLAUDE.md']; for (const d of dirs) paths.push(d.replace(/[\\/]+$/, '') + '/CLAUDE.md', d.replace(/[\\/]+$/, '') + '/AGENTS.md');
      (async () => { for (const pth of paths) { if (!(await desktop.fs.exists(pth).catch(() => false))) continue; const b3 = el('button', 'btn', pth === ch + '/CLAUDE.md' ? 'глобальный' : pth.replace(/\\/g, '/').split('/').slice(-2).join('/')); b3.title = pth; b3.onclick = () => { sel.value = pth; load(); }; cands.appendChild(b3); } if (!cands.children.length) cands.textContent = 'Файлов CLAUDE.md/AGENTS.md не найдено ни в ~/.claude, ни в папках проектов. Можно ввести путь вручную.'; })();
      row.append(ld, df, sv); body.append(cands, sel, row, ta, view, m); await load();
    }
    draw();
  }, 760);
}

async function launchProject(p, resumeId, withPrompt, customPrompt, opts) {
  if (p.repo && !(await desktop.fs.exists(p.dir).catch(() => false))) {
    note('Клонирую ' + p.repo + ' в ' + p.dir + '…', 60000);
    const r = await runCmd('git', ['clone', p.repo, p.dir]);
    if (!(await desktop.fs.exists(p.dir).catch(() => false))) return note('Не удалось клонировать: ' + (firstLine(r.err) || 'git не найден'), 15000);
  }
  let spec;
  try { spec = await providerSpec(p.provider || 'claude'); } catch (e) { return note('Провайдер: ' + e.message, 12000); }
  const args = [...spec.prefix, ...S.claudeArgs(p, resumeId)];
  if (customPrompt) args.push(customPrompt);
  else if (withPrompt && p.promptFile) args.push('Прочитай файл ' + p.promptFile + ' и выполни описанную в нём задачу.');
  const tab = runClaude(spec.command, args, p.dir || undefined, provName(p.provider || 'claude') + ' · ' + p.name, opts);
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
  const prov = await pickProvider('Провайдер проекта по умолчанию', 'claude'); if (!prov) return;
  S.addProject(state, { name: name.trim() || d, dir: d.trim(), extraDirs: extra.split(';').map((x) => x.trim()), provider: prov });
  save(); renderSessions();
}
function projectMenu(v) {
  const p = v.user;
  if (!p) return desktop.Menu.popup([{ label: 'Открыть папку в VS Code', click: () => openFolderInCode(v.dir) }, { label: 'Новый claude в этой папке', click: () => launchProject({ name: v.name, dir: v.dir, extraDirs: [], provider: 'claude' }) }, { label: 'Сделать проектом (с доп. папками и провайдером)…', click: () => addProjectFrom(v.dir) }]).catch(() => {});
  desktop.Menu.popup([
    { label: 'Запустить', click: () => launchProject(p) },
    { label: 'Открыть в VS Code', click: () => openFolderInCode(p.dir, p) },
    ...(p.promptFile ? [{ label: 'Новый чат с задачей (' + p.promptFile.split('/').pop() + ')', click: () => launchProject(p, null, true) }] : []),
    { label: 'Провайдер проекта: ' + provName(p.provider || 'claude') + '…', click: async () => { const to = await pickProvider('Провайдер проекта «' + p.name + '»', p.provider || 'claude'); if (to) { p.provider = to; save(); renderSessions(); } } },
    { label: 'Интеграции проекта…', click: () => bindDialog(p, 'Интеграции для «' + p.name + '»') },
    { label: 'Удалить проект (папки не трогаю)', click: async () => { if (await dialog({ title: 'Удалить проект «' + p.name + '»?', ok: 'Удалить', danger: true })) { delete state.projects[p.id]; save(); renderSessions(); } } },
  ]).catch(() => {});
}


/* ---------- VS Code (stage 1: launcher integration) ---------- */
const codeRun = (args, ms = 30000) => withTimeout(isWin ? runCmd('cmd.exe', ['/c', 'code', ...args]) : runCmd('code', args), ms, { out: '', err: 'нет ответа' });
async function codeAvailable() {
  const r = await codeRun(['--version'], 15000); const t = (r.out + r.err).trim();
  return /^\d+\.\d+/.test(t) ? t.split(/\r?\n/)[0] : '';
}
async function ensureRepo(p) {
  if (p.repo && p.dir && !(await desktop.fs.exists(p.dir).catch(() => false))) {
    note('Клонирую ' + p.repo + ' в ' + p.dir + '…', 60000);
    const r = await runCmd('git', ['clone', p.repo, p.dir]);
    if (!(await desktop.fs.exists(p.dir).catch(() => false))) { note('Не удалось клонировать: ' + (firstLine(r.err) || 'git не найден'), 15000); return false; }
  }
  return true;
}
async function openFolderInCode(dir, p) {
  if (!dir) return note('У проекта нет папки.');
  if (p && !(await ensureRepo(p))) return;
  const r = await codeRun([dir]);
  if (/not recognized|не является|ENOENT|not found|не найден/i.test(r.err)) return note('Команда `code` не найдена. В VS Code: Ctrl+Shift+P → «Shell Command: Install \'code\' command in PATH» (на Windows она обычно ставится вместе с VS Code — перезапустите приложение).', 15000);
  note('Открываю в VS Code: ' + dir);
}
async function openHostInCode(alias) {
  const h = state.hosts[alias] || {};
  if (!(await sshCovers(alias).catch(() => false))) note('Remote-SSH берёт данные из ~/.ssh/config, а для «' + alias + '» там нет записи — запишите конфиг (Хосты ▾ → SSH-правила), иначе подключение может не пройти.', 15000);
  const path = await dialog({ title: 'VS Code на ' + alias, text: 'Папка на сервере. Пусто — домашняя.', value: h.codePath || '', ok: 'Открыть' });
  if (path === null) return;
  h.codePath = path.trim(); save();
  const r = await codeRun(['--remote', 'ssh-remote+' + alias, h.codePath || '~']);
  if (/not recognized|не является|ENOENT|not found|не найден/i.test(r.err)) return note('Команда `code` не найдена (см. «Подготовить VS Code»).', 12000);
  note('Открываю ' + alias + ' в VS Code (Remote-SSH). Первый раз он ставит на сервер свой агент — это занимает минуту.', 12000);
}
const VSIX = window.OpsCore.vsix;
// The companion extension ships inside the app: it is written next to the other temporary files and installed with `code --install-extension`.
async function writeVsix() {
  const dir = await opsPath('tmp'); await desktop.fs.mkdir(dir, { recursive: true }).catch(() => {}); const f = joinP(dir, VSIX.name);
  await desktop.fs.writeFile(f, VSIX.b64, 'base64').catch(() => {});
  const st = await desktop.fs.stat(f).catch(() => null);
  if (!st || st.size !== VSIX.size) { // the file API wrote the text itself: decode it with the system
    const t = f + '.b64'; await desktop.fs.writeFile(t, VSIX.b64, 'utf8');
    const r = isWin ? await runCmd('powershell', ['-NoProfile', '-Command', "[IO.File]::WriteAllBytes('" + f.replace(/'/g, "''") + "',[Convert]::FromBase64String((Get-Content -Raw '" + t.replace(/'/g, "''") + "')))"]) : await runCmd('sh', ['-c', 'base64 -d < "$1" > "$2"', 'sh', t, f]);
    await desktop.fs.rm(t).catch(() => {}); const st2 = await desktop.fs.stat(f).catch(() => null);
    if (!st2 || st2.size !== VSIX.size) throw new Error('файл расширения не записался: ' + firstLine(r.err));
  }
  return f;
}
async function prepareVSCode() {
  const v = await codeAvailable();
  if (!v) { await ensureComponent('code'); return; }
  if (!v) return note('VS Code (команда `code`) не найден. Установите VS Code (code.visualstudio.com) и перезапустите приложение.', 15000);
  const exts = [['ms-vscode-remote.remote-ssh', 'Remote-SSH — работа на хостах'], ['anthropic.claude-code', 'Claude Code — claude внутри VS Code'], ['redhat.ansible', 'Ansible (необязательно)']];
  if (!(await confirmBox('Подготовить VS Code ' + v + '?', [...exts.map(([id, d]) => 'code --install-extension ' + id + '   # ' + d), 'code --install-extension ' + VSIX.name + '   # Ops Deck: Jira и GitLab из VS Code через приложение (без токенов в редакторе)'], 'Установить'))) return;
  const out = [];
  for (const [id] of exts) { const r = await codeRun(['--install-extension', id, '--force'], 120000); out.push(id + ': ' + (firstLine(r.out + r.err) || 'ok')); }
  try { const f = await writeVsix(); const r = await codeRun(['--install-extension', f, '--force'], 120000); out.push('Ops Deck: ' + (firstLine(r.out + r.err) || 'ok')); } catch (e) { out.push('Ops Deck: не установлено (' + e.message + ')'); }
  note(out.join(' · '), 20000);
}

/* ---------- identity: the same machine in ansible, ~/.ssh/config and SecureCRT ---------- */
function pairLine(r) { const A = state.hosts[r.a], B = state.hosts[r.b]; return r.a + (A && A.hostName ? ' (' + A.hostName + ')' : '') + '  ↔  ' + r.b + (B && B.hostName ? ' (' + B.hostName + ')' : ''); }
// Pairs that look like one machine but were not merged on their own, and fields where sources disagreed.
async function reviewDialog() {
  return modal((box, close) => {
    box.appendChild(el('div', '', 'Проверить совпадения')).style.fontWeight = '600';
    box.appendChild(el('div', '', 'Одна машина узнаётся по IP, одинаковому имени или имени + домену — такие записи объединяются сами. Здесь только «похоже, но не уверен»: имена совпадают, адреса нет.')).style.cssText = 'color:var(--muted);font-size:12px';
    const list = el('div'); list.style.cssText = 'display:flex;flex-direction:column;gap:6px;max-height:340px;overflow:auto';
    const draw = () => {
      list.textContent = '';
      const rv = (state.ui.review || []).filter((r) => state.hosts[r.a] && state.hosts[r.b]);
      if (!rv.length) list.appendChild(el('div', '', 'Спорных пар нет.')).style.color = 'var(--muted)';
      for (const r of rv) {
        const row = el('div'); row.style.cssText = 'display:flex;gap:8px;align-items:center;border:1px solid var(--line);border-radius:8px;padding:6px 8px';
        const t = el('div', 'mono', pairLine(r)); t.style.cssText = 'flex:1;font-size:12px;word-break:break-all';
        const yes = el('button', 'btn primary', 'Объединить'); yes.onclick = () => { const keep = (state.hosts[r.a].from || '').includes('ansible') ? r.a : (state.hosts[r.b].from || '').includes('ansible') ? r.b : r.a; M.mergeHosts(T, state, keep, keep === r.a ? r.b : r.a); save(); render(); draw(); };
        const no = el('button', 'btn', 'Разные'); no.onclick = () => { state.ui.review = (state.ui.review || []).filter((x) => x !== r); save(); draw(); };
        row.append(t, yes, no); list.appendChild(row);
      }
    };
    draw(); box.appendChild(list);
    const cf = state.ui.conflicts || [];
    if (cf.length) {
      box.appendChild(el('div', '', 'Источники расходятся (' + cf.length + '): применён более приоритетный')).style.fontWeight = '600';
      const pre = el('div', 'mono'); pre.style.cssText = 'background:#0f1218;border-radius:8px;padding:8px;max-height:150px;overflow:auto;font-size:12px;white-space:pre-wrap';
      pre.textContent = cf.slice(-40).map((c) => c.alias + ' · ' + c.field + ': взято «' + c.kept + '», другое «' + c.other + '» (' + c.from + ')').join('\n'); box.appendChild(pre);
    }
    const row = el('div'); row.style.cssText = 'display:flex;gap:8px;justify-content:flex-end';
    const c = el('button', 'btn', 'Закрыть'); c.onclick = () => close(); row.appendChild(c); box.appendChild(row);
  }, 700);
}

// Reset: everything the app added about hosts. The user's own ssh config, inventories and SecureCRT are never touched.
async function resetDialog() {
  const cnt = Object.keys(state.hosts).length, folders = Object.keys(state.folders).length;
  const hasManaged = await desktop.fs.exists(MANAGED).catch(() => false);
  const main = await desktop.fs.readFile('~/.ssh/config', 'utf8').catch(() => '');
  const hasInclude = /^\s*Include\s+~\/\.ssh\/config\.d\/cmss-managed\s*$/mi.test(main);
  let secrets = []; try { secrets = (await desktop.fs.readdir('~/.ops-deck/secrets')).filter((f) => f.isFile && /^host-/.test(f.name)).map((f) => f.name); } catch (e) { /* none */ }
  return modal((box, close) => {
    box.appendChild(el('div', '', 'Сбросить')).style.fontWeight = '600';
    box.appendChild(el('div', '', 'Ваши ~/.ssh/config, inventory и SecureCRT не меняются. Отметьте, что убрать из Ops Deck.')).style.cssText = 'color:var(--muted);font-size:12px';
    const groups = [
      { id: 'a', on: true, title: 'Хосты и списки', text: 'Хостов: ' + cnt + ', папок: ' + folders + ', кэш SecureCRT, список «Проверить совпадения». Импорт вернёт всё заново.' },
      { id: 'b', on: true, title: 'SSH-конфиг, который написал Ops Deck', text: (hasManaged ? 'Файл ~/.ssh/config.d/cmss-managed будет удалён. ' : 'Файла cmss-managed нет. ') + (hasInclude ? 'Строка Include в ~/.ssh/config будет убрана (копия config.bak-opsdeck сохранится). ' : 'Строки Include нет. ') + 'SSH-правила (маски, knock) очистятся.' },
      { id: 'c', on: false, title: 'Пароли и разрешения Claude', text: 'Сохранённых паролей: ' + secrets.length + '; разрешений Claude на хосты: ' + (state.ui.grants || []).length + '.' },
    ];
    const on = {}; for (const g of groups) on[g.id] = g.on;
    for (const g of groups) {
      const row = el('label'); row.style.cssText = 'display:flex;gap:8px;align-items:flex-start;border:1px solid var(--line);border-radius:10px;padding:10px;cursor:pointer';
      const c = el('input'); c.type = 'checkbox'; c.checked = g.on; c.onchange = () => { on[g.id] = c.checked; };
      const t = el('div'); t.append(el('div', '', g.title), el('div', '', g.text)); t.lastChild.style.cssText = 'color:var(--muted);font-size:12px;margin-top:2px';
      row.append(c, t); box.appendChild(row);
    }
    const row = el('div'); row.style.cssText = 'display:flex;gap:8px;justify-content:flex-end';
    const no = el('button', 'btn', 'Отмена'); no.onclick = () => close();
    const go = el('button', 'btn primary', 'Сбросить выбранное'); go.style.cssText = 'background:#ff8a80;border-color:#ff8a80';
    go.onclick = async () => {
      if (!on.a && !on.b && !on.c) return close();
      const parts = [on.a && 'хосты и списки', on.b && 'ssh-файлы Ops Deck', on.c && 'пароли и разрешения'].filter(Boolean).join(', ');
      if (!(await dialog({ title: 'Точно сбросить?', text: parts + '. Это нельзя отменить.', ok: 'Сбросить', danger: true }))) return;
      const done = [];
      if (on.a) { T.clearAll(state); state.ui.review = []; state.ui.conflicts = []; state.ui.crtSessions = []; done.push('хосты и списки'); }
      if (on.b) {
        if (hasManaged) await desktop.fs.rm(MANAGED).catch(() => {});
        if (hasInclude) { await desktop.fs.writeFile('~/.ssh/config.bak-opsdeck', main, 'utf8').catch(() => {}); await desktop.fs.writeFile('~/.ssh/config', main.replace(/^\s*Include\s+~\/\.ssh\/config\.d\/cmss-managed\s*\r?\n(\r?\n)?/mi, ''), 'utf8').catch(() => {}); }
        state.ui.sshRulesText = ''; done.push('ssh-файлы');
      }
      if (on.c) { for (const f of secrets) await desktop.fs.rm('~/.ops-deck/secrets/' + f).catch(() => {}); state.ui.grants = []; await publishGrants().catch(() => {}); done.push('пароли и разрешения'); }
      save(); render(); close(); note('Сброшено: ' + done.join(', ') + '.');
    };
    row.append(no, go); box.appendChild(row);
  }, 560);
}

/* ---------- ansible inventory -> hosts + managed ssh config ---------- */
const MANAGED = '~/.ssh/config.d/cmss-managed';
async function runCmd(cmd, args, opts) {
  const cp = desktop.childProcess;
  const qa = (x) => (/[\s"&|<>^]/.test(x) ? '"' + String(x).replace(/"/g, '\\"') + '"' : x);
  let r;
  try {
    r = cp?.execFile ? await cp.execFile(cmd, args, Object.assign({ maxBuffer: 64e6 }, opts || {})) : await cp.exec([cmd, ...args].map(qa).join(' '), Object.assign({ maxBuffer: 64e6 }, opts || {}));
  } catch (e) { return { out: String(e.stdout || ''), err: String(e.stderr || e.message || e) }; }
  if (typeof r === 'string') return { out: r, err: '' };
  return { out: String(r?.stdout ?? ''), err: String(r?.stderr ?? '') + (r?.error ? ' ' + (r.error.message || r.error) : '') };
}
// Opens an http(s) link in the system browser (only http/https, never anything else).
async function openUrl(u) {
  if (!/^https?:\/\/[^\s"'<>^|]+$/i.test(String(u || '')) || (isWin && /[&%]/.test(u))) return note('Не открываю: неподходящая ссылка.');
  const plat = await desktop.os.platform().catch(() => '');
  const r = isWin ? await runCmd('cmd.exe', ['/c', 'start', '', u]) : await runCmd(plat === 'darwin' ? 'open' : 'xdg-open', [u]);
  if (r.err && !isWin) note('Не удалось открыть браузер: ' + firstLine(r.err));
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
  let merged = INV.mergeInventoryJson(parts);
  // group_vars/ and host_vars/ next to the inventory (and one level up, where many repos keep them)
  const sep = path.includes('\\') && !path.includes('/') ? '\\' : '/';
  const base = (st && (st.isDirectory === true || st.isDirectory?.())) ? path.replace(/[\\/]+$/, '') : path.replace(/[\\/][^\\/]*$/, '');
  const gvars = {}, hvars = {};
  const readVarsDir = async (dir, into) => {
    for (const e of await desktop.fs.readdir(dir).catch(() => [])) {
      const full = dir + sep + e.name;
      const take = async (file, key) => { const t = await desktop.fs.readFile(file, 'utf8').catch(() => ''); if (!t) return; try { const o = window.jsyaml.load(t); if (o && typeof o === 'object' && !Array.isArray(o)) into[key] = { ...(into[key] || {}), ...o }; } catch (err) { /* vault or template, skip */ } };
      if (e.isFile && /\.(ya?ml)$/i.test(e.name)) await take(full, e.name.replace(/\.(ya?ml)$/i, ''));
      else if (e.isDirectory) for (const f of await desktop.fs.readdir(full).catch(() => [])) if (f.isFile && /\.(ya?ml)$/i.test(f.name)) await take(full + sep + f.name, e.name);
    }
  };
  const roots = [base]; for (let k = 0; k < 4; k++) { const up = roots[roots.length - 1].replace(/[\\/][^\\/]*$/, ''); if (!up || up === roots[roots.length - 1] || /^[A-Za-z]:$/.test(up)) break; roots.push(up); }
  for (const root of roots.reverse()) { await readVarsDir(root + sep + 'group_vars', gvars); await readVarsDir(root + sep + 'host_vars', hvars); } // the closest folder is read last and wins
  merged = INV.applyGroupVars(merged, gvars, hvars);
  if (INV.fromAnsibleJson(merged).length) return { json: merged, via: 'встроенный разбор' + (Object.keys(gvars).length || Object.keys(hvars).length ? ' + group_vars/host_vars' : ' (group_vars не найдены)') };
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
  const recs = []; let skippedDup = 0;
  lists.forEach((hosts) => {
    for (const h of hosts) {
      recs.push({ alias: h.alias, hostName: h.hostName, ip: h.ip, user: h.user, port: h.port ? +h.port : undefined, proxyJump: h.proxyJump, keyFile: h.keyFile, vip: h.vip, origin: 'ansible', source: h.source,
        paths: (h.groupPaths && h.groupPaths.length ? h.groupPaths : [[]]).map((p) => [h.source || 'Неразобранные', ...p]) });
    }
  });
  const r = M.importRecords(T, state, recs);
  save(); render();
  note(`Ansible: записей ${recs.length}; новых хостов ${r.added}; объединено с уже известными ${r.merged}; расхождений между источниками ${r.conflicts}; к проверке ${r.review}.` + (errors.length ? ' Ошибки: ' + errors.join('; ') : ''), 15000);
  if (r.review) note('Есть похожие записи — Хосты ▾ → «Проверить совпадения».', 8000);
}


async function writeManagedConfig(hosts) {
  const ex = await readExisting();
  let rules = SSH.parseRulesText(state.ui.sshRulesText || '');
  // Masks for hosts your own config does not cover (3+ hosts, same domain and identical settings): offered, never added silently.
  const have = new Set(rules.map((x) => x.mask));
  const sug = SSH.suggestHostMasks(hosts, [...ex.entries, ...rules.map((x) => ({ patterns: [x.mask], file: '(rules)', line: 0, text: 'Host ' + x.mask }))], 3).filter((x) => !have.has(x.mask));
  if (sug.length && (await confirmBox('Добавить маски для хостов вне вашего ssh-конфига?', sug.map((x) => x.mask + '  (' + x.count + ' хостов)  ' + (Object.entries(x.options).map(([k, v]) => k + '=' + v).join(' ') || 'без особых опций')), 'Добавить маски'))) {
    state.ui.sshRulesText = ((state.ui.sshRulesText || '').trim() ? state.ui.sshRulesText.trim() + '\n' : '') + SSH.rulesToText(sug.map((x) => ({ mask: x.mask, options: x.options, knock: '' }))); save();
    rules = SSH.parseRulesText(state.ui.sshRulesText);
  }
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
async function importPutty() {
  if (!isWin) return note('PuTTY хранит сессии в реестре Windows. На Linux берутся ~/.putty/sessions — пока не поддержано.', 9000);
  const r = await runCmd('reg', ['query', 'HKCU\\Software\\SimonTatham\\PuTTY\\Sessions', '/s']);
  const list = OC.parsePuttyRegQuery(r.out || '');
  if (!list.length) return note('PuTTY: сессий SSH в реестре не нашёл.' + (r.err ? ' ' + firstLine(r.err) : ''), 9000);
  const recs = M.markShared(list.map((x) => ({ alias: x.alias, names: [x.name], hostName: x.hostName, port: x.port, user: x.user, keyFile: x.keyFile, origin: 'putty', folder: 'PuTTY' })));
  const res = M.importRecords(T, state, recs); save(); render();
  const ppk = list.filter((x) => /\.ppk$/i.test(x.keyFile || '')).length;
  note('PuTTY: сессий ' + list.length + '; новых ' + res.added + ', объединено ' + res.merged + (ppk ? '. У ' + ppk + ' ключ .ppk: OpenSSH его не читает, конвертируйте в PuTTYgen (Conversions → Export OpenSSH key).' : '') + ' (не проверено на реальных данных).', 15000);
}
async function importMobaXterm() {
  const home = ((await resolveHome()) || '').replace(/[\\/]+$/, '');
  const guess = state.ui.mobaPath || (isWin ? home + '\\AppData\\Roaming\\MobaXterm\\MobaXterm.ini' : home + '/.config/MobaXterm/MobaXterm.ini');
  const path = await dialog({ title: 'Файл MobaXterm.ini', text: 'Закладки SSH читаются из секций [Bookmarks…]. Пароли не читаются.', value: guess, ok: 'Импортировать' });
  if (!path) return;
  const text = await desktop.fs.readFile(path, 'utf8').catch(() => null);
  if (text === null) return note('Не удалось прочитать ' + path, 9000);
  state.ui.mobaPath = path;
  const list = OC.parseMobaXtermIni(text);
  if (!list.length) return note('MobaXterm: SSH-закладок не нашёл.', 9000);
  const recs = M.markShared(list.map((x) => ({ alias: x.alias, names: [x.name], hostName: x.hostName, port: x.port, user: x.user, keyFile: x.keyFile, origin: 'mobaxterm', paths: [['MobaXterm', ...(x.folder ? x.folder.split('/').filter(Boolean) : [])]] })));
  const res = M.importRecords(T, state, recs); save(); render();
  note('MobaXterm: закладок ' + list.length + '; новых ' + res.added + ', объединено ' + res.merged + ' (не проверено на реальных данных).', 15000);
}
async function importSecureCrt() {
  const home = ((await resolveHome()) || '').replace(/[\\/]+$/, '');
  const guess = isWin ? home + '\\AppData\\Roaming\\VanDyke\\Config\\Sessions' : home + '/.vandyke/SecureCRT/Config/Sessions';
  const dir = await dialog({ title: 'Папка сессий SecureCRT', text: 'Обычно Config\\Sessions внутри папки данных SecureCRT. Пароли не читаются.', value: state.ui.crtDir || guess, ok: 'Дальше' });
  if (!dir) return;
  state.ui.crtDir = dir; save();
  const list = await desktop.fs.readdir(dir).catch(() => null);
  if (!list) return note('Не удалось прочитать папку: ' + dir, 10000);
  const sessions = [];
  for (const f of list) {
    if (!f.isFile || !CRT.isSessionFile(f.name)) continue;
    const s = CRT.parseSession(await desktop.fs.readFile(dir.replace(/[\\/]+$/, '') + (dir.includes('\\') && !dir.includes('/') ? '\\' : '/') + f.name, 'utf8').catch(() => ''), f.name);
    if (s) sessions.push(s);
  }
  state.ui.crtSessions = sessions.map((x) => ({ name: x.name, hostName: x.hostName, port: x.port }));
  const recs = M.markShared(sessions.map((x) => ({ alias: x.alias, names: [x.name], hostName: x.hostName, port: x.port, user: x.user, keyFile: x.keyFile, origin: 'securecrt', folder: M.UNPAIRED })));
  const r = M.importRecords(T, state, recs);
  const shared = recs.filter((x) => x.shared).length;
  save(); render();
  note(`SecureCRT: сессий ${sessions.length}; нашли пару среди известных хостов ${r.merged}; без пары ${r.added} (список «${M.UNPAIRED}»)` + (shared ? `; ${shared} сессий идут через общий адрес (бастион/проброс портов) и по адресу не сопоставляются` : '') + (r.review ? '; к проверке ' + r.review : '') + '.', 15000);
}

/* ---------- host access broker: grants, queue, MCP bridge ---------- */
const BROKER = '~/.ops-deck/broker';
let brokerBusy = false;
const grants = () => (state.ui.grants = state.ui.grants || []);
function journal(line) { desktop.fs.appendFile(BROKER + '/journal.log', new Date().toISOString() + ' ' + line.replace(/\s+/g, ' ').slice(0, 600) + '\n', 'utf8').catch(() => {}); }
function grantMatches(pattern) {
  const names = Object.keys(state.hosts).filter((a) => SSH.matchesHostLine(a, [pattern]));
  const exact = !!state.hosts[pattern];
  return exact ? {} : { type: 'mask: pass one of matching_hosts to host_run, not the mask itself', matching_hosts: names.slice(0, 60), matching_total: names.length };
}
async function publishGrants() {
  publishIntegrations().catch(() => {});
  const now = Date.now();
  const list = grants().filter((g) => !g.expires || g.expires > now).map((g) => ({ host: g.pattern, ...(grantMatches(g.pattern)),  mode: g.mode === 'rw' ? 'read-write' : 'read-only', confirmEachCommand: !!g.confirmEach, expires: g.expires ? new Date(g.expires).toISOString() : 'until revoked' }));
  try { await desktop.fs.mkdir(BROKER + '/requests', { recursive: true }); await desktop.fs.mkdir(BROKER + '/responses', { recursive: true }); await desktop.fs.writeFile(BROKER + '/hosts.json', JSON.stringify(list, null, 1), 'utf8'); } catch (e) { permHint(e); }
}
// ssh prints non-ASCII system messages as octal escapes (\335\362...); on Windows they are cp1251 bytes
function fixOctal(t) {
  return String(t).replace(/(?:\\[0-3][0-7]{2})+/g, (m) => { try { return new TextDecoder('windows-1251').decode(Uint8Array.from(m.split('\\').filter(Boolean).map((o) => parseInt(o, 8)))); } catch (e) { return m; } });
}
function resolveHostLoose(name) {
  const n = String(name || '').trim().toLowerCase().replace(/\.$/, '');
  if (state.hosts[name]) return name;
  for (const [a, h] of Object.entries(state.hosts)) if (a.toLowerCase() === n || (h.hostName || '').toLowerCase() === n || (h.aliasNames || []).some((x) => x.toLowerCase() === n) || (h.crt || '').toLowerCase() === n) return a;
  return null;
}
async function sshArgsFor(alias) {
  const h = state.hosts[alias];
  if (!h || (await sshCovers(alias).catch(() => false)) || !(h.hostName || h.user || h.port || h.proxyJump)) return [alias];
  const a = []; if (h.proxyJump) a.push('-J', h.proxyJump); if (h.port) a.push('-p', String(h.port));
  a.push((h.user ? h.user + '@' : '') + (h.hostName || alias)); return a;
}
async function respond(id, obj) { await desktop.fs.writeFile(BROKER + '/responses/' + id + '.json', JSON.stringify({ id, ...obj }), 'utf8'); }
function confirmCommand(req, tags, reason) {
  return new Promise((resolve) => {
    const prod = tags.includes('prod');
    const wrap = el('div'); wrap.style.cssText = 'position:fixed;inset:0;background:rgba(5,6,8,.7);display:flex;justify-content:center;padding-top:120px;z-index:120';
    const box = el('div'); box.style.cssText = 'width:640px;max-width:94%;height:fit-content;background:#161a21;border:1px solid ' + (prod ? '#ff8a80' : '#2f3645') + ';border-radius:12px;padding:16px;display:flex;flex-direction:column;gap:10px';
    box.appendChild(el('div', '', 'Claude просит выполнить команду')).style.fontWeight = '600';
    const h = el('div'); h.append(el('span', 'mono', req.host)); if (prod) h.appendChild(el('span', 'tag prod', ' prod')); box.appendChild(h);
    const pre = el('pre', 'mono', req.command); pre.style.cssText = 'background:#0b0d11;border:1px solid var(--line);border-radius:8px;padding:10px;margin:0;white-space:pre-wrap;user-select:text;font-size:13px'; box.appendChild(pre);
    box.appendChild(el('div', '', reason)).style.cssText = 'color:var(--muted);font-size:12px';
    const row = el('div'); row.style.cssText = 'display:flex;gap:8px;justify-content:flex-end';
    const no = el('button', 'btn', 'Отклонить'); const yes = el('button', 'btn primary', 'Выполнить');
    row.append(no, yes); box.appendChild(row); wrap.appendChild(box); document.body.appendChild(wrap);
    const done = (v) => { wrap.remove(); resolve(v); };
    no.onclick = () => done(false); yes.onclick = () => done(true);
    wrap.addEventListener('keydown', (e) => { if (e.key === 'Escape') done(false); });
    no.focus();
    try { desktop.notification.show({ title: 'Ops Deck', body: 'Claude просит выполнить команду на ' + req.host }); } catch (e) { /* optional */ }
  });
}
// ---- Claude → integrations (through the same request files as the host broker) ----
const claudeBranches = new Set(); // branches Claude created in this app session: "integration|project|branch"
async function publishIntegrations() {
  const list = IG.list(state).map((i) => ({ name: i.name, kind: i.kind, url: i.url, revoked: !!i.revoked, defaultFor: Object.values(state.projects || {}).filter((p) => p.integrations && p.integrations[i.kind] === i.id).map((p) => p.name) }));
  try { await desktop.fs.mkdir(BROKER, { recursive: true }); await desktop.fs.writeFile(BROKER + '/integrations.json', JSON.stringify(list, null, 1), 'utf8'); } catch (e) { permHint(e); }
}
function approveIntegration({ title, lines, message, remember }) {
  return modal((box, close) => {
    box.appendChild(el('div', '', title)).style.fontWeight = '600';
    for (const l of lines) { const d = el('div', 'mono', l); d.style.cssText = 'background:#0f1218;border-radius:6px;padding:8px;word-break:break-all;font-size:12px;margin-top:6px'; box.appendChild(d); }
    let input = null;
    if (message !== undefined) { box.appendChild(el('div', 'tag', 'Сообщение коммита (можно изменить; ключ задачи не обязателен):')).style.margin = '10px 0 4px'; input = el('input'); input.value = message; input.style.width = '100%'; box.appendChild(input); }
    let sel = null;
    if (remember) { const r = el('div'); r.style.cssText = 'margin-top:10px;display:flex;gap:8px;align-items:center'; r.appendChild(el('span', 'tag', 'Запомнить для ' + (typeof remember === 'string' ? remember : 'этого репозитория и ветки') + ':')); sel = el('select'); for (const [v, t] of [['', 'нет, спрашивать каждый раз'], ['hour', 'на час'], ['day', 'на день'], ['week', 'на неделю'], ['forever', 'навсегда']]) sel.appendChild(new Option(t, v)); r.appendChild(sel); box.appendChild(r); }
    const row = el('div'); row.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;margin-top:12px';
    const no = el('button', 'btn', 'Отклонить'), yes = el('button', 'btn primary', 'Разрешить');
    no.onclick = () => close(null); yes.onclick = () => close({ message: input ? input.value.trim() : undefined, remember: sel ? sel.value : '' });
    row.append(no, yes); box.appendChild(row);
    try { desktop.notification.show({ title: 'Ops Deck', body: 'Claude просит подтверждение: ' + title }); } catch (e) { /* optional */ }
  }, 620);
}
function integrationForRequest(req) {
  const kind = req.provider || 'gitlab';
  if (req.integration) { const q = String(req.integration).toLowerCase(); const i = IG.list(state, kind).find((x) => x.id === q || x.name.toLowerCase() === q); return i ? { id: i.id } : { error: 'нет интеграции «' + req.integration + '»; см. integration_list' }; }
  const key = (c) => S.projectKey(c);
  const project = Object.values(state.projects || {}).find((p) => req.cwd && key(p.dir) && key(req.cwd).startsWith(key(p.dir)));
  const r = IG.resolve(state, kind, { project });
  if (r.id) return { id: r.id };
  if (r.choose) return { error: 'несколько интеграций, укажите integration: ' + r.choose.map((x) => state.integrations[x].name).join(', ') };
  return { error: 'нет интеграции ' + kind + ': пользователь добавляет её в Ops Deck → Интеграции' };
}
async function handleIntegrationRequest(req) {
  const deny = (reason) => { journal(`INT-DENY ${req.action}: ${reason}`); return respond(req.id, { status: 'denied', reason }); };
  const M = ({ gitlab: GL, jira: JR, github: GHB })[req.provider || 'gitlab']; if (!M || !M.ACTIONS[req.action]) return deny('неизвестное действие ' + req.action);
  const who = integrationForRequest(req); if (who.error) return deny(who.error);
  const integ = state.integrations[who.id];
  if (integ.revoked) return deny('токен интеграции отозван');
  const args = req.args || {};
  const plan = M.plan(req.action, args); if (plan.error) return deny(plan.error);
  const bkey = who.id + '|' + String(args.project || '').toLowerCase() + '|' + args.branch;
  let cls = plan.policy;
  if (req.action === 'gl_commit' && !claudeBranches.has(bkey)) cls = 'push_existing';
  // what one remembered approval covers (see REMEMBERABLE in integrations.js): branch / ref / one merge request / any pipeline of the repo
  const scope = cls === 'push_existing' ? args.branch : cls === 'pipeline_run' ? (args.ref || '*') : cls === 'merge_mr' ? 'mr!' + args.iid : '*';
  const rememberLabel = ({ push_existing: 'этого репозитория и ветки', pipeline_run: args.ref ? 'этого репозитория и ветки (тега) ' + args.ref : 'повторных запусков в этом репозитории', pipeline_cancel: 'отмены пайплайнов в этом репозитории', merge_mr: 'только этого merge request' })[cls];
  const verdict = IG.policy(cls, { integration: who.id, repo: args.project, branch: scope, grants: state.ui.pushGrants });
  if (verdict.verdict === 'deny') return deny(verdict.reason || 'запрещено');
  let message = args.message;
  const needAsk = verdict.verdict === 'ask';
  if (needAsk || plan.commit) {
    const lines = [integ.name + ' · ' + plan.summary, ...(needAsk ? ['Действие требует вашего подтверждения (' + cls + ').'] : [])];
    const ans = await approveIntegration({ title: needAsk ? 'Claude просит: ' + plan.summary : 'Коммит от Claude: подтвердите сообщение', lines, message: plan.commit ? (message || '') : undefined, remember: IG.REMEMBERABLE.has(cls) ? rememberLabel : false });
    if (!ans) { journal(`INT-USER-REFUSED ${req.action} ${plan.summary}`); return respond(req.id, { status: 'denied', reason: 'пользователь отклонил' }); }
    if (plan.commit) { if (!ans.message) return deny('сообщение коммита не задано'); message = ans.message; }
    if (ans.remember && IG.REMEMBERABLE.has(cls)) { (state.ui.pushGrants = state.ui.pushGrants || []).push(IG.grantFor(who.id, args.project, scope, ans.remember, Date.now(), cls)); save(); }
  }
  const final = M.plan(req.action, { ...args, message });
  journal(`INT-RUN ${integ.name} ${final.summary}`);
  const r = await integrationRequest(who.id, final.request.method, final.request.path, { body: final.request.body, headers: final.request.raw ? { Accept: final.request.accept || '*/*' } : undefined });
  if (!r.ok) return respond(req.id, { status: 'error', reason: (r.certProblem ? 'сертификат сервера не прошёл проверку: откройте Интеграции → Проверить и подтвердите сертификат. ' : '') + (r.status ? 'HTTP ' + r.status + ' ' : '') + (r.error || '') });
  if (req.action === 'gl_create_branch') claudeBranches.add(who.id + '|' + String(args.project).toLowerCase() + '|' + args.branch);
  const shaped = M.shape(req.action, final.request.raw ? r.text : r.json, args);
  return respond(req.id, { status: 'ok', stdout: typeof shaped === 'string' ? shaped : JSON.stringify(shaped, null, 1) });
}
/* ---------- Claude access to Docker and Ansible (same broker, same rules as the panels) ---------- */
const claudeChecks = { last: null };
const clip = (t, n = 30000) => { t = String(t || ''); return t.length > n ? '…(обрезано)…\n' + t.slice(-n) : t; };
async function askClaudeOp(req, cls, scopeRepo, scopeKey, title, lines, rememberLabel) {
  const verdict = IG.policy(cls || 'none', { integration: req.kind, repo: scopeRepo, branch: scopeKey, grants: state.ui.pushGrants });
  if (cls && verdict.verdict === 'allow') return true;
  const ans = await approveIntegration({ title, lines, remember: cls && IG.REMEMBERABLE.has(cls) ? rememberLabel : undefined });
  if (!ans) { journal(`OPS-USER-REFUSED ${req.kind} ${title}`); return false; }
  if (ans.remember && cls && IG.REMEMBERABLE.has(cls)) { (state.ui.pushGrants = state.ui.pushGrants || []).push(IG.grantFor(req.kind, scopeRepo, scopeKey, ans.remember, Date.now(), cls)); save(); }
  return true;
}
async function handleDockerRequest(req) {
  const deny = (reason) => { journal(`DOCKER-DENY ${req.action}: ${reason}`); return respond(req.id, { status: 'denied', reason }); };
  if (String(req.host || '').startsWith('-')) return deny('недопустимое имя хоста');
  const known = resolveHostLoose(req.host); const alias = known || req.host;
  if (!BRK.findGrant(grants(), alias, Date.now()) && !BRK.findGrant(grants(), req.host, Date.now())) return deny('нет доступа к хосту «' + req.host + '»: сначала выдайте его в Ops Deck (host_list)');
  const a = req.args || {}; const host = state.hosts[alias] || { tags: [] }; const prod = (host.tags || []).includes('prod');
  const map = { ps: 'ps', logs: 'logs', stats: 'stats', inspect: 'inspect', images: 'images', start: 'start', stop: 'stop', restart: 'restart', pause: 'pause', unpause: 'unpause', exec: 'execCmd', rm: 'rm', prune: 'prune', compose_up: 'composeUp', compose_pull: 'composePull', compose_restart: 'composeRestart', compose_down: 'composeDown' };
  const kind = map[req.action]; if (!kind) return deny('неизвестное действие docker: ' + req.action);
  let argv; try { argv = DK.cmd(kind, { id: a.container, ids: a.container ? [a.container] : undefined, tail: Math.min(+a.tail || 200, 2000), since: a.since, command: a.command, project: a.project, what: a.what, follow: false }); } catch (e) { return deny('параметры: ' + e.message); }
  if (a.project !== undefined && !/^[\w.-]+$/.test(String(a.project))) return deny('имя проекта недопустимо');
  if (kind === 'stats') argv = DK.cmd('stats');
  const readOnly = DK.READ.includes(kind) || kind === 'execCmd' && false;
  if (!readOnly) {
    const always = ['execCmd', 'rm', 'prune', 'composeDown'].includes(kind);
    const line = alias + ': ' + DK.shellLine(argv);
    const ok = await askClaudeOp(req, always || prod ? null : 'docker_mutate', alias, a.container || a.project || '*', 'Claude просит Docker-действие' + (prod ? ' на PROD' : ''), [line, always ? 'Такое действие спрашивается каждый раз.' : prod ? 'Хост с тегом prod: без запоминания.' : ''].filter(Boolean), 'этого контейнера на этом хосте');
    if (!ok) return respond(req.id, { status: 'denied', reason: 'пользователь отклонил' });
  }
  journal(`DOCKER ${alias} ${DK.shellLine(argv)}`);
  const r = await dockerRun(alias, argv);
  if (kind === 'ps') return respond(req.id, { status: 'ok', stdout: JSON.stringify(DK.parsePs(r.out).map(({ labels, ...c }) => c), null, 1) });
  if (kind === 'stats') return respond(req.id, { status: 'ok', stdout: JSON.stringify(DK.parseStats(r.out), null, 1) });
  return respond(req.id, { status: r.err && !r.out ? 'error' : 'ok', reason: firstLine(r.err), stdout: clip(r.out + (r.err ? '\n' + r.err : '')) });
}
async function handleAnsibleRequest(req) {
  const deny = (reason) => { journal(`ANSIBLE-DENY ${req.action}: ${reason}`); return respond(req.id, { status: 'denied', reason }); };
  const a = req.args || {}; const repos = acfg().repos; const act = req.action;
  if (act === 'repos') return respond(req.id, { status: 'ok', stdout: JSON.stringify(repos.map((r) => r.name)) });
  const repo = repos.find((r) => r.name === a.repo) || (repos.length === 1 ? repos[0] : null); if (!repo) return deny('укажите repo: ' + repos.map((r) => r.name).join(', '));
  const scan = await ansibleScan(repo.path);
  if (act === 'playbooks') return respond(req.id, { status: 'ok', stdout: JSON.stringify(scan.playbooks.map((p) => ({ playbook: p.rel, tags: p.tags, requires_vars: p.need })), null, 1) });
  const pb = scan.playbooks.find((p) => p.rel === a.playbook);
  if (act === 'tags') return pb ? respond(req.id, { status: 'ok', stdout: JSON.stringify(pb.tags) }) : deny('нет такого плейбука');
  const inv = scan.invs.find((i) => i.rel === a.inventory) || scan.invs[0] || null;
  let invData = null; if (inv) { try { invData = AN.parseInventory(await desktop.fs.readFile(inv.full, 'utf8')); } catch (e) { /* unreadable */ } }
  if (act === 'inventory') { if (!invData) return deny('inventory не найден'); return respond(req.id, { status: 'ok', stdout: JSON.stringify({ inventories: scan.invs.map((i) => i.rel), used: inv.rel, graph: AN.graph(invData), groups: Object.fromEntries(Object.keys(invData.groups).map((g) => [g, AN.groupHosts(invData, g)])) }, null, 1) }); }
  if (act === 'file') {
    const rel = String(a.path || ''); if (!rel || /(^|[\\/])\.\.([\\/]|$)|^[\\/]|^[A-Za-z]:/.test(rel)) return deny('недопустимый путь');
    if (/(^|[\\/])(\.vault[^\\/]*|[^\\/]*vault[^\\/]*\.ya?ml|cred|credentials?|\.ssh|[^\\/]*\.(pem|key|pfx|kdbx))([\\/]|$)/i.test(rel)) return deny('файлы с секретами для Claude недоступны');
    try { return respond(req.id, { status: 'ok', stdout: clip(await desktop.fs.readFile(joinP(repo.path, ...rel.split(/[\\/]/)), 'utf8'), 60000) }); } catch (e) { return deny('файл не читается'); }
  }
  if (act !== 'check' && act !== 'run') return deny('неизвестное действие ansible: ' + act);
  if (!pb) return deny('нет такого плейбука');
  const params = { playbook: pb.rel, inventory: inv ? inv.rel : '', limit: a.limit || '', tags: a.tags || [], skipTags: [], mode: act === 'run' ? 'run' : 'checkdiff', verbosity: Math.min(+a.verbosity || 0, 4), extraVars: a.extra_vars || {}, become: false };
  let argv; try { argv = AN.buildArgv(params); } catch (e) { return deny('параметры: ' + e.message); }
  const names = invData ? (params.limit ? params.limit.split(/[,:]/).flatMap((x) => (invData.groups[x] ? AN.groupHosts(invData, x) : [x])) : Object.keys(invData.hostVars)) : [];
  const hs = [...new Set(names)].map((n) => ({ name: n, tags: (state.hosts[n] || state.hosts[(invData.hostVars[n] || {}).ansible_ssh_host] || { tags: [] }).tags || [] }));
  const pol = AN.runPolicy(params, hs, claudeChecks.last, Date.now());
  if (act === 'run' && pol.needs.includes('check-or-type-prod')) return deny('на prod сначала нужен успешный check с теми же параметрами (action check)');
  const lines = ['Репозиторий: ' + repo.name, 'Команда: ' + AN.shellLine(argv), 'Хосты: ' + (hs.map((h) => h.name).slice(0, 12).join(', ') || 'все из inventory') + (pol.prod.length ? '  · PROD: ' + pol.prod.join(', ') : '')];
  if (act === 'run' && pol.needs.includes('nolimit')) lines.push('БЕЗ --limit: затронет все хосты inventory.');
  const cls = act === 'check' ? 'ansible_check' : pol.prod.length || pol.needs.includes('nolimit') ? null : 'ansible_run';
  const ok = await askClaudeOp(req, cls, repo.name, pb.rel + '|' + params.limit, act === 'check' ? 'Claude просит проверку Ansible (check)' : 'Claude просит РЕАЛЬНЫЙ запуск Ansible', lines, 'этого плейбука и этих хостов');
  if (!ok) return respond(req.id, { status: 'denied', reason: 'пользователь отклонил' });
  journal(`ANSIBLE ${act} ${AN.shellLine(argv)}`);
  const run = AN.wrap(await ansibleRunner(), argv, repo.path); const r = await runCmd(run.file, run.args, run.cwd ? { cwd: run.cwd } : undefined); const text = r.out + (r.err ? '\n' + r.err : ''); const res = AN.parseOutput(text);
  if (act === 'check') claudeChecks.last = { params: Object.assign({}, params, { mode: 'check' }), ok: res.finished && !res.failed, at: Date.now() };
  try { const h = await ansibleHistory(); h.push(AN.historyEntry(params, hs.map((x) => x.name), res, text, Date.now())); await ansibleSaveHistory(h); } catch (e) { /* history is optional */ }
  return respond(req.id, { status: 'ok', stdout: JSON.stringify({ finished: res.finished, failed: res.failed, changed: res.changed, recap: res.recap, errors: res.errors.slice(0, 20) }, null, 1) + '\n\n' + clip(text, 20000) });
}
async function handleRequest(file) {
  const path = BROKER + '/requests/' + file;
  let req; try { req = JSON.parse(await desktop.fs.readFile(path, 'utf8')); } catch (e) { return; }
  await desktop.fs.rm(path, { force: true }).catch(() => {});
  if (!req.id || !/^[\w-]+$/.test(req.id)) return;
  if (req.kind === 'integration') return handleIntegrationRequest(req);
  if (req.kind === 'docker') return handleDockerRequest(req);
  if (req.kind === 'ansible') return handleAnsibleRequest(req);
  if (String(req.host).startsWith('-')) return respond(req.id, { status: 'denied', reason: 'недопустимое имя хоста' });
  const known = resolveHostLoose(req.host);
  const grantOnly = !known && BRK.findGrant(grants(), req.host, Date.now());
  if (!known && !grantOnly) {
    const isMask = grants().some((g) => g.pattern === req.host);
    const why = isMask ? '«' + req.host + '» — это маска доступа, а не хост. Укажите конкретный хост: список подходящих есть в host_list (matching_hosts).' : 'хост не найден в inventory приложения';
    journal(`DENY ${req.host}: ${why}`); return respond(req.id, { status: 'denied', reason: why });
  }
  const alias = known || req.host; req.host = alias;
  const host = state.hosts[alias] || { tags: [] };
  const d = BRK.decide({ grants: grants(), alias: req.host, command: req.command, tags: host.tags || [] });
  if (d.action === 'deny') { journal(`DENY ${req.host}: ${req.command} — ${d.reason}`); return respond(req.id, { status: 'denied', reason: d.reason }); }
  if (d.action === 'ask') {
    const ok = await confirmCommand(req, host.tags || [], d.reason);
    if (!ok) { journal(`USER-REFUSED ${req.host}: ${req.command}`); return respond(req.id, { status: 'denied', reason: 'пользователь отклонил команду' }); }
  }
  journal(`RUN ${req.host}: ${req.command}`);
  const target = await sshArgsFor(alias);
  const r0 = await runCmd('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', ...target, req.command]);
  const r = { out: fixOctal(r0.out), err: fixOctal(r0.err) };
  const cut = (s) => (s.length > 200000 ? s.slice(0, 200000) + '\n…[обрезано]' : s);
  const failed = /Permission denied|Could not resolve|Connection (timed out|refused)|Host key verification failed/i.test(r.err) && !r.out;
  return respond(req.id, { status: failed ? 'error' : 'ok', reason: failed ? firstLine(r.err) : '', code: failed ? 255 : 0, stdout: cut(r.out), stderr: cut(r.err) });
}
async function pollBroker() {
  if (brokerBusy || !state.ui.brokerOn) return;
  brokerBusy = true;
  try {
    const files = (await desktop.fs.readdir(BROKER + '/requests').catch(() => [])).filter((f) => f.isFile && f.name.endsWith('.json'));
    for (const f of files) await handleRequest(f.name);
  } finally { brokerBusy = false; }
}
async function installBroker() {
  const ok = await dialog({ title: 'Подключить Claude к брокеру?', text: 'Будет записан файл ~/.ops-deck/broker/mcp.js и выполнена команда «claude mcp add ops-deck-broker». Claude получит два инструмента: список выданных вам хостов и запуск команды на хосте. Ключей и ssh-agent у Claude нет: команды выполняет это приложение, и только на хостах, которым вы выдали доступ.', ok: 'Подключить' });
  if (!ok) return;
  await desktop.fs.mkdir(BROKER, { recursive: true });
  await desktop.fs.writeFile(BROKER + '/mcp.js', window.OpsCore.brokerMcpSource, 'utf8');
  const home = ((await resolveHome()) || '').replace(/[\\/]+$/, '');
  const mcpPath = isWin ? home + '\\.ops-deck\\broker\\mcp.js' : home + '/.ops-deck/broker/mcp.js';
  const r = await runCmd(isWin ? 'cmd.exe' : 'sh', isWin ? ['/c', 'claude', 'mcp', 'add', '--scope', 'user', 'ops-deck-broker', '--', 'node', mcpPath] : ['-c', 'claude mcp add --scope user ops-deck-broker -- node "' + mcpPath + '"']);
  const first = !state.ui.brokerOn; state.ui.brokerOn = true; save(); await publishGrants(); if (first) window.dispatchEvent(new Event('ops-broker-on'));
  note('Брокер включён. ' + (firstLine(r.out) || firstLine(r.err) || 'Перезапустите claude, чтобы он увидел инструменты.'), 12000);
}
function grantDialog(prefillPattern) {
  return new Promise((resolve) => {
    const wrap = el('div'); wrap.style.cssText = 'position:fixed;inset:0;background:rgba(5,6,8,.62);display:flex;justify-content:center;padding-top:60px;z-index:' + (++zTop) + '';
    const box = el('div'); box.style.cssText = 'width:640px;max-width:94%;height:fit-content;max-height:86vh;overflow:auto;background:#161a21;border:1px solid #2f3645;border-radius:12px;padding:16px;display:flex;flex-direction:column;gap:10px';
    const render1 = () => {
      box.textContent = '';
      box.appendChild(el('div', '', 'Доступ Claude к хостам')).style.fontWeight = '600';
      box.appendChild(el('div', '', 'Claude не получает ключей: команды выполняет приложение. Доступ только на хостах из списка ниже; prod-хосты спрашивают подтверждение каждой команды.')).style.cssText = 'color:var(--muted);line-height:1.5';
      const now = Date.now();
      const list = grants().filter((g) => !g.expires || g.expires > now);
      if (!list.length) box.appendChild(el('div', '', 'Пока ничего не выдано.')).style.color = 'var(--muted)';
      for (const g of list) {
        const r = el('div', 'row host'); r.append(el('span', 'name mono', g.pattern), el('span', 'tag', g.mode === 'rw' ? 'чтение и запись' : 'только чтение'));
        if (g.confirmEach) r.appendChild(el('span', 'tag', 'каждая команда')); r.appendChild(el('span', 'n', g.expires ? 'до ' + new Date(g.expires).toLocaleTimeString().slice(0, 5) : 'без срока'));
        const x = el('button', 'btn', 'Отозвать'); x.onclick = async () => { state.ui.grants = grants().filter((y) => y !== g); save(); await publishGrants(); journal('REVOKE ' + g.pattern); render1(); }; r.appendChild(x); box.appendChild(r);
      }
      const form = el('div'); form.style.cssText = 'display:grid;grid-template-columns:1fr 150px 130px auto;gap:8px;align-items:center;margin-top:6px';
      const host = el('input'); host.placeholder = 'хост или маска, напр. *.uni.vm'; host.value = prefillPattern || ''; host.setAttribute('aria-label', 'Хост или маска');
      const mode = el('select'); for (const [v, l] of [['ro', 'только чтение'], ['rw', 'чтение и запись']]) { const o = el('option', '', l); o.value = v; mode.appendChild(o); }
      const dur = el('select'); for (const [v, l] of [['3600000', '1 час'], ['28800000', '8 часов'], ['86400000', 'сутки'], ['0', 'пока не отзову']]) { const o = el('option', '', l); o.value = v; dur.appendChild(o); }
      for (const i of [host, mode, dur]) i.style.cssText = 'background:var(--raise);border:1px solid var(--line2);border-radius:6px;color:var(--text);padding:7px 8px';
      const add = el('button', 'btn primary', 'Выдать');
      add.onclick = async () => { const p = host.value.trim(); if (!p) return; grants().push({ pattern: p, mode: mode.value, expires: +dur.value ? Date.now() + +dur.value : 0, confirmEach: false }); save(); await publishGrants(); journal(`GRANT ${p} ${mode.value}`); render1(); };
      form.append(host, mode, dur, add); box.appendChild(form);
      const row = el('div'); row.style.cssText = 'display:flex;gap:8px;justify-content:space-between;margin-top:6px';
      const inst = el('button', 'btn', state.ui.brokerOn ? 'Переустановить подключение к Claude' : 'Подключить Claude к брокеру'); inst.onclick = installBroker;
      const close = el('button', 'btn', 'Закрыть'); close.onclick = () => { wrap.remove(); resolve(); };
      row.append(inst, close); box.appendChild(row);
    };
    render1(); wrap.appendChild(box); document.body.appendChild(wrap);
    wrap.addEventListener('keydown', (e) => { if (e.key === 'Escape') { wrap.remove(); resolve(); } });
  });
}

/* ---------- local models (Ollama) ---------- */
const lcfg = () => (state.ui.local = state.ui.local || { baseUrl: LM.DEFAULT_URL, light: '', heavy: '', minFreeMB: 6000 });
async function ollamaTags() {
  const url = lcfg().baseUrl.replace(/\/+$/, '') + '/api/tags';
  try { const r = await fetch(url); if (r.ok) return LM.parseTags(await r.json()); } catch (e) { /* fall through to curl */ }
  const r = await runCmd('curl', ['-sS', '-m', '5', url]); const j = tryJson(r.out);
  return j ? LM.parseTags(j) : null;
}
async function gpuInfo() { const r = await runCmd('nvidia-smi', ['--query-gpu=name,memory.total,memory.used', '--format=csv,noheader,nounits']); return LM.parseNvidiaSmi(r.out); }
async function writeLocalConfig() {
  await desktop.fs.mkdir('~/.ops-deck/local', { recursive: true });
  const c = lcfg(); await desktop.fs.writeFile('~/.ops-deck/local/config.json', JSON.stringify({ baseUrl: c.baseUrl, light: c.light, heavy: c.heavy, minFreeMB: c.minFreeMB }, null, 1), 'utf8');
}
async function installLocalMcp() {
  if (!(await confirmBox('Подключить локальные модели к Claude?', ['Будет записан ~/.ops-deck/local/mcp.js и выполнено: claude mcp add --scope user ops-deck-local -- node …', 'Claude получит инструмент local_llm: отдать Ollama дешёвую задачу (резюме, классификация). Выполняется только на вашем компьютере. При занятой видеокарте «тяжёлые» задачи отклоняются.'], 'Подключить'))) return;
  await writeLocalConfig();
  await desktop.fs.writeFile('~/.ops-deck/local/mcp.js', window.OpsCore.llmMcpSource, 'utf8');
  const mcpPath = await opsPath('local/mcp.js');
  const r = await runCmd(isWin ? 'cmd.exe' : 'sh', isWin ? ['/c', 'claude', 'mcp', 'add', '--scope', 'user', 'ops-deck-local', '--', 'node', mcpPath] : ['-c', 'claude mcp add --scope user ops-deck-local -- node "' + mcpPath + '"']);
  note('Локальные модели подключены. ' + (firstLine(r.out) || firstLine(r.err) || 'Перезапустите claude.'), 12000);
}
async function usageDialog() {
  return modal((box, close) => {
    let days = 30;
    const draw = async () => {
      box.textContent = '';
      box.appendChild(el('div', '', 'Расход токенов (по локальной истории Claude)')).style.fontWeight = '600';
      const st = el('div'); st.style.cssText = 'font-size:12px;color:var(--muted);line-height:1.5;margin:4px 0 8px'; st.textContent = 'Читаю историю…'; box.appendChild(st);
      const bar = el('div'); bar.style.cssText = 'display:flex;gap:6px;margin-bottom:8px';
      for (const d of [7, 30, 90]) { const b = el('button', 'btn' + (d === days ? ' on' : ''), d + ' дн'); b.onclick = () => { days = d; draw(); }; bar.appendChild(b); }
      const cl = el('button', 'btn', 'Закрыть'); cl.style.marginLeft = 'auto'; cl.onclick = () => close(); bar.appendChild(cl); box.appendChild(bar);
      state.ui.usageCache = state.ui.usageCache || {};
      const items = []; let fresh = 0;
      const dirs = await desktop.fs.readdir(CLAUDE_DIR).catch(() => []);
      for (const d of dirs) {
        if (d.isDirectory === false) continue;
        const files = await desktop.fs.readdir(CLAUDE_DIR + '/' + d.name).catch(() => []);
        for (const f of files) {
          if (!f.isFile || !f.name.endsWith('.jsonl')) continue;
          const p = CLAUDE_DIR + '/' + d.name + '/' + f.name;
          const s = await desktop.fs.stat(p).catch(() => ({}));
          const key = d.name + '/' + f.name; const c = state.ui.usageCache[key];
          let u;
          if (c && c.mtime === (s.mtimeMs || 0) && c.size === (s.size || 0) && c.cwd !== undefined) u = c.days;
          else { if ((s.size || 0) > 200e6) continue; const txt = await desktop.fs.readFile(p, 'utf8').catch(() => ''); u = US.parseUsage(txt); state.ui.usageCache[key] = { mtime: s.mtimeMs || 0, size: s.size || 0, days: u, cwd: US.cwdOf(txt) }; fresh++; }
          items.push({ project: baseOf(state.ui.usageCache[key].cwd) !== '~' ? baseOf(state.ui.usageCache[key].cwd) : d.name, days: u });
        }
      }
      if (fresh) save();
      const since = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
      const r = US.aggregate(items, since);
      const t = r.total;
      st.textContent = 'За ' + days + ' дн: ответов ' + t.messages + ' · вход ' + US.fmt(t.input) + ' · выход ' + US.fmt(t.output) + ' · кэш: чтение ' + US.fmt(t.cacheRead) + ', запись ' + US.fmt(t.cacheWrite) + '. Деньги не считаются: подписка и провайдеры считают по-разному.';
      const max = Math.max(1, ...r.byDay.map((x) => x.input + x.output + x.cacheWrite));
      const sec = (title, rows, label) => {
        if (!rows.length) return;
        box.appendChild(el('div', '', title)).style.cssText = 'font-weight:600;margin:10px 0 4px;font-size:12px';
        for (const x of rows) {
          const row = el('div', 'row'); const w = Math.round(100 * (x.input + x.output + x.cacheWrite) / max);
          const name = el('span', 'name', label(x)); name.style.cssText = 'flex:0 0 190px;overflow:hidden;text-overflow:ellipsis';
          const track = el('span'); track.style.cssText = 'flex:1;height:8px;background:var(--panel2,#1b222c);border-radius:4px;overflow:hidden';
          const fill = el('span'); fill.style.cssText = 'display:block;height:100%;width:' + Math.min(100, w) + '%;background:var(--accent,#3ecfb0)'; track.appendChild(fill);
          const num = el('span', 'tag', US.fmt(x.input + x.output + x.cacheWrite)); num.title = 'вход ' + x.input + ', выход ' + x.output + ', запись кэша ' + x.cacheWrite + ', чтение кэша ' + x.cacheRead;
          row.append(name, track, num); box.appendChild(row);
        }
      };
      const wrap = el('div'); wrap.style.cssText = 'max-height:52vh;overflow:auto'; box.appendChild(wrap);
      const keep = box; box = wrap; // sections go into the scroll area
      sec('По дням', r.byDay.slice(-days), (x) => x.day);
      sec('По проектам', r.byProject.slice(0, 12), (x) => x.project);
      sec('По моделям', r.byModel, (x) => x.model);
      box = keep;
      if (!t.messages) st.textContent += ' Данных за период нет.';
    };
    draw();
  }, 680);
}
/* ---------- Integrations (Jira / GitLab / GitHub) ---------- */
// Requests go through curl; the token is written to a private temp header file that is deleted right away, so it never appears in a process list.
const intSecret = (id) => IG.secretId(id);
let tmpN = 0;
async function integrationRequest(id, method, path, opts = {}) {
  const i = (state.integrations || {})[id]; if (!i) return { ok: false, status: 0, error: 'нет такой интеграции' };
  const token = await readToken(intSecret(id)).catch(() => null);
  if (!token && IG.KINDS[i.kind].tokenRequired) return { ok: false, status: 0, error: 'нет токена: добавьте его в «Интеграции…»' };
  const base = opts.absolute ? '' : IG.apiBase(i);
  const dir = await opsPath('tmp'); await desktop.fs.mkdir(dir, { recursive: true }).catch(() => {});
  const stamp = Date.now() + '-' + (++tmpN);
  const hf = dir + (isWin ? '\\' : '/') + 'h-' + stamp, bf = dir + (isWin ? '\\' : '/') + 'b-' + stamp;
  const headers = { Accept: 'application/json', ...IG.authHeaders(i.kind, token), ...(opts.headers || {}) };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  try {
    await desktop.fs.writeFile(hf, '', 'utf8'); if (!isWin) await runCmd('chmod', ['600', hf]);
    await desktop.fs.writeFile(hf, Object.entries(headers).map(([k, v]) => k + ': ' + v).join('\n') + '\n', 'utf8');
    const args = ['-sS', '-m', String(opts.timeout || 30), '-X', method, '-H', '@' + hf, '-w', '#HTTP#%{http_code}'];
    if (opts.body !== undefined) { await desktop.fs.writeFile(bf, JSON.stringify(opts.body), 'utf8'); args.push('--data-binary', '@' + bf); }
    if (i.certPem) { const pf = dir + (isWin ? '\\' : '/') + 'c-' + i.id + '.pem'; await desktop.fs.writeFile(pf, i.certPem, 'utf8'); args.push('--cacert', pf); }
    args.push(base + path);
    const r = await runCmd('curl', args);
    const m = /#HTTP#(\d{3})\s*$/.exec(r.out);
    if (!m) return { ok: false, status: 0, error: firstLine(r.err) || 'нет ответа', certProblem: /SSL certificate|self[- ]signed|unable to get local issuer|certificate verify/i.test(r.err) };
    const text = r.out.slice(0, m.index); const status = +m[1]; let json; try { json = JSON.parse(text); } catch (e) { /* not json */ }
    return { ok: status >= 200 && status < 300, status, json, text, error: status >= 400 ? (json && (json.message || json.errorMessages?.[0] || json.error)) || 'HTTP ' + status : undefined };
  } finally { await desktop.fs.rm(hf).catch(() => {}); await desktop.fs.rm(bf).catch(() => {}); }
}
const pemFirst = (t) => { const m = /-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/.exec(t || ''); return m ? m[0] + '\n' : ''; };
async function fingerprintOf(pem) {
  const der = Uint8Array.from(atob(pem.replace(/-----[A-Z ]+-----|\s/g, '')), (c) => c.charCodeAt(0));
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', der));
  return Array.from(h).map((b) => b.toString(16).padStart(2, '0')).join(':').toUpperCase();
}
// Trust on first use: the user sees the SHA-256 fingerprint and decides; a changed certificate fails verification and asks again.
async function trustCertificate(id) {
  const i = state.integrations[id];
  const r = await runCmd('curl', ['-sk', '-m', '20', '-o', isWin ? 'NUL' : '/dev/null', '-w', '%{certs}', i.url]);
  const pem = pemFirst(r.out);
  if (!pem) { if (!(await ensureComponent('curl', 'Чтобы закрепить сертификат сервера, нужен curl 7.88 или новее.'))) return false; note('Не удалось получить сертификат. ' + firstLine(r.err), 12000); return false; }
  const fp = await fingerprintOf(pem);
  const ok = await confirmBox('Доверять сертификату сервера?', ['Сервер: ' + i.url, 'SHA-256: ' + fp, 'Сверьте отпечаток с тем, что показывает браузер или администратор. Если сертификат сервера сменится, приложение спросит снова.'], 'Доверять');
  if (!ok) return false;
  IG.updateIntegration(state, id, { certPem: pem, certFp: fp }); save(); return true;
}
async function testIntegration(id) {
  let r = await integrationRequest(id, 'GET', IG.testPath(state.integrations[id]));
  if (r.certProblem && (await trustCertificate(id))) r = await integrationRequest(id, 'GET', IG.testPath(state.integrations[id]));
  if (r.ok) { const who = r.json && (r.json.username || r.json.name || r.json.displayName || r.json.login); note(IG.KINDS[state.integrations[id].kind].title + ': подключено' + (who ? ' как ' + who : '') + '.'); }
  else note('Не подключилось: ' + (r.status ? 'HTTP ' + r.status + ' ' : '') + (r.error || ''), 12000);
  return r;
}
async function integrationsDialog() {
  return modal((box, close) => {
    const draw = async () => {
      box.textContent = '';
      box.appendChild(el('div', '', 'Интеграции')).style.fontWeight = '600';
      const hint = el('div', '', 'Jira, GitLab и GitHub (только github.com). Токен хранится на этом компьютере в зашифрованном виде и не виден Claude: Claude работает через приложение и только в рамках прав. Force-push запрещён всегда.');
      hint.style.cssText = 'font-size:12px;color:var(--muted);line-height:1.5;margin:4px 0 8px'; box.appendChild(hint);
      const items = IG.list(state);
      if (!items.length) box.appendChild(el('div', 'tag', 'Пока нет ни одной интеграции.'));
      for (const i of items) {
        const has = await hasToken(intSecret(i.id));
        const r = el('div', 'row host');
        const nm = el('span', 'name', i.name); nm.style.cssText = 'flex:0 0 auto;max-width:230px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap'; nm.title = i.name;
        r.append(nm, el('span', 'tag', IG.KINDS[i.kind].title), el('span', 'n mono', i.url.replace(/^https?:\/\//, '')), el('span', 'tag', i.revoked ? 'отозван' : has ? 'токен есть' : IG.KINDS[i.kind].tokenRequired ? 'нет токена' : 'без токена'));
        if (i.certFp) { const c = el('span', 'tag', 'сертификат закреплён'); c.title = 'SHA-256 ' + i.certFp; r.appendChild(c); }
        const btn = (t, f) => { const b = el('button', 'btn', t); b.onclick = f; r.appendChild(b); return b; };
        btn('Открыть', () => { if (desktop.shell) close(); openWebTab(i.url, i.name, i.id); });
        btn('Проверить', async () => { await testIntegration(i.id); draw(); });
        btn(has ? 'Обновить токен' : 'Ввести токен', async () => { if (await setIntegrationToken(i.id)) { IG.updateIntegration(state, i.id, { revoked: null }); save(); } draw(); });
        if (has) btn('Отозвать', async () => {
          if (!(await confirmBox('Отозвать токен «' + i.name + '»?', ['Токен будет удалён с этого компьютера. Интеграция и привязки останутся.'], 'Отозвать'))) return;
          if (i.kind === 'gitlab' && (await confirmBox('Отозвать токен ещё и на сервере GitLab?', ['Токен перестанет работать везде, где вы его использовали.'], 'Отозвать на сервере'))) {
            const rr = await integrationRequest(i.id, 'DELETE', '/personal_access_tokens/self'); if (!rr.ok) note('На сервере не отозван: ' + (rr.error || rr.status) + '. Отзовите вручную в профиле GitLab.', 12000);
          } else if (i.kind !== 'gitlab') note('На сервере отзовите токен вручную: профиль → токены доступа.', 9000);
          await deleteToken(intSecret(i.id)); IG.revokeIntegration(state, i.id);
          const mine = IG.liveGrants(state.ui.pushGrants).filter((g) => g.integration === i.id);
          if (mine.length && (await confirmBox('Удалить и запомненные разрешения?', ['Для «' + i.name + '» запомнено разрешений Claude: ' + mine.length + '.', 'Без токена они всё равно не сработают, но после нового токена снова начнут действовать, если их оставить.', '', '«Отмена» — оставить их.'], 'Удалить разрешения'))) state.ui.pushGrants = (state.ui.pushGrants || []).filter((g) => g.integration !== i.id);
          save(); draw();
        });
        btn('Удалить', async () => {
          if (!(await dialog({ title: 'Удалить интеграцию «' + i.name + '»?', text: 'Токен, привязки проектов и хостов и запомненные разрешения push будут удалены.', ok: 'Удалить', danger: true }))) return;
          await deleteToken(intSecret(i.id)); IG.removeIntegration(state, i.id); save(); draw();
        });
        box.appendChild(r);
      }
      const live = IG.liveGrants(state.ui.pushGrants);
      if (live.length) {
        const t = el('div', '', 'Запомненные разрешения для Claude'); t.style.cssText = 'font-weight:600;margin-top:12px'; box.appendChild(t);
        const names = { push_existing: 'пуш в ветку', pipeline_run: 'запуск пайплайна', pipeline_cancel: 'отмена пайплайна', merge_mr: 'слияние MR' };
        for (const g of live) {
          const r = el('div', 'row'); const int = (state.integrations || {})[g.integration];
          r.append(el('span', 'name', (int ? int.name : g.integration) + ' · ' + g.repo), el('span', 'tag', names[g.action || 'push_existing'] || g.action), el('span', 'n mono', g.branch === '*' ? 'любой' : g.branch), el('span', 'tag', g.expires ? 'до ' + new Date(g.expires).toLocaleString() : 'навсегда'));
          const x = el('button', 'btn', 'Отозвать'); x.onclick = () => { state.ui.pushGrants = state.ui.pushGrants.filter((y) => y !== g); save(); draw(); }; r.appendChild(x); box.appendChild(r);
        }
      }
      const add = el('div'); add.style.cssText = 'display:flex;gap:6px;margin-top:10px;flex-wrap:wrap';
      for (const k of Object.keys(IG.KINDS)) { const b = el('button', 'btn', '+ ' + IG.KINDS[k].title); b.onclick = async () => { await newIntegration(k); draw(); }; add.appendChild(b); }
      const cl = el('button', 'btn', 'Закрыть'); cl.style.marginLeft = 'auto'; cl.onclick = () => close(); add.appendChild(cl); box.appendChild(add);
    };
    draw();
  }, 760);
}
async function setIntegrationToken(id) {
  const i = state.integrations[id];
  const t = await dialog({ title: 'Токен для «' + i.name + '»', text: i.kind === 'github' ? 'Не обязателен для публичных репозиториев. Нужен только чтобы не упираться в лимиты.' : 'Personal access token. ' + (i.kind === 'gitlab' ? 'Права: api (для чтения, MR, пайплайнов и раннеров).' : 'Профиль Jira → Personal Access Tokens.') + ' Хранится зашифрованно на этом компьютере.', value: '', ok: 'Сохранить', secret: true });
  if (!t) return false;
  try { await saveToken(intSecret(id), t.trim()); } catch (e) { note('Токен не сохранён: ' + e.message, 9000); return false; }
  await testIntegration(id); return true;
}
async function newIntegration(kind) {
  const K = IG.KINDS[kind];
  const url = await dialog({ title: 'Адрес ' + K.title, text: kind === 'github' ? 'Публичный GitHub.' : 'Адрес вашего сервера, например https://' + (kind === 'gitlab' ? 'gitlab' : 'jira') + '.company.ru', value: K.defaultUrl, ok: 'Дальше' });
  if (url === null || url === undefined) return;
  const host = (() => { try { return new URL(/^https?:/i.test(url) ? url : 'https://' + url).host; } catch (e) { return ''; } })();
  const name = await dialog({ title: 'Название', text: 'Как называть интеграцию в списках. Несколько серверов одного вида различаются по названию.', value: K.title + (host ? ' ' + host : ''), ok: 'Создать' });
  if (!name) return;
  const r = IG.addIntegration(state, { kind, name, url });
  if (r.error) return note(r.error, 9000);
  save();
  if (r.integration.insecure) note('Адрес без https: токен пойдёт по сети открытым текстом.', 12000);
  if (K.tokenRequired || kind === 'github') await setIntegrationToken(r.id);
}
// Default integration of a project or a host, per kind.
async function bindDialog(obj, title) {
  return modal((box, close) => {
    box.appendChild(el('div', '', title)).style.fontWeight = '600';
    const t = el('div', '', 'Какая интеграция используется по умолчанию. Если не выбрано, берётся единственная этого вида, а при нескольких приложение спросит.'); t.style.cssText = 'font-size:12px;color:var(--muted);margin:4px 0 8px;line-height:1.5'; box.appendChild(t);
    for (const k of Object.keys(IG.KINDS)) {
      const opts = IG.list(state, k); const row = el('div', 'row'); row.appendChild(el('span', 'name', IG.KINDS[k].title));
      const sel = el('select'); sel.appendChild(new Option('— не выбрано —', ''));
      for (const o of opts) sel.appendChild(new Option(o.name + (o.revoked ? ' (отозван)' : ''), o.id));
      sel.value = (obj.integrations && obj.integrations[k]) || ''; sel.disabled = !opts.length;
      sel.onchange = () => { IG.bind(obj, k, sel.value); save(); };
      row.appendChild(sel); if (!opts.length) row.appendChild(el('span', 'tag', 'нет интеграций')); box.appendChild(row);
    }
    const cl = el('button', 'btn', 'Готово'); cl.style.marginTop = '10px'; cl.onclick = () => close(); box.appendChild(cl);
  }, 560);
}

/* ---------- GitLab panel (the user's own full control; Claude has no access to these actions) ---------- */
async function glUser(id, action, args) {
  const p = GL.userPlan(action, args); if (p.error) return { ok: false, error: p.error };
  const raw = !!(GL.ACTIONS[action] && GL.isRaw(action));
  let r = await integrationRequest(id, p.request.method, p.request.path, { body: p.request.body, headers: raw ? { Accept: '*/*' } : undefined });
  if (r.certProblem && (await trustCertificate(id))) r = await integrationRequest(id, p.request.method, p.request.path, { body: p.request.body, headers: raw ? { Accept: '*/*' } : undefined });
  if (!r.ok) return { ok: false, error: (r.status ? 'HTTP ' + r.status + ' ' : '') + (r.error || ''), status: r.status };
  return { ok: true, data: GL.userShape(action, raw ? r.text : r.json, args), raw: r.text, json: r.json };
}
async function gitlabDialog(startId) {
  const lab = IG.list(state, 'gitlab').filter((i) => !i.revoked);
  if (!lab.length) { note('Сначала добавьте GitLab: Меню → Интеграции.', 9000); return integrationsDialog(); }
  return modal((box, close) => {
    let id = (startId && state.integrations[startId]) ? startId : lab[0].id, tab = 'pipes', project = '', ref = '', pipeline = null, job = null, file = null, tree = [], treePath = '';
    const body = el('div'); body.style.cssText = 'display:flex;flex-direction:column;gap:8px;max-height:70vh;overflow:auto';
    const stTag = (s) => { const t = el('span', 'tag', s); const c = /fail|error|cancel/i.test(s) ? '#ff8a80' : /success|passed|online/i.test(s) ? '#3ecfb0' : /running|pending|created|manual/i.test(s) ? '#ffd166' : ''; if (c) t.style.color = c; return t; };
    const msg = (t, err) => { const d = el('div', 'tag', t); if (err) d.style.color = '#ff8a80'; return d; };
    const row = (...kids) => { const r = el('div', 'row'); r.append(...kids); return r; };
    const btn = (t, f, cls) => { const b = el('button', 'btn' + (cls ? ' ' + cls : ''), t); b.onclick = f; return b; };
    const draw = async () => {
      box.textContent = ''; body.textContent = '';
      box.appendChild(el('div', '', 'GitLab')).style.fontWeight = '600';
      const top = el('div'); top.style.cssText = 'display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:8px 0';
      if (lab.length > 1) { const s = el('select'); for (const i of lab) s.appendChild(new Option(i.name, i.id)); s.value = id; s.onchange = () => { id = s.value; project = ''; pipeline = job = file = null; draw(); }; top.appendChild(s); }
      for (const [k, t] of [['pipes', 'Пайплайны'], ['files', 'Файлы'], ['runners', 'Раннеры'], ['mrs', 'Merge requests']]) { const tb = btn(t, () => { tab = k; draw(); }, tab === k ? 'on' : ''); if (tab === k) tb.style.cssText = 'border-color:var(--accent,#3ecfb0);color:var(--accent,#3ecfb0)'; top.appendChild(tb); }
      const pin = el('input'); pin.placeholder = 'группа/проект'; pin.value = project; pin.style.cssText = 'width:240px;margin-left:auto';
      pin.onchange = () => { project = pin.value.trim(); ref = ''; pipeline = job = file = null; tree = []; treePath = ''; draw(); };
      const find = btn('Найти…', async () => {
        const q = await dialog({ title: 'Поиск проекта', text: 'Часть названия.', value: project.split('/').pop(), ok: 'Искать' }); if (q === null) return;
        const r = await glUser(id, 'gl_projects', { q }); if (!r.ok) return note('GitLab: ' + r.error, 9000);
        if (!r.data.length) return note('Ничего не найдено.');
        const pick = await pickFrom('Проект', r.data.map((p) => p.path)); if (pick) { project = pick; ref = (r.data.find((p) => p.path === pick) || {}).default_branch || ''; pipeline = job = file = null; tree = []; treePath = ''; draw(); }
      });
      top.append(pin, find, btn('Закрыть', () => close()));
      box.append(top, body);
      if (!project && tab !== 'runners') return body.appendChild(msg('Укажите проект (группа/проект) или нажмите «Найти…».'));
      if (tab === 'pipes') await drawPipes(); else if (tab === 'files') await drawFiles(); else if (tab === 'runners') await drawRunners(); else await drawMrs();
    };
    async function drawPipes() {
      if (job) {
        body.append(row(btn('← К джобам', () => { job = null; draw(); }), el('span', 'name', job.name + ' · ' + job.status), btn('Обновить', draw)));
        const r = await glUser(id, 'gl_job_log', { project, job: job.id, max_chars: 200000 });
        const pre = el('pre', 'mono'); pre.style.cssText = 'background:#0f1218;border-radius:6px;padding:8px;font-size:12px;white-space:pre-wrap;max-height:55vh;overflow:auto'; pre.textContent = r.ok ? r.data : 'Не удалось: ' + r.error; body.appendChild(pre); pre.scrollTop = pre.scrollHeight; return;
      }
      if (pipeline) {
        body.append(row(btn('← К пайплайнам', () => { pipeline = null; draw(); }), el('span', 'name', '#' + pipeline.id + ' · ' + pipeline.status), btn('Повторить', async () => { const r = await glUser(id, 'gl_pipeline_retry', { project, pipeline: pipeline.id }); note(r.ok ? 'Повтор запущен.' : 'Не удалось: ' + r.error, 8000); draw(); }), btn('Остановить', async () => { if (!(await confirmBox('Остановить пайплайн #' + pipeline.id + '?', [project], 'Остановить'))) return; const r = await glUser(id, 'gl_pipeline_cancel', { project, pipeline: pipeline.id }); note(r.ok ? 'Остановлен.' : 'Не удалось: ' + r.error, 8000); draw(); })));
        const r = await glUser(id, 'gl_jobs', { project, pipeline: pipeline.id }); if (!r.ok) return body.appendChild(msg('Не удалось: ' + r.error, true));
        for (const j of r.data) { const rr = row(el('span', 'name', j.name), el('span', 'tag', j.stage), stTag(j.status), el('span', 'n', (j.duration || 0) + ' с' + (j.runner ? ' · ' + j.runner : ''))); rr.style.cursor = 'pointer'; rr.onclick = () => { job = j; draw(); }; body.appendChild(rr); }
        return;
      }
      body.append(row(btn('Запустить пайплайн…', runPipeline), btn('Обновить', draw)));
      const r = await glUser(id, 'gl_pipelines', { project }); if (!r.ok) return body.appendChild(msg('Не удалось: ' + r.error, true));
      for (const p of r.data) { const rr = row(el('span', 'name', '#' + p.id), stTag(p.status), el('span', 'n mono', p.ref), el('span', 'n', (p.created || '').slice(0, 16).replace('T', ' '))); rr.style.cursor = 'pointer'; rr.onclick = () => { pipeline = p; draw(); }; const ob = btn('Открыть', (e) => { e.stopPropagation(); if (desktop.shell) close(); openWebTab(p.url, 'pipeline #' + p.id, id); }); rr.appendChild(ob); body.appendChild(rr); }
    }
    async function runPipeline() {
      const refv = await dialog({ title: 'Ветка или тег', text: 'На чём запускать пайплайн.', value: ref || 'main', ok: 'Дальше' }); if (!refv) return;
      const vars = await dialog({ title: 'Переменные', text: 'По одной в строке: ИМЯ=значение. Можно оставить пустым.', value: '', ok: 'Запустить' }); if (vars === null) return;
      const variables = {}; for (const l of vars.split(/\r?\n/)) { const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(l); if (m) variables[m[1]] = m[2]; }
      if (!(await confirmBox('Запустить пайплайн?', [project + ' @ ' + refv, ...Object.entries(variables).map(([k, v]) => k + '=' + v)], 'Запустить'))) return;
      const r = await glUser(id, 'gl_pipeline_run', { project, ref: refv, variables }); note(r.ok ? 'Пайплайн #' + r.data.id + ' запущен.' : 'Не удалось: ' + r.error, 9000); draw();
    }
    async function drawFiles() {
      if (file) {
        body.append(row(btn('← К файлам', () => { file = null; draw(); }), el('span', 'name', file.path + ' @ ' + (ref || 'HEAD'))));
        const ta = el('textarea'); ta.value = file.text; ta.style.cssText = 'width:100%;height:50vh;font-family:monospace;font-size:12px;background:#0f1218;color:inherit;border:1px solid #2a3140;border-radius:6px;padding:8px'; body.appendChild(ta);
        body.appendChild(row(btn('Сохранить коммитом…', async () => {
          if (ta.value === file.text) return note('Изменений нет.');
          const branch = await dialog({ title: 'Ветка для коммита', text: 'Коммит в существующую ветку делается сразу. Чтобы не трогать её, введите имя новой ветки (создам от ' + (ref || 'HEAD') + ').', value: ref, ok: 'Дальше' }); if (!branch) return;
          const message = await dialog({ title: 'Сообщение коммита', text: 'Ключ задачи не обязателен.', value: '', ok: 'Закоммитить' }); if (!message) return;
          if (branch !== ref) { const cb = await glUser(id, 'gl_create_branch', { project, branch, ref: ref || 'HEAD' }); if (!cb.ok && !/already exists/i.test(cb.error)) return note('Ветка не создана: ' + cb.error, 9000); }
          const r = await glUser(id, 'gl_commit', { project, branch, message, actions: [{ action: 'update', file_path: file.path, content: ta.value }] });
          if (r.ok) { file.text = ta.value; ref = branch; note('Коммит ' + (r.data.commit || '') + ' в ' + branch + '.', 9000); } else note('Не удалось: ' + r.error, 12000);
        }, 'primary')));
        return;
      }
      const r = await glUser(id, 'gl_tree', { project, path: treePath, ref: ref || undefined }); if (!r.ok) return body.appendChild(msg('Не удалось: ' + r.error, true));
      const rb = await glUser(id, 'gl_branches', { project }); const sel = el('select'); const names = rb.ok ? rb.data.map((b) => b.name) : []; if (ref && !names.includes(ref)) names.unshift(ref);
      for (const n of names) sel.appendChild(new Option(n, n)); sel.value = ref || (rb.ok && (rb.data.find((b) => b.default) || rb.data[0] || {}).name) || ''; if (!ref) ref = sel.value; sel.onchange = () => { ref = sel.value; treePath = ''; draw(); };
      body.append(row(el('span', 'tag', 'Ветка'), sel, el('span', 'n mono', '/' + treePath), ...(treePath ? [btn('Вверх', () => { treePath = treePath.split('/').slice(0, -1).join('/'); draw(); })] : [])));
      for (const p of r.data) { const dir = p.endsWith('/'); const rr = row(el('span', 'name', (dir ? '▸ ' : '') + p.replace(/\/$/, '').split('/').pop())); rr.style.cursor = 'pointer'; rr.onclick = async () => { if (dir) { treePath = p.replace(/\/$/, ''); draw(); } else { const f = await glUser(id, 'gl_file', { project, path: p, ref }); if (f.ok) { file = { path: p, text: f.raw }; draw(); } else note('Не открыть: ' + f.error, 8000); } }; body.appendChild(rr); }
    }
    async function drawRunners() {
      const r = await glUser(id, 'gl_runners', { project: project || undefined });
      if (!r.ok) return body.appendChild(msg('Не удалось: ' + r.error + (project ? '' : ' (для списка всех раннеров нужны права администратора; укажите проект, чтобы увидеть его раннеры)'), true));
      if (!r.data.length) body.appendChild(msg('Раннеров нет.'));
      for (const x of r.data) body.appendChild(row(el('span', 'name', x.name || ('#' + x.id)), stTag(x.online ? 'online' : x.status || 'offline'), el('span', 'tag', x.paused ? 'на паузе' : 'активен'), el('span', 'n', (x.tags || []).join(', ')), btn(x.paused ? 'Возобновить' : 'Пауза', async () => { const rr = await glUser(id, 'gl_runner_set', { id: x.id, paused: !x.paused }); note(rr.ok ? 'Готово.' : 'Не удалось: ' + rr.error, 9000); draw(); })));
    }
    async function drawMrs() {
      const r = await glUser(id, 'gl_mrs', { project, state: 'opened' }); if (!r.ok) return body.appendChild(msg('Не удалось: ' + r.error, true));
      if (!r.data.length) body.appendChild(msg('Открытых merge request нет.'));
      for (const m of r.data) body.appendChild(row(el('span', 'name', '!' + m.iid + ' ' + m.title), el('span', 'tag', m.source + ' → ' + m.target), el('span', 'tag', m.merge_status || ''), btn('Открыть', () => { if (desktop.shell) close(); openWebTab(m.url, '!' + m.iid + ' ' + m.title.slice(0, 24), id); }), btn('Слить…', async () => { if (!(await confirmBox('Слить !' + m.iid + '?', [project, m.title, m.source + ' → ' + m.target], 'Слить'))) return; const rr = await glUser(id, 'gl_merge_mr', { project, iid: m.iid }); note(rr.ok ? 'Слито.' : 'Не удалось: ' + rr.error, 9000); draw(); })));
    }
    draw();
  }, 980);
}
function pickFrom(title, items) {
  return modal((box, close) => {
    box.appendChild(el('div', '', title)).style.fontWeight = '600';
    for (const it of items) { const r = el('div', 'row host', it); r.style.cursor = 'pointer'; r.onclick = () => close(it); box.appendChild(r); }
    const c = el('button', 'btn', 'Отмена'); c.style.marginTop = '8px'; c.onclick = () => close(null); box.appendChild(c);
  }, 560);
}

/* ---------- Worklog summary (day / week) and publishing to Jira ---------- */
const addDays = (day, n) => { const d = new Date(day + 'T12:00:00'); d.setDate(d.getDate() + n); return WD.localDay(d.getTime()); };
const weekDays = (day) => { const d = new Date(day + 'T12:00:00'); const dow = (d.getDay() + 6) % 7; const mon = addDays(day, -dow); return Array.from({ length: 7 }, (_, i) => addDays(mon, i)); };
async function readActivity(fromDay) {
  const out = []; const since = new Date(fromDay + 'T00:00:00').getTime();
  const dirs = await desktop.fs.readdir(CLAUDE_DIR).catch(() => []);
  for (const d of dirs) {
    if (d.isDirectory === false) continue;
    const files = await desktop.fs.readdir(CLAUDE_DIR + '/' + d.name).catch(() => []);
    for (const f of files) {
      if (!f.isFile || !f.name.endsWith('.jsonl')) continue;
      const p = CLAUDE_DIR + '/' + d.name + '/' + f.name; const st = await desktop.fs.stat(p).catch(() => ({}));
      if ((st.mtimeMs || 0) < since || (st.size || 0) > 200e6) continue;
      const a = WD.parseActivity(await desktop.fs.readFile(p, 'utf8').catch(() => ''), state.ui.jiraPrefixes);
      if (a.ts.length) out.push({ id: f.name.slice(0, -6), ...a, title: ((sessionsAll.find((x) => x.id === f.name.slice(0, -6)) || {}).title) || '' });
    }
  }
  return out;
}
async function pushEvidence(days) {
  const r = IG.resolve(state, 'gitlab'); if (!r.id) return [];
  const res = await glUser(r.id, 'gl_events', { after: addDays(days[0], -1), before: addDays(days[days.length - 1], 1) }).catch(() => ({ ok: false }));
  if (!res.ok) return [];
  const out = [];
  for (const e of res.data) { const k = Object.keys(WD.findKeys((e.title || '') + ' ' + (e.ref || ''), state.ui.jiraPrefixes))[0]; out.push({ key: k || '', title: e.title, ref: e.ref, project: e.project }); }
  return out;
}
async function jiraId() {
  const r = IG.resolve(state, 'jira');
  if (r.id) return r.id;
  if (r.choose) { const name = await pickFrom('Какая Jira?', r.choose.map((x) => state.integrations[x].name)); return name ? IG.list(state, 'jira').find((x) => x.name === name).id : null; }
  return null;
}
async function jiraCall(id, req) {
  let r = await integrationRequest(id, req.method, req.path, { body: req.body });
  if (r.certProblem && (await trustCertificate(id))) r = await integrationRequest(id, req.method, req.path, { body: req.body });
  return r;
}
async function buildSummary(days) {
  const sessions = await readActivity(days[0]);
  const evidence = await pushEvidence(days);
  const sum = WD.summarize(sessions, days, { evidence, gapMin: state.ui.worklogGap || 15, leadMin: state.ui.worklogLead === undefined ? 3 : state.ui.worklogLead });
  const jid = IG.resolve(state, 'jira').id; const summaries = {};
  if (jid) for (const k of Object.keys(sum.tasks)) {
    const r = await jiraCall(jid, WD.jira.issue(k));
    if (r.ok) summaries[k] = (r.json && r.json.fields && r.json.fields.summary) || '';
    else if (r.status === 404) { sum.none.minutes += sum.tasks[k].minutes; sum.none.notes.push(...sum.tasks[k].notes, k + '?'); delete sum.tasks[k]; }
  }
  // commits without a key: remembered as notes on the unsorted row
  for (const e of evidence) if (!e.key && e.title) sum.none.notes.push('коммит: ' + e.title);
  return { sum, summaries, sessions: sessions.length, sessionData: sessions, evidence: evidence.length, jira: !!jid };
}
async function worklogDialog(startDay) {
  return modal((box, close) => {
    let day = startDay || WD.localDay(Date.now()), mode = 'day';
    state.ui.worklogDrafts = state.ui.worklogDrafts || {}; state.ui.worklogJournal = state.ui.worklogJournal || [];
    const btn = (t, f, cls) => { const b = el('button', 'btn' + (cls ? ' ' + cls : ''), t); b.onclick = f; return b; };
    const draw = async (recalc) => {
      box.textContent = '';
      box.appendChild(el('div', '', 'Сводка времени')).style.fontWeight = '600';
      const top = el('div'); top.style.cssText = 'display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:8px 0';
      const di = el('input'); di.type = 'date'; di.value = day; di.onchange = () => { day = di.value || day; draw(); };
      top.append(btn('◂', () => { day = addDays(day, mode === 'day' ? -1 : -7); draw(); }), di, btn('▸', () => { day = addDays(day, mode === 'day' ? 1 : 7); draw(); }), btn('Сегодня', () => { day = WD.localDay(Date.now()); draw(); }),
        btn('День', () => { mode = 'day'; draw(); }, mode === 'day' ? 'on' : ''), btn('Неделя', () => { mode = 'week'; draw(); }, mode === 'week' ? 'on' : ''));
      const sp = el('span'); sp.style.flex = '1'; top.append(sp, btn('Журнал публикаций', journalDialog), btn('Динамика бэклога…', backlogDialog), btn('Закрыть', () => close()));
      box.appendChild(top);
      const info = el('div', 'tag', 'Считаю…'); info.style.margin = '4px 0'; box.appendChild(info);
      const days = mode === 'day' ? [day] : weekDays(day); const dkey = mode + ':' + days[0];
      const res = await buildSummary(days);
      info.textContent = 'Сессий Claude: ' + res.sessions + ' · событий GitLab: ' + res.evidence + (res.jira ? '' : ' · Jira не подключена: ключи не проверены') + '. Время: активность в консоли (паузы больше 15 минут не считаются, +3 минуты на каждое начало работы), распределено по задачам по ключам в сообщениях и названии ветки.';
      info.style.lineHeight = '1.5';
      if (mode === 'week') return drawWeek(days, res);
      // A draft is recomputed until the user edits it (new sessions and commits appear); after an edit it is kept as the user left it.
      let draft = state.ui.worklogDrafts[dkey];
      if (Array.isArray(draft)) draft = state.ui.worklogDrafts[dkey] = { rows: draft, edited: draft.length > 0 };
      if (!draft || !draft.edited || recalc) { draft = state.ui.worklogDrafts[dkey] = { rows: WD.draftRows(res.sum, state.ui.worklogStep || 15, res.summaries), edited: false }; save(); }
      const rows = draft.rows; const edit = () => { draft.edited = true; save(); };
      const table = el('div'); table.style.cssText = 'display:flex;flex-direction:column;gap:4px;max-height:48vh;overflow:auto';
      const total = el('div', 'name'); const refresh = () => { total.textContent = 'Итого: ' + WD.fmtMin(rows.reduce((a, r) => a + (+r.minutes || 0), 0)) + (rows.some((r) => !r.key) ? ' · строки без задачи нельзя опубликовать, укажите ключ' : ''); };
      for (const r of rows) {
        const row = el('div', 'row'); row.style.gap = '6px';
        const key = el('input'); key.value = r.key; key.placeholder = 'SCUNI-123'; key.style.width = '110px'; key.disabled = !!r.pub; key.onchange = () => { r.key = key.value.trim().toUpperCase(); edit(); refresh(); };
        const m = el('input'); m.type = 'number'; m.step = String(state.ui.worklogStep || 15); m.min = '0'; m.value = r.minutes; m.style.width = '80px'; m.disabled = !!r.pub; m.onchange = () => { r.minutes = Math.max(0, +m.value || 0); edit(); refresh(); };
        const ds = el('input'); ds.value = r.desc || ''; ds.placeholder = 'что сделано'; ds.style.cssText = 'flex:1;min-width:200px'; ds.disabled = !!r.pub; ds.onchange = () => { r.desc = ds.value; edit(); };
        const sm = el('span', 'n', r.summary || ''); sm.style.cssText = 'max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap'; sm.title = r.summary || '';
        row.append(key, m, el('span', 'tag', 'мин'), ds, sm);
        if (r.pub) row.appendChild(el('span', 'tag', 'опубликовано'));
        else row.appendChild(btn('✕', () => { rows.splice(rows.indexOf(r), 1); edit(); draw(); }));
        table.appendChild(row);
      }
      box.append(table, total); refresh();
      const act = el('div'); act.style.cssText = 'display:flex;gap:6px;margin-top:10px;flex-wrap:wrap';
      act.append(btn('+ строка', () => { rows.push({ key: '', minutes: 15, desc: '' }); edit(); draw(); }), btn('Пересчитать (сбросит правки)', () => draw(true)),
        btn('Копировать отчёт', async () => { const t = reportText(day, rows); try { await navigator.clipboard.writeText(t); note('Отчёт скопирован.'); } catch (e) { note('Не удалось скопировать.'); } }),
        btn('Опубликовать в Jira…', () => publish(day, rows, () => { edit(); draw(); }), 'primary'));
      box.appendChild(act);
    };
    const reportText = (d, rows) => '| Задача | Время | Что сделано |\n|---|---|---|\n' + rows.filter((r) => +r.minutes).map((r) => '| ' + (r.key || 'без задачи') + (r.summary ? ' ' + r.summary : '') + ' | ' + WD.fmtMin(r.minutes) + ' | ' + (r.desc || '') + ' |').join('\n') + '\n\nИтого: ' + WD.fmtMin(rows.reduce((x, r) => x + (+r.minutes || 0), 0)) + ' (' + d + ')';
    async function drawWeek(days, res) {
      const per = {}; // key -> day -> minutes
      for (const d of days) {
        const s = WD.summarize(res.sessionData, [d], { evidence: [], gapMin: state.ui.worklogGap || 15, leadMin: state.ui.worklogLead === undefined ? 3 : state.ui.worklogLead });
        const rows = WD.draftRows(s, state.ui.worklogStep || 15, {});
        for (const r of rows) { (per[r.key] = per[r.key] || {})[d] = r.minutes; }
      }
      const t = el('div'); t.style.cssText = 'display:grid;grid-template-columns:150px repeat(7,60px) 70px;gap:4px;font-size:12px;align-items:center;max-height:50vh;overflow:auto';
      const cell = (txt, b) => { const c = el('div', b ? 'name' : '', txt); return c; };
      t.append(cell('Задача', 1), ...days.map((d) => cell(d.slice(5), 1)), cell('Итого', 1));
      const keys = Object.keys(per).sort((a, b) => (a === '') - (b === ''));
      let grand = 0;
      for (const k of keys) { const sum = Object.values(per[k]).reduce((x, y) => x + y, 0); grand += sum; t.append(cell(k || 'без задачи', 0), ...days.map((d) => cell(per[k][d] ? WD.fmtMin(per[k][d]) : '', 0)), cell(WD.fmtMin(sum), 1)); }
      box.appendChild(t);
      const tx = '| Задача | ' + days.map((d) => d.slice(5)).join(' | ') + ' | Итого |\n|---|' + days.map(() => '---').join('|') + '|---|\n' + keys.map((k) => '| ' + (k || 'без задачи') + ' | ' + days.map((d) => (per[k][d] ? WD.fmtMin(per[k][d]) : '')).join(' | ') + ' | ' + WD.fmtMin(Object.values(per[k]).reduce((x, y) => x + y, 0)) + ' |').join('\n') + '\n\nИтого за неделю: ' + WD.fmtMin(grand);
      const act = el('div'); act.style.cssText = 'display:flex;gap:6px;margin-top:10px'; act.append(btn('Копировать сводку за неделю', async () => { try { await navigator.clipboard.writeText(tx); note('Скопировано.'); } catch (e) { note('Не удалось скопировать.'); } }));
      box.appendChild(act); box.appendChild(el('div', 'tag', 'Публикация делается по дням: переключитесь на «День».')).style.marginTop = '6px';
    }
    async function publish(d, rows, redraw) {
      const todo = rows.filter((r) => +r.minutes > 0 && !r.pub);
      if (rows.some((r) => !r.key && +r.minutes > 0 && !r.pub)) return note('Есть строки без ключа задачи: укажите ключ или удалите строку.', 9000);
      if (!todo.length) return note('Нечего публиковать.');
      const jid = await jiraId(); if (!jid) return note('Подключите Jira: Меню → Интеграции.', 9000);
      const ok = await confirmBox('Записать ворклоги в ' + state.integrations[jid].name + '?', [...todo.map((r) => r.key + ' · ' + WD.fmtMin(r.minutes) + (r.desc ? ' · ' + r.desc : '')), 'Итого: ' + WD.fmtMin(todo.reduce((x, r) => x + +r.minutes, 0)) + ' за ' + d + '. Каждую запись можно откатить в «Журнале публикаций».'], 'Записать');
      if (!ok) return;
      let offset = 10 * 60; let done = 0;
      for (const r of rows.filter((x) => x.pub)) offset += +r.minutes;
      for (const r of todo) {
        const started = new Date(d + 'T00:00:00').getTime() + offset * 60000; offset += +r.minutes;
        const res = await jiraCall(jid, WD.jira.addWorklog(r.key, r.minutes, started, r.desc));
        if (res.ok && res.json && res.json.id) { r.pub = res.json.id; state.ui.worklogJournal.push({ day: d, key: r.key, id: res.json.id, minutes: +r.minutes, desc: r.desc || '', at: Date.now(), integration: jid }); done++; save(); journalLine('WORKLOG ' + r.key + ' ' + r.minutes + ' мин #' + res.json.id); }
        else { note('Не записано ' + r.key + ': ' + (res.status ? 'HTTP ' + res.status + ' ' : '') + (res.error || ''), 14000); break; }
      }
      if (done) note('Записано ворклогов: ' + done + '.', 9000);
      redraw();
    }
    const journalLine = (t) => { try { journal(t); } catch (e) { /* optional */ } };
    async function journalDialog() {
      return modal((b2, close2) => {
        const dr = () => {
          b2.textContent = ''; b2.appendChild(el('div', '', 'Журнал публикаций')).style.fontWeight = '600';
          const list = state.ui.worklogJournal.slice().reverse();
          if (!list.length) b2.appendChild(el('div', 'tag', 'Пока ничего не публиковалось.'));
          for (const w of list) {
            const r = el('div', 'row'); r.append(el('span', 'name', w.key), el('span', 'tag', w.day), el('span', 'tag', WD.fmtMin(w.minutes)), el('span', 'n', w.desc || ''));
            const u = btn('Откатить', async () => {
              if (!(await confirmBox('Удалить ворклог в Jira?', [w.key + ' · ' + WD.fmtMin(w.minutes) + ' · ' + w.day], 'Удалить'))) return;
              const res = await jiraCall(w.integration, WD.jira.deleteWorklog(w.key, w.id));
              if (res.ok || res.status === 404) { state.ui.worklogJournal = state.ui.worklogJournal.filter((x) => x !== w); for (const dr0 of Object.values(state.ui.worklogDrafts)) for (const row of (dr0.rows || dr0)) if (String(row.pub) === String(w.id)) delete row.pub; save(); dr(); } else note('Не откатилось: ' + (res.error || res.status), 12000);
            }); r.appendChild(u); b2.appendChild(r);
          }
          b2.appendChild(btn('Закрыть', () => close2())).style.marginTop = '8px';
        }; dr();
      }, 760);
    }
    draw();
  }, 1000);
}
async function backlogDialog() {
  const jid = await jiraId(); if (!jid) return note('Подключите Jira: Меню → Интеграции.', 9000);
  const project = await dialog({ title: 'Динамика бэклога', text: 'Ключ проекта Jira (например SCUNI). За 6 месяцев: сколько задач создано и закрыто и сколько их остаётся открытыми на конец месяца.', value: state.ui.jiraProject || '', ok: 'Посчитать' });
  if (!project) return; state.ui.jiraProject = project.trim().toUpperCase(); save();
  const months = []; const now = new Date(); for (let i = 5; i >= 0; i--) { const d = new Date(now.getFullYear(), now.getMonth() - i, 1); const e = new Date(d.getFullYear(), d.getMonth() + 1, 1); months.push([WD.localDay(d.getTime()), WD.localDay(e.getTime())]); }
  return modal((box, close) => {
    box.appendChild(el('div', '', 'Динамика бэклога · ' + state.ui.jiraProject)).style.fontWeight = '600';
    const st = el('div', 'tag', 'Считаю…'); st.style.margin = '6px 0'; box.appendChild(st);
    const out = el('div'); box.appendChild(out);
    (async () => {
      const rows = [];
      for (const [from, to] of months) {
        const q = WD.backlogJql(state.ui.jiraProject, from, to); const got = {};
        for (const k of ['created', 'resolved', 'openAt']) { const r = await jiraCall(jid, WD.jira.count(q[k])); if (!r.ok) { st.textContent = 'Не удалось: ' + (r.status ? 'HTTP ' + r.status + ' ' : '') + (r.error || ''); return; } got[k] = (r.json && r.json.total) || 0; }
        rows.push({ month: from.slice(0, 7), ...got });
      }
      st.textContent = 'Создано и закрыто задач по месяцам, открытых на конец месяца. Если «создано» стабильно выше «закрыто», очередь растёт.';
      const max = Math.max(1, ...rows.map((r) => Math.max(r.created, r.resolved)));
      for (const r of rows) {
        const row = el('div', 'row'); const bar = (v, color) => { const t = el('span'); t.style.cssText = 'display:inline-block;height:8px;border-radius:4px;background:' + color + ';width:' + Math.round(160 * v / max) + 'px;margin-right:6px'; return t; };
        const mid = el('span'); mid.append(bar(r.created, '#ffd166'), el('span', 'n', 'создано ' + r.created)); const mid2 = el('span'); mid2.append(bar(r.resolved, '#3ecfb0'), el('span', 'n', 'закрыто ' + r.resolved));
        mid.style.cssText = mid2.style.cssText = 'flex:1'; row.append(el('span', 'name', r.month), mid, mid2, el('span', 'tag', 'открыто ' + r.openAt)); out.appendChild(row);
      }
      const tx = 'Месяц | создано | закрыто | открыто на конец\n' + rows.map((r) => [r.month, r.created, r.resolved, r.openAt].join(' | ')).join('\n');
      const c = el('button', 'btn', 'Копировать таблицу'); c.style.marginTop = '8px'; c.onclick = async () => { try { await navigator.clipboard.writeText(tx); note('Скопировано.'); } catch (e) { note('Не удалось.'); } }; out.appendChild(c);
    })();
    const cl = el('button', 'btn', 'Закрыть'); cl.style.cssText = 'margin:8px 0 0 8px'; cl.onclick = () => close(); box.appendChild(cl);
  }, 860);
}

async function localModelsDialog() {
  return modal((box, close) => {
    const draw = async () => {
      box.textContent = '';
      box.appendChild(el('div', '', 'Локальные модели (Ollama)')).style.fontWeight = '600';
      const st = el('div'); st.style.cssText = 'font-size:12px;color:var(--muted);line-height:1.5'; st.textContent = 'Проверяю Ollama и видеокарту…'; box.appendChild(st);
      const [models, gpus] = await Promise.all([ollamaTags(), gpuInfo()]);
      st.textContent = (models ? 'Ollama отвечает: моделей ' + models.length : 'Ollama не отвечает на ' + lcfg().baseUrl + '. Установите (ollama.com) и запустите.') + ' · ' + (gpus.length ? gpus.map((g) => g.name + ': свободно ' + g.freeMB + ' из ' + g.totalMB + ' МБ').join('; ') : 'NVIDIA GPU не найден');
      if (models) for (const m of models) {
        const v = LM.gpuVerdict(m, gpus);
        const r = el('div', 'row host'); r.append(el('span', 'name', m.name), el('span', 'tag', m.gb + ' ГБ' + (m.params ? ' · ' + m.params : '')), el('span', 'tag', v.fits ? 'GPU ✓' : v.mode === 'cpu' && !gpus.length ? 'CPU' : 'GPU занята'));
        r.title = v.text;
        const pv = el('button', 'btn', 'Как провайдер'); pv.onclick = async () => {
          if (!(await confirmBox('Добавить «Ollama · ' + m.name + '» как провайдер?', ['Адрес: ' + lcfg().baseUrl + ' (Anthropic-совместимый API Ollama)', 'Токен-заглушка «ollama» сохранится зашифрованно. Нужна версия Ollama с поддержкой Anthropic API.'], 'Добавить'))) return;
          const p = PV.normalize({ ...LM.providerFromOllama(m.name, lcfg().baseUrl) }); let id = p.id, n = 1; while (providers()[id]) id = p.id + '-' + (++n); p.id = id;
          await saveToken(id, 'ollama'); providers()[id] = p; save(); note('Провайдер добавлен. Проверить: окно «Провайдеры».');
        };
        r.appendChild(pv); box.appendChild(r);
      }
      const c = lcfg();
      const g = el('div'); g.style.cssText = 'display:grid;grid-template-columns:1fr 1fr 110px;gap:8px';
      const opts = (sel, cur) => { sel.appendChild(el('option', '', '— не выбрана —')).value = ''; for (const m of models || []) { const o = el('option', '', m.name); o.value = m.name; sel.appendChild(o); } sel.value = cur || ''; };
      const lg = labeled(g, 'Лёгкая модель (резюме, классификация)', el('select')); opts(lg, c.light);
      const hv = labeled(g, 'Тяжёлая модель', el('select')); opts(hv, c.heavy);
      const mf = labeled(g, 'Мин. свободно VRAM, МБ', el('input')); mf.value = c.minFreeMB;
      box.appendChild(el('div', '', 'Маршрутизация для Claude: инструмент local_llm берёт лёгкую или тяжёлую модель; тяжёлые задачи отклоняются, если свободно меньше указанного (например, идёт игра).')).style.cssText = 'font-size:12px;color:var(--muted)';
      box.appendChild(g);
      const row = el('div'); row.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;margin-top:4px';
      const auto = el('button', 'btn', 'Подобрать по свободной VRAM'); auto.onclick = () => { if (!models) return; lg.value = LM.pickModel(models, gpus, 'light') || ''; hv.value = LM.pickModel(models, gpus, 'heavy') || ''; };
      const sv = el('button', 'btn primary', 'Сохранить маршрутизацию'); sv.onclick = async () => { c.light = lg.value; c.heavy = hv.value; c.minFreeMB = +mf.value || 0; save(); await writeLocalConfig(); note('Сохранено.'); };
      const mc = el('button', 'btn', 'Подключить к Claude (MCP)'); mc.onclick = installLocalMcp;
      const pull = el('button', 'btn', 'Скачать модель…'); pull.onclick = async () => { const nm = await dialog({ title: 'Скачать модель', text: 'Название из ollama.com/library, например qwen3:8b. Команда запустится во вкладке терминала.', value: '', ok: 'Скачать' }); if (nm && /^[\w.:\/-]+$/.test(nm.trim())) { close(); addTab('ollama pull', 'shell', shellCandidates(), undefined, () => 'ollama pull ' + nm.trim()); } else if (nm) note('Недопустимое имя модели.'); };
      const rf = el('button', 'btn', 'Обновить'); rf.onclick = draw;
      const x = el('button', 'btn', 'Закрыть'); x.onclick = () => close();
      row.append(auto, sv, mc, pull, rf, x); box.appendChild(row);
    };
    draw();
  }, 720);
}

/* ---------- settings, first-run wizard, update check ---------- */
const cfg = () => (state.ui.settings = state.ui.settings || { updateCheck: true });
async function checkUpdates(manual) {
  let rel = null, err = '';
  try { const r = await fetch(UPD.releaseUrl(), { headers: { Accept: 'application/vnd.github+json' } }); if (r.status === 404) rel = null; else if (r.ok) rel = await r.json(); else err = 'HTTP ' + r.status; }
  catch (e) {
    const r = await runCmd('curl', ['-sS', '-m', '15', '-H', 'Accept: application/vnd.github+json', UPD.releaseUrl()]);
    const j = tryJson(r.out); if (j && j.tag_name) rel = j; else if (!j) err = firstLine(r.err) || 'нет связи с GitHub';
  }
  state.ui.lastUpdateCheck = Date.now(); save();
  if (err) { if (manual) note('Проверка обновлений не удалась: ' + err); return { state: 'error', text: err }; }
  const res = UPD.evaluate(APP_VERSION, rel);
  state.ui.updateInfo = res.state === 'newer' ? res : null; save();
  if (manual || res.state === 'newer') note(res.text + (res.url ? ' ' + res.url : ''), 15000);
  return res;
}
async function toolChecks() {
  const out = [];
  for (const [name, cmd, args, why] of [['claude', providerCmd('claude'), ['--version'], 'без него нет вкладок claude'], ['git', 'git', ['--version'], 'клонирование проектов'], ['code', 'code', ['--version'], 'VS Code: открытие проектов и хостов'], ['ssh', 'ssh', ['-V'], 'подключения к хостам'], ['ansible-inventory', 'ansible-inventory', ['--version'], 'иначе inventory читается встроенным разбором'], ...(isWin ? [['wsl', 'wsl', ['--status'], 'запасной путь для ansible']] : [])]) {
    const r = name === 'claude' ? await claudeRun(args, 15000) : name === 'code' ? await codeRun(args, 15000) : await runCmd(cmd, args); const text = (r.out + ' ' + r.err).trim();
    out.push({ name, why, ok: !!text && !/not recognized|не является|ENOENT|not found|не найден|cannot find/i.test(text), text: firstLine(text) });
  }
  return out;
}
function toggleRow(box, label, hint, get, set) {
  const r = el('label'); r.style.cssText = 'display:flex;gap:10px;align-items:flex-start;cursor:pointer';
  const c = el('input'); c.type = 'checkbox'; c.checked = !!get(); c.onchange = () => { set(c.checked); save(); };
  const t = el('div'); t.appendChild(el('div', '', label)); if (hint) t.appendChild(el('div', '', hint)).style.cssText = 'font-size:12px;color:var(--muted)';
  r.append(c, t); box.appendChild(r);
}
// Settings window: sections on the left, the chosen section on the right. Old dialogs (providers, manager, …) are embedded as they are.
async function settingsDialog(startSection) {
  const SECTIONS = [
    ['Общие', [['general', 'Общие и обновления'], ['perms', 'Разрешения приложения'], ['components', 'Компоненты'], ['about', 'О приложении']]],
    ['Claude', [['providers', 'Провайдеры'], ['manager', 'Менеджер Claude'], ['local', 'Локальные модели'], ['grants', 'Доступ Claude к хостам']]],
    ['Хосты', [['hosts', 'Импорт и ssh-конфиг'], ['vscode', 'VS Code']]],
    ['Интеграции', [['int', 'Подключения'], ['worklog', 'Сводка времени']]],
  ];
  const flat = SECTIONS.flatMap(([, l]) => l);
  return new Promise((resolve) => {
    const wrap = el('div'); wrap.style.cssText = 'position:fixed;inset:0;background:rgba(5,6,8,.62);display:flex;justify-content:center;align-items:flex-start;padding-top:40px;z-index:' + (++zTop) + '';
    const win = el('div'); win.style.cssText = 'width:1020px;max-width:96%;height:min(660px,88vh);display:flex;background:#161a21;border:1px solid #2f3645;border-radius:12px;overflow:hidden';
    const nav = el('div'); nav.style.cssText = 'width:210px;flex:none;border-right:1px solid #2a3140;padding:12px 8px;overflow:auto;display:flex;flex-direction:column;gap:2px;background:#12161c';
    const pane = el('div'); pane.style.cssText = 'flex:1;min-width:0;padding:18px 20px;overflow:auto;display:flex;flex-direction:column;gap:10px';
    const closeAll = () => { wrap.remove(); resolve(); };
    wrap.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeAll(); });
    wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) closeAll(); });
    let cur = flat.some(([k]) => k === startSection) ? startSection : (state.ui.settingsSection && flat.some(([k]) => k === state.ui.settingsSection) ? state.ui.settingsSection : 'general');
    const items = {};
    const head = (t, sub) => { pane.appendChild(el('div', '', t)).style.cssText = 'font-size:16px;font-weight:600'; if (sub) { const s = el('div', '', sub); s.style.cssText = 'font-size:12.5px;color:var(--muted);line-height:1.5;margin-bottom:6px'; pane.appendChild(s); } };
    const btnRow = (list) => { const r = el('div'); r.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap'; for (const [t, f, cls] of list) { const b = el('button', 'btn' + (cls ? ' ' + cls : ''), t); b.onclick = f; r.appendChild(b); } pane.appendChild(r); return r; };
    const action = (title, hint, label, f) => { const r = el('div'); r.style.cssText = 'display:flex;gap:12px;align-items:center;padding:10px 0;border-bottom:1px solid #232a36'; const t = el('div'); t.style.flex = '1'; t.appendChild(el('div', '', title)); const hh = el('div', '', hint); hh.style.cssText = 'font-size:12px;color:var(--muted);line-height:1.4'; t.appendChild(hh); const b = el('button', 'btn', label); b.onclick = f; r.append(t, b); pane.appendChild(r); };
    const embedded = (fn) => { pane.__reopen = () => show(cur); embed(pane, fn); };
    function show(key) {
      cur = key; state.ui.settingsSection = key; for (const [k, b] of Object.entries(items)) { const on = k === key; b.style.background = on ? '#202733' : 'transparent'; b.style.color = on ? '#e6edf3' : '#aab4c0'; b.style.borderColor = on ? '#2f3645' : 'transparent'; }
      pane.textContent = ''; pane.__reopen = null;
      if (key === 'general') {
        head('Общие и обновления');
        toggleRow(pane, 'Проверять обновления раз в сутки', 'Запрос к GitHub (releases/latest). Ничего не отправляется, кроме самого запроса.', () => cfg().updateCheck, (v) => { cfg().updateCheck = v; });
        const um = el('div'); um.style.cssText = 'font-size:12px;color:var(--muted);min-height:16px'; um.textContent = state.ui.updateInfo ? state.ui.updateInfo.text + ' ' + state.ui.updateInfo.url : (state.ui.lastUpdateCheck ? 'Последняя проверка: ' + new Date(state.ui.lastUpdateCheck).toLocaleString() : 'Обновления ещё не проверялись.'); pane.appendChild(um);
        btnRow([['Проверить обновления', async () => { um.textContent = 'Проверяю…'; const r = await checkUpdates(true); um.textContent = r.text + (r.url ? ' ' + r.url : ''); }]]);
        action('Мастер первого запуска', 'Проверка окружения и первые шаги: импорт хостов, провайдеры, доступ Claude.', 'Открыть', async () => { closeAll(); await wizard(); });
      } else if (key === 'perms') {
        head('Разрешения приложения', 'Что приложению разрешено на этом компьютере.');
        const pm = el('div'); pm.style.cssText = 'font-size:12px;color:var(--muted)'; pm.textContent = 'Проверяю…'; pane.appendChild(pm);
        permCall('state', [], ['full-access']).then((t) => {
          const names = { 'full-access': 'Полный доступ (терминалы, файлы)', notifications: 'Уведомления', shortcuts: 'Глобальные сочетания', overlay: 'Окно поверх остальных', 'menu-bar': 'Значок в панели меню' };
          let obj = null; try { obj = JSON.parse(String(t).replace(/^[^{]*/, '')).permissions; } catch (e) { /* plain text */ }
          pm.textContent = ''; pm.style.cssText = 'display:flex;flex-direction:column;gap:8px';
          if (!obj) { pm.textContent = t; return; }
          for (const [k, v] of Object.entries(obj)) { const ok = /grant|true/i.test(String(v)); const unavailable = /unavailable/i.test(String(v)); const r = el('div'); r.style.cssText = 'display:flex;align-items:center;gap:10px;font-size:13px;color:#e6edf3'; r.append(el('span', 'tag' + (ok || unavailable ? '' : ' prod'), ok ? 'выдано' : unavailable ? 'недоступно' : 'нет'), el('span', '', names[k] || k)); pm.appendChild(r); }
          if (obj['full-access'] !== undefined && !/grant|true/i.test(String(obj['full-access']))) pm.appendChild(el('div', '', 'Без «Полного доступа» терминалы и файлы недоступны: нажмите «Запросить / управлять».'));
        });
        btnRow([['Запросить / управлять', () => embedded(() => permissionsPanel(false))]]);
      } else if (key === 'components') {
        head('Компоненты', 'Программы, которыми пользуется приложение. Версии не зафиксированы: если чего-то не хватает или версия слишком старая, приложение предложит установку и покажет точную команду. Выполняется только после вашего подтверждения.');
        const list = el('div'); list.style.cssText = 'display:flex;flex-direction:column'; pane.appendChild(list);
        const draw = async () => {
          list.textContent = 'Проверяю…';
          const rows = await Promise.all(Object.keys(CMP.CATALOG).map(async (id) => [id, await checkComponent(id)]));
          list.textContent = '';
          for (const [id, st] of rows) {
            const c = CMP.CATALOG[id]; const r = el('div'); r.style.cssText = 'display:flex;gap:10px;align-items:center;padding:8px 0;border-bottom:1px solid #232a36';
            const t = el('div'); t.style.flex = '1'; t.appendChild(el('div', '', c.title)); const w = el('div', '', c.why); w.style.cssText = 'font-size:12px;color:var(--muted)'; t.appendChild(w);
            const tag = el('span', 'tag' + (st.state === 'ok' ? '' : ' prod'), st.state === 'ok' ? 'есть' + (st.version ? ' ' + st.version : '') : st.state === 'old' ? 'старая ' + st.version + ' (нужна ≥ ' + st.min + ')' : 'нет');
            r.append(t, tag);
            if (st.state !== 'ok') { const b = el('button', 'btn', 'Установить…'); b.onclick = async () => { if (await installComponent(id)) note('После установки нажмите «Проверить заново».', 9000); }; r.appendChild(b); }
            list.appendChild(r);
          }
        };
        btnRow([['Проверить заново', draw]]); draw();
      } else if (key === 'about') {
        head('О приложении', 'Ops Deck ' + APP_VERSION);
        const t = el('div'); t.style.cssText = 'font-size:13px;line-height:1.7;color:#cbd5df'; t.innerHTML = ''; t.textContent = 'Центр управления: терминалы и SSH, сессии Claude, брокер доступа, провайдеры, интеграции с Jira, GitLab и GitHub.'; pane.appendChild(t);
        const rp = el('div', 'mono', 'https://github.com/Torivald/ops-deck'); rp.style.cssText = 'font-size:12px;color:var(--muted)'; pane.appendChild(rp);
        btnRow([['Копировать адрес репозитория', async () => { if (await copyText('https://github.com/Torivald/ops-deck')) note('Скопировано.'); }]]);
      } else if (key === 'providers') embedded(providersDialog);
      else if (key === 'manager') embedded(() => claudeManager());
      else if (key === 'local') embedded(localModelsDialog);
      else if (key === 'grants') embedded(() => grantDialog(''));
      else if (key === 'int') embedded(integrationsDialog);
      else if (key === 'hosts') {
        head('Импорт и ssh-конфиг', 'Все источники хостов сливаются в один список: одинаковые адреса и имена объединяются, спорные пары идут в «Проверить совпадения». Ваши ~/.ssh/config, inventory и SecureCRT не меняются.');
        action('Из ~/.ssh/config', 'Хосты из вашего ssh-конфига и подключённых config.d.', 'Импорт', importSsh);
        action('Из ansible inventory', 'Папка inventories: группы, имена, адреса, переменные.', 'Выбрать папку', updateFromAnsible);
        action('Из SecureCRT', 'Сессии SecureCRT, сопоставление с хостами inventory.', 'Импорт', importSecureCrt);
        action('Из PuTTY (реестр Windows)', 'Не проверено на реальных данных.', 'Импорт', importPutty);
        action('Из MobaXterm', 'MobaXterm.ini. Не проверено на реальных данных.', 'Импорт', importMobaXterm);
        action('Проверить совпадения', 'Похожие хосты, которые не объединены автоматически.', 'Открыть', reviewDialog);
        action('SSH-правила', 'Маски, опции и knock для групп хостов.', 'Править', sshRules);
        action('Дополнить ssh-конфиг', 'Блоки и маски для хостов, которых нет в вашем конфиге.', 'Записать…', () => writeManagedConfig(Object.entries(state.hosts).map(([alias, h]) => ({ alias, hostName: h.hostName, user: h.user, port: h.port, proxyJump: h.proxyJump, keyFile: h.keyFile }))));
        toggleRow(pane, 'Вести журнал SSH-сессий', 'Всё, что показал терминал, пишется в ~/.ops-deck/logs/хост-дата.log (только на этом компьютере, без цветов). Строки, похожие на пароли и токены, скрываются (это фильтр, а не гарантия).', () => cfg().sessionLog, (v) => { cfg().sessionLog = v; });
        toggleRow(pane, 'Скрывать пароли и токены в журнале', 'Рекомендуется держать включённым.', () => cfg().logMask !== false, (v) => { cfg().logMask = v; });
        { const r = el('label'); r.style.cssText = 'display:flex;flex-direction:column;gap:4px;max-width:320px'; r.appendChild(el('span', '', 'Хранить журналы, дней (0 — не удалять)')); const i = el('input'); i.type = 'number'; i.min = 0; i.max = 3650; i.value = cfg().logDays === undefined ? 30 : cfg().logDays; i.onchange = () => { cfg().logDays = Math.max(0, Math.min(3650, +i.value || 0)); save(); pruneLogs(); }; r.appendChild(i); pane.appendChild(r); }
        action('Сбросить', 'Убрать из Ops Deck хосты, файл ssh-конфига приложения и при желании пароли.', 'Сбросить…', resetDialog);
      } else if (key === 'vscode') {
        head('VS Code', 'Открытие папок, сессий и хостов (Remote-SSH) в установленном VS Code.');
        action('Подготовить VS Code', 'Установит расширения Remote-SSH и Claude Code, только после подтверждения.', 'Подготовить…', prepareVSCode);
      } else if (key === 'worklog') {
        head('Сводка времени', 'Как считается время для сводки и ворклогов Jira. Время оценочное: оно показывает работу в консоли Claude.');
        const num = (label, hint, get, set, min, max) => { const r = el('label'); r.style.cssText = 'display:flex;flex-direction:column;gap:4px;max-width:320px'; r.appendChild(el('span', '', label)); const i = el('input'); i.type = 'number'; i.min = min; i.max = max; i.value = get(); i.onchange = () => { set(Math.min(max, Math.max(min, +i.value || min))); save(); }; r.appendChild(i); const hh = el('span', '', hint); hh.style.cssText = 'font-size:11.5px;color:var(--muted)'; r.appendChild(hh); pane.appendChild(r); };
        num('Пауза, которая считается перерывом (минуты)', 'Промежуток между сообщениями длиннее этого в работу не засчитывается.', () => state.ui.worklogGap || 15, (v) => { state.ui.worklogGap = v; }, 1, 120);
        num('Добавка на начало работы (минуты)', 'Время на обдумывание перед первым сообщением каждого отрезка работы.', () => (state.ui.worklogLead === undefined ? 3 : state.ui.worklogLead), (v) => { state.ui.worklogLead = v; }, 0, 30);
        num('Шаг округления (минуты)', 'Время в таблице округляется до шага с сохранением итога.', () => state.ui.worklogStep || 15, (v) => { state.ui.worklogStep = v; }, 1, 60);
        const r = el('label'); r.style.cssText = 'display:flex;flex-direction:column;gap:4px;max-width:420px'; r.appendChild(el('span', '', 'Ключи проектов Jira')); const i = el('input'); i.placeholder = 'SCUNI, SC'; i.value = (state.ui.jiraPrefixes || []).join(', '); i.onchange = () => { state.ui.jiraPrefixes = i.value.split(/[\s,;]+/).map((x) => x.trim().toUpperCase()).filter(Boolean); save(); }; r.appendChild(i); const hh = el('span', '', 'Через запятую. Если задано, ключами считаются только задачи этих проектов (отсекает UTF-8, CVE-… и подобное). Пусто — любые.'); hh.style.cssText = 'font-size:11.5px;color:var(--muted)'; r.appendChild(hh); pane.appendChild(r);
        btnRow([['Открыть сводку времени', () => worklogDialog()]]);
      }
    }
    for (const [group, list] of SECTIONS) {
      const g = el('div', '', group); g.style.cssText = 'font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);padding:10px 10px 4px'; nav.appendChild(g);
      for (const [k, t] of list) { const b = el('button', '', t); b.style.cssText = 'text-align:left;background:transparent;border:1px solid transparent;border-radius:7px;padding:7px 10px;font:inherit;font-size:13px;cursor:pointer;color:#aab4c0'; b.onclick = () => show(k); items[k] = b; nav.appendChild(b); }
    }
    const x = el('button', 'btn', 'Закрыть'); x.style.cssText = 'margin-top:auto;align-self:stretch'; x.onclick = closeAll; nav.appendChild(x);
    win.append(nav, pane); wrap.appendChild(win); document.body.appendChild(wrap);
    show(cur);
  });
}
async function wizard() {
  return modal((box, close) => {
    box.appendChild(el('div', '', 'Добро пожаловать в Ops Deck')).style.cssText = 'font-weight:600;font-size:15px';
    box.appendChild(el('div', '', 'Короткая проверка окружения и первые шаги. Всё необязательно: к мастеру можно вернуться из «Настройки».')).style.cssText = 'color:var(--muted);line-height:1.5;font-size:12px';
    const tools = el('div'); tools.textContent = 'Проверяю установленные программы…'; tools.style.cssText = 'font-size:13px;line-height:1.7'; box.appendChild(tools);
    toolChecks().then((list) => { tools.textContent = ''; for (const t of list) { const d = el('div', '', (t.ok ? '✓ ' : '✗ ') + t.name + ' — ' + (t.ok ? t.text.slice(0, 50) : t.why)); d.style.color = t.ok ? '#4cc9b0' : 'var(--muted)'; tools.appendChild(d); } });
    box.appendChild(el('div', '', 'Первые шаги')).style.cssText = 'font-weight:600;margin-top:4px';
    const steps = el('div'); steps.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap';
    const mk = (l, f) => { const b = el('button', 'btn', l); b.onclick = f; steps.appendChild(b); };
    mk('Импорт хостов из ~/.ssh/config', () => aside(box, importSsh));
    mk('Папка с ansible inventory', () => aside(box, updateFromAnsible));
    mk('Импорт SecureCRT', () => aside(box, importSecureCrt));
    mk('Провайдеры', () => aside(box, providersDialog));
    mk('Доступ Claude к хостам', () => aside(box, () => grantDialog('')));
    mk('Менеджер Claude', () => aside(box, () => claudeManager()));
    mk('Локальные модели', () => aside(box, localModelsDialog));
    mk('Подготовить VS Code', () => aside(box, prepareVSCode));
    box.appendChild(steps);
    toggleRow(box, 'Проверять обновления раз в сутки', 'Только запрос к GitHub.', () => cfg().updateCheck, (v) => { cfg().updateCheck = v; });
    state.ui.wizardDone = true; save();
    const done = el('button', 'btn primary', 'Готово'); done.style.alignSelf = 'flex-end';
    done.onclick = () => close();
    box.appendChild(done);
  }, 600);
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
  const wrap = el('div'); wrap.style.cssText = 'position:fixed;inset:0;background:rgba(5,6,8,.7);display:flex;justify-content:center;padding-top:60px;z-index:' + (++zTop) + '';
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
  await load(); pruneLogs(); restoreSnippets().then(loadSources).catch(() => {});
  await detectNauclaude(); providers();
  await seedProjects();
  render(); renderTabs();
  if (!state.ui.wizardDone) setTimeout(wizard, 400);
  else if (cfg().updateCheck && UPD.shouldCheck(state.ui.lastUpdateCheck, Date.now())) setTimeout(() => checkUpdates(false), 3000);
  $('q').oninput = (e) => { filter.q = e.target.value; render(); };
  if (state.ui.brokerOn) { publishGrants(); setInterval(pollBroker, 800); }
  window.addEventListener('ops-broker-on', () => setInterval(pollBroker, 800), { once: true });
  $('b-claude').onclick = () => openClaude('claude');
  $('b-claude-more').onclick = claudeMoreMenu;
  $('b-hostmenu').onclick = () => desktop.Menu.popup([
    { label: 'Новая папка', click: () => newFolder(null) },
    { label: 'Импорт из ~/.ssh/config', click: importSsh },
    { label: 'Обновить из ansible inventory…', click: updateFromAnsible },
    { label: 'Импорт SecureCRT…', click: importSecureCrt },
    { label: 'Импорт PuTTY (реестр)…', click: importPutty },
    { label: 'Импорт MobaXterm…', click: importMobaXterm },
    { label: 'Проверить совпадения…', click: reviewDialog },
    { label: 'Дополнить ssh-конфиг (маски и блоки для хостов вне вашего конфига)…', click: () => writeManagedConfig(Object.entries(state.hosts).map(([alias, h]) => ({ alias, hostName: h.hostName, user: h.user, port: h.port, proxyJump: h.proxyJump, keyFile: h.keyFile }))) },
    { type: 'separator' },
    { label: 'Сбросить…', click: resetDialog },
    { label: 'Удалить хосты…', click: () => deleteHostsDialog('') },
    { label: 'SSH-правила (knock, маски, конфиг)…', click: sshRules },
    { label: 'Доступ Claude к хостам…', click: () => grantDialog('') },
  ]).catch(() => {});
  $('b-claude-menu').onclick = () => desktop.Menu.popup([
    { label: 'Провайдеры…', click: providersDialog },
    { label: 'Менеджер Claude (MCP, skills, плагины, CLAUDE.md)…', click: () => claudeManager() },
    { label: 'Локальные модели (Ollama)…', click: localModelsDialog },
    { label: 'Доступ Claude к хостам…', click: () => grantDialog('') },
    { type: 'separator' },
    { label: 'Очередь передачи…', click: handoffQueueDialog },
    { label: 'Расход токенов…', click: usageDialog },
  ]).catch(() => {});
  $('b-cmd-menu').onclick = () => desktop.Menu.popup([
    ...allSnippets().filter((s) => SN.appliesTo(s, activeHostInfo())).slice(0, 25).flatMap((s) => [{ label: (s.folder ? s.folder + ' / ' : '') + s.name + '  — вставить', click: () => useSnippet(s, 'paste') }, { label: (s.folder ? s.folder + ' / ' : '') + s.name + '  — выполнить ▶', click: () => useSnippet(s, 'run') }]),
    ...(allSnippets().length ? [{ type: 'separator' }] : []),
    { label: 'Отправить во все SSH-вкладки…', click: () => broadcastDialog() },
    { label: 'SSH-туннель (проброс порта)…', click: tunnelDialog },
    { label: 'Копировать файлы на хост / с хоста (scp, rsync)…', click: copyFileDialog },
    { label: 'Сохранённые команды…', click: snippetsDialog },
    { type: 'separator' },
    { label: 'Docker: контейнеры, логи, нагрузка…', click: () => dockerDialog() },
    { label: 'Ansible: плейбуки, check, запуск…', click: () => ansibleDialog() },
  ]).catch(() => {});
  $('b-int-menu').onclick = () => desktop.Menu.popup([
    { label: 'Подключения (Jira, GitLab, GitHub)…', click: integrationsDialog },
    { type: 'separator' },
    { label: 'GitLab: пайплайны, файлы, раннеры…', click: () => gitlabDialog() },
    { label: 'Сводка времени и ворклоги Jira…', click: () => worklogDialog() },
    { label: 'Динамика бэклога Jira…', click: backlogDialog },
  ]).catch(() => {});
  $('b-settings').onclick = () => settingsDialog();
  $('b-shell').onclick = openShell;
  $('b-k').onclick = openPalette;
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

// debug/screenshot hook for the desktop shell
window.__ops = { handleDockerRequest, handleAnsibleRequest, dockerDialog, ansibleDialog, ansibleAddRepo: (n, p) => { acfg().repos.push({ name: n, path: p }); }, testSource: async (p) => { sources().push({ name: 'тест', path: p }); await loadSources(); }, sourcesDialog, openWebTab, setSnippets: (l) => { state.snippets = l; }, fillSnippet, editSnippet, snippetsDialog, broadcastDialog, settingsDialog, handoffQueueDialog, worklogDialog, backlogDialog, gitlabDialog, integrationsDialog, usageDialog, resetDialog, reviewDialog, deleteHostsDialog, settingsDialog, wizard, providersDialog, claudeManager };
