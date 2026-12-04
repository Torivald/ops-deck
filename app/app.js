'use strict';
const { sshconfig: SSH, tree: T } = window.OpsCore;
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
let noteTimer = null;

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

/* ---------- terminals ---------- */
function addTab(title, kind, file, args, cwd) {
  const host = el('div', 'term'); $('terms').appendChild(host);
  const term = new Terminal({ fontFamily: "'JetBrains Mono', monospace", fontSize: 13, cursorBlink: true, scrollback: 5000, theme: { background: '#0b0d11', foreground: '#d3d8e2', cursor: '#4cc9b0' } });
  const fit = new FitAddon.FitAddon(); term.loadAddon(fit); term.open(host);
  const tab = { id: Math.random().toString(36).slice(2), title, kind, host, term, fit, pty: null, alive: true };
  tabs.push(tab); activate(tab);
  fit.fit();
  const p = desktop.pty.spawn(file, args, { cols: term.cols || 100, rows: term.rows || 30, cwd });
  tab.pty = p;
  p.onData((d) => term.write(d));
  p.onExit(() => { tab.alive = false; term.write('\r\n\x1b[90m[процесс завершён]\x1b[0m\r\n'); renderTabs(); });
  p.onError((e) => { term.write('\r\n\x1b[31m' + e.message + '\x1b[0m\r\n'); note('Не удалось запустить: ' + e.message); });
  term.onData((d) => { if (tab.alive) p.write(d).catch(() => {}); });
  term.onResize(({ cols, rows }) => { if (tab.alive) p.resize(cols, rows).catch(() => {}); });
  return tab;
}
function activate(tab) {
  activeTab = tab;
  for (const t of tabs) t.host.classList.toggle('on', t === tab);
  $('empty').style.display = 'none';
  renderTabs();
  setTimeout(() => { try { tab.fit.fit(); tab.term.focus(); } catch (e) { /* hidden */ } }, 30);
}
function closeTab(tab) {
  if (tab.alive && tab.pty) tab.pty.kill().catch(() => {});
  tab.term.dispose(); tab.host.remove();
  tabs.splice(tabs.indexOf(tab), 1);
  if (activeTab === tab) activeTab = tabs[tabs.length - 1] || null;
  if (activeTab) activate(activeTab); else { $('empty').style.display = 'flex'; renderTabs(); }
}
function renderTabs() {
  const bar = $('tabs'); bar.textContent = '';
  for (const t of tabs) {
    const b = el('button', 'tab' + (t === activeTab ? ' on' : ''));
    b.append(el('span', '', (t.alive ? '' : '○ ') + t.title));
    const x = el('button', 'x', '×'); x.setAttribute('aria-label', 'Закрыть вкладку'); x.onclick = (e) => { e.stopPropagation(); closeTab(t); };
    b.appendChild(x); b.onclick = () => activate(t); bar.appendChild(b);
  }
  $('st1').textContent = activeTab ? activeTab.title : 'Нет открытых вкладок';
}
function openSsh(alias) { addTab('ssh · ' + alias, 'ssh', 'ssh', [alias]); }
async function openClaude(command, label) {
  const cwd = await dialog({ title: label + ': папка проекта', text: 'Рабочая папка для claude. Пусто — домашняя.', value: state.ui.lastCwd || '', ok: 'Запустить' });
  if (cwd === null) return;
  state.ui.lastCwd = cwd; save();
  const dir = cwd.trim() || undefined;
  const name = (dir || '~').replace(/\\/g, '/').split('/').filter(Boolean).pop() || '~';
  if (isWin) addTab(label + ' · ' + name, 'claude', 'cmd.exe', ['/c', command], dir);
  else addTab(label + ' · ' + name, 'claude', command, [], dir);
}
function openShell() { addTab('терминал', 'shell'); }

/* ---------- palette ---------- */
let palItems = []; let palIdx = 0;
function openPalette() { $('modal').classList.add('on'); $('mi').value = ''; palette(); $('mi').focus(); }
function closePalette() { $('modal').classList.remove('on'); if (activeTab) activeTab.term.focus(); }
function palette() {
  const q = $('mi').value.trim().toLowerCase();
  const actions = [
    ['Действие', 'Новый claude', () => openClaude('claude', 'claude')],
    ['Действие', 'Новый nauclaude', () => openClaude('nauclaude', 'nauclaude')],
    ['Действие', 'Новый терминал', openShell],
    ['Действие', 'Новая папка', () => newFolder(null)],
    ['Действие', 'Импорт из ~/.ssh/config', importSsh],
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
  render(); renderTabs();
  $('q').oninput = (e) => { filter.q = e.target.value; render(); };
  $('b-new').onclick = () => newFolder(null);
  $('b-imp').onclick = importSsh;
  $('b-claude').onclick = () => openClaude('claude', 'claude');
  $('b-nau').onclick = () => openClaude('nauclaude', 'nauclaude');
  $('b-shell').onclick = openShell;
  $('b-k').onclick = openPalette;
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); }
    else if (e.key === '/' && !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName) && !document.activeElement?.classList.contains('xterm-helper-textarea')) { e.preventDefault(); $('q').focus(); }
  });
  new ResizeObserver(() => { if (activeTab) try { activeTab.fit.fit(); } catch (e) { /* hidden */ } }).observe($('terms'));
  if (!Object.keys(state.hosts).length) note('Начните с «Импорт ssh»: хосты возьмутся из вашего ~/.ssh/config.', 10000);
}
main().catch((e) => note('Ошибка запуска: ' + e.message, 15000));
