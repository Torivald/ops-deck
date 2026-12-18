'use strict';
const { sshconfig: SSH, tree: T, sessions: S, inventory: INV, securecrt: CRT, broker: BRK, providers: PV, claudecfg: CC, update: UPD, version: APP_VERSION, whatsnew: WN, changelog: CHANGELOG_MD, localmodels: LM, identity: ID, importer: M, otherclients: OC, usage: US, integrations: IG, gitlab: GL, workday: WD, jira: JR, github: GHB, snippets: SN, sessionlog: SL, components: CMP, docker: DK, ansible: AN, sftp: FB, validate: VAL, editor: ED, worktree: WT, conflicts: CF, gitops: GO, gitgraph: GG, activity: ACT, hostdiag: HD, design: DZ, icons: IC, termscroll: TS } = window.OpsCore;
const $ = (id) => document.getElementById(id);
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// el(tag, cls, text): text may start with '::name ' to put a line icon before the label ('::play Запуск').
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) { const m = /^::([a-z]+)(?: ([\s\S]*))?$/.exec(String(text)); if (m && IC.NAMES.includes(m[1])) { e.innerHTML = IC.svg(m[1], 15) + (m[2] ? '<span>' + esc(m[2]) + '</span>' : ''); } else e.textContent = text; } return e; };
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
  dbgLog('note', text);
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

/* ---------- Debug build: the page writes what the user does into the debug log (the shell adds commands, files, terminals) ---------- */
const dbgOn = () => !!(desktop && desktop.debug && desktop.debug.on);
function dbgLog(kind, msg, extra) { try { if (dbgOn()) desktop.debug.log(kind, String(msg), extra); } catch (e) { /* never break the app */ } }
function dbgWhere(t) {
  const box = t.closest && t.closest('.od-box, .od-page, .od-menu, #page, #side, #top, #tabbar, #dock');
  const title = box && box.querySelector ? box.querySelector('.od-title') : null;
  return '[' + (state.ui.mode || '?') + (title ? ' · ' + title.textContent.trim().slice(0, 60) : box && box.id ? ' · #' + box.id : '') + ']';
}
function dbgLabel(t) {
  const x = t.closest('button, [role=menuitem], .row, .chk, .tab, a, summary, label') || t;
  const txt = (x.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 90);
  return (x.tagName || '').toLowerCase() + (x.id ? '#' + x.id : '') + ' «' + (txt || x.title || x.getAttribute('aria-label') || '') + '»' + (x.title && txt && x.title !== txt ? ' (' + x.title.slice(0, 60) + ')' : '');
}
function installDebugHooks() {
  if (!dbgOn()) return;
  dbgLog('ui', 'страница загружена · режим ' + state.ui.mode + ' · хостов ' + Object.keys(state.hosts).length + ' · журнал: ' + desktop.debug.file);
  document.addEventListener('click', (e) => { if (e.target && e.target.closest) dbgLog('click', dbgWhere(e.target) + ' ' + dbgLabel(e.target)); }, true);
  document.addEventListener('dblclick', (e) => { if (e.target && e.target.closest) dbgLog('dblclick', dbgWhere(e.target) + ' ' + dbgLabel(e.target)); }, true);
  document.addEventListener('contextmenu', (e) => { if (e.target && e.target.closest) dbgLog('rclick', dbgWhere(e.target) + ' ' + dbgLabel(e.target)); }, true);
  // Field values: passwords and anything that looks like a secret are never written.
  document.addEventListener('change', (e) => {
    const t = e.target; if (!t || !t.tagName) return;
    const lab = (t.getAttribute('aria-label') || t.placeholder || t.name || '').slice(0, 60);
    const secret = t.type === 'password' || /пароль|password|token|токен|secret|секрет|ключ api|api key/i.test(lab);
    const val = t.type === 'checkbox' ? (t.checked ? 'вкл' : 'выкл') : secret ? '***' : String(t.value || '').slice(0, 200);
    dbgLog('input', dbgWhere(t) + ' ' + t.tagName.toLowerCase() + ' «' + lab + '» = ' + val);
  }, true);
  document.addEventListener('keydown', (e) => { if (e.ctrlKey || e.metaKey || e.altKey || /^F\d+$/.test(e.key) || e.key === 'Escape') { if (!['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) dbgLog('key', (e.ctrlKey ? 'Ctrl+' : '') + (e.altKey ? 'Alt+' : '') + (e.shiftKey ? 'Shift+' : '') + e.key + ' ' + dbgWhere(e.target)); } }, true);
  window.addEventListener('error', (e) => dbgLog('error', (e.message || 'error') + (e.filename ? ' (' + String(e.filename).split(/[\\/]/).pop() + ':' + e.lineno + ')' : ''), e.error && e.error.stack));
  window.addEventListener('unhandledrejection', (e) => dbgLog('error', 'promise: ' + ((e.reason && e.reason.message) || e.reason), e.reason && e.reason.stack));
  // New dialogs and pages: their title shows up in the log as they open.
  new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) { if (n.nodeType !== 1) continue; const t = n.matches && n.matches('.od-scrim') ? n.querySelector('.od-title') : null; if (t) dbgLog('dialog', 'открыт: ' + t.textContent.trim().slice(0, 100)); } }).observe(document.body, { childList: true });
  const st = $('st2'); if (st) { const b = el('span', 'tag prod', 'DEBUG'); b.title = 'Отладочная сборка: всё записывается в ' + desktop.debug.file; b.style.cssText = 'margin-right:8px;cursor:pointer'; b.onclick = () => desktop.debug.openFolder(); st.before(b); }
}

/* ---------- small dialogs (no alert/confirm/prompt in artifacts) ---------- */
function dialog({ title, text, value, ok = 'OK', danger = false, secret = false, browse = false }) {
  return new Promise((resolve) => {
    const wrap = el('div', 'od-scrim'); wrap.style.zIndex = ++zTop;
    const box = el('div', 'od-box s');
    box.appendChild(el('div', 'od-title', title));
    if (text) box.appendChild(el('div', 'od-sub', text));
    let input = null;
    if (value !== undefined) {
      input = el('input'); input.value = value; if (secret) { input.type = 'password'; input.autocomplete = 'off'; } input.setAttribute('aria-label', title);
      if (browse) {
        const row = el('div', 'bar'); input.style.flex = '1'; const br = el('button', 'btn', '::files Выбрать папку…');
        br.onclick = async () => { const r = await pickDirectory(); if (r) { input.value = r.path; input.focus(); } };
        row.append(input, br); box.appendChild(row);
      } else box.appendChild(input);
    }
    const foot = el('div', 'od-foot');
    const no = el('button', 'btn', 'Отмена'); const yes = el('button', 'btn ' + (danger ? 'danger' : 'primary'), ok);
    foot.append(no, yes); box.appendChild(foot); wrap.appendChild(box); document.body.appendChild(wrap);
    const done = (v) => { wrap.remove(); resolve(v); };
    no.onclick = () => done(null);
    yes.onclick = () => done(input ? input.value : true);
    wrap.addEventListener('keydown', (e) => { if (e.key === 'Escape') done(null); if (e.key === 'Enter') yes.click(); });
    wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) done(null); });
    (input || yes).focus(); if (input) input.select();
  });
}

/* ---------- Menus: drawn by the app itself (same look as the rest), not the system menu ---------- */
// Same item format as desktop.Menu.popup: {label, click, submenu, type:'separator'|'checkbox', checked, enabled, hint, icon}.
// Opens under the button that was clicked, or at the mouse for a right click.
let lastPointer = null;
document.addEventListener('mousedown', (e) => { lastPointer = { x: e.clientX, y: e.clientY, target: e.target, button: e.button }; }, true);
document.addEventListener('contextmenu', (e) => { lastPointer = { x: e.clientX, y: e.clientY, target: e.target, button: 2 }; }, true);
// Enter/Space on a focused button (and clicks from scripts) come without a mousedown: anchor the menu to that button too.
document.addEventListener('click', (e) => { if (e.detail === 0 && e.target && e.target.closest) { const r = e.target.getBoundingClientRect(); lastPointer = { x: r.left, y: r.bottom, target: e.target, button: 0 }; } }, true);
let menuOpen = null;
function closeMenus() { if (menuOpen) { const m = menuOpen; menuOpen = null; m.close(); } }
function htmlMenu(items, at) {
  closeMenus();
  return new Promise((resolve) => {
    const layer = el('div', 'od-menu-layer'); layer.style.zIndex = ++zTop; document.body.appendChild(layer);
    const levels = [];
    const close = () => { layer.remove(); document.removeEventListener('keydown', onKey, true); window.removeEventListener('blur', close); window.removeEventListener('resize', close); if (menuOpen && menuOpen.layer === layer) menuOpen = null; resolve(); };
    menuOpen = { close, layer };
    layer.addEventListener('mousedown', (e) => { if (e.target === layer) close(); });
    layer.addEventListener('contextmenu', (e) => { e.preventDefault(); close(); });
    window.addEventListener('blur', close); window.addEventListener('resize', close);
    const place = (m, x, y, alignRight, fromRect) => {
      const r = m.getBoundingClientRect(); const W = window.innerWidth, H = window.innerHeight;
      let left = alignRight ? x - r.width : x; let top = y;
      if (fromRect) { if (left + r.width > W - 6) left = fromRect.left - r.width + 4; }
      if (left + r.width > W - 6) left = W - 6 - r.width; if (left < 6) left = 6;
      if (top + r.height > H - 6) top = Math.max(6, (fromRect ? fromRect.bottom : y) - r.height); if (top < 6) top = 6;
      m.style.left = left + 'px'; m.style.top = top + 'px';
    };
    const build = (list, depth) => {
      while (levels.length > depth) levels.pop().remove();
      const m = el('div', 'od-menu'); m.setAttribute('role', 'menu'); m.style.outline = 'none'; layer.appendChild(m); levels.push(m);
      const rows = [];
      for (const it of list || []) {
        if (it.type === 'separator') { if (m.lastChild && !m.lastChild.classList.contains('sep')) m.appendChild(el('div', 'sep')); continue; }
        if (it.type === 'header') { m.appendChild(el('div', 'hd', it.label)); continue; }
        const r = el('button', 'mi'); r.setAttribute('role', 'menuitem'); r.type = 'button';
        const mark = el('span', 'mk'); if (it.type === 'checkbox' || it.type === 'radio') mark.innerHTML = it.checked ? IC.svg('check', 14) : ''; else if (it.icon && IC.NAMES.includes(it.icon)) mark.innerHTML = IC.svg(it.icon, 14);
        const lab = el('span', 'lb', String(it.label || '').replace(/…$/, '')); r.append(mark, lab);
        if (it.hint) r.appendChild(el('span', 'ht', it.hint));
        if (it.accelerator) r.appendChild(el('span', 'ht', it.accelerator));
        if (it.submenu) { const ar = el('span', 'ar'); ar.innerHTML = IC.svg('right', 13); r.appendChild(ar); }
        if (it.enabled === false) r.disabled = true;
        const openSub = () => { if (!it.submenu || r.disabled) return; for (const x of m.querySelectorAll('.mi.open')) x.classList.remove('open'); r.classList.add('open'); const rr = r.getBoundingClientRect(); const sm = build(it.submenu, depth + 1); place(sm, rr.right - 2, rr.top - 5, false, rr); };
        r.onmouseenter = () => { r.focus({ preventScroll: true }); if (it.submenu) { clearTimeout(r.__t); r.__t = setTimeout(openSub, 90); } else { for (const x of m.querySelectorAll('.mi.open')) x.classList.remove('open'); while (levels.length > depth + 1) levels.pop().remove(); } };
        r.onclick = (e) => { e.stopPropagation(); if (r.disabled) return; if (it.submenu) return openSub(); close(); if (typeof it.click === 'function') setTimeout(() => { try { const p = it.click(); if (p && p.catch) p.catch((x) => note('Ошибка: ' + x.message, 9000)); } catch (x) { note('Ошибка: ' + x.message, 9000); } }, 0); };
        r.__openSub = openSub; m.appendChild(r); rows.push(r);
      }
      if (m.lastChild && m.lastChild.classList.contains('sep')) m.lastChild.remove();
      m.__rows = rows; return m;
    };
    const root = build(items, 0);
    let x = (at && at.x) || 0, y = (at && at.y) || 0, rect = null;
    const p = lastPointer; const btn = p && p.button !== 2 && p.target && p.target.closest ? p.target.closest('button, .btn, [role=button]') : null;
    if (!at && btn && document.body.contains(btn)) { rect = btn.getBoundingClientRect(); x = rect.left; y = rect.bottom + 4; }
    else if (!at && p) { x = p.x; y = p.y; }
    place(root, x, y, false);
    if (rect && root.getBoundingClientRect().right > window.innerWidth - 8) place(root, rect.right, rect.bottom + 4, true);
    const focusRow = (m, i) => { const rs = m.__rows.filter((r) => !r.disabled); if (rs.length) rs[(i + rs.length) % rs.length].focus(); };
    function onKey(e) {
      const m = levels[levels.length - 1]; const rs = m.__rows.filter((r) => !r.disabled); const i = rs.indexOf(document.activeElement);
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (levels.length > 1) { levels.pop().remove(); const pm = levels[levels.length - 1]; const o = pm.querySelector('.mi.open'); if (o) { o.classList.remove('open'); o.focus(); } } else close(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); focusRow(m, i + 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); focusRow(m, i < 0 ? -1 : i - 1); }
      else if (e.key === 'ArrowRight' && i >= 0 && rs[i].__openSub) { e.preventDefault(); rs[i].__openSub(); const sm = levels[levels.length - 1]; if (sm !== m) focusRow(sm, 0); }
      else if (e.key === 'ArrowLeft' && levels.length > 1) { e.preventDefault(); levels.pop().remove(); const pm = levels[levels.length - 1]; const o = pm.querySelector('.mi.open'); if (o) { o.classList.remove('open'); o.focus(); } }
    }
    document.addEventListener('keydown', onKey, true);
    root.tabIndex = -1; setTimeout(() => { if (p && p.button === undefined) focusRow(root, 0); else root.focus({ preventScroll: true }); }, 0);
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
  const dot = el('span', 'dot'); if (h.tags.includes('prod')) dot.style.background = 'var(--err)';
  const name = el('span', 'name mono', (h.fav ? '★ ' : '') + r.alias); name.title = h.hostName || r.alias;
  d.append(dot, name);
  for (const t of h.tags.slice(0, 2)) d.appendChild(el('span', 'tag' + (t === 'prod' ? ' prod' : ''), t));
  { const ns = ACT.noteSummary(h.notes); if (ns.has) { const nb = el('span', 'tag'); nb.innerHTML = IC.svg('note', 11) + (ns.open ? ' ' + ns.open : ''); nb.title = 'Заметки и чек-лист' + (ns.open ? ': не отмечено ' + ns.open + ' из ' + ns.total : ''); nb.onclick = (e) => { e.stopPropagation(); hostNotesDialog(r.alias); }; d.appendChild(nb); } }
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
    { label: 'Новый хост…', click: () => addHostDialog(r.id) },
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
    { label: 'Новый хост…', click: () => addHostDialog(null) },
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
    { label: 'Настройки подключения…', click: () => editHostDialog(r.alias) },
    { label: 'Открыть в VS Code (Remote-SSH)…', click: () => openHostInCode(r.alias) },
    { label: 'Дать Claude доступ…', click: () => grantDialog(r.alias) },
    { label: 'Диагностика хоста…', click: () => diagnoseHost(r.alias) },
    { label: 'Откуда этот хост…', click: () => whereDialog(r.alias) },
    { label: 'Заметки и чек-лист…', click: () => hostNotesDialog(r.alias) },
    { label: 'Журналы сессий…', click: () => sessionLogsDialog({ host: r.alias }) },
    { label: 'Сравнить с другим хостом…', click: () => compareHostsDialog(r.alias) },
    { label: h.fav ? 'Убрать из избранного' : 'В избранное', click: () => { h.fav = !h.fav; save(); render(); pushRecent(); } },
    { label: 'Скопировать ссылку opsdeck://', click: () => copyLink({ type: 'ssh', alias: r.alias }) },
    { type: 'separator' }, tagItem('prod'), tagItem('dev'), tagItem('личное'),
  ];
  items.push({ type: 'separator' }, { label: 'Интеграции хоста…', click: () => bindDialog(state.hosts[r.alias] = state.hosts[r.alias] || {}, 'Интеграции для «' + r.alias + '»') }, { label: 'Забыть сохранённый пароль', click: async () => { await deleteToken(hostSecretId(r.alias)); note('Пароль для «' + r.alias + '» удалён.'); } }, { label: 'Удалить хост…', click: async () => { if (await dialog({ title: 'Удалить «' + r.alias + '»?', text: 'Хост исчезнет из всех списков Ops Deck. Файлы ~/.ssh/config, ansible и SecureCRT не меняются; повторный импорт вернёт его.', ok: 'Удалить', danger: true })) { T.deleteHosts(state, [r.alias]); save(); render(); } } });
  if (r.folderId) items.push({ label: 'Убрать из этого списка', click: () => { T.removeHostRef(state, r.alias, r.folderId); save(); render(); } });
  desktop.Menu.popup(items).catch(() => {});
}

/* ---------- import from ~/.ssh/config ---------- */
function deleteHostsDialog(prefill) {
  return modal((box, close) => {
    box.appendChild(el('div', 'od-title', 'Удалить хосты'));
    box.appendChild(el('div', '', 'Отметьте хосты, которые нужно убрать из Ops Deck. Ваши ssh-config, ansible и SecureCRT не меняются; повторный импорт вернёт их.')).style.cssText = 'color:var(--muted);font-size:12px';
    const f = el('input'); f.placeholder = 'Фильтр по имени или адресу'; f.value = prefill || ''; f.setAttribute('aria-label', 'Фильтр'); box.appendChild(f);
    const bar = el('div'); bar.classList.add('bar'); box.appendChild(bar);
    const list = el('div'); list.style.cssText = 'max-height:340px;overflow:auto;border:1px solid var(--line);border-radius:8px;padding:4px'; box.appendChild(list);
    const sel = new Set(); let shown = [];
    const del = el('button', 'btn primary', 'Удалить выбранные (0)'); del.style.cssText = 'background:var(--err);border-color:var(--err)';
    const draw = () => {
      const q = f.value.trim().toLowerCase();
      shown = Object.entries(state.hosts).filter(([a, h]) => !q || (a + ' ' + (h.hostName || '')).toLowerCase().includes(q)).map(([a]) => a).sort((x, y) => x.localeCompare(y));
      list.textContent = '';
      for (const a of shown.slice(0, 500)) {
        const row = el('label'); row.style.cssText = 'display:flex;align-items:center;gap:6px;padding:3px 6px;border-radius:6px;cursor:pointer';
        const c = el('input'); c.type = 'checkbox'; c.checked = sel.has(a); c.onchange = () => { if (c.checked) sel.add(a); else sel.delete(a); upd(); };
        const t = el('span', 'mono', a); t.style.fontSize = '12px'; row.append(c, t); list.appendChild(row);
      }
      if (shown.length > 500) list.appendChild(el('div', '', '… ещё ' + (shown.length - 500) + ', уточните фильтр')).style.cssText = 'color:var(--muted);padding:6px';
      if (!shown.length) list.appendChild(el('div', '', 'Ничего не найдено')).style.cssText = 'color:var(--muted);padding:6px';
      upd();
    };
    const upd = () => { del.textContent = 'Удалить выбранные (' + sel.size + ')'; del.disabled = !sel.size; };
    const mk = (l, fn) => { const b = el('button', 'btn', l); b.onclick = fn; bar.appendChild(b); };
    mk('Отметить все показанные', () => { shown.forEach((a) => sel.add(a)); draw(); });
    mk('Снять отметки', () => { sel.clear(); draw(); });
    mk('Отметить имена-IP', () => { for (const a of Object.keys(state.hosts)) if (/^\d{1,3}(\.\d{1,3}){3}$/.test(a)) sel.add(a); f.value = '.'; draw(); });
    f.oninput = draw;
    const row = el('div'); row.classList.add('od-foot');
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
    const r = M.importRecords(T, state, M.markSharedByPort(recs));
    save(); render();
    note(`ssh-config: хостов ${recs.length} (новых ${r.added}, объединено с уже известными ${r.merged}); масок ${masks} остаются в конфиге и применяются сами.` + (r.review ? ' К проверке: ' + r.review + ' (Хосты ▾ → «Проверить совпадения»).' : ''), 12000);
  } catch (e) { note('Импорт не удался: ' + e.message); }
}


/* ---------- clipboard and file attachments ---------- */
async function copyText(text) {
  if (!text) return false;
  if (desktop && desktop.clipboard && desktop.clipboard.writeText) {
    try { await desktop.clipboard.writeText(String(text)); return true; } catch (e) { /* fall back */ }
  }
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
async function pasteScreenshot(tab, opts) {
  tab = tab || activeTab; shotErr = '';
  const silent = !!(opts && opts.silent);
  if (!tab || !tab.alive) { if (!silent) note('Откройте терминал, куда вставить скриншот.'); return false; }
  let sawNonImage = false;
  try {
    const items = await navigator.clipboard.read();
    for (const it of items) {
      const type = it.types.find((t) => t.startsWith('image/'));
      if (!type) { if (it.types && it.types.length) sawNonImage = true; continue; }
      const blob = await it.getType(type);
      const ext = type.split('/')[1].replace('jpeg', 'jpg') || 'png';
      const f = new File([blob], 'screenshot-' + new Date().toISOString().replace(/[:.]/g, '-') + '.' + ext, { type });
      await attachFiles([f], tab); return true;
    }
    shotErr = 'браузерный буфер: изображения нет';
  } catch (e) { permHint(e); shotErr = 'браузерный буфер: ' + (e.message || e); }
  if (sawNonImage) return false;
  const p = await nativeClipboardImage();
  if (p) { tab.term.paste((/\s/.test(p) ? '"' + p + '"' : p) + ' '); tab.term.focus(); note('Скриншот сохранён и вставлен: ' + p, 8000); return true; }
  return false;
}
function focusTabTerm(tab) {
  if (!tab || !tab.term) return;
  try { tab.term.focus(); } catch (e) { /* ignore */ }
  setTimeout(() => { try { tab.term.focus(); } catch (e) { /* ignore */ } }, 0);
}
async function pasteInto(tab, opts) {
  tab = tab || activeTab;
  const silent = !!(opts && opts.silent);
  if (!tab || !tab.alive) return false;
  if (await pasteScreenshot(tab, { silent })) { focusTabTerm(tab); return true; }
  try {
    const t = await navigator.clipboard.readText();
    if (t && tab.alive) { tab.term.paste(t); focusTabTerm(tab); return true; }
  } catch (e) { if (!silent) note('Вставка из буфера недоступна: нажмите Ctrl+V в терминале.'); }
  return false;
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
  const realPath = file.path || (desktop && desktop.getPathForFile ? desktop.getPathForFile(file) : '');
  if (realPath) return realPath;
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
  if (paths.length) { tab.term.paste(paths.map((p) => (/\s/.test(p) ? '"' + p + '"' : p)).join(' ') + ' '); focusTabTerm(tab); note('Вставлено путей: ' + paths.length + '. Claude прочитает файл по этому пути.'); }
}
async function pickFile(opts) {
  if (desktop && desktop.pickFile) {
    return await desktop.pickFile(opts || {}).catch((e) => { note('Окно выбора файла не открылось: ' + e.message, 8000); return null; });
  }
  return new Promise((resolve) => {
    const fi = document.createElement('input'); fi.type = 'file'; if (opts && opts.multi) fi.multiple = true;
    fi.onchange = () => {
      const list = [...(fi.files || [])].map((f) => f.path || (desktop && desktop.getPathForFile ? desktop.getPathForFile(f) : '')).filter(Boolean);
      resolve(opts && opts.multi ? (list.length ? list : null) : (list[0] || null));
    };
    fi.addEventListener('cancel', () => resolve(null));
    fi.click();
  });
}
async function pickFiles() {
  if (desktop && desktop.pickFile) {
    const ps = await desktop.pickFile({ title: 'Прикрепить файлы', multi: true }).catch(() => null);
    if (ps && ps.length) {
      const tab = activeTab;
      if (!tab || !tab.alive) return note('Откройте терминал, куда вставить путь к файлу.');
      tab.term.paste(ps.map((p) => (/\s/.test(p) ? '"' + p + '"' : p)).join(' ') + ' '); focusTabTerm(tab); note('Вставлено путей: ' + ps.length + '.');
    }
    return;
  }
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
// Fit a visible terminal tab and resync xterm's viewport scroll area (fixes hidden-tab scroll desync).
function fitTab(tab) {
  if (!tab || !tab.host || !tab.host.offsetParent) return;
  try { if (tab.fit) tab.fit.fit(); } catch (e) { /* hidden */ }
  try { if (tab.term) TS.syncViewport(tab.term); } catch (e) { /* ignore */ }
}
// lineFor(kind) -> text typed into the shell after it starts (optional)
function addTab(title, kind, candidates, cwd, lineFor, opts) {
  const host = el('div', 'term'); $('terms').appendChild(host);
  const term = new Terminal({ fontFamily: DZ.monoCss(D().term.family), fontSize: DZ.clampSize(D().term.size), lineHeight: 1.12, minimumContrastRatio: 4.5, cursorBlink: true, scrollback: 5000, theme: termTheme() });
  const fit = new FitAddon.FitAddon(); term.loadAddon(fit); term.open(host);
  TS.patchViewport(term);
  const cleanupWheel = TS.attachWheelBottomGuard(term, host);
  const tab = { id: Math.random().toString(36).slice(2), title, kind, host, term, fit, pty: null, alive: true, got: false };
  tab.projKey = kind === 'claude' ? S.projectKey(cwd) : null; tab.projDir = cwd || '';
  tabs.push(tab);
  if (opts && opts.dock) { tab.docked = true; dockTab = tab; $('dockbody').appendChild(host); state.ui.dockOn = true; syncDock(); } else activate(tab);
  fitTab(tab);
  let selDragging = false;
  let lastSelText = '';
  let lastCopiedText = '';
  let lastCopiedAt = 0;
  let selCopyTimer = null;
  const copySelected = (text) => {
    const s = String(text || '');
    if (!s) return;
    const now = Date.now();
    if (s === lastCopiedText && now - lastCopiedAt < 250) return;
    lastCopiedText = s; lastCopiedAt = now;
    copyText(s);
  };
  const endDrag = () => {
    window.removeEventListener('mouseup', endDrag, true);
    window.removeEventListener('blur', endDrag);
    if (!selDragging) return;
    selDragging = false;
    const snap = (term.hasSelection() ? term.getSelection() : '') || lastSelText;
    if (selCopyTimer) clearTimeout(selCopyTimer);
    selCopyTimer = setTimeout(() => {
      selCopyTimer = null;
      const finalSel = (term.hasSelection() ? term.getSelection() : '') || snap || lastSelText;
      if (finalSel) copySelected(finalSel);
    }, 20);
  };
  const onSelDown = (e) => {
    if (e.button !== 0) return;
    selDragging = true;
    lastSelText = '';
    if (selCopyTimer) { clearTimeout(selCopyTimer); selCopyTimer = null; }
    window.addEventListener('mouseup', endDrag, true);
    window.addEventListener('blur', endDrag);
  };
  host.addEventListener('mousedown', onSelDown, true);
  const selDisp = term.onSelectionChange(() => {
    const s = term.getSelection();
    if (!s) return;
    lastSelText = s;
    if (!selDragging) {
      if (selCopyTimer) clearTimeout(selCopyTimer);
      selCopyTimer = setTimeout(() => {
        selCopyTimer = null;
        const cur = (term.hasSelection() ? term.getSelection() : '') || lastSelText;
        if (cur) copySelected(cur);
      }, 40);
    }
  });
  let osc52Disp = null;
  if (term.parser && term.parser.registerOscHandler) {
    osc52Disp = term.parser.registerOscHandler(52, (data) => {
      const t = SL.parseOsc52(data);
      if (t) copySelected(t);
      return true;
    });
  }
  tab._cleanupSel = () => {
    cleanupWheel();
    host.removeEventListener('mousedown', onSelDown, true);
    window.removeEventListener('mouseup', endDrag, true);
    window.removeEventListener('blur', endDrag);
    if (selCopyTimer) { clearTimeout(selCopyTimer); selCopyTimer = null; }
    if (selDisp && selDisp.dispose) selDisp.dispose();
    if (osc52Disp && osc52Disp.dispose) osc52Disp.dispose();
  };
  term.attachCustomKeyEventHandler((ev) => {
    if (TS.isShiftEnter(ev) && TS.shouldSendNewlineOnShiftEnter(tab.kind, term)) {
      if (ev.type === 'keydown') {
        ev.preventDefault();
        if (tab.alive && tab.pty) term.input('\n', true);
      } else if (ev.type === 'keypress') {
        ev.preventDefault();
      }
      return false;
    }
    if (ev.type !== 'keydown' || !ev.ctrlKey) return true;
    const k = /^Key[A-Z]$/.test(ev.code || '') ? ev.code.slice(3).toLowerCase() : ev.key.toLowerCase();
    if (ev.shiftKey && k === 'l') { (tab.docked ? toConsole : toClaude)(); return false; }
    if (ev.shiftKey && k === 'd') { toggleDock(); return false; }
    if ((k === 'c' && (term.hasSelection() || ev.shiftKey))) {
      const s = term.hasSelection() ? term.getSelection() : (ev.shiftKey ? lastSelText : '');
      if (s) copySelected(s);
      return false;
    }
    if (k === 'v' && ev.shiftKey) { pasteInto(tab); return false; }
    if (k === 'v' && !ev.shiftKey) { pasteInto(tab); return false; }
    return true;
  });
  host.addEventListener('contextmenu', async (e) => {
    e.preventDefault();
    e.stopPropagation();
    const at = { x: e.clientX, y: e.clientY };
    if (!e.shiftKey && tab.alive && await pasteInto(tab, { silent: true })) return;
    desktop.Menu.popup([
      { label: 'Копировать', enabled: term.hasSelection(), click: () => { copyText(term.getSelection()); focusTabTerm(tab); } },
      { label: 'Вставить (текст или скриншот)', click: () => pasteInto(tab) },
      { label: 'Вставить скриншот из буфера', click: () => pasteScreenshot(tab).then((ok) => { if (!ok) note('Картинку из буфера получить не удалось.' + shotErr, 15000); else focusTabTerm(tab); }) },
      { label: 'Прикрепить файл…', click: pickFiles },
      ...(dockTab && state.ui.dockOn ? [{ label: tab.docked ? 'Выделенное → в терминал хоста  (Ctrl+Shift+L)' : 'Выделенное → в Claude рядом  (Ctrl+Shift+L)', enabled: term.hasSelection(), click: tab.docked ? toConsole : toClaude }] : []),
      { label: 'Очистить экран', click: () => { term.clear(); focusTabTerm(tab); } },
    ], at).catch(() => {});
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
      tab.got = true; tab.lastOut = Date.now(); tab.tail = ((tab.tail || '') + d.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')).slice(-600); term.write(d);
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
      if (!tab.got && n < attempts.length) { term.write('\x1b[90m[' + at.file + ' сразу завершился, код ' + code + (at.cwd ? ', папка ' + at.cwd : '') + ', следующий вариант]\x1b[0m\r\n'); return next(); }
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
  syncDock(); syncProd(); syncTabControls();
  $('empty').style.display = tab ? 'none' : 'flex';
  renderTabs();
  if (tab) {
    requestAnimationFrame(() => fitTab(tab));
    setTimeout(() => { fitTab(tab); try { tab.term.focus(); } catch (e) { /* hidden */ } }, 30);
  }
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
  if (tab.logBuf) flushLog(tab);
  if (tab._cleanupSel) { try { tab._cleanupSel(); } catch (e) { /* ignore */ } }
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
  const wrap = el('div'); wrap.style.cssText = 'position:absolute;inset:0;display:flex;flex-direction:column;background:var(--term)'; host.appendChild(wrap);
  const bar = el('div'); bar.style.cssText = 'display:flex;gap:6px;align-items:center;padding:4px 0'; wrap.appendChild(bar);
  const wv = document.createElement('webview'); wv.setAttribute('partition', 'persist:web-' + String(key || 'default').replace(/[^\w.-]/g, '_')); wv.setAttribute('src', url); wv.style.cssText = 'flex:1;min-height:0;background:#fff;border-radius:6px'; wrap.appendChild(wv);
  const addr = el('input'); addr.value = url; addr.readOnly = true; addr.style.cssText = fieldCss + ';flex:1;font-size:12px';
  const mk = (t, tip, f) => { const b = el('button', 'btn', t); b.title = tip; b.style.padding = '2px 9px'; b.onclick = f; bar.appendChild(b); };
  mk('::left', 'Назад', () => { try { wv.canGoBack() && wv.goBack(); } catch (e) { /* not ready */ } });
  mk('::right', 'Вперёд', () => { try { wv.canGoForward() && wv.goForward(); } catch (e) { /* not ready */ } });
  mk('::refresh', 'Обновить', () => { try { wv.reload(); } catch (e) { /* not ready */ } });
  bar.appendChild(addr);
  mk('В браузере', 'Открыть эту страницу в системном браузере', () => openUrl(addr.value));
  wv.addEventListener('did-navigate', (e) => { addr.value = e.url; }); wv.addEventListener('did-navigate-in-page', (e) => { if (e.isMainFrame) addr.value = e.url; });
  const stub = { dispose() { }, focus() { try { wv.focus(); } catch (e) { /* not ready */ } }, paste() { }, hasSelection: () => false, getSelection: () => '', write() { }, clear() { } };
  const tab = { id: Math.random().toString(36).slice(2), title: title || 'web', kind: 'web', host, term: stub, fit: { fit() { } }, pty: null, alive: true, got: true, url };
  tabs.push(tab); activate(tab);
}

/* ---------- Session log (opt-in, local only) ---------- */
// What the terminal showed, without colours, appended every few seconds to <folder>/<project>/<project>-<host>-<YYMMDD-hhmm>.log.
// One file per SSH tab; the time in its name follows the last write (the file is renamed when a write lands in a new minute).
const lsep = () => (isWin ? '\\' : '/');
async function logRoot() { return (cfg().logDir || '').trim() || (await opsPath('logs')); }
function logSession(tab, d) {
  tab.logBuf = (tab.logBuf || '') + String(d);
  if (tab.logTimer) return;
  tab.logTimer = setTimeout(() => flushLog(tab), 2500);
}
function flushLog(tab) {
  if (tab.logTimer) { clearTimeout(tab.logTimer); tab.logTimer = null; }
  const text = SL.prepare(tab.logBuf || '', { maskSecrets: cfg().logMask !== false }); tab.logBuf = ''; if (!text) return tab.logChain;
  // Writes of one tab go one after another, so a rename never races an append.
  tab.logChain = (tab.logChain || Promise.resolve()).then(async () => {
    try {
      const now = Date.now(); let head = '';
      if (!tab.logDir) {
        tab.logProject = SL.projectOf(state, tab.sshAlias); tab.logDir = (await logRoot()).replace(/[\\/]+$/, '') + lsep() + SL.safePart(tab.logProject);
        await desktop.fs.mkdir(tab.logDir, { recursive: true });
        const h = state.hosts[tab.sshAlias] || {};
        head = '# Ops Deck · проект ' + tab.logProject + ' · хост ' + tab.sshAlias + (h.hostName ? ' (' + (h.user ? h.user + '@' : '') + h.hostName + ')' : '') + ' · начало ' + new Date(now).toLocaleString('ru-RU') + '\n';
      }
      if (!tab.logFile || tab.logStamp !== SL.stamp(now)) {
        let name = ''; for (let n = 1; n < 100 && !name; n++) { const c = SL.fileName(tab.logProject, tab.sshAlias, now, n); if (tab.logDir + lsep() + c === tab.logFile || !(await desktop.fs.exists(tab.logDir + lsep() + c))) name = c; }
        if (name) {
          const to = tab.logDir + lsep() + name;
          if (tab.logFile && to !== tab.logFile && (await desktop.fs.exists(tab.logFile))) await desktop.fs.rename(tab.logFile, to);
          tab.logFile = to; tab.logStamp = SL.stamp(now);
        }
      }
      if (!tab.logFile) return;
      const fresh = !(await desktop.fs.exists(tab.logFile)); await desktop.fs.appendFile(tab.logFile, head + text, 'utf8');
      if (fresh) { if (!isWin) await runCmd('chmod', ['600', tab.logFile]); if (cfg().logMaxMB > 0) pruneLogs(); }
    } catch (e) { /* the log must never break the terminal */ }
  });
  return tab.logChain;
}

/* ---------- SSH tunnel (local port forward) ---------- */
async function tunnelDialog() {
  const names = Object.keys(state.hosts || {}).sort(); if (!names.length) return note('Нет хостов.');
  const alias = await pickFrom('Через какой хост открыть туннель?', names, { hosts: true }); if (!alias) return;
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
  const alias = await pickFrom('С каким хостом обменяться файлом?', names, { hosts: true }); if (!alias) return;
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
  const so = await sshTarget(alias);
  const args = useRsync ? ['rsync', '-avh', '--progress', ...(dry ? ['--dry-run'] : []), ...(so.length ? ['-e', q(SSH.sshCommand(so))] : []), from, to] : ['scp', ...so, ...(recursive ? ['-r'] : []), from, to];
  if (!(await confirmBox(dry ? 'Пробный запуск rsync' : 'Скопировать файл?', [up ? local + '  →  ' + alias + ':' + remote : alias + ':' + remote + '  →  ' + local, 'Команда: ' + args.join(' '), 'Откроется терминал: пароль или ключ спросит он сам.'], dry ? 'Показать, что изменится' : 'Копировать'))) return;
  const line = args.join(' ');
  const tb = addTab((useRsync ? 'rsync · ' : 'scp · ') + alias, 'scp', shellCandidates(), undefined, () => line); tb.sshAlias = null;
}

/* ---------- Docker panel: this computer or any host over ssh (docker runs on the host, no open daemon port) ---------- */
async function dockerRun(target, argv) {
  const r = target === '' ? await runCmd(argv[0], argv.slice(1)) : await runCmd('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', ...(await sshTarget(target)), target, DK.shellLine(argv)]);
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
  return '<svg width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '" style="background:var(--term);border-radius:4px"><polyline fill="none" stroke="var(--accent)" stroke-width="1.5" points="' + pts + '"/></svg>';
}
async function dockerDialog(startTarget) {
  let target = startTarget || ''; let list = []; let fstate = 'all'; let ftext = ''; let grouped = true; let sel = null; let view = 'logs';
  let checkedLocal = false; let sshOpts = []; let logs = []; let logFilter = { text: '', levels: null }; let follow = false; let since = ''; let hist = {}; let timer = null; let statsMap = {};
  return modal((box, close) => {
    box.style.cssText += ';min-height:70vh';
    box.appendChild(el('div', 'od-title', 'Docker'));
    const top = el('div', 'bar'); box.appendChild(top);
    const targetBtn = el('button', 'btn', '::server ' + (target || 'Этот компьютер'));
    targetBtn.onclick = async () => { const names = ['Этот компьютер', ...Object.keys(state.hosts || {}).sort()]; const p = await pickFrom('Где смотреть Docker?', names, { hosts: true }); if (p === null || p === undefined) return; target = p === 'Этот компьютер' ? '' : p; targetBtn.innerHTML = IC.svg('server', 15) + '<span>' + esc(target || 'Этот компьютер') + '</span>'; sel = null; await load(); };
    const search = el('input'); search.placeholder = 'Поиск: имя, образ, проект, порт'; search.style.cssText = 'flex:1;min-width:160px'; search.oninput = () => { ftext = search.value; draw(); };
    const stSel = el('select'); for (const [v, t] of [['all', 'Все'], ['running', 'Работают'], ['exited', 'Остановлены'], ['paused', 'На паузе']]) { const o = el('option', '', t); o.value = v; stSel.appendChild(o); } stSel.onchange = () => { fstate = stSel.value; draw(); };
    const grpBtn = el('button', 'btn', 'Проекты: вкл'); grpBtn.onclick = () => { grouped = !grouped; grpBtn.textContent = 'Проекты: ' + (grouped ? 'вкл' : 'выкл'); draw(); };
    const refresh = el('button', 'btn', '::refresh'); refresh.title = 'Обновить'; refresh.onclick = () => load();
    top.append(targetBtn, search, stSel, grpBtn, refresh);
    let daemonDown = false;
    const msgBar = el('div', 'bar'); msgBar.style.gap = '10px';
    const msg = el('div', 'od-sub', '');
    const startDkBtn = el('button', 'btn primary small', '::play Запустить Docker'); startDkBtn.style.display = 'none';
    msgBar.append(msg, startDkBtn); box.appendChild(msgBar);
    const listBox = el('div', 'panel'); listBox.style.cssText = 'max-height:38vh;overflow:auto'; box.appendChild(listBox);
    const tabsRow = el('div', 'bar'); box.appendChild(tabsRow);
    const detail = el('div'); detail.style.cssText = 'flex:1;display:flex;flex-direction:column;gap:6px;min-height:220px'; box.appendChild(detail);
    const foot = el('div', 'bar'); foot.style.justifyContent = 'space-between'; box.appendChild(foot);
    const inv = el('div'); inv.style.cssText = 'display:flex;gap:6px'; for (const [t, f] of [['Образы', () => dockerList('images')], ['Тома', () => dockerList('volumes')], ['Сети', () => dockerList('networks')], ['События', () => dockerList('events')]]) { const b = el('button', 'btn', t); b.onclick = f; inv.appendChild(b); }
    const cl = el('button', 'btn', 'Закрыть'); cl.onclick = () => { stop(); close(null); };
    foot.append(inv, cl);
    const stop = () => { if (timer) { if (typeof timer === 'object') timer.kill(); else clearInterval(timer); timer = null; } };
    async function startDockerDaemon() {
      if (target) {
        if (!(await dockerGuard(target, 'start', 'Запустить службу docker на ' + target))) return;
        startDkBtn.disabled = true; msg.textContent = 'Запускаю службу docker на ' + target + '…';
        const r = await runCmd('ssh', ['-o', 'BatchMode=yes', ...sshOpts, target, 'sudo -n systemctl start docker 2>&1 || systemctl start docker 2>&1']);
        startDkBtn.disabled = false;
        if (r.code && r.code !== 0) { note('Не удалось запустить docker на ' + target + ': ' + firstLine(r.out || r.err), 10000); }
        await load(); return;
      }
      startDkBtn.disabled = true;
      msg.textContent = 'Запускаю Docker…';
      let r;
      if (isWin) {
        const home = String((await resolveHome()) || '').replace(/[\\/]+$/, '');
        const cands = [
          'C:\\Program Files\\Docker\\Docker\\Docker Desktop.exe',
          ...(home ? [home + '\\AppData\\Local\\Programs\\DockerDesktop\\Docker Desktop.exe', home + '\\AppData\\Local\\Docker\\Docker Desktop.exe'] : []),
        ];
        const wh = await runCmd('where', ['docker']);
        for (const l of (wh.out || '').split(/\r?\n/)) {
          const p = l.trim();
          const m = /^(.*)[\\/]resources[\\/]bin[\\/]docker\.exe$/i.exec(p);
          if (m) cands.unshift(m[1] + '\\Docker Desktop.exe');
        }
        let exe = '';
        for (const c of [...new Set(cands)]) { if (await desktop.fs.exists(c).catch(() => false)) { exe = c; break; } }
        if (exe) {
          r = await runCmd('powershell', ['-NoProfile', '-Command', "Start-Process -FilePath '" + exe.replace(/'/g, "''") + "'"]);
        } else {
          r = await runCmd('powershell', ['-NoProfile', '-Command', 'Start-Service com.docker.service -ErrorAction Stop']);
          if (r.code && r.code !== 0) {
            startDkBtn.disabled = false;
            msg.textContent = 'Не найден Docker Desktop.exe: запустите Docker вручную.';
            return;
          }
        }
      } else if (/Mac/i.test(navigator.platform || '')) {
        r = await runCmd('open', ['-a', 'Docker']);
      } else {
        r = await runCmd('sh', ['-c', 'systemctl --user start docker-desktop 2>/dev/null || sudo -n systemctl start docker 2>/dev/null || systemctl start docker 2>&1']);
      }
      if (r && r.err && !isWin) note('Запуск Docker: ' + firstLine(r.err), 8000);
      const t0 = Date.now();
      for (let i = 0; i < 25; i++) {
        await new Promise((res) => setTimeout(res, 2000));
        if (!document.body.contains(box)) return;
        msg.textContent = 'Запускаю Docker… (' + Math.round((Date.now() - t0) / 1000) + ' с)';
        const probe = await dockerRun('', DK.cmd('ps'));
        if (probe.out.trim() || !DK.isDaemonDown(probe.err)) {
          startDkBtn.disabled = false;
          await load();
          return;
        }
      }
      startDkBtn.disabled = false;
      msg.textContent = 'Docker запускается дольше обычного. Нажмите «Обновить» чуть позже.';
    }
    startDkBtn.onclick = startDockerDaemon;
    async function load() {
      msg.textContent = 'Загружаю…'; daemonDown = false; startDkBtn.style.display = 'none';
      sshOpts = target ? await sshTarget(target) : [];
      if (target === '' && !checkedLocal) { checkedLocal = true; await ensureComponent('docker', 'Для панели на этом компьютере нужен docker.'); }
      const r = await dockerRun(target, DK.cmd('ps'));
      if (!r.out.trim() && r.err.trim()) {
        list = [];
        daemonDown = DK.isDaemonDown(r.err);
        startDkBtn.style.display = daemonDown ? '' : 'none';
        msg.textContent = daemonDown ? 'Docker не запущен.' : 'Не получилось: ' + firstLine(r.err) + (target ? ' (в фоне нужен вход по ключу)' : '');
        draw(); return;
      }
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
      const r = el('div'); r.style.cssText = 'display:flex;gap:8px;align-items:center;padding:4px 6px;border-radius:6px;cursor:pointer;' + (sel === c.name ? 'background:var(--raise)' : '');
      const dot = el('span', 'dot'); dot.style.background = c.state === 'running' ? (c.health === 'unhealthy' ? 'var(--err)' : 'var(--accent)') : c.state === 'paused' ? 'var(--warn)' : 'var(--faint)'; r.appendChild(dot);
      const nm = el('span', 'name', c.name); nm.style.cssText = 'min-width:150px;font-weight:600'; r.appendChild(nm);
      const im = el('span', 'n', c.image); im.style.cssText = 'flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--muted)'; r.appendChild(im);
      r.appendChild(el('span', 'tag', c.state + (c.health ? ' · ' + c.health : '')));
      const st = statsMap[c.name]; if (st) r.appendChild(el('span', 'n', 'CPU ' + st.cpu.toFixed(1) + '%  ' + DK.fmtBytes(st.mem)));
      const ports = el('span', 'n', c.ports.length > 40 ? c.ports.slice(0, 40) + '…' : c.ports); r.appendChild(ports);
      const mk = (t, tip, f) => { const b = el('button', 'btn', t); b.title = tip; b.classList.add('small'); b.onclick = (e) => { e.stopPropagation(); f(); }; r.appendChild(b); };
      if (c.state === 'running') { mk('::stop', 'Остановить', act(c, 'stop', 'Остановить')); mk('::refresh', 'Перезапустить', act(c, 'restart', 'Перезапустить')); mk('::terminal', 'Открыть оболочку в контейнере', () => dockerShell(c)); }
      else mk('::play', 'Запустить', act(c, 'start', 'Запустить'));
      mk('::trash', 'Удалить', act(c, 'rm', 'Удалить контейнер'));
      r.onclick = () => { sel = c.name; draw(); showDetail(); };
      return r;
    }
    function draw() {
      listBox.textContent = '';
      const items = DK.filterContainers(list, { state: fstate, text: ftext });
      if (!items.length) listBox.appendChild(el('div', 'n', daemonDown ? 'Запустите Docker, чтобы увидеть контейнеры.' : 'Ничего не найдено.'));
      if (!grouped) for (const c of items) listBox.appendChild(rowFor(c));
      else for (const g of DK.groupByProject(items)) {
        const hd = el('div'); hd.style.cssText = 'display:flex;gap:8px;align-items:center;margin-top:4px'; hd.appendChild(el('b', '', g.project || 'Без compose-проекта')); hd.appendChild(el('span', 'n', g.running + '/' + g.items.length));
        if (g.project) for (const [t, k, lb] of [['::play up', 'composeUp', 'Поднять проект'], ['::refresh', 'composeRestart', 'Перезапустить проект'], ['::down pull', 'composePull', 'Скачать образы проекта'], ['::stop down', 'composeDown', 'Остановить и удалить проект']]) { const b = el('button', 'btn', t); b.classList.add('small'); b.onclick = async () => { if (!(await dockerGuard(target, k, lb + ': ' + g.project))) return; msg.textContent = lb + '…'; const r = await dockerRun(target, DK.cmd(k, { project: g.project })); note(r.err && !r.out ? firstLine(r.err) : lb + ': готово', 8000); await load(); }; hd.appendChild(b); }
        listBox.appendChild(hd); for (const c of g.items) listBox.appendChild(rowFor(c));
      }
    }
    async function dockerShell(c) {
      if (!(await dockerGuard(target, 'exec', 'Открыть оболочку в ' + c.name))) return;
      const line = target ? 'ssh -t ' + sshOpts.map(q).join(' ') + ' ' + target + ' ' + DK.q(DK.shellLine(DK.cmd('exec', { id: c.name, shell: 'sh -c "command -v bash >/dev/null && exec bash || exec sh"' }))) : DK.shellLine(DK.cmd('exec', { id: c.name })).replace(/'/g, '');
      const tb = addTab('docker · ' + c.name, 'scp', shellCandidates(), undefined, () => line); tb.sshAlias = null; stop(); close(null);
    }
    function showDetail() {
      stop(); tabsRow.textContent = ''; detail.textContent = ''; if (!sel) return;
      for (const [v, t] of [['logs', 'Логи'], ['stats', 'Нагрузка'], ['inspect', 'Inspect'], ['exec', 'Команда']]) { const b = el('button', 'tab pin' + (view === v ? ' on' : ''), t); b.onclick = () => { view = v; showDetail(); }; tabsRow.appendChild(b); }
      if (view === 'logs') logsView(); else if (view === 'stats') statsView(); else if (view === 'inspect') inspectView(); else execView();
    }
    function logsView() {
      const bar = el('div'); bar.classList.add('bar'); detail.appendChild(bar);
      const f = el('input'); f.placeholder = 'Поиск в логе'; f.value = logFilter.text; f.oninput = () => { logFilter.text = f.value; paint(); };
      const lv = el('select'); for (const [v, t] of [['', 'Все уровни'], ['error', 'Только ошибки'], ['error,warn', 'Ошибки и предупреждения']]) { const o = el('option', '', t); o.value = v; lv.appendChild(o); } lv.onchange = () => { logFilter.levels = lv.value ? lv.value.split(',') : null; paint(); };
      const sn = el('select'); for (const [v, t] of [['', 'Последние 500'], ['10m', 'За 10 минут'], ['1h', 'За час'], ['24h', 'За сутки']]) { const o = el('option', '', t); o.value = v; sn.appendChild(o); } sn.value = since; sn.onchange = () => { since = sn.value; pull(); };
      const fo = el('button', 'btn' + (follow ? ' primary' : ''), follow ? '● Следить' : '○ Следить'); fo.onclick = () => { follow = !follow; showDetail(); };
      const sv = el('button', 'btn', 'Сохранить в файл'); sv.onclick = async () => { const p = await dialog({ title: 'Путь файла для лога', text: 'Полный путь на этом компьютере.', value: '', ok: 'Сохранить' }); if (!p) return; try { await desktop.fs.writeFile(p.trim(), logs.map((l) => (l.ts ? l.ts + ' ' : '') + l.msg).join('\n'), 'utf8'); note('Лог сохранён.'); } catch (e) { note('Не сохранилось: ' + e.message, 8000); } };
      bar.append(f, lv, sn, fo, sv);
      const out = el('pre'); out.style.cssText = 'flex:1;overflow:auto;background:var(--term);border-radius:8px;padding:8px;margin:0;font-size:12px;max-height:34vh;white-space:pre-wrap'; detail.appendChild(out);
      function paint() { out.textContent = ''; for (const l of DK.filterLogs(logs, logFilter)) { const s = el('div', '', (l.ts ? l.ts.slice(11, 23) + '  ' : '') + l.msg); if (l.level === 'error') s.style.color = 'var(--err)'; else if (l.level === 'warn') s.style.color = 'var(--warn)'; out.appendChild(s); } out.scrollTop = out.scrollHeight; }
      async function pull() { const r = await dockerRun(target, DK.cmd('logs', { id: sel, since, tail: 500 })); logs = (r.out + (r.err || '')).split(/\r?\n/).filter(Boolean).map(DK.parseLogLine); paint(); }
      const live = follow && desktop.pty && desktop.pty.spawn && !since; if (!live) pull();
      if (follow) {
        if (live) { logs = []; // live stream: docker logs -f through a pty (ssh for hosts)
          const argv = DK.cmd('logs', { id: sel, since: '', tail: 500 }); const fa = argv.concat([]); const fi = fa.indexOf('logs'); if (fi >= 0) fa.splice(fi + 1, 0, '-f');
          const file = target === '' ? fa[0] : 'ssh'; const args = target === '' ? fa.slice(1) : ['-o', 'BatchMode=yes', ...sshOpts, target, DK.shellLine(fa)]; let h = null; let part = ''; let last = 0;
          try { h = desktop.pty.spawn(file, args, { cols: 300, rows: 50 }); } catch (e) { note('Живой лог не запустился, обновляю раз в 2 с: ' + e.message, 7000); timer = setInterval(pull, 2000); return; }
          h.onData((d) => { part += d.replace(/\r/g, ''); const ls = part.split('\n'); part = ls.pop(); for (const l of ls) if (l) logs.push(DK.parseLogLine(l)); if (logs.length > 3000) logs = logs.slice(-3000); if (Date.now() - last > 300) { last = Date.now(); paint(); } });
          h.onExit(() => { paint(); }); timer = { kill: () => { try { h.kill(); } catch (e) { /* gone */ } } };
        } else timer = setInterval(pull, 2000);
      }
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
    async function inspectView() { const pre = el('pre'); pre.style.cssText = 'overflow:auto;background:var(--term);border-radius:8px;padding:8px;margin:0;font-size:12px;max-height:40vh'; pre.textContent = 'Загружаю…'; detail.appendChild(pre); const r = await dockerRun(target, DK.cmd('inspect', { id: sel })); pre.textContent = r.out || r.err; }
    function execView() {
      const i = el('input'); i.placeholder = 'Команда внутри контейнера, например: ls -la /app'; detail.appendChild(i); const out = el('pre'); out.style.cssText = 'overflow:auto;background:var(--term);border-radius:8px;padding:8px;margin:0;font-size:12px;max-height:34vh'; detail.appendChild(out);
      i.onkeydown = async (e) => { if (e.key !== 'Enter' || !i.value.trim()) return; if (!(await dockerGuard(target, 'exec', 'Команда в ' + sel + ': ' + i.value.trim()))) return; out.textContent = 'Выполняю…'; const r = await dockerRun(target, DK.cmd('execCmd', { id: sel, command: i.value.trim() })); out.textContent = r.out + (r.err ? '\n' + r.err : ''); };
    }
    async function dockerList(what) {
      stop(); sel = null; tabsRow.textContent = ''; detail.textContent = ''; const pre = el('pre'); pre.style.cssText = 'overflow:auto;background:var(--term);border-radius:8px;padding:8px;margin:0;font-size:12px;max-height:40vh'; pre.textContent = 'Загружаю…'; detail.appendChild(pre);
      const r = await dockerRun(target, DK.cmd(what, { since: '30m' })); const rows = DK.jsonLines(r.out);
      if (!rows.length) pre.textContent = r.err || 'Пусто.';
      else {
        const t = DK.listTable(what, rows); const tb = el('table'); tb.style.cssText = 'font-size:12px;border-collapse:collapse;width:100%';
        const hr = el('tr'); for (const h of t.head) { const th = el('th', '', h); th.style.cssText = 'text-align:left;padding:3px 10px 3px 0;color:var(--muted);font-weight:500;position:sticky;top:0;background:var(--term)'; hr.appendChild(th); } tb.appendChild(hr);
        for (const row of t.rows) { const tr = el('tr'); for (const c of row) { const td = el('td', 'mono', c); td.style.cssText = 'padding:2px 10px 2px 0;white-space:nowrap;max-width:420px;overflow:hidden;text-overflow:ellipsis'; td.title = c; tr.appendChild(td); } tb.appendChild(tr); }
        pre.textContent = ''; pre.style.whiteSpace = 'normal'; pre.appendChild(tb);
      }
      if (what !== 'events') { const b = el('button', 'btn', 'Очистить неиспользуемое (prune)…'); b.onclick = async () => { if (!(await dockerGuard(target, 'prune', 'docker ' + (what === 'images' ? 'image' : what === 'volumes' ? 'volume' : 'system') + ' prune -f'))) return; const rr = await dockerRun(target, DK.cmd('prune', { what })); note(firstLine(rr.out || rr.err) || 'Готово', 8000); dockerList(what); }; detail.appendChild(b); }
    }
    load();
  }, 1040);
}

/* ---------- Ansible panel: playbook repos, inventory, check-first runs, structured output, history ---------- */
const acfg = () => { const c = cfg(); return (c.ansible = c.ansible || { repos: [], runner: 'auto', image: '', host: '' }); };
async function ansibleRunner(repoPath) {
  const a = acfg(); let kind = a.runner;
  if (kind === 'auto') kind = (await checkComponent('ansible')).state === 'ok' && !isWin ? 'local' : a.image ? 'docker' : isWin ? 'wsl' : a.host ? 'ssh' : 'local';
  const cfgFile = repoPath ? await desktop.fs.exists(joinP(repoPath, 'ansible.cfg')).catch(() => false) : false;
  let sshKey = (a.sshKey || cfg().defaultSshKey || '').trim(); let knownHosts = '';
  if (sshKey) { const home = ((await resolveHome()) || '').replace(/[\\/]+$/, ''); if (/^~(?=[\\/]|$)/.test(sshKey)) sshKey = home + sshKey.slice(1); if (isWin) sshKey = sshKey.replace(/\//g, '\\'); const kh = sshKey.replace(/[\\/][^\\/]*$/, '') + (isWin ? '\\' : '/') + 'known_hosts'; if (await desktop.fs.exists(kh).catch(() => false)) knownHosts = kh; }
  return { kind, image: a.image, host: a.host, cfg: !!cfgFile, sshKey, knownHosts, mounts: [] };
}
async function ansibleRunnerDialog() {
  const a = acfg();
  return modal((box, close) => {
    box.appendChild(el('div', 'od-title', 'Чем запускать Ansible'));
    box.appendChild(el('div', 'n', (isWin ? 'Windows' : 'Linux') + ': на Linux берётся установленный ansible, на Windows нужен Docker с образом, WSL или удалённый хост.')).style.cssText = 'font-size:12px;color:var(--muted)';
    const kinds = [['auto', 'Автоматически'], ['local', isWin ? 'Этот компьютер (если ansible есть в PATH)' : 'Этот компьютер'], ['docker', 'Docker-образ с ansible'], ...(isWin ? [['wsl', 'WSL']] : []), ['ssh', 'Удалённый хост по SSH']];
    const sel = el('select'); for (const [v, t] of kinds) { const o = el('option', '', t); o.value = v; sel.appendChild(o); } sel.value = a.runner; labeled(box, 'Способ', sel);
    const img = labeled(box, 'Docker-образ', el('input'), 'Например адрес образа вашей команды в вашем реестре. В приложении он не зашит: у каждого свой.'); img.value = a.image || '';
    const keyInA = el('input'); keyInA.style.flex = '1'; keyInA.value = a.sshKey || '';
    const keyRowA = el('div', 'bar'); const keyBrA = el('button', 'btn small', '::files Обзор…'); keyBrA.type = 'button';
    keyBrA.onclick = async () => { const home = String((await resolveHome()) || '').replace(/[\\/]+$/, ''); const p = await pickFile({ title: 'Выберите файл SSH-ключа', defaultPath: home ? home + (isWin ? '\\.ssh' : '/.ssh') : undefined }); if (p) keyInA.value = p; };
    keyRowA.append(keyInA, keyBrA);
    labeled(box, 'SSH-ключ для контейнера (только чтение)', keyRowA, 'Полный путь к закрытому ключу без пароля, например C:\\Users\\вы\\.ssh\\id_rsa. Передаётся в контейнер только для чтения, права исправляются внутри; known_hosts берётся из той же папки. Пусто: ключи не передаются.');
    const key = keyInA;
    const names = Object.keys(state.hosts || {}).sort(); const host = el('select'); host.appendChild(Object.assign(el('option', '', '(нет)'), { value: '' })); for (const n of names) { const o = el('option', '', n); o.value = n; host.appendChild(o); } host.value = a.host || ''; labeled(box, 'Хост (управляющий сервер)', host);
    const pm = labeled(box, 'Что считать prod (через запятую)', el('input'), 'Совпадение с тегом хоста, словом в имени хоста или в названии группы inventory. Хосты не из вашего списка SSH тоже проверяются по именам.'); pm.value = (a.prodMarkers || AN.DEFAULT_PROD).join(', ');
    const out = el('div', 'n'); out.style.cssText = 'font-size:12px;white-space:pre-wrap;color:var(--muted)'; box.appendChild(out);
    const apply = () => { a.sshKey = key.value.trim(); a.prodMarkers = pm.value.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean); a.runner = sel.value; a.image = img.value.trim(); a.host = host.value; save(); };
    const row = el('div'); row.classList.add('od-foot'); box.appendChild(row);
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
  const playbooks = []; for (const f of files.filter((x) => /\.ya?ml$/.test(x.rel) && !/^(inventories|inventory|group_vars|host_vars|common_files|data)\//.test(x.rel) && x.size < 300000 && /(^|\/)playbook[^/]*\.ya?ml$|^playbooks\//.test(x.rel))) { let t = ''; try { t = await desktop.fs.readFile(f.full, 'utf8'); } catch (e) { continue; } if (!/^\s*-?\s*hosts:/m.test(t)) continue; const need = AN.requiredVars(t); playbooks.push({ rel: f.rel, tags: AN.scanTags(t), tagInfo: AN.tagInfo(t), local: AN.localOnly(t), need, howto: AN.howtoLines(t), varHints: AN.scanVarHints(t, need) }); }
  const invs = files.filter((x) => /^inventor(?:y|ies)\//.test(x.rel) && /(^|\/)hosts[^/]*$|\.ini$/.test(x.rel) && x.size < 500000).map((x) => ({ rel: x.rel, full: x.full }));
  let cfgInv = ''; try { cfgInv = AN.cfgInventory(await desktop.fs.readFile(joinP(root, 'ansible.cfg'), 'utf8')); } catch (e) { /* no ansible.cfg */ }
  // core.autocrlf=true on Windows: files on disk have CRLF, and Ansible run from this folder copies them to Linux hosts as they are.
  let crlf = false; if (isWin) { const r = await runCmd('git', ['-C', root, 'config', '--get', 'core.autocrlf']).catch(() => ({ out: '' })); crlf = /^true/i.test((r.out || '').trim()); }
  return { playbooks: playbooks.sort((a, b) => a.rel.localeCompare(b.rel)), invs, cfgInv, crlf };
}
async function ansibleHistory() { try { const p = await opsPath('ansible-history.json'); return AN.pruneHistory(JSON.parse(await desktop.fs.readFile(p, 'utf8')), Date.now(), 30); } catch (e) { return []; } }
async function ansibleSaveHistory(list) { const p = await opsPath('ansible-history.json'); await desktop.fs.writeFile(p, JSON.stringify(AN.pruneHistory(list, Date.now(), 30)), 'utf8'); if (!isWin) await runCmd('chmod', ['600', p]); }
// Temporary password files live only for one run; leftovers from a crash are removed before the next one, and git never sees them.
async function ansibleCleanStale(root) {
  try { for (const n of await desktop.fs.readdir(root)) { const nm = typeof n === 'string' ? n : n.name; if (/^\.opsdeck-(vault|become)-[a-z0-9]+$/.test(nm)) await desktop.fs.rm(joinP(root, nm), { force: true }).catch(() => {}); } } catch (e) { /* no folder */ }
  try { const ex = joinP(root, '.git', 'info', 'exclude'); let t = ''; try { t = await desktop.fs.readFile(ex, 'utf8'); } catch (e) { /* none */ } if (!t.includes('.opsdeck-vault-*')) { await desktop.fs.mkdir(joinP(root, '.git', 'info'), { recursive: true }); await desktop.fs.writeFile(ex, t + (t && !t.endsWith('\n') ? '\n' : '') + '# Ops Deck: temporary password files\n.opsdeck-vault-*\n.opsdeck-become-*\n', 'utf8'); } } catch (e) { /* not a git repo */ }
}
async function ansibleForgetSecrets(repo) { for (const k of ['vault', 'become']) await deleteToken('ans-' + k + '-' + hostSecretId(repo.name).slice(5, 40)); }
async function ansibleSecrets(repo, P, runnerKind) {
  // vault / sudo passwords: asked at each run, optionally kept encrypted (like host passwords); temp files live in the repo folder and are removed at once
  const files = []; const extra = []; const rid = Math.random().toString(36).slice(2, 8); let vaultFile = ''; let vaultPath = '';
  await ansibleCleanStale(repo.path);
  const want = [[P.askVault, 'vault', 'Пароль Ansible Vault'], [P.askBecome, 'become', 'Пароль sudo (become)']];
  for (const [on, kind, title] of want) {
    if (!on) continue; if (runnerKind === 'ssh') throw new Error('Пароли vault и sudo не передаются на удалённый управляющий хост: храните их там или выберите другой способ запуска.');
    const id = 'ans-' + kind + '-' + hostSecretId(repo.name).slice(5, 40);
    let pw = P.saveSecrets ? await readToken(id).catch(() => null) : null;
    if (!pw) { pw = await dialog({ title, text: 'Репозиторий ' + repo.name + '. ' + (P.saveSecrets ? 'Будет сохранён зашифрованно на этом компьютере.' : 'Нигде не сохраняется, в журнал и историю не попадает.'), value: '', ok: 'Дальше', secret: true }); if (!pw) throw new Error('отменено'); if (P.saveSecrets) await saveToken(id, pw).catch(() => {}); }
    const name = '.opsdeck-' + kind + '-' + rid; const full = joinP(repo.path, name);
    await desktop.fs.writeFile(full, kind === 'vault' ? pw + '\n' : 'ansible_become_password: ' + JSON.stringify(pw) + '\n', 'utf8'); if (!isWin) await runCmd('chmod', ['600', full]); files.push(full);
    // vault: handed to the runner (ANSIBLE_VAULT_PASSWORD_FILE, copied with mode 600 inside Docker/WSL); sudo: an extra-vars file
    if (kind === 'vault') { vaultFile = name; vaultPath = full; } else extra.push('-e', '@./' + name);
  }
  return { extra, vaultFile, vaultPath, cleanup: async () => { for (const f of files) await desktop.fs.rm(f, { force: true }).catch(() => {}); } };
}
function ansibleStream(runner, argv, cwd, onData) {
  const run = AN.wrap(runner, argv, cwd); let h = null; let buf = '';
  const done = new Promise((resolve) => { try { h = desktop.pty.spawn(run.file, run.args, { cwd: run.cwd, cols: 220, rows: 50, env: { ANSIBLE_FORCE_COLOR: '0', ANSIBLE_NOCOLOR: '1', PYTHONUNBUFFERED: '1', ...(run.env || {}) } }); } catch (e) { return resolve({ text: 'Не запустилось: ' + e.message, code: -1 }); } h.onData((d) => { buf += d; onData(buf); }); h.onExit((i) => resolve({ text: buf, code: i && i.exitCode })); h.onError((e) => { buf += '\n' + e.message; }); });
  trackBusy('Ansible', done); setTaskProgress(2, 'indeterminate'); done.finally(() => { if (![...busyJobs.values()].includes('Ansible')) setTaskProgress(-1); });
  return { done, kill: () => { try { h && h.kill(); } catch (e) { /* already gone */ } } };
}
let ansibleClosed = null;
const invLabel = (rel) => String(rel || '').replace(/^inventor(?:y|ies)\//, '').replace(/\/hosts[^/]*$/, '') || rel;
// A row with a real check box (not a switch): text, optional description, state on | off | part.
function chkRow(text, desc, st, onToggle, extra) {
  const r = el('label', 'chk'); const c = el('input'); c.type = 'checkbox'; c.className = 'box' + (st === 'part' ? ' part' : ''); c.checked = st === 'on';
  c.onchange = (e) => { e.stopPropagation(); onToggle(c.checked); };
  const t = el('div', 't'); const nm = el('div', '', text); t.appendChild(nm); if (desc) t.appendChild(el('div', 'd', desc));
  r.append(c, t); for (const x of extra || []) if (x) r.appendChild(x); return r;
}
async function ansibleDialog(pre) {
  const a = acfg();
  const cleanRepos = AN.dedupeRepos(a.repos);
  const changed = cleanRepos.length !== (a.repos || []).length;
  a.repos = cleanRepos;
  if (pre && pre.repoPath) {
    const res = AN.addRepo(a.repos, pre.repoPath);
    if (res.added) { a.repos = res.repos; save(); }
    else if (changed) save();
  } else if (changed) save();
  let repo = (pre && pre.repoPath ? a.repos.find((r) => AN.sameRepoPath(r.path, pre.repoPath)) : null)
    || (a.lastRepo ? a.repos.find((r) => AN.sameRepoPath(r.path, a.lastRepo)) : null)
    || a.repos[0] || null;
  let scan = { playbooks: [], invs: [], cfgInv: '' }; let pb = null;
  let invSel = []; let invCache = {}; let invData = null; let showLocalInv = false; let extraTags = [];
  const P = { mode: 'checkdiff', verbosity: 0, tags: [], skipTags: [], extraVars: {}, extraText: '', become: false, forks: '', limit: '', startAt: '', step: false }; let lastCheck = null; let lastOut = '';
  const memo = () => (a.invSel = a.invSel || {});
  return modal((box, close) => {
    box.style.cssText += ';min-height:70vh';
    const top = el('div'); top.classList.add('bar'); box.appendChild(top);
    const repoBtn = el('button', 'btn');
    const paintRepoBtn = () => {
      const labels = AN.repoLabels(a.repos);
      const idx = repo ? a.repos.findIndex((r) => AN.sameRepoPath(r.path, repo.path)) : -1;
      const label = idx >= 0 ? labels[idx] : (repo ? repo.name : 'Выбрать репозиторий');
      repoBtn.innerHTML = IC.svg('files', 15) + '<span>' + esc(label) + '</span>';
      repoBtn.title = repo ? repo.path + ' (нажмите, чтобы сменить)' : 'Репозиторий с плейбуками';
    };
    paintRepoBtn();
    const selectRepo = async (next) => {
      repo = next || null;
      a.lastRepo = repo ? repo.path : '';
      save();
      paintRepoBtn();
      pb = null;
      await rescan();
    };
    const pickAnsibleRepo = () => modal((mbox, mclose) => {
      mbox.appendChild(el('div', 'od-title', 'Репозиторий с плейбуками'));
      const pl = el('div', 'panel'); pl.style.cssText = 'max-height:56vh;overflow:auto'; mbox.appendChild(pl);
      const draw = () => {
        pl.textContent = '';
        const labels = AN.repoLabels(a.repos);
        a.repos.forEach((r, idx) => {
          const active = !!(repo && AN.sameRepoPath(repo.path, r.path));
          const row = el('div', 'row host' + (active ? ' sel' : ''));
          row.style.cursor = 'pointer';
          const info = el('div'); info.style.cssText = 'flex:1;min-width:0;display:flex;flex-direction:column;gap:2px';
          const nm = el('div', '', labels[idx]); nm.style.cssText = 'font-weight:' + (active ? '600' : '400') + ';overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
          const pth = el('div', '', r.path); pth.style.cssText = 'font-size:12px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap'; pth.title = r.path;
          info.append(nm, pth);
          row.appendChild(info);
          if (active) row.appendChild(el('span', 'tag', 'выбран'));
          const del = el('button', 'btn icon small ghost', '::trash');
          del.title = 'Удалить из списка';
          del.onclick = async (ev) => {
            ev.stopPropagation();
            if (!(await confirmBox('Удалить репозиторий из списка?', [r.name, r.path, 'Файлы на диске останутся на месте.'], 'Удалить'))) return;
            a.repos = AN.removeRepo(a.repos, r.path);
            if (a.invSel) delete a.invSel[r.path];
            if (a.lastRepo && AN.sameRepoPath(a.lastRepo, r.path)) a.lastRepo = a.repos[0] ? a.repos[0].path : '';
            save();
            if (active) await selectRepo(a.repos[0] || null);
            else paintRepoBtn();
            draw();
          };
          row.appendChild(del);
          row.onclick = () => mclose({ kind: 'pick', repo: r });
          pl.appendChild(row);
        });
        if (!a.repos.length) { const e = el('div', 'od-sub', 'Репозиториев пока нет.'); e.style.padding = '10px'; pl.appendChild(e); }
        const addLoc = el('div', 'row host'); addLoc.style.cursor = 'pointer'; addLoc.textContent = '+ Добавить локальную папку'; addLoc.onclick = () => mclose({ kind: 'local' });
        const addGit = el('div', 'row host'); addGit.style.cursor = 'pointer'; addGit.textContent = '+ Клонировать из git'; addGit.onclick = () => mclose({ kind: 'git' });
        pl.append(addLoc, addGit);
      };
      draw();
      const ft = el('div', 'od-foot'); const c = el('button', 'btn', 'Закрыть'); c.onclick = () => mclose(null); ft.appendChild(c); mbox.appendChild(ft);
    }, 560);
    repoBtn.onclick = async () => {
      const p = await pickAnsibleRepo(); if (!p) return;
      if (p.kind === 'local') {
        const path = await dialog({ title: 'Папка с плейбуками', text: 'Полный путь к репозиторию на этом компьютере.', value: '', browse: true, ok: 'Добавить' });
        if (!path) return;
        const added = AN.addRepo(a.repos, path); if (!added.repo) return;
        a.repos = added.repos;
        if (!added.added) note('Этот репозиторий уже есть в списке.', 4000);
        await selectRepo(added.repo);
      } else if (p.kind === 'git') {
        const url = await dialog({ title: 'Адрес git-репозитория', text: 'Ключи и пароль берутся из вашей настройки git/ssh.', value: '', ok: 'Клонировать' });
        if (!url) return;
        const name = url.trim().replace(/\.git$/, '').split(/[\\/:]/).pop();
        const dest = await opsPath('ansible/' + name);
        const existing = a.repos.find((r) => AN.sameRepoPath(r.path, dest));
        if (existing && (await desktop.fs.exists(dest).catch(() => false))) { note('Этот репозиторий уже есть в списке.', 4000); await selectRepo(existing); return; }
        if (!(await ensureComponent('git'))) return;
        note('Клонирую…', 5000);
        const r = await runCmd('git', ['clone', '-c', 'core.autocrlf=input', '--depth', '1', url.trim(), dest]);
        if (r.err && !(await desktop.fs.exists(dest))) return note('Не получилось: ' + firstLine(r.err), 10000);
        const added = AN.addRepo(a.repos, dest, name);
        a.repos = added.repos;
        await selectRepo(added.repo);
      } else if (p.kind === 'pick') {
        await selectRepo(p.repo);
      }
    };
    const hist = el('button', 'btn', '::list История'); hist.onclick = () => historyView();
    const runBtn = el('button', 'btn', '::gear Чем запускать'); runBtn.title = 'Docker-образ, WSL, этот компьютер или управляющий хост'; runBtn.onclick = () => ansibleRunnerDialog();
    const more = el('button', 'btn icon', '::more'); more.title = 'Ещё'; more.onclick = () => desktop.Menu.popup([
      { label: 'Установить роли (galaxy install)', icon: 'down', hint: 'requirements.yml', click: async () => { if (!repo) return; const r = await ansibleExec(AN.galaxyArgv('requirements.yml')); showRaw(r.out + r.err); } },
      { label: 'Забыть сохранённые пароли…', icon: 'key', click: async () => { if (!repo) return; if (!(await confirmBox('Удалить сохранённые пароли?', ['Репозиторий ' + repo.name + ': пароль vault и sudo.', 'Они будут спрошены заново при следующем запуске.'], 'Удалить'))) return; await ansibleForgetSecrets(repo); note('Сохранённые пароли удалены.'); } },
      { label: 'Перечитать репозиторий', icon: 'refresh', click: () => rescan() },
    ]).catch(() => {});
    const cl = el('button', 'btn', 'Закрыть'); cl.onclick = () => close(null);
    const sp = el('span', 'gap'); sp.style.flex = '1';
    top.append(repoBtn, sp, hist, runBtn, more, cl);
    const body = el('div'); body.style.cssText = 'display:grid;grid-template-columns:clamp(260px,22vw,420px) minmax(0,1fr);gap:14px;flex:1;min-height:0'; box.appendChild(body);
    const left = el('div'); left.style.cssText = 'display:flex;flex-direction:column;gap:6px;overflow:auto;max-height:calc(100vh - 150px);min-width:0'; const right = el('div'); right.style.cssText = 'display:flex;flex-direction:column;gap:10px;overflow:auto;max-height:calc(100vh - 150px);min-width:0;padding-right:4px'; body.append(left, right);
    async function ansibleExec(argv) { try { const run = AN.wrap(await ansibleRunner(repo.path), argv, repo.path); return await runCmd(run.file, run.args, run.cwd ? { cwd: run.cwd } : undefined); } catch (e) { return { out: '', err: e.message }; } }
    async function rescan() { invCache = {}; left.textContent = 'Читаю репозиторий…'; if (!repo) { scan = { playbooks: [], invs: [], cfgInv: '' }; invSel = []; invData = null; left.textContent = 'Добавьте репозиторий с плейбуками.'; drawRight(); return; } scan = await ansibleScan(repo.path); invSel = (memo()[repo.path] || []).filter((r) => scan.invs.some((i) => i.rel === r)); await loadInv(); if (pb) pb = scan.playbooks.find((x) => x.rel === pb.rel) || null; drawLeft(); drawRight(); }
    async function parseInv(rel) { if (invCache[rel] !== undefined) return invCache[rel]; const i = scan.invs.find((x) => x.rel === rel); try { invCache[rel] = AN.parseInventory(await desktop.fs.readFile(i.full, 'utf8')); } catch (e) { invCache[rel] = null; } return invCache[rel]; }
    async function loadInv() { const list = []; for (const r of invSel) list.push(await parseInv(r)); invData = invSel.length ? AN.mergeInventories(list) : null; }
    const hostVar = () => (pb && pb.need && pb.need.length ? pb.need[0] : '');
    const getTarget = () => { const hv = hostVar(); return hv ? (P.extraVars[hv] || '') : P.limit; };
    const setTarget = (val) => { const hv = hostVar(); if (hv) P.extraVars[hv] = val; else P.limit = val; };
    const filterKnown = (val, known) => val.split(',').filter((t) => known.has(t.replace(/^[!&]/, '')) || /[*?\[]/.test(t)).join(',');
    const setInv = async (list) => { invSel = list; memo()[repo.path] = list; save(); await loadInv(); const known = new Set(invData ? [...Object.keys(invData.groups), ...Object.keys(invData.hostVars)] : []); if (invData) { if (P.limit) P.limit = filterKnown(P.limit, known); const hv = hostVar(); if (hv && P.extraVars[hv]) P.extraVars[hv] = filterKnown(P.extraVars[hv], known); } drawRight(); };
    function drawLeft() {
      left.textContent = ''; const f = el('input'); f.placeholder = 'Поиск плейбука'; left.appendChild(f); const lst = el('div'); lst.style.cssText = 'display:flex;flex-direction:column;gap:2px'; left.appendChild(lst);
      const closed = (ansibleClosed = ansibleClosed || new Set());
      const paint = () => {
        lst.textContent = ''; const q = f.value.toLowerCase(); const list = scan.playbooks.filter((x) => x.rel.toLowerCase().includes(q)); const groups = new Map();
        for (const p of list) { const i = p.rel.lastIndexOf('/'); const dir = i < 0 ? '(корень)' : p.rel.slice(0, i); if (!groups.has(dir)) groups.set(dir, []); groups.get(dir).push(p); }
        for (const [dir, items] of groups) {
          const shut = !q && closed.has(dir);
          const h = el('div', '', (shut ? '▸ ' : '▾ ') + dir + '  ' + items.length); h.style.cssText = 'padding:5px 6px;margin-top:4px;font-size:12px;color:var(--muted);cursor:pointer;user-select:none;position:sticky;top:0;background:var(--bg);word-break:break-all'; h.onclick = () => { if (closed.has(dir)) closed.delete(dir); else closed.add(dir); paint(); }; lst.appendChild(h);
          if (shut) continue;
          for (const p of items) { const r = el('div'); r.title = p.rel; r.style.cssText = 'display:flex;gap:6px;align-items:center;padding:4px 6px 4px 16px;border-radius:6px;cursor:pointer;font-size:13px;line-height:1.35;word-break:break-all;' + (pb && pb.rel === p.rel ? 'background:var(--raise)' : ''); r.appendChild(el('span', '', p.rel.slice(p.rel.lastIndexOf('/') + 1))).style.flex = '1'; if (p.local) { const t = el('span', 'tag', 'локально'); t.title = 'hosts: localhost'; r.appendChild(t); } r.onclick = () => { const prevTarget = getTarget(); pb = p; P.tags = []; P.skipTags = []; P.extraVars = {}; P.extraText = ''; P.limit = ''; extraTags = []; showLocalInv = false; for (const v of p.need) P.extraVars[v] = ''; if (prevTarget) setTarget(prevTarget); paint(); drawRight(); }; lst.appendChild(r); }
        }
        if (!scan.playbooks.length) lst.appendChild(el('div', 'n', 'Плейбуки не найдены (ищу playbook*.yml и playbooks/).')); else if (!list.length) lst.appendChild(el('div', 'n', 'Ничего не найдено.'));
      };
      f.oninput = paint; paint();
    }
    const params = () => {
      const hv = hostVar();
      const parsedExtra = AN.parseExtraVarsText(P.extraText || '');
      const extraVars = Object.assign({}, parsedExtra.vars, Object.fromEntries(Object.entries(P.extraVars).filter(([, v]) => v !== '')));
      const limit = pb.local && !showLocalInv ? '' : P.limit;
      return { playbook: pb.rel, inventory: invSel.slice(), limit, tags: P.tags, skipTags: P.skipTags, mode: P.mode, verbosity: P.verbosity, extraVars, extraVarsFiles: parsedExtra.files, startAt: P.startAt, step: P.step, forks: P.forks, become: P.become, askPass: !!P.askPass, localOnly: !!pb.local, ...(hv ? { hostsVar: hv } : {}) };
    };
    const argvNow = () => AN.buildArgv(params());
    const card = (n, title, sum) => { const c = el('div', 'card'); const t = el('div', 'ct'); t.append(el('span', 'num', String(n)), el('span', '', title)); if (sum) t.appendChild(el('span', 'sum', sum)); c.appendChild(t); right.appendChild(c); return c; };
    const line = (c, label, content, btns) => { const r = el('div'); r.style.cssText = 'display:grid;grid-template-columns:130px minmax(0,1fr) auto;gap:10px;align-items:center'; r.appendChild(el('span', 'n', label)).style.cssText = 'font-size:12px;color:var(--muted)'; r.appendChild(content); const b = el('div', 'bar'); b.style.flexWrap = 'nowrap'; for (const x of btns || []) if (x) b.appendChild(x); r.appendChild(b); c.appendChild(r); return r; };
    const chips = (list, cls) => { const w = el('div', 'chips'); for (const [t, c, tip] of list) { const s = el('span', 'tag' + (c ? ' ' + c : ''), t); if (tip) s.title = tip; w.appendChild(s); } return w; };
    const muted = (t, warn) => { const s = el('span', '', t); s.style.cssText = 'font-size:12px;color:' + (warn ? 'var(--warn)' : 'var(--muted)'); return s; };
    function drawRight() {
      right.textContent = ''; if (!pb) { const e = el('div', 'od-sub', repo ? 'Выберите плейбук слева.' : 'Добавьте репозиторий с плейбуками (кнопка слева сверху).'); e.style.padding = '20px 4px'; right.appendChild(e); return; }
      const hd = el('div', 'bar'); hd.appendChild(el('b', '', pb.rel)).style.cssText = 'font-size:15px;word-break:break-all'; if (pb.local) hd.appendChild(el('span', 'tag', 'локальный · hosts: localhost'));
      const ed = el('button', 'btn small ghost', '::note Открыть файл'); ed.onclick = () => editPlaybook(); const sp2 = el('span'); sp2.style.flex = '1'; hd.append(sp2, ed); right.appendChild(hd);
      if (scan.crlf && !a.crlfSeen) { const w = el('div', 'card'); w.style.borderColor = 'var(--warn)'; w.appendChild(el('div', '', 'В этой папке git отдаёт файлы с концами строк Windows (CRLF, core.autocrlf=true), а Ansible копирует шаблоны и скрипты на Linux-хосты как есть: «/bin/bash^M» и лишние \\r в конфигах. В git файлы лежат с LF, поэтому достаточно перевыгрузить рабочую копию с LF. В терминале в папке репозитория, когда нет несохранённых правок:')).style.cssText = 'font-size:13px;line-height:1.5'; const cmd = el('pre', 'od-code', 'git config core.autocrlf input\ngit rm --cached -r -q .\ngit reset --hard'); cmd.style.margin = '0'; const r = el('div', 'bar'); const cp = el('button', 'btn small', '::copy Скопировать команды'); cp.onclick = () => copyText(cmd.textContent).then(() => note('Скопировано.', 3000)); const hide = el('button', 'btn small ghost', 'Скрыть'); hide.onclick = () => { a.crlfSeen = true; save(); w.remove(); }; r.append(cp, hide); w.append(cmd, r); right.appendChild(w); }
      // 1. where
      const hv = hostVar();
      const targetVal = getTarget();
      const where = pb.local && !showLocalInv ? 'этот компьютер' : (invSel.length ? invSel.map(invLabel).join(', ') : (scan.cfgInv ? 'из ansible.cfg' : 'не выбран')) + ' · ' + (targetVal ? targetVal.split(',').filter(Boolean).length + ' выбрано' : (hv ? 'не выбрано (' + hv + ')' : 'все хосты')) + (hv && P.limit ? ' · --limit' : '');
      const c1 = card(1, 'Где выполнять', where);
      if (pb.local && !showLocalInv) {
        const r = el('div', 'bar'); r.appendChild(muted('Плейбук выполняется на этом компьютере (hosts: localhost): inventory и хосты выбирать не нужно.')); const b = el('button', 'btn small ghost', 'Всё равно выбрать inventory'); b.onclick = () => { showLocalInv = true; drawRight(); }; r.appendChild(b); c1.appendChild(r);
      } else {
        const invB = el('button', 'btn small', invSel.length ? 'Изменить' : 'Выбрать'); invB.onclick = () => pickInventories();
        const clrI = invSel.length ? el('button', 'btn small ghost', '::x') : null; if (clrI) { clrI.title = 'Не передавать -i'; clrI.onclick = () => setInv([]); }
        line(c1, 'Inventory', invSel.length ? chips(invSel.map((r) => [invLabel(r), '', r])) : muted(scan.cfgInv ? 'не выбран: возьмётся из ansible.cfg (' + scan.cfgInv + ')' : 'не выбран'), [invB, clrI]);
        const toks = targetVal ? targetVal.split(',').filter(Boolean) : [];
        const hB = el('button', 'btn small', toks.length ? 'Изменить' : 'Выбрать'); hB.onclick = () => pickHosts();
        const clrH = toks.length ? el('button', 'btn small ghost', '::x') : null; if (clrH) { clrH.title = hv ? 'Очистить ' + hv : 'Все хосты (без --limit)'; clrH.onclick = () => { setTarget(''); drawRight(); }; }
        const groupsAll = invData ? invData.groups : {};
        line(c1, 'Хосты и группы', toks.length ? chips(toks.slice(0, 24).map((t) => [t + (groupsAll[t] ? '  ·  ' + AN.groupHosts(invData, t).length : ''), groupsAll[t] ? '' : 'prod', groupsAll[t] ? 'группа' : 'хост'])) : muted(pb.local ? 'localhost' : (hv ? 'не выбрано (передаётся в -e ' + hv + '=…)' : 'все хосты inventory (без --limit)'), !pb.local), [hB, clrH]);
        if (toks.length > 24) c1.appendChild(muted('… и ещё ' + (toks.length - 24)));
      }
      for (const v of pb.need) { const i = el('input'); i.value = P.extraVars[v] || ''; i.placeholder = 'значение для -e ' + v + '=…'; i.oninput = () => { P.extraVars[v] = i.value.trim(); prev(); }; line(c1, v, i, []).title = 'Плейбук берёт список хостов из этой переменной (выбирается кнопкой «Хосты и группы» выше)'; }
      if (hv && !(pb.local && !showLocalInv)) { const li = el('input'); li.value = P.limit || ''; li.placeholder = 'необязательно: дополнительный --limit (например web1,!web2)'; li.oninput = () => { P.limit = li.value.trim(); prev(); }; line(c1, '--limit', li, []).title = 'Дополнительное ограничение --limit (можно оставить пустым)'; }
      // 2. what
      const allTags = [...new Set([...pb.tags, ...extraTags])];
      const c2 = card(2, 'Что выполнять', P.tags.length || P.skipTags.length ? (P.tags.length ? 'только ' + P.tags.length : '') + (P.tags.length && P.skipTags.length ? ', ' : '') + (P.skipTags.length ? 'пропустить ' + P.skipTags.length : '') : 'все задачи');
      const tB = el('button', 'btn small', 'Выбрать теги'); tB.onclick = () => pickTags(); const clrT = P.tags.length || P.skipTags.length ? el('button', 'btn small ghost', '::x') : null; if (clrT) { clrT.title = 'Все задачи'; clrT.onclick = () => { P.tags = []; P.skipTags = []; drawRight(); }; }
      line(c2, 'Теги', P.tags.length || P.skipTags.length ? chips([...P.tags.map((t) => [t, '', 'выполнить']), ...P.skipTags.map((t) => ['без ' + t, 'prod', 'пропустить'])]) : muted(allTags.length ? 'все задачи · в плейбуке тегов: ' + allTags.length : 'все задачи'), [tB, clrT]);
      {
        const evWrap = el('div'); evWrap.style.cssText = 'display:flex;flex-direction:column;gap:4px';
        const ev = el('textarea'); ev.rows = P.extraText && P.extraText.includes('\n') ? Math.min(6, P.extraText.split('\n').length + 1) : 2;
        ev.value = P.extraText || '';
        ev.placeholder = 'По одной на строку: DOMAINS=["nau.im"], @roles/.../vars.yml или {"k":"v"}';
        ev.style.cssText = 'width:100%;font:12px/1.45 var(--mono-font);resize:vertical';
        ev.spellcheck = false;
        const evErr = el('div', 'n', ''); evErr.style.cssText = 'font-size:11px;color:var(--err);min-height:0';
        const checkEv = () => { const r = AN.parseExtraVarsText(ev.value); evErr.textContent = r.errors.join('; '); };
        ev.oninput = () => { P.extraText = ev.value; checkEv(); prev(); };
        checkEv();
        evWrap.append(ev, evErr);
        if (pb.varHints && pb.varHints.length) {
          const hw = el('div', 'chips');
          for (const hint of pb.varHints) {
            const hb = el('button', 'btn small ghost', '+ ' + (hint.length > 44 ? hint.slice(0, 42) + '…' : hint));
            hb.title = 'Добавить в переменные: ' + hint;
            hb.onclick = () => { const lines = (P.extraText || '').split(/\r?\n/).filter((x) => x.trim()); const key = hint[0] === '@' ? '' : hint.split('=')[0].trim(); const next = key ? lines.filter((l) => l.split('=')[0].trim() !== key) : lines.filter((l) => l.trim() !== hint); next.push(hint); P.extraText = next.join('\n'); drawRight(); };
            hw.appendChild(hb);
          }
          evWrap.appendChild(hw);
        }
        const clrE = P.extraText ? el('button', 'btn small ghost', '::x') : null; if (clrE) { clrE.title = 'Очистить переменные'; clrE.onclick = () => { P.extraText = ''; drawRight(); }; }
        line(c2, 'Переменные (-e)', evWrap, [clrE]).title = 'Дополнительные переменные для -e / --extra-vars. Списки и объекты JSON передаются как JSON, секреты (TOKEN/PASS/KEY) скрываются в истории.';
      }
      if (P.startAt) line(c2, 'Начать с задачи', muted(P.startAt), []);
      // 3. how
      const c3 = card(3, 'Режим и доступ');
      const seg = el('div', 'seg2'); for (const [m, t, tip] of [['check', 'Проверка', '--check: ничего не меняет на хостах'], ['checkdiff', 'Проверка + diff', '--check --diff: покажет, что изменится в файлах'], ['run', 'Реальный запуск', 'Применяет изменения']]) { const b = el('button', (P.mode === m ? 'on' : '') + (m === 'run' ? ' warn' : ''), t); b.title = tip; b.onclick = () => { P.mode = m; drawRight(); }; seg.appendChild(b); }
      line(c3, 'Режим', seg, []);
      const tg = el('div'); tg.style.cssText = 'display:flex;gap:14px;flex-wrap:wrap;font-size:13px';
      const sw = (key, t, tip) => { const lb = el('label'); lb.style.cssText = 'display:inline-flex;align-items:center;cursor:pointer'; lb.title = tip; const c = el('input'); c.type = 'checkbox'; c.checked = !!P[key]; c.onchange = () => { P[key] = c.checked; prev(); }; lb.append(c, document.createTextNode(t)); tg.appendChild(lb); };
      sw('become', 'become (sudo)', '--become: выполнять задачи с повышением прав'); sw('askVault', 'пароль vault', 'Спросить пароль Ansible Vault (заменяет vault_password_file из ansible.cfg)'); sw('askBecome', 'пароль sudo', 'Спросить пароль для sudo'); sw('askPass', 'пароль SSH (-k)', '--ask-pass: спросить пароль SSH для хостов без ключа'); sw('saveSecrets', 'запомнить пароли', 'Хранить введённые пароли зашифрованно на этом компьютере');
      line(c3, 'Доступ', tg, []);
      const adv = el('details'); adv.open = !!(P.verbosity || P.forks || P.startAt || P.step); const sm = el('summary', '', 'Дополнительно'); sm.style.cssText = 'cursor:pointer;color:var(--muted);font-size:12px'; adv.appendChild(sm); c3.appendChild(adv);
      const ag = el('div'); ag.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:8px;margin-top:8px'; adv.appendChild(ag);
      const vs = el('select'); for (const n of [0, 1, 2, 3, 4]) { const o = el('option', '', n ? 'подробно: -' + 'v'.repeat(n) : 'обычный вывод'); o.value = n; vs.appendChild(o); } vs.value = P.verbosity; vs.onchange = () => { P.verbosity = +vs.value; prev(); }; ag.appendChild(vs);
      const fk = el('input'); fk.placeholder = 'forks (параллельно)'; fk.value = P.forks; fk.oninput = () => { P.forks = fk.value.replace(/\D/g, ''); prev(); }; ag.appendChild(fk);
      const sa = el('input'); sa.placeholder = 'начать с задачи (--start-at-task)'; sa.value = P.startAt; sa.oninput = () => { P.startAt = sa.value.trim(); prev(); }; ag.appendChild(sa);
      { const lb = el('label'); lb.style.cssText = 'display:inline-flex;align-items:center;font-size:13px'; const c = el('input'); c.type = 'checkbox'; c.checked = !!P.step; c.onchange = () => { P.step = c.checked; prev(); }; lb.append(c, document.createTextNode('по шагам (--step)')); ag.appendChild(lb); }
      if (pb.howto.length) { const h = el('select'); h.appendChild(Object.assign(el('option', '', 'Подставить готовую команду из плейбука…'), { value: '' })); pb.howto.forEach((x, i) => { const o = el('option', '', x.slice(0, 110)); o.value = i; h.appendChild(o); }); h.onchange = () => { if (h.value === '') return; const raw = pb.howto[+h.value]; const parsed = AN.parseHowtoLine(raw); if (parsed.tags.length) P.tags = parsed.tags; if (parsed.skipTags.length) P.skipTags = parsed.skipTags; if (parsed.limit) P.limit = parsed.limit; if (parsed.become) P.become = true; if (parsed.askVault) P.askVault = true; if (parsed.askBecome) P.askBecome = true; if (parsed.askPass) P.askPass = true; const needSet = new Set(pb.need || []); const rest = [...parsed.extraVarsFiles.map((f) => '@' + f)]; for (const [k, v] of Object.entries(parsed.extraVars)) { if (needSet.has(k)) P.extraVars[k] = v; else rest.push(k + '=' + v); } if (rest.length) P.extraText = rest.join('\n'); navigator.clipboard.writeText(raw).catch(() => {}); note('Параметры подставлены из примера (проверьте значения токенов и хостов).', 7000); drawRight(); }; h.style.gridColumn = '1 / -1'; ag.appendChild(h); }
      // command and the one action button (its label follows the mode: no separate «Проверить» / «Запустить» that contradict it)
      const pv = el('pre'); pv.id = 'an-prev'; pv.style.cssText = 'background:var(--term);border-radius:8px;padding:8px;margin:0;font-size:12px;white-space:pre-wrap;word-break:break-all'; right.appendChild(pv);
      const br = el('div', 'bar');
      const goB = el('button', 'btn ' + (P.mode === 'run' ? 'danger' : 'primary'), P.mode === 'run' ? '::play Запустить' : P.mode === 'checkdiff' ? '::check Проверить с diff' : '::check Проверить'); goB.onclick = () => go();
      const toolsB = el('button', 'btn', '::more Инструменты'); toolsB.onclick = () => desktop.Menu.popup([
        { label: 'Проверить синтаксис', icon: 'check', hint: '--syntax-check', click: () => tool('syntax') }, { label: 'Lint', icon: 'alert', hint: 'ansible-lint', click: () => tool('lint') },
        { type: 'separator' }, { label: 'Все теги плейбука и ролей', icon: 'list', hint: '--list-tags', click: () => tool('tags') }, { label: 'На каких хостах выполнится', icon: 'server', hint: '--list-hosts', click: () => tool('hosts') }, { label: 'Граф inventory', icon: 'layout', enabled: !!invData, click: () => tool('graph') },
      ]).catch(() => {});
      br.append(goB, toolsB); right.appendChild(br);
      const out = el('div'); out.id = 'an-out'; out.style.cssText = 'display:flex;flex-direction:column;gap:6px'; right.appendChild(out); prev();
    }
    function prev() { const e = right.querySelector('#an-prev'); if (!e) return; try { e.textContent = AN.shellLine(argvNow()); } catch (x) { e.textContent = 'Ошибка параметров: ' + x.message; } }
    async function pickInventories() {
      if (!scan.invs.length) return note('В репозитории не найдено inventory (ищу inventories/*/hosts*, *.ini).', 8000);
      const sel = new Set(invSel); for (const i of scan.invs) await parseInv(i.rel);
      const res = await modal((b2, c2) => {
        b2.appendChild(el('div', 'od-title', 'Inventory'));
        b2.appendChild(el('div', 'od-sub', 'Можно отметить несколько или ни одного' + (scan.cfgInv ? ' (тогда возьмётся inventory из ansible.cfg: ' + scan.cfgInv + ')' : '') + '. Хосты и группы выбираются следующим шагом.'));
        const q = el('input'); q.placeholder = 'Поиск inventory'; b2.appendChild(q);
        const lst = el('div', 'panel'); lst.style.cssText = 'max-height:52vh;overflow:auto'; b2.appendChild(lst);
        const draw = () => { lst.textContent = ''; const f = q.value.toLowerCase(); const byDir = new Map(); for (const i of scan.invs) { if (f && !i.rel.toLowerCase().includes(f)) continue; const d = i.rel.split('/').slice(0, -2).join('/') || i.rel.split('/')[0]; if (!byDir.has(d)) byDir.set(d, []); byDir.get(d).push(i); }
          for (const [d, items] of byDir) { if (byDir.size > 1) lst.appendChild(el('div', 'n', d)).style.cssText = 'font-size:11px;color:var(--faint);padding:6px 6px 2px;text-transform:uppercase;letter-spacing:.3px'; for (const i of items) { const inv = invCache[i.rel]; const hosts = inv ? Object.keys(inv.hostVars).length : 0; const gs = inv ? AN.topGroups(inv) : []; lst.appendChild(chkRow(invLabel(i.rel), (inv ? hosts + ' хост.' + (gs.length ? ' · группы: ' + gs.slice(0, 8).join(', ') + (gs.length > 8 ? ' …' : '') : '') : 'не читается') + '  ·  ' + i.rel, sel.has(i.rel) ? 'on' : 'off', (v) => { if (v) sel.add(i.rel); else sel.delete(i.rel); draw(); })); } }
          if (!lst.children.length) lst.appendChild(el('div', 'od-sub', 'Ничего не найдено'));
          cnt.textContent = sel.size ? 'Выбрано: ' + sel.size : 'Ничего не выбрано'; };
        const ft = el('div', 'od-foot'); const cnt = el('span', 'n'); cnt.style.cssText = 'margin-right:auto;color:var(--muted);align-self:center'; const none = el('button', 'btn', 'Снять все'); none.onclick = () => { sel.clear(); draw(); }; const c = el('button', 'btn', 'Отмена'); c.onclick = () => c2(null); const ok = el('button', 'btn primary', 'Готово'); ok.onclick = () => c2([...sel]); ft.append(cnt, none, c, ok); b2.appendChild(ft);
        q.oninput = draw; draw(); setTimeout(() => q.focus(), 0);
      }, 640);
      if (!res) return; await setInv(scan.invs.map((i) => i.rel).filter((r) => res.includes(r)));
      if (res.length && !getTarget() && !pb.local) pickHosts();
    }
    async function pickHosts() {
      if (!invData) {
        const hv = hostVar();
        const v = await dialog({ title: hv ? 'Хосты и группы (-e ' + hv + '=…)' : 'Хосты и группы (--limit)', text: 'Inventory не выбран, поэтому список показать не из чего. Введите имена или шаблон через запятую, например web*,!web3. Чтобы выбирать галочками, сначала отметьте inventory.', value: getTarget(), ok: 'Готово' });
        if (v !== null) { setTarget(v.split(',').map((x) => x.trim()).filter(Boolean).join(',')); drawRight(); } return;
      }
      const hv = hostVar();
      const curTarget = getTarget();
      const sel = new Set(curTarget ? curTarget.split(',').filter(Boolean) : []); const open = new Set(); const markers = acfg().prodMarkers;
      const res = await modal((b2, c2) => {
        b2.style.cssText += ';min-height:60vh';
        b2.appendChild(el('div', 'od-title', 'Хосты и группы'));
        const q = el('input'); q.placeholder = 'Поиск хоста или группы'; b2.appendChild(q);
        const selRow = el('div', 'chips'); b2.appendChild(selRow);
        if (invSel.length > 1) b2.appendChild(el('div', 'od-sub', 'Выбрано несколько inventory. Группа с одинаковым именем отмечается во всех сразу: так работает --limit.')).style.fontSize = '12px';
        const lst = el('div', 'panel'); lst.style.cssText = 'max-height:52vh;overflow:auto;flex:1'; b2.appendChild(lst);
        const coveredBy = (h, inv) => AN.groupsOf(inv, h).length && [...sel].some((t) => inv.groups[t] && AN.groupHosts(inv, t).includes(h));
        const hostSt = (h, inv) => (sel.has(h) || coveredBy(h, inv) ? 'on' : 'off');
        const groupSt = (g, inv) => { if (sel.has(g)) return 'on'; const hs = AN.groupHosts(inv, g); const n = hs.filter((h) => hostSt(h, inv) === 'on').length; return n === 0 ? 'off' : n === hs.length ? 'on' : 'part'; };
        const toggleGroup = (g, inv, v) => { const hs = AN.groupHosts(inv, g); if (v) { sel.add(g); for (const h of hs) sel.delete(h); for (const c of inv.groups[g].children) sel.delete(c); } else { sel.delete(g); for (const t of [...sel]) if (inv.groups[t] && AN.groupHosts(inv, t).every((h) => hs.includes(h))) sel.delete(t); for (const h of hs) sel.delete(h); } };
        const toggleHost = (h, inv, v) => {
          if (v) { sel.add(h); return; }
          sel.delete(h);
          // the host was on because a whole group is selected: keep the rest of that group as single hosts
          for (const t of [...sel]) if (inv.groups[t] && AN.groupHosts(inv, t).includes(h)) { sel.delete(t); for (const x of AN.groupHosts(inv, t)) if (x !== h) sel.add(x); }
        };
        const prodDot = (h, inv) => AN.isProd({ name: h, tags: ((state.hosts[h] || {}).tags) || [] }, AN.groupsOf(inv, h), markers);
        const draw = () => {
          lst.textContent = ''; const f = q.value.trim().toLowerCase();
          for (const rel of invSel) {
            const inv = invCache[rel]; if (!inv) continue;
            if (invSel.length > 1) { const hd = el('div', '', invLabel(rel)); hd.style.cssText = 'font-size:11px;color:var(--faint);padding:8px 6px 2px;text-transform:uppercase;letter-spacing:.3px;position:sticky;top:-6px;background:var(--panel);z-index:1'; lst.appendChild(hd); }
            const matchG = (g, seen = new Set()) => { if (seen.has(g)) return false; seen.add(g); return g.toLowerCase().includes(f) || inv.groups[g].hosts.some((h) => h.toLowerCase().includes(f)) || inv.groups[g].children.some((c) => matchG(c, seen)); };
            const groupRow = (g, depth, seen) => {
              if (seen.has(g) || (f && !matchG(g))) return; seen = new Set([...seen, g]);
              const G = inv.groups[g]; const n = AN.groupHosts(inv, g).length; const isOpen = !!f || open.has(rel + '|' + g);
              const ch = el('button', 'btn small ghost', isOpen ? '▾' : '▸'); ch.style.cssText = 'min-height:20px;padding:0 6px'; ch.onclick = (e) => { e.preventDefault(); e.stopPropagation(); const k = rel + '|' + g; if (open.has(k)) open.delete(k); else open.add(k); draw(); };
              const r = chkRow(g, null, groupSt(g, inv), (v) => { toggleGroup(g, inv, v); draw(); }, [el('span', 'n', n + ' хост.')]); r.firstChild.before(ch); r.style.paddingLeft = 4 + depth * 18 + 'px'; r.querySelector('.t').style.fontWeight = '600';
              lst.appendChild(r);
              if (!isOpen) return;
              for (const c of G.children) groupRow(c, depth + 1, seen);
              for (const h of G.hosts) { if (f && !h.toLowerCase().includes(f) && !g.toLowerCase().includes(f)) continue; const hv = inv.hostVars[h] || {}; const hr = chkRow(h, hv.ansible_host || hv.ansible_ssh_host || null, hostSt(h, inv), (v) => { toggleHost(h, inv, v); draw(); }, [prodDot(h, inv) ? el('span', 'tag prod', 'prod') : null]); hr.style.paddingLeft = 34 + (depth + 1) * 18 + 'px'; lst.appendChild(hr); }
            };
            for (const g of AN.topGroups(inv)) groupRow(g, 0, new Set());
            const loose = (inv.groups.ungrouped || { hosts: [] }).hosts.filter((h) => !f || h.toLowerCase().includes(f));
            for (const h of loose) lst.appendChild(chkRow(h, 'без группы', hostSt(h, inv), (v) => { toggleHost(h, inv, v); draw(); }));
          }
          if (!lst.children.length) lst.appendChild(el('div', 'od-sub', 'Ничего не найдено'));
          selRow.textContent = ''; if (!sel.size) selRow.appendChild(el('span', 'n', hv ? 'Ничего не отмечено: переменная ' + hv + ' останется пустой.' : 'Ничего не отмечено: плейбук пойдёт на все хосты inventory.')).style.cssText = 'font-size:12px;color:var(--warn)';
          for (const t of sel) { const s = el('button', 'btn small', t + '  ×'); s.title = 'Убрать'; s.onclick = () => { sel.delete(t); draw(); }; selRow.appendChild(s); }
          const total = new Set([...sel].flatMap((t) => (invData.groups[t] ? AN.groupHosts(invData, t) : [t]))).size; cnt.textContent = sel.size ? 'Хостов: ' + total : '';
        };
        const ft = el('div', 'od-foot'); const cnt = el('span', 'n'); cnt.style.cssText = 'margin-right:auto;color:var(--muted);align-self:center';
        const man = el('button', 'btn', 'Ввести шаблон…'); man.title = 'Шаблон --limit вручную, например web*,!web3'; man.onclick = async () => { const v = await dialog({ title: 'Шаблон --limit', text: 'Имена, группы и шаблоны через запятую: web*, db:&prod, !web3.', value: [...sel].join(','), ok: 'Готово' }); if (v === null) return; sel.clear(); for (const t of v.split(',').map((x) => x.trim()).filter(Boolean)) sel.add(t); draw(); };
        const none = el('button', 'btn', hv ? 'Снять все' : 'Все хосты'); none.title = hv ? 'Очистить ' + hv : 'Снять отметки: без --limit'; none.onclick = () => { sel.clear(); draw(); };
        const c = el('button', 'btn', 'Отмена'); c.onclick = () => c2(null); const ok = el('button', 'btn primary', 'Готово'); ok.onclick = () => c2([...sel]); ft.append(cnt, man, none, c, ok); b2.appendChild(ft);
        q.oninput = draw; draw(); setTimeout(() => q.focus(), 0);
      }, 760);
      if (res) { setTarget(res.join(',')); drawRight(); }
    }
    async function pickTags() {
      const res = await modal((b2, c2) => {
        const inc = new Set(P.tags), skip = new Set(P.skipTags);
        b2.appendChild(el('div', 'od-title', 'Теги'));
        b2.appendChild(el('div', 'od-sub', 'Галочка: выполнить только задачи с этими тегами. «Пропустить»: выполнить всё, кроме них. Ничего не отмечено: все задачи.'));
        const bar = el('div', 'bar'); const q = el('input'); q.placeholder = 'Поиск тега'; q.style.flex = '1'; const load = el('button', 'btn', '::refresh Теги из ролей'); load.title = 'ansible-playbook --list-tags: добавит теги, которые объявлены внутри ролей'; bar.append(q, load); b2.appendChild(bar);
        const lst = el('div', 'panel'); lst.style.cssText = 'max-height:50vh;overflow:auto'; b2.appendChild(lst);
        const SPECIAL = { always: 'выполняется всегда, если её не пропустить', never: 'выполняется только если её отметить' };
        const draw = () => {
          lst.textContent = ''; const f = q.value.trim().toLowerCase(); const all = [...new Set([...pb.tags, ...extraTags, ...inc, ...skip])].sort();
          for (const t of all) {
            const info = (pb.tagInfo && pb.tagInfo[t]) || []; const desc = SPECIAL[t] || (info.length ? info.join(' · ') : (pb.tags.includes(t) ? '' : 'объявлен в роли'));
            if (f && !(t + ' ' + desc).toLowerCase().includes(f)) continue;
            const sk = el('button', 'btn small ' + (skip.has(t) ? 'danger' : 'ghost'), skip.has(t) ? 'пропускается' : 'пропустить'); sk.onclick = (e) => { e.preventDefault(); e.stopPropagation(); if (skip.has(t)) skip.delete(t); else { skip.add(t); inc.delete(t); } draw(); };
            const r = chkRow(t, desc, inc.has(t) ? 'on' : 'off', (v) => { if (v) { inc.add(t); skip.delete(t); } else inc.delete(t); draw(); }, [sk]); r.querySelector('.t div').className = 'mono'; lst.appendChild(r);
          }
          if (!lst.children.length) lst.appendChild(el('div', 'od-sub', all.length ? 'Ничего не найдено' : 'В плейбуке тегов нет. Нажмите «Теги из ролей», чтобы спросить ansible.'));
        };
        load.onclick = async () => { load.disabled = true; load.textContent = 'Спрашиваю ansible…'; const r = await ansibleExec(AN.listTagsArgv({ playbook: pb.rel, inventory: invSel, extraVars: Object.fromEntries(Object.entries(P.extraVars).filter(([, v]) => v !== '')) })); const got = AN.parseListTags(r.out + '\n' + r.err); load.disabled = false; load.innerHTML = IC.svg('refresh', 15) + '<span>Теги из ролей</span>'; if (!got.length) return note('ansible не вернул теги: ' + (firstLine(r.err || r.out) || 'пусто'), 9000); extraTags = [...new Set([...extraTags, ...got])]; draw(); };
        const ft = el('div', 'od-foot'); const none = el('button', 'btn', 'Все задачи'); none.onclick = () => { inc.clear(); skip.clear(); draw(); }; const c = el('button', 'btn', 'Отмена'); c.onclick = () => c2(null); const ok = el('button', 'btn primary', 'Готово'); ok.onclick = () => c2({ tags: [...inc], skip: [...skip] }); ft.append(none, c, ok); b2.appendChild(ft);
        q.oninput = draw; draw(); setTimeout(() => q.focus(), 0);
      }, 680);
      if (res) { P.tags = res.tags; P.skipTags = res.skip; drawRight(); }
    }
    function hostsForPolicy() { if (pb && pb.local && !showLocalInv) return []; const hv = hostVar(); return AN.hostsForPolicy(invData, P.limit || (hv ? P.extraVars[hv] : ''), (n) => (n && (state.hosts[n] || Object.values(state.hosts).find((h) => h.hostName === n))) || null, acfg().prodMarkers); }
    function showRaw(t) { t = AN.stripTerminal(t); lastOut = t; const o = right.querySelector('#an-out') || right; o.textContent = ''; const hints = AN.explainFailure(t); if (hints.length) { const hb = el('div'); hb.style.cssText = 'border:1px solid var(--warn);border-radius:8px;padding:8px;line-height:1.5;font-size:13px;margin-bottom:6px'; hb.appendChild(el('b', '', 'Что это значит')); for (const x of hints) hb.appendChild(el('div', '', x)); o.appendChild(hb); } const pre = el('pre'); pre.style.cssText = 'background:var(--term);border-radius:8px;padding:8px;margin:0;font-size:12px;max-height:36vh;overflow:auto;white-space:pre-wrap'; pre.textContent = t || 'Пусто.'; o.appendChild(pre); }
    function showResult(t) {
      t = AN.stripTerminal(t); lastOut = t; const o = right.querySelector('#an-out') || right; o.textContent = ''; const r = AN.parseOutput(t); const hints = AN.explainFailure(t); if (hints.length) { const hb = el('div'); hb.style.cssText = 'border:1px solid var(--warn);border-radius:8px;padding:8px;line-height:1.5;font-size:13px'; hb.appendChild(el('b', '', 'Что это значит')); for (const x of hints) hb.appendChild(el('div', '', x)); o.appendChild(hb); } const tabs = el('div', 'seg2'); tabs.style.alignSelf = 'flex-start'; const area = el('div'); o.append(tabs, area);
      const raw = () => { area.textContent = ''; const f = el('input'); f.placeholder = 'Фильтр по тексту'; f.style.marginBottom = '6px'; const pre = el('pre'); pre.style.cssText = 'background:var(--term);border-radius:8px;padding:8px;margin:0;font-size:12px;max-height:46vh;overflow:auto;white-space:pre-wrap'; const paint = () => { pre.textContent = t.split(/\r?\n/).filter((l) => !f.value || l.toLowerCase().includes(f.value.toLowerCase())).join('\n'); }; f.oninput = paint; paint(); area.append(f, pre); };
      const col = { ok: 'var(--accent)', changed: 'var(--warn)', failed: 'var(--err)', unreachable: 'var(--err)', skipped: 'var(--faint)' };
      const st = () => { area.textContent = ''; if (r.errors.length) { const e = el('div'); e.style.cssText = 'border:1px solid var(--err);border-radius:8px;padding:6px'; e.appendChild(el('b', '', 'Ошибки (' + r.errors.length + ')')); for (const x of r.errors) e.appendChild(el('div', 'n', x.host + ' · ' + x.task + ' · ' + x.detail.slice(0, 160))); area.appendChild(e); }
        const tb = el('table'); tb.style.cssText = 'font-size:12px;border-collapse:collapse'; tb.innerHTML = '<tr><th align=left>Хост</th><th>ok</th><th>changed</th><th>failed</th><th>unreach.</th><th>skipped</th></tr>'; for (const [h, v] of Object.entries(r.recap)) { const tr = el('tr'); tr.innerHTML = '<td>' + esc(h) + '</td><td align=center style="color:' + col.ok + '">' + v.ok + '</td><td align=center style="color:' + col.changed + '">' + v.changed + '</td><td align=center style="color:' + (v.failed ? col.failed : '') + '">' + v.failed + '</td><td align=center style="color:' + (v.unreachable ? col.failed : '') + '">' + v.unreachable + '</td><td align=center>' + v.skipped + '</td>'; tb.appendChild(tr); } area.appendChild(tb);
        for (const pl of r.plays) for (const tk of pl.tasks) { const row = el('div'); row.style.cssText = 'font-size:12px'; row.appendChild(el('span', '', tk.name + '  ')); for (const x of tk.results) { const s = el('span', 'tag', x.host + ':' + x.status); s.style.color = col[x.status]; row.appendChild(s); } area.appendChild(row); } };
      const views = [['Структура', st], ['Лог', raw]]; const btns = []; for (const [t2, f] of views) { const b = el('button', '', t2); b.onclick = () => { btns.forEach((x) => x.classList.remove('on')); b.classList.add('on'); f(); }; tabs.appendChild(b); btns.push(b); } if (r.finished) btns[0].click(); else btns[1].click();
      try { o.scrollIntoView({ block: 'end' }); } catch (e) { /* ignore */ }
    }
    async function editPlaybook() { if (!pb) return; const file = joinP(repo.path, ...pb.rel.split('/')); let t; try { t = await desktop.fs.readFile(file, 'utf8'); } catch (e) { return note('Файл не читается: ' + e.message, 8000); } await editTextDialog({ title: 'Правка: ' + pb.rel, text: t, name: pb.rel, hint: 'Изменения видны в git: откат делает git.', blame: () => localGitBlame(file), extraCheck: async () => [], save: async (val) => { await desktop.fs.writeFile(file, val, 'utf8'); const r = await ansibleExec(AN.syntaxArgv({ playbook: pb.rel, inventory: invSel, extraVars: Object.fromEntries(Object.entries(P.extraVars).filter(([, v]) => v !== '')) })); const bad = /ERROR|error/i.test(r.out + r.err) && !/playbook: /.test(r.out); note(bad ? 'Сохранено, но ansible --syntax-check ругается: ' + firstLine(r.out + r.err) : 'Сохранено. Синтаксис ansible: ок', 12000); return true; } }); scan = await ansibleScan(repo.path); pb = scan.playbooks.find((x) => x.rel === pb.rel) || pb; drawRight(); }
    async function tool(kind) {
      if (!pb) return; const o = right.querySelector('#an-out'); o.textContent = 'Выполняю…'; const prm = params(); const p = { playbook: prm.playbook, inventory: prm.inventory, limit: prm.limit, extraVars: prm.extraVars };
      if (kind === 'graph') { if (!invData) return showRaw('Не выбран inventory.'); return showRaw(AN.graph(invData)); }
      const argv = kind === 'syntax' ? AN.syntaxArgv(p) : kind === 'lint' ? AN.lintArgv(p) : kind === 'tags' ? AN.listTagsArgv(p) : AN.listHostsArgv(p); const r = await ansibleExec(argv); const text = (r.out + r.err).trim(); if (kind === 'tags') { const got = AN.parseListTags(text); if (got.length) { extraTags = [...new Set([...extraTags, ...got])]; } } showRaw(text);
    }
    async function go() {
      if (!pb) return; const prm = params();
      let argv; try { argv = AN.buildArgv(Object.assign({}, prm, { askVault: false, askBecome: false })); } catch (e) { return note(e.message, 8000); }
      const hs = hostsForPolicy(); const pol = AN.runPolicy(prm, hs, lastCheck, Date.now()); const unk = hs.filter((h) => !h.known).length; const lines = ['Команда: ' + AN.shellLine(argv), ...(unk ? ['⚠ Хостов не из вашего списка SSH: ' + unk + ' (prod определяю по именам и группам: ' + (acfg().prodMarkers || AN.DEFAULT_PROD).join(', ') + ')'] : []), 'Хосты: ' + (prm.localOnly && !prm.limit ? 'этот компьютер (localhost)' : (hs.map((h) => h.name).slice(0, 12).join(', ') || (invData ? 'все из inventory' : 'неизвестно (inventory не прочитан, список определит ansible)')) + (hs.length > 12 ? ' …(' + hs.length + ')' : ''))];
      if (prm.mode === 'run') {
        if (prm.localOnly && !hs.length) { if (!(await confirmBox('Запустить локальный плейбук?', [...lines, 'Изменения применятся на этом компьютере (или в контейнере запуска).'], 'Запустить'))) return; }
        else { if (pol.needs.includes('nolimit') && !(await confirmBox('Запуск без --limit', [...lines, 'Это затронет ВСЕ хосты inventory.'], 'Да, на всех'))) return; if (pol.needs.includes('check-or-type-prod')) { const w = await dialog({ title: 'Prod без проверки', text: lines.join('\n') + '\nНа prod сначала нужен успешный check с теми же параметрами. Чтобы запустить без него, введите prod.', value: '', ok: 'Запустить', danger: true }); if (!w || w.trim() !== 'prod') return; journal('USER-ANSIBLE run-prod-without-check ' + AN.shellLine(argv).slice(0, 300)); } else { const pf = ACT.preflight(prm, hs, pol, lastCheck, AN.shellLine(argv), Date.now(), { inventoryRead: !!invData }); if (!(await confirmBox(pf.level === 'danger' ? '⚠ PROD: запуск без проверки' : pf.prod.length ? 'Запуск затронет prod (' + pf.prod.length + ')' : 'Запустить плейбук?', pf.lines, 'Запустить'))) return; } }
        journal('USER-ANSIBLE run ' + AN.shellLine(argv).slice(0, 300));
      }
      const o = right.querySelector('#an-out'); o.textContent = 'Запускаю…'; let sec; const runner = await ansibleRunner(repo.path);
      try { sec = await ansibleSecrets(repo, P, runner.kind); } catch (e) { o.textContent = ''; return note(e.message, 9000); }
      runner.vaultFile = sec.vaultFile; runner.vaultPath = sec.vaultPath;
      const full = argv.concat(sec.extra); let text = ''; let last = 0;
      const stopBtn = el('button', 'btn', '::stop Остановить'); const st0 = ansibleStream(runner, full, repo.path, (t) => { text = t; if (Date.now() - last > 700) { last = Date.now(); showResult(text); o.prepend(stopBtn); } });
      stopBtn.onclick = async () => { if (prm.mode === 'run' && hs.some((h) => h.tags.includes('prod')) && !(await confirmBox('Остановить запуск на PROD?', ['Остановка посреди раскатки может оставить хосты в разных состояниях.'], 'Остановить'))) return; st0.kill(); };
      o.textContent = ''; o.appendChild(stopBtn);
      let r; try { r = await st0.done; } finally { await sec.cleanup(); } text = AN.stripTerminal(r.text); const stopped = r.code && r.code !== 0 && !AN.parseOutput(text).finished; showResult(text + (stopped ? '\n\n[запуск завершился с кодом ' + r.code + ']' : '')); const res = AN.parseOutput(text);
      if (prm.mode !== 'run') lastCheck = { params: Object.assign({}, prm, { mode: 'check' }), ok: res.finished && !res.failed, at: Date.now() };
      const h = await ansibleHistory(); h.push(AN.historyEntry(prm, hs.map((x) => x.name), res, text, Date.now(), 'вы')); await ansibleSaveHistory(h).catch(() => {});
    }
    async function replay(e, asCheck) {
      pb = scan.playbooks.find((x) => x.rel === e.params.playbook) || pb; if (!pb) return note('Плейбука «' + e.params.playbook + '» больше нет.', 7000);
      const rp = AN.replayParams(e.params); const inv = [].concat(rp.inventory || []).filter((r) => scan.invs.some((i) => i.rel === r)); delete rp.inventory; delete rp.localOnly; delete rp.playbook; delete rp.hostsVar;
      const needSet = new Set(pb.need || []); const rest = []; const kept = {};
      for (const [k, v] of Object.entries(rp.extraVars || {})) { if (needSet.has(k)) kept[k] = v; else rest.push(k + '=' + v); }
      rp.extraVars = kept;
      Object.assign(P, rp, { extraText: rest.join('\n') }, asCheck ? { mode: 'check' } : {}); P.limit = [].concat(P.limit || []).join(','); await setInv(inv); drawLeft();
    }
    async function historyView() {
      const all = (await ansibleHistory()).reverse(); right.textContent = ''; const hd = el('div', 'bar'); hd.appendChild(el('b', '', 'История запусков (30 дней)')).style.fontSize = '15px'; const back = el('button', 'btn small ghost', '::left К плейбуку'); back.onclick = () => drawRight(); const sp3 = el('span'); sp3.style.flex = '1'; hd.append(sp3, back); right.appendChild(hd);
      const bar = el('div'); bar.classList.add('bar'); const q = el('input'); q.placeholder = 'Плейбук, хост, --limit'; q.style.flex = '1'; q.setAttribute('aria-label', 'Фильтр истории');
      const lbl = el('label'); lbl.style.cssText = 'display:inline-flex;align-items:center;font-size:13px'; const ef = el('input'); ef.type = 'checkbox'; lbl.append(ef, document.createTextNode('только с ошибками'));
      const by = el('select'); for (const [v, l] of [['', 'кто: все'], ['вы', 'вы'], ['Claude', 'Claude']]) { const o = el('option', '', l); o.value = v; by.appendChild(o); }
      bar.append(q, lbl, by); right.appendChild(bar); const list = el('div'); list.style.cssText = 'display:flex;flex-direction:column;gap:4px'; right.appendChild(list); const o = el('div'); o.id = 'an-out'; right.appendChild(o);
      const draw = () => {
        const h = AN.filterHistory(all, { q: q.value, onlyFailed: ef.checked, by: by.value }); list.textContent = '';
        if (!h.length) list.appendChild(el('div', 'n', all.length ? 'Ничего не найдено.' : 'Пусто.'));
        h.forEach((e) => {
          const r = el('div'); r.style.cssText = 'display:flex;gap:8px;align-items:center;font-size:12px;flex-wrap:wrap;padding:4px 6px;border-radius:6px;border:1px solid var(--line)';
          const st = el('span', '', (e.failed ? 'ОШИБКА' : 'ok')); st.style.cssText = 'min-width:56px;color:' + (e.failed ? 'var(--err)' : 'var(--accent)');
          const lim = [].concat(e.params.limit || []).join(',');
          const hv = e.params.hostsVar; const hvVal = hv && e.params.extraVars ? e.params.extraVars[hv] : '';
          const scope = (hvVal ? '  -e ' + hv + '=' + hvVal : '') + (lim ? '  --limit ' + lim : '');
          r.append(st, el('span', '', new Date(e.at).toLocaleString() + '  ' + e.params.playbook + '  [' + e.params.mode + ']  changed=' + e.changed + '  хостов: ' + (e.hosts || []).length + scope + '  · ' + (e.by || 'вы')));
          const sp4 = el('span'); sp4.style.flex = '1'; r.appendChild(sp4);
          const b = el('button', 'btn small', 'Лог'); b.onclick = () => showResult(e.log);
          const c = el('button', 'btn small', 'Повторить'); c.title = 'Подставить параметры (значения скрытых переменных придётся ввести заново)'; c.onclick = () => replay(e, false);
          const ck = el('button', 'btn small', 'Как проверку'); ck.title = 'Те же параметры, но только проверка'; ck.onclick = () => replay(e, true);
          r.append(b, c, ck);
          const prv = all.slice(all.indexOf(e) + 1).find((x) => x.params.playbook === e.params.playbook);
          if (prv) { const d = el('button', 'btn small', 'Сравнить с прошлым'); d.onclick = () => { const cmp = AN.compareRuns(AN.parseOutput(prv.log), AN.parseOutput(e.log)); showRaw(cmp.map((x) => x.host + ': было ' + (x.before ? 'ok=' + x.before.ok + ' ch=' + x.before.changed + ' fail=' + x.before.failed : 'нет') + '  →  стало ' + (x.after ? 'ok=' + x.after.ok + ' ch=' + x.after.changed + ' fail=' + x.after.failed : 'нет')).join('\n')); }; r.appendChild(d); }
          list.appendChild(r);
        });
      };
      q.oninput = draw; ef.onchange = draw; by.onchange = draw; draw();
    }
    rescan().then(() => { if (!(pre && pre.playbook)) return; const p = scan.playbooks.find((x) => x.rel === pre.playbook); if (!p) { right.textContent = ''; right.appendChild(el('div', 'n', 'Файл «' + pre.playbook + '» не похож на плейбук верхнего уровня (ищу playbook*.yml и playbooks/). Выберите плейбук слева.')); return; } pb = p; P.tags = []; P.extraVars = {}; for (const v of p.need) P.extraVars[v] = ''; if (p.need.length && P.limit) P.extraVars[p.need[0]] = P.limit; drawLeft(); drawRight(); if (pre.autoCheck && !p.need.length) { P.mode = 'checkdiff'; drawRight(); go(); } else if (pre.autoCheck) note('Плейбуку нужны переменные (' + p.need.join(', ') + '): заполните и нажмите «Проверить».', 9000); });
  }, 1180);
}

/* ---------- Text editor window: validation before saving, optional «who changed this line» (git blame) ---------- */
// One text file (host file over ssh, playbook): Monaco in the app, plain textarea elsewhere. Same checks, secret warning and optional blame.
async function editTextDialog(o) {
  const monaco = desktop.shell ? await loadMonaco() : null; if (!monaco) return editTextPlain(o);
  const { title, text, name, blame, save, extraCheck, hint } = o;
  return modal((b2, c2) => {
    b2.style.cssText += ';height:84vh;max-height:84vh;overflow:hidden';
    const hd = el('div'); hd.style.cssText = 'display:flex;justify-content:space-between;gap:8px'; hd.appendChild(el('b', '', title)); const row0 = el('div'); row0.classList.add('bar'); const bl = el('button', 'btn', 'Автор строки: вкл'); if (!blame) bl.style.display = 'none'; row0.append(bl, el('span', 'n', hint || '')); b2.append(hd, row0);
    const host = el('div'); host.style.cssText = 'flex:1;min-height:0;border:1px solid var(--line2);border-radius:8px'; const prob = el('div'); prob.style.cssText = 'font-size:12px;max-height:16vh;overflow:auto'; b2.append(host, prob);
    const model = monaco.editor.createModel(text, ED.languageFor(name), monaco.Uri.parse('inmemory://edit/' + Date.now() + '/' + String(name).replace(/^\/+/, ''))); const ed = monaco.editor.create(host, { model, theme: monacoTheme(), automaticLayout: true, fontSize: DZ.clampSize(D().edit.size), fontFamily: DZ.monoCss(D().edit.family), fontLigatures: false, tabSize: 2, insertSpaces: true, detectIndentation: false, minimap: { enabled: false }, renderWhitespace: 'boundary', scrollBeyondLastLine: false, quickSuggestions: { other: true, strings: true, comments: false } });
    let rows = []; let deco = []; let on = true; if (blame) blame().then((r) => { rows = r || []; showB(); }).catch(() => {});
    const showB = () => { const p = ed.getPosition(); const r = on && p ? rows.find((x) => x.line === p.lineNumber) : null; const mc = model.getLineMaxColumn(p ? p.lineNumber : 1); deco = ed.deltaDecorations(deco, r && r.hash && !/^0+$/.test(r.hash) ? [{ range: new monaco.Range(p.lineNumber, mc, p.lineNumber, mc), options: { afterContentClassName: afterCls('blame', r.author + ', ' + relAge(r.time) + ' · ' + (r.summary || '').slice(0, 80)) } }] : []); };
    ed.onDidChangeCursorPosition(showB); bl.onclick = () => { on = !on; bl.textContent = 'Автор строки: ' + (on ? 'вкл' : 'выкл'); showB(); };
    let t = null; const draw = () => { const ms = monaco.editor.getModelMarkers({ resource: model.uri }).sort((a, z) => a.startLineNumber - z.startLineNumber); prob.textContent = ''; const er = ms.filter((m) => m.severity === monaco.MarkerSeverity.Error).length; const h = el('div', 'n', ms.length ? 'Проблемы: ' + er + ' ошибок, ' + (ms.length - er) + ' предупреждений' : '✓ Замечаний нет'); h.style.color = ms.length ? (er ? '#ff8a80' : '#e6c07b') : '#4cc9b0'; prob.appendChild(h); for (const m of ms.slice(0, 30)) { const d = el('div', '', (m.severity === monaco.MarkerSeverity.Error ? '✖ ' : '⚠ ') + m.startLineNumber + ': ' + m.message); d.style.cssText = 'cursor:pointer;color:' + (m.severity === monaco.MarkerSeverity.Error ? '#ff8a80' : '#e6c07b'); d.onclick = () => { ed.revealLineInCenter(m.startLineNumber); ed.setPosition({ lineNumber: m.startLineNumber, column: 1 }); ed.focus(); }; prob.appendChild(d); } };
    const diagnose = async () => { const v = model.getValue(); let is = VAL.check(name, v).filter((i) => !(yamlOn && /\.ya?ml$/.test(name) && /повторяется/.test(i.msg))).map((i) => ({ line: i.line, level: i.level, msg: i.msg, source: 'ops-deck' })); if (/\.ya?ml$/.test(name) && !yamlOn) is = is.concat(ED.yamlDiagnostics(v, (x, op) => window.jsyaml.load(x, op))); if (extraCheck) { try { is = is.concat(await extraCheck(v)); } catch (e) { /* optional */ } } if (!ED.isSecretFile(name, v)) is = is.concat(ED.findSecrets(v)); monaco.editor.setModelMarkers(model, 'opsdeck', is.map((i) => ({ startLineNumber: i.line, endLineNumber: i.line, startColumn: 1, endColumn: 200, message: i.msg, source: i.source, severity: i.level === 'error' ? monaco.MarkerSeverity.Error : monaco.MarkerSeverity.Warning }))); draw(); };
    model.onDidChangeContent(() => { clearTimeout(t); t = setTimeout(diagnose, 400); }); monaco.editor.onDidChangeMarkers((us) => { if (us.some((u) => u.toString() === model.uri.toString())) draw(); }); diagnose();
    const fin = (v) => { clearTimeout(t); ed.dispose(); model.dispose(); c2(v); };
    const rowb = el('div'); rowb.classList.add('od-foot'); const no = el('button', 'btn', 'Закрыть без сохранения'); no.onclick = () => fin(null); const ok = el('button', 'btn primary', 'Сохранить');
    const doSave = async () => { const v = model.getValue(); if (v === text) return note('Изменений нет.'); await diagnose(); const ms = monaco.editor.getModelMarkers({ resource: model.uri }); const errs = ms.filter((m) => m.severity === monaco.MarkerSeverity.Error); if (errs.length && !(await confirmBox('В файле есть ошибки (' + errs.length + ')', errs.slice(0, 6).map((m) => 'строка ' + m.startLineNumber + ': ' + m.message), 'Сохранить всё равно'))) return; const secs = ms.filter((m) => m.source === 'secrets'); if (secs.length && cfg().secretsBlock) return void (await confirmBox('Сохранение заблокировано: в файле секреты (' + secs.length + ')', ['Уберите секреты или допишите «# noqa: secret» к ложному срабатыванию.'], 'Понятно')); if (secs.length && !(await confirmBox('В файле похоже на секреты (' + secs.length + ')', secs.slice(0, 6).map((m) => 'строка ' + m.startLineNumber), 'Сохранить всё равно'))) return; if (await save(v)) fin(true); };
    ok.onclick = doSave; ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, doSave); rowb.append(no, ok); b2.appendChild(rowb);
  }, 1100);
}
function editTextPlain({ title, text, name, blame, save, extraCheck, hint }) {
  return modal((b2, c2) => {
    b2.appendChild(el('b', '', title));
    const ta = el('textarea'); ta.value = text; ta.spellcheck = false; ta.style.cssText = 'width:100%;height:46vh;font-family:monospace;font-size:12px;background:var(--term);color:var(--text);border:1px solid var(--line2);border-radius:8px;padding:8px;white-space:pre;tab-size:2';
    ta.addEventListener('keydown', (ev) => { if (ev.key === 'Tab') { ev.preventDefault(); ta.setRangeText('  ', ta.selectionStart, ta.selectionEnd, 'end'); } });
    const top = el('div'); top.classList.add('bar'); const bl = el('button', 'btn', 'Кто менял строки'); if (!blame) bl.style.display = 'none'; const gl = el('button', 'btn', 'Перейти к строке…'); top.append(bl, gl, el('span', 'n', hint || '')); b2.appendChild(top); b2.appendChild(ta);
    const bpane = el('pre'); bpane.style.cssText = 'display:none;max-height:46vh;overflow:auto;background:var(--term);border-radius:8px;padding:8px;margin:0;font-size:12px'; b2.appendChild(bpane);
    const prob = el('div'); prob.style.cssText = 'font-size:12px;max-height:18vh;overflow:auto'; b2.appendChild(prob);
    let issues = []; let timer = null;
    const run = async () => { issues = VAL.check(name, ta.value); if (extraCheck) { try { issues = issues.concat(await extraCheck(ta.value)); } catch (e) { /* optional */ } } prob.textContent = ''; if (!issues.length) { prob.appendChild(el('span', 'n', '✓ Проверка конфига: замечаний нет')).style.color = 'var(--accent)'; return; } for (const i of issues.slice(0, 30)) { const d = el('div', '', (i.level === 'error' ? '✖ ' : '⚠ ') + 'строка ' + i.line + ': ' + i.msg); d.style.cssText = 'cursor:pointer;color:' + (i.level === 'error' ? 'var(--err)' : 'var(--warn)'); d.onclick = () => { const pos = ta.value.split('\n').slice(0, i.line - 1).join('\n').length + (i.line > 1 ? 1 : 0); ta.focus(); ta.setSelectionRange(pos, pos); }; prob.appendChild(d); } };
    ta.oninput = () => { clearTimeout(timer); timer = setTimeout(run, 400); }; run();
    gl.onclick = async () => { const n = parseInt(await dialog({ title: 'Номер строки', text: '', value: '', ok: 'Перейти' }), 10); if (!(n > 0)) return; const pos = ta.value.split('\n').slice(0, n - 1).join('\n').length + (n > 1 ? 1 : 0); ta.focus(); ta.setSelectionRange(pos, pos); };
    bl.onclick = async () => { if (bpane.style.display === 'block') { bpane.style.display = 'none'; ta.style.display = ''; bl.textContent = 'Кто менял строки'; return; } bpane.textContent = 'Читаю git blame…'; bpane.style.display = 'block'; ta.style.display = 'none'; bl.textContent = 'Вернуться к тексту'; const rows = await blame(); bpane.textContent = ''; if (!rows || !rows.length) { bpane.textContent = 'Нет данных: файл не под git или ещё не закоммичен.'; return; } for (const r of rows) { const d = el('div'); d.style.whiteSpace = 'pre'; d.textContent = String(r.line).padStart(4) + '  ' + r.hash + '  ' + (r.author || '').slice(0, 16).padEnd(16) + '  ' + (r.time ? new Date(r.time).toISOString().slice(0, 10) : '          ') + '  │ ' + r.text; d.title = r.summary; bpane.appendChild(d); } };
    const rowb = el('div'); rowb.classList.add('od-foot'); const no = el('button', 'btn', 'Закрыть без сохранения'); no.onclick = () => c2(null); const ok = el('button', 'btn primary', 'Сохранить');
    ok.onclick = async () => { if (ta.value === text) return note('Изменений нет.'); await run(); const errs = issues.filter((i) => i.level === 'error'); if (errs.length && !(await confirmBox('В файле есть ошибки (' + errs.length + ')', errs.slice(0, 6).map((i) => 'строка ' + i.line + ': ' + i.msg), 'Сохранить всё равно'))) return; if (await save(ta.value)) c2(true); };
    rowb.append(no, ok); b2.appendChild(rowb);
  }, 980);
}
async function localGitBlame(file) {
  const dir = file.replace(/[\\/][^\\/]*$/, ''); const r = await runCmd('git', ['-C', dir, 'blame', '--porcelain', '--', file]); return VAL.parseBlame(r.out);
}

/* ---------- Repository editor (Electron): file tree, Monaco, problems inline, completion, git blame and changes, search ---------- */
let monacoP = null; let wsInfo = { roles: [], vars: [], tags: [] };
function loadMonaco() {
  if (!desktop.shell) return Promise.resolve(null);
  if (monacoP) return monacoP;
  monacoP = new Promise((resolve) => {
    const base = new URL('vendor/monaco', location.href).href;
    const s = document.createElement('script'); s.src = base + '/vs/loader.js'; s.onerror = () => resolve(null);
    s.onload = () => {
      window.MonacoEnvironment = { getWorkerUrl: (id, label) => 'data:text/javascript;charset=utf-8,' + encodeURIComponent(label === 'yaml' ? "importScripts('" + new URL('vendor/monaco-yaml/yaml.worker.js', location.href).href + "');" : "self.MonacoEnvironment={baseUrl:'" + base + "/'};importScripts('" + base + "/vs/base/worker/workerMain.js');") };
      window.require.config({ paths: { vs: base + '/vs' } });
      window.require(['vs/editor/editor.main'], async () => { try { registerMonaco(window.monaco); } catch (e) { console.error(e); } try { await loadYaml(window.monaco); } catch (e) { console.error('monaco-yaml', e); yamlOn = false; } resolve(window.monaco); }, () => resolve(null));
    };
    document.head.appendChild(s);
    const st = document.createElement('style'); st.textContent = '.od-err{background:rgba(255,138,128,.10)}.od-warn{background:rgba(230,192,123,.08)}.od-lens-error{color:var(--err);opacity:.85;font-style:italic;margin-left:1.5em}.od-lens-warn{color:var(--warn);opacity:.85;font-style:italic;margin-left:1.5em}.od-blame{color:var(--faint);font-style:italic;margin-left:3em}.od-g-add{border-left:3px solid var(--accent);margin-left:3px}.od-g-mod{border-left:3px solid var(--warn);margin-left:3px}.od-g-del{border-left:3px solid var(--err);margin-left:3px}'; document.head.appendChild(st);
  });
  return monacoP;
}
// Full YAML language service (monaco-yaml) with schemas from SchemaStore bundled in the app; Ansible schemas only in strict mode.
let yamlOn = false; let yamlApi = null;
const loadScript = (src) => new Promise((res, rej) => { const t = document.createElement('script'); t.src = src; t.onload = res; t.onerror = () => rej(new Error('не загрузился ' + src)); document.head.appendChild(t); });
function yamlSchemas() {
  const S = window.__schemas; if (!S) return []; const strict = !!cfg().strictAnsible;
  return S.index.filter((e) => strict || e.group === 'always').map((e) => { let sch = S.files[e.id]; if (e.ref) sch = { $ref: e.ref.startsWith('/') ? '#' + e.ref : e.ref, $defs: sch.$defs, definitions: sch.definitions }; return { uri: 'https://schemastore.local/' + e.id + '.json', fileMatch: e.fileMatch.map((m) => (m.startsWith('**/') || m.startsWith('/') ? m : '**/' + m)), schema: sch }; });
}
async function loadYaml(monaco) {
  await loadScript(new URL('vendor/schemas.js', location.href).href); await loadScript(new URL('vendor/monaco-yaml/index.js', location.href).href);
  if (!window.MonacoYaml || !window.__schemas) throw new Error('нет monaco-yaml или схем');
  yamlApi = window.MonacoYaml.configureMonacoYaml(monaco, { enableSchemaRequest: false, validate: true, completion: true, hover: true, format: true, isKubernetes: false, yamlVersion: '1.2', schemas: yamlSchemas() }); yamlOn = true;
}
function yamlReconfigure() { if (yamlApi) yamlApi.update({ enableSchemaRequest: false, validate: true, completion: true, hover: true, format: true, schemas: yamlSchemas() }); }
function registerMonaco(monaco) {
  monaco.editor.defineTheme('opsdeck', { base: 'vs-dark', inherit: true, rules: [], colors: { 'editor.background': '#0b0d11' } });
  monaco.editor.defineTheme('opsdeck-light', { base: 'vs', inherit: true, rules: [], colors: { 'editor.background': '#fbfbfa' } });
  const mk = (range, label, kind, insert, detail, rules) => ({ label, kind, insertText: insert, detail, range, insertTextRules: rules });
  monaco.languages.registerCompletionItemProvider('yaml', { triggerCharacters: [' ', '|', '.'], provideCompletionItems(model, pos) {
    const w = model.getWordUntilPosition(pos); const range = { startLineNumber: pos.lineNumber, endLineNumber: pos.lineNumber, startColumn: w.startColumn, endColumn: w.endColumn };
    const before = model.getLineContent(pos.lineNumber).slice(0, pos.column - 1); const K = monaco.languages.CompletionItemKind; const S = monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet; const out = [];
    const kind = ED.schemaKind(wsInfo.cur);
    if (yamlOn && (kind || /(^|\/)\.github\/|(^|\/)(prometheus|alertmanager)[^/]*\.ya?ml$/.test(wsInfo.cur || ''))) return { suggestions: [] };
    if (kind && !yamlOn && !/:\s*\S/.test(before) && !/^\s*-/.test(before)) { const ind = (/^\s*/.exec(before) || [''])[0].length; const ctx = ind === 0 ? 'top' : (kind === 'gitlab' && ind === 2) ? 'job' : (kind === 'compose' && ind === 4) ? 'service' : ''; if (ctx) { for (const k of ED.schemaKeys(wsInfo.cur, ctx)) out.push(mk(range, k, K.Property, k + ': ', 'схема: ' + (kind === 'gitlab' ? 'GitLab CI' : 'docker compose'))); return { suggestions: out }; } }
    const pm = /(?:^|\s)(?:src|file|path|include_tasks|import_tasks|import_playbook|include_vars|template|from|key_file|dest):\s*["']?([^\s"']*)$/.exec(before);
    if (pm && wsInfo.files) { const r2 = { startLineNumber: pos.lineNumber, endLineNumber: pos.lineNumber, startColumn: pos.column - pm[1].length, endColumn: pos.column }; for (const f of ED.pathSuggestions(wsInfo.files, wsInfo.cur, pm[1])) out.push(mk(r2, f, K.File, f, 'файл репозитория')); return { suggestions: out }; }
    if (/\|\s*\w*$/.test(before)) { for (const f of ED.JINJA_FILTERS) out.push(mk(range, f, K.Function, f, 'фильтр Jinja2')); return { suggestions: out }; }
    if (/(^|\s)(role|name):\s*\w*$/.test(before) && /role:\s*\w*$/.test(before)) { for (const r of wsInfo.roles) out.push(mk(range, r, K.Module, r, 'роль репозитория')); return { suggestions: out }; }
    if (/\{\{\s*[\w.]*$/.test(before)) { for (const v of wsInfo.vars) out.push(mk(range, v, K.Variable, v, 'переменная из group_vars')); return { suggestions: out }; }
    for (const k of ED.ANSIBLE_KEYWORDS) out.push(mk(range, k, K.Keyword, k + ': ', 'ключевое слово Ansible'));
    for (const [m, d] of Object.entries(ED.ANSIBLE_MODULES)) { out.push(mk(range, m, K.Function, m + ':\n  ', d)); out.push(mk(range, m.split('.').pop(), K.Function, m + ':\n  ', d + ' (полное имя)')); }
    for (const [l, body, d] of ED.TASK_SNIPPETS) out.push(mk(range, l, K.Snippet, body, d, S));
    for (const t of wsInfo.tags) out.push(mk(range, t, K.Value, t, 'тег репозитория'));
    return { suggestions: out };
  } });
  monaco.languages.registerHoverProvider('yaml', { provideHover(model, pos) { const w = model.getWordAtPosition(pos); if (!w) return null; const full = Object.keys(ED.ANSIBLE_MODULES).find((m) => m.split('.').pop() === w.word || m === w.word); return full ? { contents: [{ value: '**' + full + '**  \n' + ED.ANSIBLE_MODULES[full] }] } : null; } });
}
const afterCls = (() => { const m = new Map(); let n = 0; let sheet = null; return (kind, text) => { const k = kind + '|' + text; if (m.has(k)) return m.get(k); if (!sheet) { const st = document.createElement('style'); document.head.appendChild(st); sheet = st.sheet; } const cls = 'od-aft-' + (++n); const css = JSON.stringify(String(text).replace(/[\r\n]+/g, ' ')); sheet.insertRule('.' + cls + '::after{content:' + css + ';' + (kind === 'blame' ? 'color:var(--faint);margin-left:3em' : kind === 'error' ? 'color:var(--err);margin-left:1.5em' : 'color:var(--warn);margin-left:1.5em') + ';font-style:italic;opacity:.85}', sheet.cssRules.length); m.set(k, cls); return cls; }; })();
function relAge(ms) { if (!ms) return ''; const d = Math.floor((Date.now() - ms) / 864e5); return d <= 0 ? 'сегодня' : d < 30 ? d + ' дн. назад' : d < 365 ? Math.floor(d / 30) + ' мес. назад' : Math.floor(d / 365) + ' г. назад'; }
async function workspaceDialog(root) {
  const monaco = await loadMonaco(); if (!monaco) return note('Редактор репозиториев работает в приложении (Electron). Здесь доступно простое окно правки.', 9000);
  const c = cfg(); c.workspaces = c.workspaces || []; c.repoGroups = c.repoGroups || {}; c.repoGroupList = c.repoGroupList || []; c.cloneRoots = c.cloneRoots || {}; c.cloneRecent = c.cloneRecent || [];
  const nameOf = (p) => String(p).replace(/[\\/]+$/, '').split(/[\\/]/).pop();
  const slug = (p) => String(p).replace(/[^\w.-]+/g, '_');
  if (root && !c.workspaces.includes(root)) { c.workspaces.push(root); c.lastRepo = root; save(); }
  const files = new Map(); let cur = null; let editor = null; let blameRows = []; let extMarkers = {}; let pane = null; const panes = [];
  const rootNow = () => (cur && cur.root) || root || c.workspaces[0] || '';
  let rhCrumb = null; let rhName = null; let rhBranch = null; let rhStat = null; let picked = root || (c.lastRepo && c.workspaces.includes(c.lastRepo) ? c.lastRepo : ''); const repoRows = new Map(); window.__pickedRepo = () => picked; // the repository the git buttons act on: the last clicked one or the open file's
  const git = (args, r) => runCmd('git', ['-C', r || rootNow(), ...args]);
  // Everything the editor knows about one repository (roles, variables, tags, file list, .editorconfig) is read once, when its first file is opened.
  const infos = new Map();
  const repoInfo = (r) => { if (infos.has(r)) return infos.get(r); const p = (async () => {
    let info = { roles: [], vars: [], tags: [], files: [], ecText: '' };
    try { const roles = []; for (const n of await desktop.fs.readdir(joinP(r, 'roles')).catch(() => [])) roles.push(typeof n === 'string' ? n : n.name); const vars = new Set(); for (const g of ['group_vars', 'inventories']) { const walkV = async (d, depth) => { if (depth > 2) return; for (const n of await desktop.fs.readdir(d).catch(() => [])) { const nm = typeof n === 'string' ? n : n.name; const full = joinP(d, nm); const st = await desktop.fs.stat(full).catch(() => null); if (!st) continue; if ((typeof st.isDirectory === 'function' ? st.isDirectory() : st.isDirectory === true)) await walkV(full, depth + 1); else if (/\.ya?ml$/.test(nm) && (st.size || 0) < 200000) { try { const o = window.jsyaml.load(await desktop.fs.readFile(full, 'utf8')); if (o && typeof o === 'object') for (const k of Object.keys(o)) vars.add(k); } catch (e) { /* skip */ } } } }; await walkV(joinP(r, g), 0); } const sc = await ansibleScan(r).catch(() => ({ playbooks: [] })); info = { roles, vars: [...vars].slice(0, 400), tags: [...new Set(sc.playbooks.flatMap((p) => p.tags))], files: [], ecText: '' }; } catch (e) { /* keep empty */ }
    try { const lf = await runCmd('git', ['-C', r, 'ls-files']); info.files = lf.out.split(/\r?\n/).filter(Boolean).slice(0, 6000); } catch (e) { /* not git */ }
    try { info.ecText = await desktop.fs.readFile(joinP(r, '.editorconfig'), 'utf8'); } catch (e) { /* none */ }
    return info; })(); infos.set(r, p); return p; };
  wsInfo = { roles: [], vars: [], tags: [], files: [], cur: '' };
  return modal((box, close) => {
    box.style.cssText += ';height:calc(100vh - 150px);max-height:none;overflow:hidden';
    const hd = el('div'); hd.style.cssText = 'display:flex;justify-content:space-between;align-items:center'; const hdt = el('b', '', 'Репозитории'); hd.appendChild(hdt); const x = el('button', 'btn', 'Закрыть'); hd.appendChild(x); box.appendChild(hd);
    const body = el('div'); body.style.cssText = 'display:grid;grid-template-columns:clamp(300px,24vw,460px) minmax(0,1fr);gap:10px;flex:1;min-height:0'; box.appendChild(body);
    const left = el('div'); left.style.cssText = 'display:flex;flex-direction:column;gap:6px;min-height:0'; const right = el('div'); right.style.cssText = 'display:flex;flex-direction:column;gap:4px;min-height:0;min-width:0'; body.append(left, right);
    const rf = el('input'); rf.placeholder = 'Фильтр репозиториев'; const rbar = el('div'); rbar.classList.add('bar'); const sq = el('input'); sq.placeholder = 'Поиск по тексту (Enter)'; const scope = el('select'); for (const [v, l] of [['repo', 'в репозитории'], ['group', 'в группе'], ['all', 'во всех']]) { const o = el('option', '', l); o.value = v; scope.appendChild(o); } const sbar = el('div'); sbar.style.cssText = 'display:flex;gap:4px'; sq.style.flex = '1'; sbar.append(sq, scope); const tree = el('div'); tree.style.cssText = 'overflow:auto;flex:1;font-size:13px;border:1px solid var(--line2);border-radius:8px;padding:4px'; const ftree = el('div'); const res = el('div'); res.style.cssText = 'display:none;overflow:auto;flex:1;font-size:12px'; const nf = el('button', 'btn', 'Новый файл'); const lt = el('div'); lt.style.cssText = 'display:flex;gap:4px'; const bF = el('button', 'tab pin on', 'Файлы'); const bO = el('button', 'tab pin', 'Структура'); lt.append(bF, bO); const outl = el('div'); outl.style.cssText = 'display:none;overflow:auto;flex:1;font-size:12px;border:1px solid var(--line2);border-radius:8px;padding:4px'; left.append(lt, rf, rbar, sbar, tree, res, outl); let leftMode = 'files';
    const paintOutline = () => { outl.textContent = ''; if (!cur) { outl.appendChild(el('div', 'n', 'Откройте файл.')); return; } const o = ED.outline(cur.model.getValue()); if (!o.length) outl.appendChild(el('div', 'n', 'Play, задач и ролей не найдено.')); for (const it of o) { const d = el('div', '', (it.kind === 'play' ? 'плейбук: ' : it.kind === 'role' ? 'роль: ' : it.kind === 'include' ? '↪ ' : '• ') + it.label); d.style.cssText = 'cursor:pointer;padding:1px 4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-left:' + it.depth * 12 + 'px;' + (it.kind === 'play' ? 'font-weight:600' : ''); d.title = 'строка ' + it.line; d.onclick = () => { editor.revealLineInCenter(it.line); editor.setPosition({ lineNumber: it.line, column: 1 }); editor.focus(); }; outl.appendChild(d); } };
    const setLeft = (m) => { leftMode = m; bF.classList.toggle('on', m === 'files'); bO.classList.toggle('on', m === 'outline'); sbar.style.display = m === 'files' ? '' : 'none'; ftree.style.display = m === 'files' ? 'block' : 'none'; res.style.display = 'none'; outl.style.display = m === 'outline' ? 'block' : 'none'; if (m === 'outline') paintOutline(); }; bF.onclick = () => setLeft('files'); bO.onclick = () => setLeft('outline');
    const tabs = el('div'); tabs.classList.add('bar'); const bar = el('div'); bar.classList.add('bar'); const hostWrap = el('div'); hostWrap.style.cssText = 'flex:1;min-height:0;display:grid;grid-template-columns:minmax(0,1fr);gap:6px'; const prob = el('div'); prob.style.cssText = 'font-size:12px;max-height:14vh;overflow:auto'; const bar2 = el('div'); bar2.classList.add('bar'); const rtabs = el('div'); rtabs.classList.add('bar'); rtabs.style.cssText = 'display:none;border-bottom:1px solid var(--line)'; right.append(rtabs, tabs, bar, bar2, hostWrap, prob);
    const saveBtn = el('button', 'btn primary', 'Сохранить (Ctrl+S)'); const splitBtn = el('button', 'btn', 'Две панели'); splitBtn.title = 'Второй редактор рядом: файлы из разных репозиториев видны одновременно (клик по файлу открывает его в активной панели)'; const blBtn = el('button', 'btn', 'Автор строки: вкл'); let blameOn = true; const tools = {}; bar.append(saveBtn); bar2.style.display = 'none';
    // Line endings of the open file: shown next to the toolbar, switched in «Вид».
    const eolTag = el('span', 'tag'); eolTag.style.cssText = 'cursor:default;flex:none'; const paintEol = () => { if (!cur || !cur.eol) { eolTag.style.display = 'none'; return; } eolTag.style.display = ''; eolTag.textContent = ED.eolName(cur.eol); eolTag.title = 'Концы строк при сохранении: ' + ED.eolName(cur.eol) + ' (' + (cur.eolWhy || '') + '). Сменить: «Вид».'; eolTag.className = 'tag' + (cur.eol === '\r\n' ? ' prod' : ''); };
    const eolCache = {}; const repoEol = async (rt) => (eolCache[rt] = eolCache[rt] || git(['ls-files', '--eol'], rt).then((r) => ED.gitEol(r.out)).catch(() => ({ lf: 0, crlf: 0 })));
    const badge = el('span', 'tag', ''); badge.style.cssText = 'color:var(--warn);display:none'; const mkb = (t, tip, f) => { const b = el('button', 'btn', t); b.title = tip; b.onclick = f; tools[t] = b; return b; };
    const minimize = () => { const ov = box.parentElement; if (!ov) return; ov.style.display = 'none'; const b = el('button', 'btn primary', '↩ Вернуться в редактор'); b.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483000'; b.onclick = () => { ov.style.display = 'flex'; b.remove(); }; document.body.appendChild(b); };
    const textModal = (title, text) => modal((b2, c2) => { b2.style.cssText += ';height:78vh'; const h = el('div'); h.style.cssText = 'display:flex;justify-content:space-between'; h.appendChild(el('b', '', title)); const cl = el('button', 'btn', 'Закрыть'); cl.onclick = () => c2(null); h.appendChild(cl); const pre = el('pre'); pre.style.cssText = 'flex:1;min-height:0;overflow:auto;margin:0;background:var(--term);border-radius:8px;padding:8px;font-size:12px;white-space:pre-wrap'; for (const l of String(text).split(/\r?\n/).slice(0, 4000)) { const d = el('div', '', l || ' '); if (/^\+(?!\+\+)/.test(l)) d.style.color = 'var(--accent)'; else if (/^-(?!--)/.test(l)) d.style.color = 'var(--err)'; else if (/^@@/.test(l)) d.style.color = '#7aa2f7'; pre.appendChild(d); } b2.append(h, pre); }, 1000);
    mkb('Терминал здесь', 'Новая вкладка терминала в папке репозитория', () => { minimize(); addTab('терминал · ' + nameOf(rootNow()), 'shell', shellCandidates(), rootNow()); });
    mkb('Diff с HEAD', 'Построчное сравнение текущего текста с последним коммитом', async () => { if (!cur) return; const r = await git(['show', 'HEAD:' + cur.rel], cur.root); if (r.err && !r.out) return note('В HEAD этого файла нет (новый или не отслеживается).', 6000); modal((b2, c2) => { b2.style.cssText += ';height:80vh'; const h = el('div'); h.style.cssText = 'display:flex;justify-content:space-between'; h.appendChild(el('b', '', 'Слева HEAD, справа ваш текст: ' + cur.rel)); const cl = el('button', 'btn', 'Закрыть'); h.appendChild(cl); const dh = el('div'); dh.style.cssText = 'flex:1;min-height:0;border:1px solid #2a3040;border-radius:8px'; b2.append(h, dh); const lang = ED.languageFor(cur.rel); const o = monaco.editor.createModel(r.out, lang); const m = monaco.editor.createModel(cur.model.getValue(), lang); const de = monaco.editor.createDiffEditor(dh, { theme: monacoTheme(), automaticLayout: true, readOnly: true, renderSideBySide: true }); de.setModel({ original: o, modified: m }); cl.onclick = () => { de.dispose(); o.dispose(); m.dispose(); c2(null); }; }, 1240); });
    mkb('История файла', 'Кто и когда менял файл; выбор коммита покажет его правку', async () => { if (!cur) return; const r = await git(['log', '--format=%h%x09%an%x09%at%x09%s', '-n', '60', '--follow', '--', cur.rel], cur.root); const L = ED.parseLog(r.out); if (!L.length) return note('Истории нет: файл не в git или не закоммичен.', 6000); const labels = L.map((x) => x.hash + '  ' + x.author + ', ' + relAge(x.time) + '  ' + x.subject.slice(0, 80)); const pick = await pickFrom('История: ' + cur.rel, labels); if (!pick) return; const c = L[labels.indexOf(pick)]; const d = await git(['show', '--no-color', '--format=%h %an, %ad%n%s%n', c.hash, '--', cur.rel], cur.root); await textModal('Коммит ' + c.hash + ' · ' + cur.rel, d.out); });
    mkb('Откатить блок', 'Вернуть изменённый блок под курсором как в HEAD (в редакторе, без commit; отмена Ctrl+Z)', async () => { if (!cur) return; if (cur.dirty) return note('Сначала сохраните файл (Ctrl+S): откат считается от сохранённой версии.', 7000); const d = await git(['diff', '-U0', 'HEAD', '--', cur.rel], cur.root); const hs = ED.parseHunksFull(d.out); const h = ED.hunkAt(hs, editor.getPosition().lineNumber); if (!h) return note('На этой строке нет изменений относительно HEAD.', 6000); if (!(await confirmBox('Вернуть блок как в HEAD?', h.oldLines.length ? ['Вернётся:', ...h.oldLines.slice(0, 8)] : ['Блока не было в HEAD: строки будут удалены.', 'Файл останется несохранённым, отмена: Ctrl+Z.'], 'Вернуть'))) return; const nt = ED.revertHunk(cur.model.getValue().replace(/\r\n/g, '\n'), h); editor.executeEdits('revert-hunk', [{ range: cur.model.getFullModelRange(), text: nt }]); editor.pushUndoStop(); });
    const maskSecrets = (t) => { const bad = new Set(ED.findSecrets(t).map((x) => x.line)); return t.split('\n').map((l, i) => (bad.has(i + 1) ? '<строка со значением секрета скрыта>' : l)).join('\n'); };
    mkb('В Claude', 'Отправить выделение (или список ошибок файла) в новый чат AI: он только предложит правки', async () => { if (!cur) return; if (ED.isSecretFile(cur.rel, cur.model.getValue())) return note('Секретный файл не отправляется в AI.', 7000); const sel = editor.getSelection(); const hasSel = sel && !sel.isEmpty(); const code = hasSel ? cur.model.getValueInRange(sel) : ''; const q = await dialog({ title: 'Спросить AI', text: (hasSel ? 'Выделено строк: ' + (sel.endLineNumber - sel.startLineNumber + 1) + '. ' : 'Выделения нет: отправлю список ошибок файла. ') + 'AI только предложит правки текстом, применяете их вы. Строки с секретами скрываются.', value: hasSel ? 'Объясни фрагмент и найди проблемы' : 'Объясни ошибки и предложи исправления', ok: 'Отправить' }); if (!q) return; const probs = monaco.editor.getModelMarkers({ resource: cur.model.uri }).filter((m) => !hasSel || (m.startLineNumber >= sel.startLineNumber && m.startLineNumber <= sel.endLineNumber)).map((m) => ({ line: m.startLineNumber, msg: m.message, source: m.source })); const body = ED.claudeAsk({ file: cur.rel, root: cur.root, range: hasSel ? sel.startLineNumber + '-' + sel.endLineNumber : '', question: q, code: hasSel ? maskSecrets(code) : '', problems: probs }); await desktop.fs.mkdir('~/.ops-deck/handoff', { recursive: true }).catch(() => {}); const fp = await opsPath('handoff/ask-' + Date.now() + '.md'); await desktop.fs.writeFile(fp, body, 'utf8'); const pid = defaultProviderId(); const prov = providers()[pid]; let spec; try { spec = await providerSpec(pid); } catch (e) { return note('Провайдер: ' + e.message, 12000); } minimize(); const tb = runClaude(spec.command, [...(spec.prefix || []), ...PV.cliArgs(prov, { prompt: 'Прочитай файл ' + fp + ' и выполни запрос из него. Ничего не меняй в файлах.' })], cur.root, provShort(pid) + ' · ' + nameOf(cur.root) + ' (вопрос)'); markAiTab(tb, pid, ''); });
    mkb('Проверить весь репозиторий', 'Те же проверки по всем yaml/json/ini/j2 файлам открытого репозитория: сводка по правилам и примеры строк (значения секретов не показываются)', async () => { if (!cur) return note('Откройте любой файл репозитория.', 5000); note('Проверяю файлы…', 4000); const out = []; const rr = cur.root; for (const rel of ((await repoInfo(rr)).files || []).filter((f) => ED.SCANNABLE.test(f))) { let t; try { const full = joinP(rr, ...rel.split('/')); const st = await desktop.fs.stat(full); if ((st.size || 0) > 1.5e6) continue; t = await desktop.fs.readFile(full, 'utf8'); } catch (e) { continue; } if (t.includes('\0')) continue; out.push({ rel, issues: ED.scanFile(rel, t, (x, o) => window.jsyaml.load(x, o), { strict: !!cfg().strictAnsible }) }); } const rep = ED.scanReport(out); try { await navigator.clipboard.writeText(rep); } catch (e) { /* ignore */ } await textModal('Проверка репозитория (отчёт скопирован в буфер)', rep); });
    const bar3 = el('div'); bar3.classList.add('bar'); bar3.style.display = 'none'; bar2.after(bar3); const igInfo = el('span', 'n', 'Читаю ветку…'); const gi = { branch: '', key: '', remote: null, gl: null, jira: null };
    const mk3 = (t, tip, f) => { const b = el('button', 'btn', t); b.title = tip; b.onclick = f; tools[t] = b; return b; };
    const gbtn = {}; const gop = el('div'); gop.style.cssText = 'display:none;align-items:center;gap:10px;padding:6px 10px;border:1px solid var(--prodline);background:var(--prodbg);color:var(--prod);border-radius:8px;font-size:12px;flex-wrap:wrap'; const gsync = el('div'); gsync.style.cssText = 'display:none;align-items:center;gap:10px;padding:6px 10px;border:1px solid var(--selline);background:var(--sel);border-radius:8px;font-size:12px;flex-wrap:wrap';
    // Pull and Push show how many commits are waiting; the one that has work to do is highlighted.
    const paintGitBtns = () => { if (!gbtn.Pull) return; updateHeader(); gbtn.Pull.textContent = 'Pull' + (gi.behind ? ' ↓' + gi.behind : ''); gbtn.Push.textContent = 'Push' + (gi.ahead ? ' ↑' + gi.ahead : ''); gbtn.Pull.classList.toggle('primary', gi.behind > 0); gbtn.Push.classList.toggle('primary', gi.ahead > 0 && !gi.behind);
      gsync.textContent = ''; if (gi.behind > 0) { gsync.style.display = 'flex'; const go = el('button', 'btn small primary', 'Подтянуть'); go.onclick = () => gbtn.Pull.click(); const sh = el('button', 'btn small', 'Показать'); sh.onclick = async () => { const r = await git(['log', '--format=%h  %an, %ar%n    %s', '-n', '40', 'HEAD..@{u}'], picked); textModal('Новые коммиты на сервере', (r.out || r.err || 'Пусто').trim()); }; gsync.append(el('b', '', 'На сервере новых коммитов: ' + gi.behind + '.'), el('span', '', gi.ahead ? 'У вас не отправлено: ' + gi.ahead + '. Ветки разошлись: «Подтянуть» предложит слияние, а rebase есть в «⋯ Git».' : 'Pull заберёт их (fast-forward).'), go, sh); } else gsync.style.display = 'none';
      gop.textContent = ''; if (gi.op || gi.conf) { gop.style.display = 'flex'; const ot = (CF.OPS[gi.op] || {}).title || 'слияние'; gop.appendChild(el('b', '', gi.conf ? 'Идёт ' + ot + ': файлов с конфликтом ' + gi.conf : 'Идёт ' + ot + ': конфликты разрешены, осталось завершить')); const act = async (f) => { const g = await repoNow(); if (g) await f(g); }; if (gi.conf) { const b = el('button', 'btn small primary', 'Разрешить конфликты'); b.onclick = () => act(conflictDialog); gop.appendChild(b); } else if (gi.op) { const b = el('button', 'btn small primary', 'Завершить ' + ot); b.onclick = () => act((g) => finishOp(g, gi.op)); gop.appendChild(b); } if (gi.op) { const b = el('button', 'btn small', 'Отменить ' + ot); b.onclick = () => act((g) => abortOp(g, gi.op)); gop.appendChild(b); } } else gop.style.display = 'none'; };
    const refreshGi = async () => { const r = picked || rootNow(); if (!picked) { igInfo.textContent = 'Выберите репозиторий в списке слева'; return; } Object.assign(gi, { branch: '', key: '', remote: null, gl: null, ahead: 0, behind: 0, conf: 0, op: '' }); try { gi.branch = (await git(['rev-parse', '--abbrev-ref', 'HEAD'], r)).out.trim(); gi.remote = ED.parseRemote((await git(['remote', 'get-url', 'origin'], r)).out.trim()); gi.key = ED.keyFromText(gi.branch); gi.gl = gi.remote ? ED.integrationFor(IG.list(state, 'gitlab'), gi.remote.host) : null; gi.jira = IG.list(state, 'jira').filter((i) => !i.revoked)[0] || null; const ss = WT.statusSummary((await git(['status', '--porcelain', '-b', '-z', '--untracked-files=normal'], r)).out); gi.ahead = ss.ahead; gi.behind = ss.behind; gi.conf = ss.conflicts; gi.op = await opInfo(r); repoStat.set(r, ss); renderBadge(r); } catch (e) { /* no git */ } paintGitBtns(); igInfo.textContent = nameOf(r) + ': ' + (gi.branch ? 'ветка ' + gi.branch : 'не git-репозиторий') + (gi.key ? ' · задача ' + gi.key : '') + (gi.remote ? ' · ' + gi.remote.project + (gi.gl ? ' (' + gi.gl.name + ')' : ' (GitLab не подключён)') : ''); };
    mk3('Задача Jira', 'Задача из имени ветки: статус, исполнитель, ссылка', async () => { if (!gi.key) return note('В имени ветки нет ключа задачи (например PROJ-123).', 7000); if (!gi.jira) return note('Jira не подключена: Интеграции.', 7000); const r = await jiraCall(gi.jira.id, { method: 'GET', path: '/issue/' + encodeURIComponent(gi.key) + '?fields=summary,status,assignee,priority' }); if (!r.ok) return note('Jira: ' + (r.status ? 'HTTP ' + r.status + ' ' : '') + (r.error || ''), 8000); const f = (r.json && r.json.fields) || {}; const link = String(gi.jira.url).replace(/\/+$/, '') + '/browse/' + gi.key; await modal((b2, c2) => { b2.appendChild(el('b', '', gi.key + ' · ' + (f.summary || ''))); for (const [k, v] of [['Статус', f.status && f.status.name], ['Исполнитель', f.assignee && f.assignee.displayName], ['Приоритет', f.priority && f.priority.name]]) b2.appendChild(el('div', 'n', k + ': ' + (v || 'нет'))); const row = el('div'); row.classList.add('od-foot'); const op = el('button', 'btn', 'Открыть в Jira'); op.onclick = () => openWebTab(link, gi.key, gi.jira.id); const x = el('button', 'btn', 'Закрыть'); x.onclick = () => c2(null); row.append(op, x); b2.appendChild(row); }, 560); });
    mk3('MR и пайплайны', 'Панель GitLab на проекте и ветке этого репозитория', async () => { if (!gi.remote) return note('У репозитория нет origin.', 6000); if (!gi.gl) return note('Для ' + gi.remote.host + ' нет интеграции GitLab: Интеграции.', 7000); minimize(); await gitlabDialog(gi.gl.id, { project: gi.remote.project, ref: gi.branch, tab: 'mrs' }); });
    mk3('Создать MR', 'Merge request из текущей ветки (спросит подтверждение)', async () => { if (!gi.remote || !gi.gl || !gi.branch || /^(HEAD|main|master)$/.test(gi.branch)) return note('Нужны origin с подключённым GitLab и рабочая ветка (не main/master).', 7000); const title = await dialog({ title: 'Merge request', text: gi.remote.project + ': ' + gi.branch + ' → ветка по умолчанию', value: (gi.key ? gi.key + ' ' : '') + gi.branch.replace(/^[^/]+\//, '').replace(/[-_]/g, ' '), ok: 'Создать' }); if (!title) return; const a = { project: gi.remote.project, source: gi.branch, title: title.trim() }; if (!(await confirmBox('Создать merge request?', [a.project, a.source + ' → ветка по умолчанию', a.title], 'Создать'))) return; const r = await glUser(gi.gl.id, 'gl_create_mr', a); if (!r.ok) return note('GitLab: ' + r.error, 9000); const u = r.json && r.json.web_url; note('Merge request создан' + (u ? ': ' + u : ''), 10000); if (u) openWebTab(u, 'MR', gi.gl.id); });
    const stBtn = mkb('Строгая проверка Ansible: ' + (cfg().strictAnsible ? 'вкл' : 'выкл'), 'Предупреждать о неизвестных ключах play/задач, двух модулях в задаче и модулях без FQCN', () => { cfg().strictAnsible = !cfg().strictAnsible; save(); stBtn.textContent = 'Строгая проверка Ansible: ' + (cfg().strictAnsible ? 'вкл' : 'выкл'); yamlReconfigure(); for (const f of files.values()) diagnose(f); }); tools.__strict = stBtn;
    {
      // Grouped toolbar: the rarely used actions are one click away in a menu instead of three rows of buttons.
      const fire = (b) => () => b.click();
      const grp = (icon, t, tip, items) => { const b = el('button', 'btn', '::' + icon + ' ' + t); b.title = tip; b.onclick = () => desktop.Menu.popup(items().filter(Boolean)).catch(() => {}); return b; };
      const item = (k, label, icon, hint) => (tools[k] ? { label: label || tools[k].textContent, icon, hint, click: fire(tools[k]) } : null);
      const setEol = (e) => { if (!cur) return; cur.eol = e; cur.eolWhy = 'выбрано вручную'; cur.model.setEOL(e === '\r\n' ? monaco.editor.EndOfLineSequence.CRLF : monaco.editor.EndOfLineSequence.LF); cur.dirty = true; drawTabs(); paintEol(); };
      const viewB = grp('layout', 'Вид', 'Две панели, автор строки, концы строк', () => [{ label: splitBtn.textContent, icon: 'layout', click: fire(splitBtn) }, { label: 'Автор строки (git blame)', type: 'checkbox', checked: /вкл/.test(blBtn.textContent), click: fire(blBtn) }, { type: 'separator' }, { type: 'header', label: 'Концы строк' + (cur && cur.eolWhy ? ' · ' + cur.eolWhy : '') }, { label: 'LF (Linux, GitLab)', type: 'checkbox', checked: !!cur && cur.eol !== '\r\n', enabled: !!cur, click: () => setEol('\n') }, { label: 'CRLF (Windows)', type: 'checkbox', checked: !!cur && cur.eol === '\r\n', enabled: !!cur, click: () => setEol('\r\n') }, { type: 'separator' }, { label: 'Все команды редактора', hint: 'F1', enabled: false }, { label: 'Поиск / замена', hint: 'Ctrl+F / Ctrl+H', enabled: false }, { label: 'Подсказки', hint: 'Ctrl+Space', enabled: false }]);
      const gitB = grp('branch', 'Git', 'Изменения файла, история, MR', () => [{ type: 'header', label: 'Этот файл' }, item('Diff с HEAD', 'Сравнить с последним коммитом', 'eye'), item('История файла', null, 'list'), item('Откатить блок', 'Откатить блок под курсором', 'refresh'), { type: 'separator' }, { type: 'header', label: 'Ветка и GitLab' }, item('Задача Jira', 'Задача Jira из имени ветки', 'note'), item('MR и пайплайны', null, 'branch'), item('Создать MR', 'Создать merge request…', 'plus')]);
      const chkB = grp('check', 'Проверка', 'Проверки файлов репозитория', () => [item('Проверить весь репозиторий', null, 'check'), { label: 'Строгая проверка Ansible', type: 'checkbox', checked: !!cfg().strictAnsible, click: fire(stBtn) }]);
      const termB = tools['Терминал здесь']; if (termB) termB.innerHTML = IC.svg('terminal', 15) + '<span>Терминал</span>';
      const clB = tools['В Claude']; if (clB) clB.innerHTML = IC.svg('sparkle', 15) + '<span>В Claude</span>';
      igInfo.style.cssText = 'margin-left:auto;font-size:12px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;flex:1;text-align:right';
      bar.style.flexWrap = 'nowrap'; bar.append(viewB, gitB, chkB, ...[termB, clB].filter(Boolean), badge, eolTag);
    } let mt = null; monaco.editor.onDidChangeMarkers((uris) => { if (!cur || !uris.some((u) => u.toString() === cur.model.uri.toString())) return; clearTimeout(mt); mt = setTimeout(() => { if (cur) lens(cur); }, 200); });
    // ---- branch, commit, pull, push of the selected repository
    const markPicked = () => { for (const [p, row] of repoRows) { const on = p === picked; row.style.background = on ? 'var(--sel)' : ''; row.style.boxShadow = on ? 'inset 2px 0 0 var(--accent)' : ''; } updateHeader(); };
    const pick = (p) => { const ch = picked !== p; picked = p; if (ch && p) { c.lastRepo = p; save(); } markPicked(); refreshGi(); if (ch) onPicked(); };
    const gitRun = (top, args) => runCmd('git', ['-C', top, ...args], { timeout: 120000 });
    const gitFail = (what, r) => textModal(what + ': не получилось', (r.err + '\n' + r.out).trim() || 'git завершился с ошибкой без сообщения');
    const repoNow = async () => {
      if (!picked) { note('Выберите репозиторий в списке слева.', 6000); return null; }
      const t = await gitRun(picked, ['rev-parse', '--show-toplevel']); if (t.code) { note('Это не git-репозиторий: ' + picked, 7000); return null; }
      const top = t.out.trim(); const b = await gitRun(top, ['symbolic-ref', '--short', '-q', 'HEAD']);
      return { top, dir: picked, branch: b.out.trim() };
    };
    const openIn = (g) => [...files.values()].filter((f) => f.root === g.dir || f.root === g.top);
    // after pull the disk differs from what the editor holds: reload, or a later Ctrl+S would undo the pulled changes
    const afterGit = async (g, reload) => {
      infos.delete(g.dir); delete eolCache[g.dir]; queueStat(g.dir, true);
      for (const f of openIn(g)) {
        if (reload && !f.dirty) { const t = await desktop.fs.readFile(f.full, 'utf8').catch(() => null); if (t !== null) { f.model.setValue(t); f.orig = f.model.getValue(); f.dirty = false; } }
        gitInfo(f).then(showBlame);
      }
      if (g.dir === ftreeFor) { if (reload) await loadRepoTree(g.dir); else paintTreeStatus(g.dir).catch(() => {}); } refreshLeft();
      drawTabs(); refreshGi(); if (ovFor === g.dir) showOvr(ovFor);
    };
    const newBranch = async () => {
      const g = await repoNow(); if (!g) return;
      const n = await dialog({ title: 'Новая ветка в ' + nameOf(g.top), text: g.top + '\nОт ' + (g.branch ? 'ветки ' + g.branch : 'текущего коммита') + '. Незакоммиченные изменения перейдут в новую ветку.', value: '', ok: 'Создать' });
      if (!n || !n.trim()) return;
      if (!WT.isSafeBranch(n.trim())) return note('Имя ветки: латиница, цифры, «-», «_», «.», «/», без пробелов.', 8000);
      const r = await gitRun(g.top, ['switch', '-c', n.trim()]); if (r.code) return gitFail('Создать ветку', r);
      note('Создана ветка ' + n.trim(), 5000); await afterGit(g);
    };
    const switchBranch = async (g, b) => {
      // an unsaved file would be written over the other branch by the next Ctrl+S
      const unsaved = openIn(g).filter((f) => f.dirty); if (unsaved.length) return note('Сначала сохраните файлы: ' + unsaved.map((f) => f.rel).join(', '), 8000);
      const r = await gitRun(g.top, ['switch', ...(b.remote ? ['--track'] : []), b.name]); if (r.code) return gitFail('Переключить ветку', r);
      await afterGit(g, true);
      const gone = []; for (const f of openIn(g)) if (!(await desktop.fs.exists(f.full).catch(() => true))) gone.push(f.rel);
      note('Переключено на ' + (b.remote ? b.name.slice(b.name.indexOf('/') + 1) : b.name) + (gone.length ? '. В этой ветке нет открытых файлов: ' + gone.join(', ') : ''), gone.length ? 12000 : 5000);
    };
    const branches = async () => {
      const g = await repoNow(); if (!g) return;
      const read = async () => WT.parseBranches((await gitRun(g.top, ['for-each-ref', '--format=' + WT.BRANCH_FORMAT, 'refs/heads', 'refs/remotes'])).out);
      let list = await read();
      const act = await modal((b2, c2) => {
        b2.appendChild(el('div', 'od-title', 'Ветки: ' + nameOf(g.top)));
        b2.appendChild(el('div', 'n', g.branch ? 'Сейчас: ' + g.branch : 'HEAD не на ветке'));
        const top = el('div'); top.classList.add('bar');
        const mk = el('button', 'btn primary', 'Создать новую и переключиться…'); mk.onclick = () => c2({ create: true });
        const fe = el('button', 'btn', 'Fetch'); fe.title = 'git fetch --all --prune: получить список веток с сервера. Ваши файлы не меняются.';
        top.append(mk, fe);
        const q = el('input'); q.placeholder = 'Поиск ветки'; q.setAttribute('aria-label', 'Поиск ветки');
        const pl = el('div', 'panel'); pl.style.cssText = 'max-height:50vh;overflow:auto';
        const draw = () => {
          pl.textContent = ''; const f = q.value.trim().toLowerCase(); const shown = list.filter((x) => x.name.toLowerCase().includes(f));
          for (const x of shown) {
            const row = el('div', 'row host'); const nm = el('span', 'mono', x.name); nm.style.cssText = 'flex:1;word-break:break-all'; row.appendChild(nm);
            if (x.current) row.appendChild(el('span', 'tag', 'текущая')); else { if (x.remote) row.appendChild(el('span', 'tag', 'на сервере')); row.style.cursor = 'pointer'; row.onclick = () => c2({ to: x }); }
            pl.appendChild(row);
          }
          if (!shown.length) pl.appendChild(el('div', 'od-sub', 'Ничего не найдено')).style.padding = '10px';
        };
        fe.onclick = async () => {
          fe.disabled = true; fe.textContent = 'Fetch…';
          const r = await gitRun(g.top, ['fetch', '--all', '--prune']);
          if (r.code) gitFail('Fetch', r); else { list = await read(); draw(); note('Список веток обновлён.', 4000); }
          fe.disabled = false; fe.textContent = 'Fetch';
        };
        q.oninput = draw; draw();
        const ft = el('div', 'od-foot'); const no = el('button', 'btn', 'Закрыть'); no.onclick = () => c2(null); ft.appendChild(no);
        b2.append(top, q, pl, ft); setTimeout(() => q.focus(), 0);
      }, 640);
      if (!act) return;
      if (act.create) return newBranch();
      return switchBranch(g, act.to);
    };
    const commit = async () => {
      const g = await repoNow(); if (!g) return;
      const st = await gitRun(g.top, ['status', '--porcelain=v1', '-z', '--untracked-files=all']); if (st.code) return gitFail('Коммит', st);
      const list = WT.parseStatus(st.out); if (!list.length) return note('Нечего коммитить: изменений нет.', 6000);
      // git for Windows refuses a commit of selected files if HEAD holds a name Windows cannot create, so the check is off for such a repository only
      const odd = isWin && (await gitRun(g.top, ['ls-tree', '-r', '-z', '--name-only', 'HEAD'])).out.split(String.fromCharCode(0)).some(WT.isWinInvalidPath);
      const ntfs = odd ? ['-c', 'core.protectNTFS=false'] : [];
      for (const e of list) { e.winName = isWin && e.kind === 'удалён' && WT.isWinInvalidPath(e.path); e.on = !e.winName; if (ED.isSecretFile(e.path)) { const t = await desktop.fs.readFile(joinP(g.top, ...e.path.split('/')), 'utf8').catch(() => ''); if (t && !/^\$ANSIBLE_VAULT;/.test(t)) { e.on = false; e.secret = true; } } }
      const unsaved = openIn(g).filter((f) => f.dirty).map((f) => f.rel);
      const done = await modal((b2, c2) => {
        b2.appendChild(el('div', 'od-title', 'Коммит в ' + nameOf(g.top) + (g.branch ? ' · ' + g.branch : '')));
        b2.appendChild(el('div', 'n', g.top));
        if (unsaved.length) b2.appendChild(el('div', '', 'Не сохранены и в коммит не попадут: ' + unsaved.join(', '))).style.color = 'var(--warn)';
        b2.appendChild(el('div', '', 'Какие файлы добавить в коммит'));
        const box2 = el('div'); box2.style.cssText = 'max-height:300px;overflow:auto;border:1px solid var(--line);border-radius:8px;padding:4px';
        for (const e of list) { const row = el('label'); row.style.cssText = 'display:flex;gap:8px;align-items:center;padding:2px 6px;cursor:pointer'; const ch = el('input'); ch.type = 'checkbox'; ch.checked = e.on; ch.onchange = () => { e.on = ch.checked; }; const t = el('span', 'mono', e.kind + '  ' + e.path + (e.secret ? '  (секрет, не зашифрован)' : '') + (e.winName ? '  (имя недопустимо в Windows, это не ваше удаление)' : '')); t.style.cssText = 'font-size:12px;word-break:break-all'; row.append(ch, t); box2.appendChild(row); }
        const msg = el('textarea'); msg.rows = 3; msg.placeholder = 'Название коммита'; msg.setAttribute('aria-label', 'Название коммита');
        const row = el('div'); row.classList.add('od-foot'); const no = el('button', 'btn', 'Отмена'); no.onclick = () => c2(null); const yes = el('button', 'btn primary', 'Закоммитить');
        yes.onclick = () => { if (!msg.value.trim()) return note('Введите название коммита.', 5000); if (!list.some((e) => e.on)) return note('Не отмечено ни одного файла.', 5000); c2(msg.value.trim()); };
        const gen = el('button', 'btn', '✎ Сообщение от Claude'); gen.title = 'Claude предложит сообщение по diff выбранных файлов (секретные файлы не отправляются)'; gen.style.marginRight = 'auto'; gen.onclick = async () => { gen.disabled = true; gen.textContent = 'Claude думает…'; try { const t = await suggestMessage(g, list.filter((e) => e.on).map((e) => e.path)); if (t) { msg.value = t; msg.focus(); } } catch (e) { note('Claude: ' + e.message, 9000); } finally { gen.disabled = false; gen.textContent = '✎ Сообщение от Claude'; } };
        row.append(gen, no, yes); b2.append(box2, msg, row); msg.focus();
      }, 640);
      if (!done) return;
      const sel = list.filter((e) => e.on); const all = sel.length === list.length;
      const add = sel.filter((e) => e.unstaged);
      if (add.length) { const r = await gitRun(g.top, [...ntfs, '--literal-pathspecs', 'add', '-A', ...(all ? [] : ['--', ...add.map((e) => e.path)])]); if (r.code) return gitFail('git add', r); }
      const r = await gitRun(g.top, [...ntfs, '--literal-pathspecs', 'commit', '-m', done, ...(all ? [] : ['--', ...sel.flatMap((e) => (e.from ? [e.from, e.path] : [e.path]))])]);
      if (r.code) return gitFail('Коммит', r);
      note('Закоммичено файлов: ' + sel.length + '. ' + firstLine(r.out), 7000); await afterGit(g);
    };
    const pull = async () => {
      const g = await repoNow(); if (!g) return;
      const unsaved = openIn(g).filter((f) => f.dirty); if (unsaved.length) return note('Сначала сохраните файлы: ' + unsaved.map((f) => f.rel).join(', '), 8000);
      note('git pull: ' + nameOf(g.top) + '…', 4000);
      const r = await gitRun(g.top, ['pull', '--ff-only']);
      if (r.code && /fast-forward|diverg/i.test(r.err)) {
        if (!(await confirmBox('Ветки разошлись: слить (merge)?', [g.top, g.branch + ': у вас ' + gi.ahead + ', на сервере ' + gi.behind + ' коммитов, которых нет с другой стороны.', 'Будет сделан merge. При конфликтах откроется экран их разрешения, слияние можно отменить.'], 'Слить (merge)'))) return;
        const m = await gitRun(g.top, CF.pullMergeArgs()); await afterGit(g, true);
        if (m.code) { if ((await conflictList(g.top)).length) { note('Есть конфликты: разрешите их.', 6000); return conflictDialog(g); } return gitFail('Pull (merge)', m); }
        return note(firstLine(m.out) || 'Слито.', 7000);
      }
      if (r.code) return gitFail('Pull', r);
      note(firstLine(r.out) || 'Обновлено.', 7000); await afterGit(g, true);
    };
    const push = async () => {
      const g = await repoNow(); if (!g) return;
      if (!g.branch) return note('HEAD не на ветке: сначала создайте ветку.', 7000);
      const up = await gitRun(g.top, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']);
      const to = up.code ? '' : up.out.trim();
      let remote = '';
      if (!to) { const rm = (await gitRun(g.top, ['remote'])).out.split(/\r?\n/).filter(Boolean); remote = rm.includes('origin') ? 'origin' : rm[0]; if (!remote) return note('У репозитория нет remote: отправлять некуда.', 7000); }
      const log = await gitRun(g.top, ['log', '--format=%h %s', '-n', '10', ...(to ? ['@{u}..HEAD'] : ['HEAD', '--not', '--remotes'])]);
      const commits = log.out.split(/\r?\n/).filter(Boolean);
      if (to && !commits.length) return note('Отправлять нечего: всё уже на сервере.', 6000);
      if (!(await confirmBox('Отправить на сервер (push)?', [g.top, g.branch + ' → ' + (to || remote + '/' + g.branch + ' (новая ветка)'), ...(/^(main|master)$/.test(g.branch) ? ['Это основная ветка.'] : []), ...commits], 'Отправить'))) return;
      note('git push…', 4000);
      const r = await gitRun(g.top, to ? ['push'] : ['push', '-u', remote, g.branch]);
      if (r.code && /rejected|non-fast-forward|fetch first|stale info/i.test(r.err)) {
        const ch = await pickFrom('Сервер отклонил Push: ветка на сервере ушла вперёд или переписана', ['Подтянуть изменения (Pull)', 'Принудительная отправка… (опасно)'], { search: false }); if (!ch) return;
        return ch.startsWith('Подтянуть') ? pull() : doForcePush(g);
      }
      if (r.code) return gitFail('Push', r);
      note('Отправлено: ' + g.branch, 6000); await afterGit(g);
    };
    // ---- unfinished merge / rebase / cherry-pick: conflict files, resolver, finish, abort
    const conflictList = async (top) => WT.parseStatus((await gitRun(top, ['status', '--porcelain', '-z'])).out).filter((e) => CF.isConflict(e.xy));
    const opInfo = async (top) => { const gd = (await gitRun(top, ['rev-parse', '--absolute-git-dir'])).out.trim(); const has = {}; if (gd) for (const n of CF.OP_FILES) has[n] = await desktop.fs.exists(joinP(gd, n)).catch(() => false); return CF.opState(has); };
    const finishOp = async (g, op) => {
      const o = CF.OPS[op]; if (!o) return false;
      const left = await conflictList(g.top); if (left.length) { note('Остались файлы с конфликтом: ' + left.length, 7000); return false; }
      if (!(await confirmBox('Завершить ' + o.title + '?', [g.top, g.branch ? 'Ветка: ' + g.branch : '', op === 'merge' ? 'Будет создан коммит слияния.' : 'Операция продолжится со следующего шага.'].filter(Boolean), 'Завершить'))) return false;
      const r = await gitRun(g.top, o.cont); await afterGit(g, true);
      if (r.code) { gitFail('Завершить ' + o.title, r); return false; }
      note('Готово: ' + o.title + ' завершено.', 6000); return true;
    };
    const abortOp = async (g, op) => {
      const o = CF.OPS[op]; if (!o) return false;
      const n = (await gitRun(g.top, ['status', '--porcelain'])).out.split(/\r?\n/).filter(Boolean).length;
      if (!(await confirmBox('Отменить ' + o.title + '?', [g.top, 'Всё, что вы уже разрешили в конфликтах, будет потеряно. Ветка вернётся к состоянию до начала.', 'Файлов в рабочей копии сейчас затронуто: ' + n], 'Отменить ' + o.title))) return false;
      const r = await gitRun(g.top, o.abort); await afterGit(g, true);
      if (r.code) { gitFail('Отменить ' + o.title, r); return false; }
      note('Отменено: ' + o.title + '.', 6000); return true;
    };
    const conflictDialog = async (g) => {
      const files = await conflictList(g.top); if (!files.length) return note('Конфликтов нет.', 5000);
      const dirtyOpen = openIn(g).filter((f) => f.dirty && files.some((e) => e.path === f.rel)); if (dirtyOpen.length) return note('Сначала сохраните или закройте файлы: ' + dirtyOpen.map((f) => f.rel).join(', '), 8000);
      const op = await opInfo(g.top); const rb = op === 'rebase'; const opT = (CF.OPS[op] || {}).title || 'слияние';
      const capL = rb ? 'Основа' : 'Моё'; const capR = rb ? 'Ваш коммит' : 'Чужое';
      const done = new Set(); let curE = null; let model = null; let ed = null; let eol = '\n'; let finished = false;
      await modal((b2, c2) => {
        b2.style.cssText += ';height:86vh;max-height:none;overflow:hidden';
        const hd = el('div'); hd.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:10px'; const ttl = el('div'); ttl.appendChild(el('div', 'od-title', 'Конфликты · ' + nameOf(g.top) + (g.branch ? ' · ' + g.branch : ''))); ttl.appendChild(el('div', 'n', rb ? 'Идёт rebase: «Основа» это ветка, на которую накладываются ваши коммиты. Выберите, что оставить, результат внизу можно править.' : 'Идёт ' + opT + ': «Моё» это ваша ветка, «Чужое» это то, что сливается. Выберите, что оставить, результат внизу можно править.'));
        const closeB = el('button', 'btn', 'Закрыть'); closeB.onclick = () => { if (ed) ed.dispose(); if (model) model.dispose(); c2(null); }; hd.append(ttl, closeB);
        const body = el('div'); body.style.cssText = 'display:grid;grid-template-columns:250px minmax(0,1fr);gap:10px;flex:1;min-height:0'; const lst = el('div'); lst.style.cssText = 'overflow:auto;border:1px solid var(--line2);border-radius:8px;padding:4px';
        const right = el('div'); right.style.cssText = 'display:flex;flex-direction:column;gap:8px;min-height:0;min-width:0'; body.append(lst, right);
        const cards = el('div'); cards.style.cssText = 'overflow:auto;max-height:42%;display:flex;flex-direction:column;gap:8px;flex:none'; const ehost = el('div'); ehost.style.cssText = 'flex:1;min-height:140px;border:1px solid var(--line2);border-radius:8px;overflow:hidden'; const decide = el('div'); decide.style.cssText = 'display:none;flex-direction:column;gap:10px;padding:14px;border:1px solid var(--line2);border-radius:8px';
        const foot = el('div'); foot.classList.add('od-foot'); foot.style.cssText += ';align-items:center'; const hint = el('span', 'n', ''); hint.style.marginRight = 'auto'; const allL = el('button', 'btn', 'Везде: ' + capL.toLowerCase()); const allR = el('button', 'btn', 'Везде: ' + capR.toLowerCase()); const okB = el('button', 'btn primary', 'Файл разрешён'); const finB = el('button', 'btn primary', 'Завершить ' + opT); finB.style.display = 'none'; const askB = el('button', 'btn', 'Спросить Claude'); askB.title = 'Claude объяснит конфликт и предложит итог; применить его решаете вы'; foot.append(hint, askB, allL, allR, okB, finB);
        right.append(cards, ehost, decide, foot); b2.append(hd, body);
        const paintList = () => { lst.textContent = ''; for (const e of files) { const k = CF.conflictKind(e.xy); const row = el('div'); row.style.cssText = 'display:flex;gap:6px;align-items:center;padding:5px 6px;border-radius:6px;cursor:pointer' + (curE === e ? ';background:var(--sel)' : ''); const mk = el('b', '', done.has(e.path) ? '✓' : '!'); mk.style.cssText = 'width:14px;color:' + (done.has(e.path) ? 'var(--ok)' : 'var(--prod)'); const nm = el('div'); nm.style.cssText = 'flex:1;min-width:0'; const a = el('div', '', e.path.split('/').pop()); a.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap'; const b = el('div', 'n', e.path.includes('/') ? e.path.replace(/\/[^/]*$/, '') + ' · ' + k.text : k.text); b.style.cssText = 'font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap'; nm.append(a, b); row.title = e.path + ': ' + k.text; row.append(mk, nm); row.onclick = () => select(e); lst.appendChild(row); } const left = files.filter((e) => !done.has(e.path)).length; hint.textContent = left ? 'Осталось файлов: ' + left : 'Все файлы разрешены'; finB.style.display = !left && op ? '' : 'none'; };
        const pre = (lines) => { const p = el('pre'); p.style.cssText = 'margin:0;padding:6px 8px;max-height:110px;overflow:auto;font-size:12px;background:var(--term);border-radius:6px;white-space:pre'; p.textContent = lines.length ? lines.join('\n') : '(пусто)'; return p; };
        const drawCards = () => {
          cards.textContent = ''; if (!model) return; const cs = CF.conflictsOf(model.getValue());
          if (!cs.length) { cards.appendChild(el('div', 'n', 'Блоков с маркерами не осталось. Проверьте результат ниже и нажмите «Файл разрешён».')); return; }
          cs.forEach((c, k) => {
            const card = el('div', 'card'); const ct = el('div', 'ct'); ct.appendChild(el('span', '', 'Конфликт ' + (k + 1) + ' из ' + cs.length)); const go = el('button', 'btn small ghost', 'Показать в результате'); go.onclick = () => { ed.revealLineInCenter(c.start + 1); ed.setPosition({ lineNumber: c.start + 1, column: 1 }); ed.focus(); }; go.style.marginLeft = 'auto'; ct.appendChild(go); card.appendChild(ct);
            const two = el('div'); two.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:8px'; for (const [cap, lab, ls] of [[capL, c.oursLabel, c.ours], [capR, c.theirsLabel, c.theirs]]) { const col = el('div'); const h = el('div', 'n', cap + (lab ? ' · ' + lab : '')); h.style.cssText = 'font-size:12px;margin-bottom:3px'; col.append(h, pre(ls)); two.appendChild(col); } card.appendChild(two);
            const act = el('div', 'bar'); for (const [t, ch] of [['Оставить: ' + capL.toLowerCase(), 'ours'], ['Оставить: ' + capR.toLowerCase(), 'theirs'], ['Оба: сначала ' + capL.toLowerCase(), 'both'], ['Оба: сначала ' + capR.toLowerCase(), 'both-rev']]) { const b = el('button', 'btn small', t); b.onclick = () => { ed.executeEdits('conflict', [{ range: model.getFullModelRange(), text: CF.applyChoice(model.getValue(), k, ch) }]); ed.pushUndoStop(); }; act.appendChild(b); } card.appendChild(act); cards.appendChild(card);
          });
        };
        const select = async (e) => {
          curE = e; paintList(); const k = CF.conflictKind(e.xy); const full = joinP(g.top, ...e.path.split('/'));
          const raw = await desktop.fs.readFile(full, 'utf8').catch(() => null);
          if (!k.markers || (raw !== null && raw.includes('\0'))) {
            cards.style.display = 'none'; ehost.style.display = 'none'; decide.style.display = 'flex'; allL.style.display = allR.style.display = okB.style.display = 'none'; decide.textContent = '';
            decide.appendChild(el('b', '', e.path)); decide.appendChild(el('div', 'n', k.text + (raw !== null && raw.includes('\0') ? '. Бинарный файл, построчно его не сравнить.' : '.') + ' Выберите, что делать с файлом целиком.'));
            const row = el('div', 'bar'); const keep = el('button', 'btn primary', 'Оставить файл'); const del = el('button', 'btn', 'Удалить файл'); row.append(keep, del); decide.appendChild(row);
            const fin = async (args, what) => { const r = await gitRun(g.top, ['--literal-pathspecs', ...args, '--', e.path]); if (r.code) return gitFail(what, r); done.add(e.path); note(what + ': ' + e.path, 4000); paintList(); const nx = files.find((x) => !done.has(x.path)); if (nx) select(nx); };
            keep.onclick = () => fin(['add'], 'Оставлен'); del.onclick = () => fin(['rm'], 'Удалён');
            return;
          }
          cards.style.display = 'flex'; ehost.style.display = ''; decide.style.display = 'none'; allL.style.display = allR.style.display = okB.style.display = '';
          eol = raw && raw.includes('\r\n') ? '\r\n' : '\n'; const t = (raw || '').replace(/\r\n/g, '\n');
          if (model) model.dispose(); model = monaco.editor.createModel(t, ED.languageFor(e.path));
          if (!ed) ed = monaco.editor.create(ehost, Object.assign(edOpts(), { minimap: { enabled: false }, model })); else ed.setModel(model);
          model.onDidChangeContent(() => drawCards()); drawCards();
        };
        const next = () => { const nx = files.find((x) => !done.has(x.path)); if (nx) select(nx); else paintList(); };
        allL.onclick = () => { if (model) { ed.executeEdits('conflict', [{ range: model.getFullModelRange(), text: CF.applyAll(model.getValue(), 'ours') }]); ed.pushUndoStop(); } };
        allR.onclick = () => { if (model) { ed.executeEdits('conflict', [{ range: model.getFullModelRange(), text: CF.applyAll(model.getValue(), 'theirs') }]); ed.pushUndoStop(); } };
        okB.onclick = async () => {
          if (!curE || !model) return; const t = model.getValue(); const left = CF.countConflicts(t);
          if (left && !(await confirmBox('Остались блоки с маркерами', [left + ' шт. Строки <<<<<<< и >>>>>>> попадут в файл.', 'Всё равно считать файл разрешённым?'], 'Считать разрешённым'))) return;
          const full = joinP(g.top, ...curE.path.split('/'));
          try { await desktop.fs.writeFile(full, eol === '\r\n' ? t.replace(/\n/g, '\r\n') : t, 'utf8'); } catch (e) { return note('Не сохранилось: ' + e.message, 9000); }
          const r = await gitRun(g.top, ['--literal-pathspecs', 'add', '--', curE.path]); if (r.code) return gitFail('git add', r);
          done.add(curE.path); note('Файл разрешён: ' + curE.path, 4000); next();
        };
        askB.onclick = async () => {
          if (!curE || !model) return; if (ED.isSecretFile(curE.path, model.getValue())) return note('Секретный файл не отправляется в Claude.', 7000);
          const text = ED.claudeAsk({ file: curE.path, root: g.top, range: '', question: 'В файле конфликт слияния (маркеры <<<<<<<, =======, >>>>>>>). Объясни, чем отличаются варианты, и предложи итоговый текст блоков. Файл не меняй: применить предложение решаю я.', code: maskSecrets(model.getValue()).slice(0, 60000), problems: [] });
          await desktop.fs.mkdir('~/.ops-deck/handoff', { recursive: true }).catch(() => {}); const fp = await opsPath('handoff/ask-' + Date.now() + '.md'); await desktop.fs.writeFile(fp, text, 'utf8');
          const pid = defaultProviderId(); const prov = providers()[pid];
          let spec; try { spec = await providerSpec(pid); } catch (e) { return note('Провайдер: ' + e.message, 12000); }
          closeB.onclick(); minimize(); const tb = runClaude(spec.command, [...(spec.prefix || []), ...PV.cliArgs(prov, { prompt: 'Прочитай файл ' + fp + ' и выполни запрос из него. Ничего не меняй в файлах.' })], g.top, provShort(pid) + ' · ' + nameOf(g.top) + ' (конфликт)'); markAiTab(tb, pid, '');
        };
        finB.onclick = async () => {
          // the file on screen has no markers left but was not marked as resolved: that is the same as «Файл разрешён»
          if (curE && model && !done.has(curE.path) && !CF.countConflicts(model.getValue()) && (await conflictList(g.top)).some((x) => x.path === curE.path)) await okB.onclick();
          if (await finishOp(g, op)) { finished = true; closeB.onclick(); }
        };
        paintList(); select(files[0]);
      }, 1240);
      await afterGit(g, true);
    };
    // ---- «⋯ Git»: operations by safety level (src/core/gitops.js), history graph, dangerous operations
    let gitBusy = false;
    const needSaved = (g) => { const u = openIn(g).filter((f) => f.dirty); if (u.length) { note('Сначала сохраните файлы: ' + u.map((f) => f.rel).join(', '), 8000); return false; } return true; };
    const lines = (r) => r.out.split(/\r?\n/).filter(Boolean);
    const protectedList = () => (c.gitProtected && c.gitProtected.length ? c.gitProtected : GO.DEFAULT_PROTECTED);
    const onServer = async (g, rev) => lines(await gitRun(g.top, ['branch', '-r', '--contains', rev])).some((l) => !/->/.test(l));
    const hashOf = (label) => String(label || '').split(' ')[0];
    const commitLabels = async (g, range, n) => lines(await gitRun(g.top, ['log', '--format=%h %s (%an, %ar)', '-n', String(n || 50), range]));
    // run a git command, reload what the editor shows, and send conflicts to the resolver
    const execOp = async (g, what, args, doneMsg) => {
      const r = await gitRun(g.top, args); await afterGit(g, true);
      if (r.code) { if ((await conflictList(g.top)).length) { note('Есть конфликты: разрешите их.', 6000); await conflictDialog(g); return r; } gitFail(what, r); return r; }
      note(doneMsg || firstLine(r.out) || 'Готово: ' + what, 7000); return r;
    };
    // Level 3: red frame, what is lost, the command, a backup option, the name typed in, a pause before the button works.
    const dangerDialog = (o) => modal((b2, c2) => {
      b2.style.borderColor = 'var(--prodline)'; b2.appendChild(el('div', 'od-title', o.title));
      if (o.protectedBranch) { const t = el('span', 'tag prod', 'защищённая ветка: ' + o.protectedBranch); t.style.alignSelf = 'flex-start'; b2.appendChild(t); }
      if (o.intro) b2.appendChild(el('div', 'od-sub', o.intro));
      if (o.lose && o.lose.length) { const bx = el('div'); bx.style.cssText = 'border:1px solid var(--prodline);background:var(--prodbg);border-radius:8px;padding:8px 10px;max-height:190px;overflow:auto'; const h = el('b', '', o.loseTitle || 'Будет потеряно: ' + o.lose.length); h.style.color = 'var(--prod)'; bx.appendChild(h); for (const l of o.lose.slice(0, 40)) { const d = el('div', 'mono', l); d.style.fontSize = '12px'; bx.appendChild(d); } if (o.lose.length > 40) bx.appendChild(el('div', 'n', '…и ещё ' + (o.lose.length - 40))); b2.appendChild(bx); }
      if (o.command) { b2.appendChild(el('div', 'n', 'Будет выполнено')); b2.appendChild(el('div', 'mono od-code', o.command)); }
      let bk = null; if (o.backupText) { const l = el('label', 'chk'); bk = el('input'); bk.type = 'checkbox'; bk.checked = true; l.append(bk, el('span', 't', o.backupText)); b2.appendChild(l); }
      b2.appendChild(el('div', 'n', 'Для подтверждения введите: ' + o.phrase)); const inp = el('input'); inp.setAttribute('aria-label', 'Подтверждение'); inp.autocomplete = 'off'; b2.appendChild(inp);
      const foot = el('div', 'od-foot'); const no = el('button', 'btn', 'Отмена'); const yes = el('button', 'btn danger', o.ok); yes.disabled = true; foot.append(no, yes); b2.appendChild(foot);
      no.onclick = () => c2(null); let t0 = 0; let tm = null;
      const upd = () => { clearTimeout(tm); if (inp.value.trim() !== o.phrase) { yes.disabled = true; yes.textContent = o.ok; t0 = 0; return; } if (!t0) t0 = Date.now(); const left = GO.DELAY_MS - (Date.now() - t0); if (left > 0) { yes.disabled = true; yes.textContent = o.ok + ' · ' + Math.ceil(left / 1000); tm = setTimeout(upd, 250); } else { yes.disabled = false; yes.textContent = o.ok; } };
      inp.oninput = upd; yes.onclick = () => { if (!yes.disabled && inp.value.trim() === o.phrase) c2({ backup: bk ? bk.checked : false }); }; inp.focus();
    }, 640);
    const upstreamOf = async (g) => { const up = await gitRun(g.top, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']); if (up.code) return null; const full = up.out.trim(); const [remote, ...rest] = full.split('/'); return { full, remote, branch: rest.join('/') }; };
    const doForcePush = async (g) => {
      if (!g.branch) return note('HEAD не на ветке.', 6000);
      const up = await upstreamOf(g); if (!up) return note('У ветки нет пары на сервере: обычный Push создаст её, force не нужен.', 8000);
      const prot = GO.isProtected(up.branch, protectedList()) || GO.isProtected(g.branch, protectedList());
      if (prot && c.gitForceBlock) return note('Force push запрещён настройками для защищённой ветки ' + up.branch + '.', 9000);
      note('Сверяюсь с сервером…', 3000); const f = await gitRun(g.top, ['fetch', up.remote]); if (f.code) return gitFail('Fetch', f);
      const lost = await commitLabels(g, 'HEAD..' + up.full, 60); const mine = await commitLabels(g, up.full + '..HEAD', 60);
      if (!mine.length && !lost.length) return note('Ветки совпадают, отправлять нечего.', 6000);
      const stamp = GO.stampOf(); const args = GO.forcePush(up.remote, g.branch, up.branch);
      const r = await dangerDialog({ title: 'Принудительная отправка (force push)', protectedBranch: prot ? up.branch : '', intro: up.full + ' будет заменена вашей веткой ' + g.branch + '. Вы отправите коммитов: ' + mine.length + '. Остальные участники должны будут пересобрать свои копии.', lose: lost, loseTitle: 'Пропадут на сервере: ' + lost.length, command: 'git ' + args.join(' '), backupText: lost.length ? 'Сначала сохранить копию на сервере: ' + GO.backupName(up.branch, stamp) : '', phrase: up.branch, ok: 'Отправить принудительно' });
      if (!r) return;
      if (r.backup) { const b = await gitRun(g.top, GO.backupPush(up.remote, up.branch, stamp)); if (b.code) return gitFail('Копия на сервере', b); }
      note('git push --force-with-lease…', 5000);
      const p = await gitRun(g.top, args); await afterGit(g); if (p.code) return gitFail('Force push', p);
      note('Отправлено принудительно: ' + g.branch + (r.backup ? '. Копия: ' + GO.backupName(up.branch, stamp) : ''), 10000);
    };
    const doResetHard = async (g, ref0) => {
      const target = ref0 || await dialog({ title: 'Reset --hard: к какому коммиту?', text: 'Ветка ' + (g.branch || 'HEAD') + ' будет переставлена на этот коммит, файлы заменены. Например HEAD~1, origin/main или хеш.', value: 'HEAD', ok: 'Дальше' }); if (!target) return;
      const t = target.trim(); if (!(GO.isRef(t) || GO.isHash(t))) return note('Недопустимое имя коммита.', 6000);
      if ((await gitRun(g.top, ['rev-parse', '--verify', '--quiet', t + '^{commit}'])).code) return note('Такого коммита нет: ' + t, 6000);
      const dirty = lines(await gitRun(g.top, ['status', '--porcelain'])); const lost = await commitLabels(g, t + '..HEAD', 60);
      const stamp = GO.stampOf(); const bname = GO.backupName(g.branch || 'HEAD', stamp);
      const r = await dangerDialog({ title: 'Reset --hard', intro: (g.branch || 'HEAD') + ' → ' + t + '. Файлы рабочей папки будут заменены.', lose: [...dirty.map((x) => 'файл: ' + x), ...lost.map((x) => 'коммит: ' + x)], loseTitle: 'Будет потеряно: незакоммиченных файлов ' + dirty.length + ', коммитов ' + lost.length, command: 'git ' + GO.resetHard(t).join(' '), backupText: dirty.length || lost.length ? 'Сохранить копию' + (lost.length ? ': ветка ' + bname : '') + (dirty.length ? (lost.length ? ' и ' : ': ') + 'stash с незакоммиченным' : '') : '', phrase: g.branch || nameOf(g.top), ok: 'Выполнить reset --hard' });
      if (!r || !needSaved(g)) return;
      if (r.backup) { if (lost.length) { const b = await gitRun(g.top, ['branch', bname, 'HEAD']); if (b.code) return gitFail('Резервная ветка', b); } if (dirty.length) { const s = await gitRun(g.top, GO.stashPush('ops-deck: перед reset --hard ' + stamp, true)); if (s.code) return gitFail('Stash', s); } }
      await execOp(g, 'Reset --hard', GO.resetHard(t), 'Ветка переставлена на ' + t + (r.backup ? '. Копия: ' + (lost.length ? bname : '') + (dirty.length ? ' + stash' : '') : ''));
    };
    const doDeleteRemote = async (g) => {
      const refs = lines(await gitRun(g.top, ['for-each-ref', '--format=%(refname:short)', 'refs/remotes'])).filter((x) => x.includes('/') && !/\/HEAD$/.test(x)); if (!refs.length) return note('Серверных веток нет: сделайте Fetch.', 6000);
      const pick = await pickFrom('Удалить на сервере: какую ветку?', refs); if (!pick) return; const [remote, ...rest] = pick.split('/'); const branch = rest.join('/');
      const prot = GO.isProtected(branch, protectedList()); if (prot && c.gitForceBlock) return note('Удаление защищённой ветки запрещено настройками.', 8000);
      const unmerged = await commitLabels(g, 'HEAD..' + pick, 30); const stamp = GO.stampOf(); const bname = GO.backupName(branch, stamp);
      const r = await dangerDialog({ title: 'Удалить ветку на сервере', protectedBranch: prot ? branch : '', intro: pick + ' исчезнет у всей команды.', lose: unmerged, loseTitle: 'Коммиты, которых нет в вашей текущей ветке: ' + unmerged.length, command: 'git ' + GO.deleteRemoteBranch(remote, branch).join(' '), backupText: 'Сохранить копию у себя: ветка ' + bname, phrase: branch, ok: 'Удалить на сервере' }); if (!r) return;
      if (r.backup) { const b = await gitRun(g.top, ['branch', bname, pick]); if (b.code) return gitFail('Резервная ветка', b); }
      const d = await gitRun(g.top, GO.deleteRemoteBranch(remote, branch)); await afterGit(g); if (d.code) return gitFail('Удаление на сервере', d);
      note('Удалено на сервере: ' + pick + (r.backup ? '. Копия: ' + bname : ''), 9000);
    };
    const doClean = async (g) => {
      const pv = lines(await gitRun(g.top, GO.cleanPreview())).map((x) => x.replace(/^Would remove /, '')); if (!pv.length) return note('Неотслеживаемых файлов нет.', 5000);
      const r = await dangerDialog({ title: 'Удалить неотслеживаемые файлы', intro: 'Файлы, которых нет в git, будут удалены с диска, вернуть их нельзя. Игнорируемые через .gitignore не трогаются.', lose: pv, loseTitle: 'Будет удалено: ' + pv.length, command: 'git ' + GO.cleanRun().join(' '), phrase: nameOf(g.top), ok: 'Удалить файлы' });
      if (!r || !needSaved(g)) return; await execOp(g, 'Clean', GO.cleanRun(), 'Удалено файлов: ' + pv.length);
    };
    const protectSettings = async () => {
      const p = await dialog({ title: 'Защищённые ветки', text: 'Шаблоны через запятую, «*» означает любые символы. Для них у force push и удаления на сервере красная рамка.', value: protectedList().join(', '), ok: 'Дальше' }); if (p === null) return;
      const list = p.split(',').map((x) => x.trim()).filter(Boolean); const mode = await pickFrom('Force push и удаление на сервере для защищённых веток', ['Разрешать с подтверждением (по умолчанию)', 'Запретить полностью'], { search: false }); if (!mode) return;
      c.gitProtected = list; c.gitForceBlock = mode.startsWith('Запретить'); save(); note('Сохранено.', 4000);
    };
    // ---- level 1-2 operations
    const opPullRebase = async (g) => { if (!needSaved(g)) return; if (!(await confirmBox('Pull с rebase?', [g.top, g.branch + ': ваши коммиты (' + gi.ahead + ') будут перенесены поверх серверных (' + gi.behind + ').', 'Незакоммиченные правки временно спрячутся и вернутся.'], 'Выполнить'))) return; await execOp(g, 'Pull с rebase', GO.pullRebase(), 'Ветка обновлена (rebase).'); };
    const refList = async (g, withRemote) => lines(await gitRun(g.top, ['for-each-ref', '--format=%(refname:short)', 'refs/heads', ...(withRemote ? ['refs/remotes'] : [])])).filter((x) => x !== g.branch && !/\/HEAD$/.test(x));
    const opMerge = async (g) => {
      if (!needSaved(g)) return; const b = await pickFrom('Слить в ' + (g.branch || 'текущую') + ' ветку…', await refList(g, true)); if (!b) return;
      const inc = await commitLabels(g, 'HEAD..' + b, 20); if (!inc.length) return note('В ' + b + ' нет ничего нового.', 7000);
      if (!(await confirmBox('Слить ' + b + ' в ' + g.branch + '?', ['Новых коммитов: ' + inc.length, ...inc.slice(0, 8)], 'Слить'))) return; await execOp(g, 'Merge', GO.merge(b), 'Слияние выполнено.');
    };
    const rewriteWarn = (pushed) => (pushed ? ['⚠ Эти коммиты уже на сервере. После перезаписи Push будет отклонён и понадобится принудительная отправка (уровень 3).'] : []);
    const opRebase = async (g) => {
      if (!needSaved(g)) return; const b = await pickFrom('Rebase ' + g.branch + ' на…', await refList(g, true)); if (!b) return;
      const mine = await commitLabels(g, b + '..HEAD', 30); if (!mine.length) return note('Нечего переносить: ' + g.branch + ' уже поверх ' + b + '.', 7000);
      const pushed = await onServer(g, 'HEAD');
      if (!(await confirmBox('Rebase на ' + b + '?', ['Переносится коммитов: ' + mine.length, ...mine.slice(0, 8), 'Начнётся со слияния пошагово; при конфликтах откроется экран их разрешения, rebase можно отменить.', ...rewriteWarn(pushed)], 'Начать rebase'))) return;
      await execOp(g, 'Rebase', GO.rebase(b), 'Rebase выполнен.');
    };
    const opDeleteBranch = async (g) => {
      const b = await pickFrom('Удалить локальную ветку', await refList(g, false)); if (!b) return;
      if (!(await confirmBox('Удалить ветку ' + b + '?', ['Только локальная ветка; на сервере она останется.', 'Git откажется удалять ветку с неслитыми коммитами.'], 'Удалить'))) return;
      const r = await gitRun(g.top, GO.branchDelete(b, false));
      if (!r.code) { await afterGit(g); return note('Ветка удалена: ' + b, 6000); }
      if (!/not fully merged/i.test(r.err)) return gitFail('Удалить ветку', r);
      const un = await commitLabels(g, 'HEAD..' + b, 20);
      if (!(await confirmBox('В ветке ' + b + ' есть несохранённые в других ветках коммиты', [...un.slice(0, 10), 'Удалить всё равно? Вернуть их можно только через reflog.'], 'Удалить с коммитами'))) return;
      await execOp(g, 'Удалить ветку', GO.branchDelete(b, true), 'Ветка удалена вместе с коммитами: ' + b);
    };
    const opRename = async (g) => { if (!g.branch) return; const n = await dialog({ title: 'Переименовать ветку ' + g.branch, text: 'Только локально. Ветка на сервере не меняется.', value: g.branch, ok: 'Переименовать' }); if (!n || n.trim() === g.branch) return; if (!WT.isSafeBranch(n.trim())) return note('Имя ветки: латиница, цифры, «-», «_», «.», «/».', 8000); await execOp(g, 'Переименовать', GO.branchRename(g.branch, n.trim()), 'Ветка переименована: ' + n.trim()); };
    const opAmend = async (g) => {
      const subj = (await gitRun(g.top, ['log', '-1', '--format=%s'])).out.trim(); const msg = await dialog({ title: 'Изменить последний коммит', text: 'Сообщение коммита. Файлы из индекса добавятся в него.', value: subj, ok: 'Дальше' }); if (msg === null) return;
      const pushed = await onServer(g, 'HEAD');
      if (!(await confirmBox(pushed ? 'Коммит уже на сервере: изменить?' : 'Изменить последний коммит?', [g.top, 'Было: ' + subj, 'Станет: ' + (msg.trim() || subj), ...rewriteWarn(pushed)], 'Изменить'))) return;
      await execOp(g, 'Amend', GO.amend(msg.trim() === subj ? '' : msg), 'Последний коммит изменён.');
    };
    const opRevert = async (g) => { const l = await commitLabels(g, 'HEAD', 50); const p = await pickFrom('Отменить коммит (создаст новый, обратный)', l); if (!p) return; if (!needSaved(g)) return; if (!(await confirmBox('Отменить коммит?', [p, 'Будет создан новый коммит, который отменяет этот. История не переписывается.'], 'Отменить коммит'))) return; await execOp(g, 'Revert', GO.revert(hashOf(p)), 'Создан коммит, отменяющий ' + hashOf(p)); };
    const opCherry = async (g) => {
      const b = await pickFrom('Cherry-pick: из какой ветки?', await refList(g, true)); if (!b) return; const l = await commitLabels(g, 'HEAD..' + b, 50); if (!l.length) return note('В ' + b + ' нет коммитов, которых нет у вас.', 7000);
      const p = await pickFrom('Какой коммит взять в ' + g.branch, l); if (!p) return; if (!needSaved(g)) return;
      if (!(await confirmBox('Перенести коммит?', [p, 'Копия коммита добавится в ' + g.branch + '.'], 'Перенести'))) return; await execOp(g, 'Cherry-pick', GO.cherryPick([hashOf(p)]), 'Коммит перенесён: ' + hashOf(p));
    };
    const opSquash = async (g) => {
      if (!needSaved(g)) return; const ns = await dialog({ title: 'Объединить последние коммиты', text: 'Сколько последних коммитов объединить в один (от 2).', value: '2', ok: 'Дальше' }); if (!ns) return; const n = parseInt(ns, 10);
      if (!(n >= 2 && n <= 200)) return note('Число от 2 до 200.', 6000); const list = await commitLabels(g, 'HEAD~' + n + '..HEAD', n); if (list.length < n) return note('В ветке меньше ' + n + ' коммитов.', 6000);
      const msg = await dialog({ title: 'Сообщение объединённого коммита', text: list.join('\n'), value: list[list.length - 1].replace(/^\S+ /, '').replace(/ \([^)]*\)$/, ''), ok: 'Дальше' }); if (!msg || !msg.trim()) return;
      const pushed = await onServer(g, 'HEAD~' + (n - 1));
      if (!(await confirmBox('Объединить ' + n + ' коммитов в один?', [...list, 'Новое сообщение: ' + msg.trim(), ...rewriteWarn(pushed)], 'Объединить'))) return;
      const [a, b] = GO.squashSteps(n, msg); const r1 = await gitRun(g.top, a); if (r1.code) return gitFail('Объединить (reset)', r1);
      const r2 = await gitRun(g.top, b); await afterGit(g, true); if (r2.code) return gitFail('Объединить (коммит). Изменения остались в индексе: нажмите «Коммит»', r2); note('Объединено коммитов: ' + n, 7000);
    };
    const opReset = async (g) => {
      const l = await commitLabels(g, 'HEAD', 50); const p = await pickFrom('Reset: на какой коммит переставить ' + g.branch + '?', l); if (!p) return;
      const mode = await pickFrom('Что сделать с изменениями', ['Оставить в индексе (soft)', 'Оставить в файлах (mixed)'], { search: false }); if (!mode) return;
      if (!needSaved(g)) return; const h = hashOf(p); const gone = await commitLabels(g, h + '..HEAD', 30); const pushed = gone.length ? await onServer(g, 'HEAD') : false;
      if (!(await confirmBox('Переставить ' + g.branch + ' на ' + h + '?', ['Коммитов уйдёт из ветки: ' + gone.length, ...gone.slice(0, 8), 'Файлы не меняются: их изменения останутся ' + (mode.includes('soft') ? 'в индексе.' : 'в рабочей папке.'), ...rewriteWarn(pushed)], 'Переставить'))) return;
      await execOp(g, 'Reset', GO.reset(h, mode.includes('soft') ? 'soft' : 'mixed'), 'Ветка переставлена на ' + h);
    };
    const opStash = async (g) => { const m = await dialog({ title: 'Спрятать изменения', text: 'Название (можно пустым). Новые файлы тоже спрячутся.', value: '', ok: 'Спрятать' }); if (m === null) return; await execOp(g, 'Stash', GO.stashPush(m, true), 'Изменения спрятаны.'); };
    const opStashList = async (g) => {
      const l = lines(await gitRun(g.top, ['stash', 'list', '--format=%gd  %s (%cr)'])); if (!l.length) return note('Спрятанных изменений нет.', 5000);
      const p = await pickFrom('Спрятанные изменения', l, { search: false }); if (!p) return; const ref = p.split(' ')[0];
      const a = await pickFrom(p, ['Показать', 'Применить', 'Применить и удалить из списка (pop)', 'Удалить из списка (⚠)'], { search: false }); if (!a) return;
      if (a === 'Показать') return textModal('Stash ' + ref, (await gitRun(g.top, ['stash', 'show', '-p', '--no-color', ref])).out || 'Пусто');
      if (a.startsWith('Удалить')) { if (!(await confirmBox('Удалить из списка?', [p, 'Спрятанные изменения пропадут.'], 'Удалить'))) return; return execOp(g, 'Stash drop', GO.stashDrop(ref), 'Удалено: ' + ref); }
      if (!needSaved(g)) return; await execOp(g, 'Stash', GO.stashApply(ref, a.includes('pop')), 'Изменения возвращены.');
    };
    const opTag = async (g) => { const n = await dialog({ title: 'Новый тег на текущем коммите', text: 'Например v1.4.0. Тег только локальный.', value: '', ok: 'Создать' }); if (!n || !n.trim()) return; if (!GO.isTagName(n.trim())) return note('Имя тега: латиница, цифры, «.», «_», «-», «/».', 7000); await execOp(g, 'Тег', GO.tagCreate(n.trim()), 'Тег создан: ' + n.trim()); };
    const opTagList = async (g) => {
      const l = lines(await gitRun(g.top, ['for-each-ref', '--sort=-creatordate', '--format=%(refname:short)  %(objectname:short) %(subject)', 'refs/tags'])).slice(0, 100); if (!l.length) return note('Тегов нет.', 5000);
      const p = await pickFrom('Теги', l); if (!p) return; const name = p.split(' ')[0];
      if (!(await confirmBox('Удалить локальный тег ' + name + '?', [p, 'Тег на сервере не меняется.'], 'Удалить тег'))) return; await execOp(g, 'Тег', GO.tagDelete(name), 'Тег удалён: ' + name);
    };
    const opDiag = async (g, kind) => {
      if (kind === 'in') return textModal('На сервере есть, у вас нет', (await commitLabels(g, 'HEAD..@{u}', 100)).join('\n') || 'Ничего нет (или у ветки нет пары на сервере).');
      if (kind === 'out') return textModal('У вас есть, на сервере нет', (await commitLabels(g, '@{u}..HEAD', 100)).join('\n') || 'Ничего нет (или у ветки нет пары на сервере).');
      return textModal('Reflog: куда указывал HEAD', (await gitRun(g.top, ['reflog', '-n', '80', '--format=%h  %gd  %gs'])).out || 'Пусто');
    };
    // ---- Claude: only reads and suggests, you apply
    const askClaude = async (g, kind, hash) => {
      let title; let q; let body;
      if (kind === 'review') { body = (await gitRun(g.top, ['diff', 'HEAD', '--no-color', '-U3'])).out; if (!body.trim()) return note('Изменений для ревью нет.', 6000); title = 'Ревью изменений'; q = 'Сделай ревью этих изменений: ошибки, риски, что упущено. Предложи правки текстом.'; }
      else if (kind === 'log') { body = (await gitRun(g.top, ['log', '-n', '30', '--stat', '--no-color'])).out; title = 'Объяснить историю'; q = 'Кратко объясни, что происходило в этих коммитах и в каком порядке.'; }
      else if (kind === 'mr') { const up = await upstreamOf(g); body = (await gitRun(g.top, ['log', '--no-color', '--stat', up ? up.full + '..HEAD' : '-n10'])).out; if (!body.trim()) body = (await gitRun(g.top, ['log', '--no-color', '--stat', '-n', '10'])).out; title = 'Описание merge request'; q = 'Напиши заголовок и описание merge request по этим коммитам: что и зачем изменено, на что обратить внимание при ревью.'; }
      else { body = (await gitRun(g.top, ['show', '--no-color', '--stat', '-p', hash])).out; title = 'Коммит ' + hash.slice(0, 7); q = 'Объясни этот коммит: что он делает и нет ли в нём проблем.'; }
      const text = ED.claudeAsk({ file: title, root: g.top, range: '', question: q, code: maskSecrets(body).slice(0, 60000), problems: [] });
      await desktop.fs.mkdir('~/.ops-deck/handoff', { recursive: true }).catch(() => {}); const fp = await opsPath('handoff/ask-' + Date.now() + '.md'); await desktop.fs.writeFile(fp, text, 'utf8');
      const pid = defaultProviderId(); const prov = providers()[pid];
      let spec; try { spec = await providerSpec(pid); } catch (e) { return note('Провайдер: ' + e.message, 12000); }
      minimize(); const tb = runClaude(spec.command, [...(spec.prefix || []), ...PV.cliArgs(prov, { prompt: 'Прочитай файл ' + fp + ' и выполни запрос из него. Ничего не меняй в файлах.' })], g.top, provShort(pid) + ' · ' + nameOf(g.top) + ' (' + title + ')'); markAiTab(tb, pid, '');
    };
    // a commit message from the selected files' diff: a single headless run, the text only fills the field
    const suggestMessage = async (g, paths) => {
      const ok = paths.filter((p) => !ED.isSecretFile(p)); if (!ok.length) throw new Error('нет файлов, которые можно отправить');
      const d = (await gitRun(g.top, ['--literal-pathspecs', 'diff', 'HEAD', '--no-color', '-U2', '--', ...ok])).out; const body = maskSecrets(d).slice(0, 18000); if (!body.trim()) throw new Error('в выбранных файлах нет изменений относительно HEAD (новые файлы AI не видит)');
      const pid = defaultProviderId(); const prov = providers()[pid];
      const spec = await providerSpec(pid); const prompt = 'Напиши сообщение для git-коммита по этому diff: первая строка до 70 символов, повелительное наклонение, по-русски; при необходимости пустая строка и пара пунктов. Ответь только текстом сообщения, без кавычек и пояснений.\n\n' + body;
      const r = await runCmd(spec.command, [...(spec.prefix || []), ...PV.cliArgs(prov, { prompt, print: true })], { timeout: 120000, cwd: g.top }); if (r.code) throw new Error(firstLine(r.err) || 'AI CLI не запустился');
      return r.out.trim().replace(/^```\w*\n?|\n?```$/g, '').trim();
    };
    // ---- history graph
    const PAL = ['#4cc9b0', '#7aa2f7', '#e6c07b', '#c792ea', '#ff8a80', '#8fe3cf'];
    const historyDialog = async (g) => {
      let all = true; const load = async () => GG.parseLog((await gitRun(g.top, ['log', ...(all ? ['--all'] : []), '--date-order', '-n', '400', '--format=' + GG.LOG_FORMAT])).out);
      let commits = await load(); if (!commits.length) return note('История пуста.', 5000);
      await modal((b2, c2) => {
        b2.style.cssText += ';height:86vh;max-height:none;overflow:hidden';
        const hd = el('div'); hd.style.cssText = 'display:flex;gap:10px;align-items:center'; hd.appendChild(el('div', 'od-title', 'История · ' + nameOf(g.top)));
        const q = el('input'); q.placeholder = 'Поиск по сообщению, автору, хешу'; q.style.cssText = 'flex:1;margin-left:10px'; q.setAttribute('aria-label', 'Поиск');
        const al = el('label', 'chk'); const ac = el('input'); ac.type = 'checkbox'; ac.checked = true; al.append(ac, el('span', 't', 'Все ветки')); const cl = el('button', 'btn', 'Закрыть'); cl.onclick = () => c2(null); hd.append(q, al, cl);
        const body = el('div'); body.style.cssText = 'display:grid;grid-template-columns:minmax(0,1fr) 380px;gap:10px;flex:1;min-height:0'; const list = el('div'); list.style.cssText = 'overflow:auto;border:1px solid var(--line2);border-radius:8px'; const side = el('div'); side.style.cssText = 'display:flex;flex-direction:column;gap:8px;min-height:0;overflow:auto'; body.append(list, side); b2.append(hd, body);
        let sel = null;
        const refresh = async () => { commits = await load(); draw(); };
        const afterOp = async () => { await refresh(); };
        const act = (f) => async () => { try { await f(); } catch (e) { note('Git: ' + e.message, 9000); } };
        const commitMenu = (cm) => { const h = cm.hash; desktop.Menu.popup([
          { label: 'Переключиться на этот коммит', click: act(async () => { if (!needSaved(g)) return; if (!(await confirmBox('Переключиться?', [cm.short + ' ' + cm.subject, 'HEAD окажется «не на ветке»: чтобы сохранить работу, создайте ветку.'], 'Переключиться'))) return; await execOp(g, 'Переключение', ['switch', '--detach', h]); await afterOp(); }) },
          { label: 'Новая ветка отсюда…', click: act(async () => { const n = await dialog({ title: 'Новая ветка от ' + cm.short, value: '', ok: 'Создать' }); if (!n || !n.trim()) return; if (!WT.isSafeBranch(n.trim())) return note('Недопустимое имя ветки.', 6000); await execOp(g, 'Ветка', ['switch', '-c', n.trim(), h], 'Создана ветка ' + n.trim()); await afterOp(); }) },
          { label: 'Cherry-pick в текущую ветку', click: act(async () => { if (!needSaved(g)) return; if (!(await confirmBox('Перенести коммит?', [cm.short + ' ' + cm.subject, 'Копия добавится в ' + g.branch], 'Перенести'))) return; await execOp(g, 'Cherry-pick', GO.cherryPick([h]), 'Коммит перенесён.'); await afterOp(); }) },
          { label: 'Revert этого коммита', click: act(async () => { if (!needSaved(g)) return; if (!(await confirmBox('Отменить коммит?', [cm.short + ' ' + cm.subject, 'Будет создан новый обратный коммит.'], 'Отменить коммит'))) return; await execOp(g, 'Revert', GO.revert(h), 'Создан отменяющий коммит.'); await afterOp(); }) },
          { type: 'separator' },
          { label: 'Reset текущей ветки сюда (оставить изменения)…', click: act(async () => { const mode = await pickFrom('Что сделать с изменениями', ['Оставить в индексе (soft)', 'Оставить в файлах (mixed)'], { search: false }); if (!mode) return; if (!needSaved(g)) return; const gone = await commitLabels(g, h + '..HEAD', 30); const pushed = gone.length ? await onServer(g, 'HEAD') : false; if (!(await confirmBox('Переставить ' + g.branch + ' на ' + cm.short + '?', ['Коммитов уйдёт из ветки: ' + gone.length, ...gone.slice(0, 8), ...rewriteWarn(pushed)], 'Переставить'))) return; await execOp(g, 'Reset', GO.reset(h, mode.includes('soft') ? 'soft' : 'mixed'), 'Ветка переставлена.'); await afterOp(); }) },
          { label: '⚠ Reset --hard сюда…', click: act(async () => { await doResetHard(g, h); await afterOp(); }) },
          { type: 'separator' },
          { label: 'Поставить тег…', click: act(async () => { const n = await dialog({ title: 'Тег на ' + cm.short, value: '', ok: 'Создать' }); if (!n || !n.trim()) return; if (!GO.isTagName(n.trim())) return note('Недопустимое имя тега.', 6000); await execOp(g, 'Тег', GO.tagCreate(n.trim(), h), 'Тег создан.'); await afterOp(); }) },
          { label: 'Копировать хеш', click: () => { navigator.clipboard.writeText(h).then(() => note('Скопировано: ' + h, 3000)).catch(() => note(h, 8000)); } },
          { label: 'Спросить Claude об этом коммите', click: act(async () => { await askClaude(g, 'commit', h); }) },
        ]).catch(() => {}); };
        const showSide = async (cm) => {
          side.textContent = ''; side.appendChild(el('b', '', cm.subject)); side.appendChild(el('div', 'n', cm.short + ' · ' + cm.author + ' · ' + new Date(cm.time).toLocaleString('ru-RU')));
          if (cm.parents.length > 1) side.appendChild(el('div', 'n', 'Слияние: родители ' + cm.parents.map((x) => x.slice(0, 7)).join(', ')));
          const bar = el('div', 'bar'); const more = el('button', 'btn small', 'Действия ▾'); more.onclick = () => commitMenu(cm); const full = el('button', 'btn small', 'Весь diff'); full.onclick = async () => textModal('Коммит ' + cm.short, (await gitRun(g.top, ['show', '--no-color', '--stat', '-p', cm.hash])).out); bar.append(more, full); side.appendChild(bar);
          const pre = el('pre'); pre.style.cssText = 'margin:0;font-size:12px;white-space:pre-wrap;background:var(--term);border-radius:8px;padding:8px'; pre.textContent = 'Читаю…'; side.appendChild(pre);
          pre.textContent = (await gitRun(g.top, ['show', '--no-color', '--stat', '--format=%b', cm.hash])).out.trim() || '(без описания)';
        };
        const draw = () => {
          list.textContent = ''; const L = GG.layout(commits); const w = Math.min(L.width, 12); const f = q.value.trim().toLowerCase(); let n = 0;
          commits.forEach((cm, i) => {
            if (f && !(cm.subject + ' ' + cm.author + ' ' + cm.hash).toLowerCase().includes(f)) return; n++; if (n > 400) return;
            const row = el('div'); row.style.cssText = 'display:flex;align-items:center;gap:8px;height:28px;padding:0 10px 0 4px;cursor:pointer;white-space:nowrap' + (sel === cm.hash ? ';background:var(--sel)' : ''); const sv = el('span'); sv.style.cssText = 'flex:none;line-height:0'; sv.appendChild(laneSvg(L.rows[i], w, 28));
            const sub = el('span', '', cm.subject); sub.style.cssText = 'flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis'; row.append(sv); for (const rf of cm.refs.slice(0, 4)) { const t = el('span', 'tag' + (rf.kind === 'remote' ? '' : ''), rf.name); t.style.cssText = 'flex:none;' + (rf.current ? 'background:var(--accent);color:var(--ink)' : rf.kind === 'tag' ? 'background:var(--warnbg);color:var(--warn)' : rf.kind === 'remote' ? 'background:var(--raise);color:var(--muted)' : ''); row.appendChild(t); }
            const au = el('span', 'n', cm.author); au.style.cssText = 'flex:none;width:110px;overflow:hidden;text-overflow:ellipsis'; const when = el('span', 'n', relAge(cm.time)); when.style.cssText = 'flex:none;width:92px'; const sh = el('span', 'n mono', cm.short); sh.style.flex = 'none'; row.append(sub, au, when, sh);
            row.onclick = () => { sel = cm.hash; draw(); showSide(cm); }; row.oncontextmenu = (e) => { e.preventDefault(); sel = cm.hash; draw(); showSide(cm); commitMenu(cm); }; list.appendChild(row);
          });
          if (!n) list.appendChild(el('div', 'n', 'Ничего не найдено.')).style.padding = '10px';
        };
        q.oninput = draw; ac.onchange = async () => { all = ac.checked; await refresh(); }; draw(); showSide(commits[0]); sel = commits[0].hash; draw();
      }, 1240);
    };
    // ---- interactive rebase: choose what to do with each commit, git runs it without opening an editor
    const rebaseDialog = async (g) => {
      if (!needSaved(g)) return; const b = await pickFrom('Интерактивный rebase: коммиты поверх…', await refList(g, true)); if (!b) return;
      const raw = lines(await gitRun(g.top, ['log', '--reverse', '--format=%H\t%s', b + '..HEAD'])).map((l) => { const [h, ...s] = l.split('\t'); return { hash: h, subject: s.join('\t'), action: 'pick', message: '' }; });
      if (raw.length < 1) return note('Нет коммитов поверх ' + b + '.', 6000); if (raw.length > 60) return note('Слишком много коммитов (' + raw.length + '): выберите более близкую основу.', 8000);
      const pushed = await onServer(g, raw[0].hash); const base = (await gitRun(g.top, ['merge-base', b, 'HEAD'])).out.trim() || b;
      const go = await modal((b2, c2) => {
        b2.appendChild(el('div', 'od-title', 'Интерактивный rebase · ' + g.branch + ' на ' + b)); b2.appendChild(el('div', 'od-sub', 'Выберите действие для каждого коммита. «Объединить» и «слить без сообщения» присоединяют коммит к предыдущему. Перед началом сохраняется резервная ветка.'));
        if (pushed) { const w = el('div', '', '⚠ Часть коммитов уже на сервере: после rebase понадобится принудительная отправка (уровень 3).'); w.style.cssText = 'padding:8px 12px;background:var(--warnbg);color:var(--warn);border-radius:8px;font-size:12px'; b2.appendChild(w); }
        const box = el('div', 'panel'); box.style.cssText += ';max-height:50vh;overflow:auto';
        const build = () => { box.textContent = ''; raw.forEach((it, i) => { const r = el('div'); r.style.cssText = 'display:flex;gap:8px;align-items:center;padding:3px 4px'; const sel = el('select'); sel.setAttribute('aria-label', 'Действие'); for (const [v, l] of [['pick', 'оставить'], ['reword', 'переименовать'], ['squash', 'объединить'], ['fixup', 'слить без сообщения'], ['drop', 'удалить']]) { const o = el('option', '', l); o.value = v; sel.appendChild(o); } sel.value = it.action; const h = el('span', 'mono n', it.hash.slice(0, 7)); const t = el('span', '', it.subject); t.style.cssText = 'flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap' + (it.action === 'drop' ? ';text-decoration:line-through' : ''); const nm = el('input'); nm.placeholder = 'Новое сообщение'; nm.style.cssText = 'width:230px;display:' + (it.action === 'reword' ? '' : 'none'); nm.value = it.message; nm.oninput = () => { it.message = nm.value; }; sel.onchange = () => { it.action = sel.value; build(); }; const up = el('button', 'btn small ghost', '↑'); const dn = el('button', 'btn small ghost', '↓'); up.setAttribute('aria-label', 'Выше'); dn.setAttribute('aria-label', 'Ниже'); up.onclick = () => { if (i) { [raw[i - 1], raw[i]] = [raw[i], raw[i - 1]]; build(); } }; dn.onclick = () => { if (i < raw.length - 1) { [raw[i + 1], raw[i]] = [raw[i], raw[i + 1]]; build(); } }; r.append(h, t, nm, sel, up, dn); box.appendChild(r); }); };
        build(); b2.appendChild(box);
        const foot = el('div', 'od-foot'); const no = el('button', 'btn', 'Отмена'); no.onclick = () => c2(null); const yes = el('button', 'btn primary', 'Начать rebase');
        yes.onclick = () => { try { GO.rebaseTodo(raw); } catch (e) { return note(e.message, 8000); } c2(raw.slice()); }; foot.append(no, yes); b2.appendChild(foot);
      }, 860);
      if (!go) return;
      const todo = GO.rebaseTodo(go); const stamp = GO.stampOf(); const bname = GO.backupName(g.branch || 'HEAD', stamp);
      if ((await gitRun(g.top, ['branch', bname, 'HEAD'])).code) return note('Не удалось создать резервную ветку: rebase не начат.', 9000);
      const fp = await opsPath('tmp/rebase-todo-' + Date.now() + '.txt'); await desktop.fs.mkdir(fp.replace(/[\\/][^\\/]*$/, ''), { recursive: true }).catch(() => {}); await desktop.fs.writeFile(fp, todo, 'utf8');
      let r; try { r = await execOp(g, 'Rebase', GO.rebaseInteractiveArgs(base, fp), 'Rebase выполнен. Копия до rebase: ' + bname); } finally { desktop.fs.rm ? await desktop.fs.rm(fp, { force: true }).catch(() => {}) : null; }
      return r;
    };
    // ---- the menu
    const gitMenu = () => {
      const act = (f) => async () => { if (gitBusy) return note('Предыдущая операция ещё идёт.', 4000); gitBusy = true; try { const g = await repoNow(); if (g) await f(g); } catch (e) { note('Git: ' + e.message, 9000); } finally { gitBusy = false; } };
      const W3 = '⚠⚠⚠'; const W2 = '⚠';
      desktop.Menu.popup([
        { label: 'Fetch со всех remote', click: act(async (g) => { await execOp(g, 'Fetch', GO.fetchAll(), 'Данные с сервера получены.'); }) },
        { label: 'Pull с rebase…', hint: W2, click: act(opPullRebase) },
        { label: 'Что на сервере и нет у меня', click: act((g) => opDiag(g, 'in')) },
        { label: 'Что у меня и нет на сервере', click: act((g) => opDiag(g, 'out')) },
        { type: 'separator' },
        { label: 'История и граф…', click: act(historyDialog) },
        { label: 'Ветки', submenu: [
          { label: 'Создать ветку…', click: act(async () => { await newBranch(); }) },
          { label: 'Переключить ветку…', click: act(async () => { await branches(); }) },
          { label: 'Переименовать текущую…', click: act(opRename) },
          { label: 'Слить ветку сюда (merge)…', click: act(opMerge) },
          { label: 'Rebase на ветку…', hint: W2, click: act(opRebase) },
          { label: 'Удалить локальную ветку…', click: act(opDeleteBranch) },
        ] },
        { label: 'Коммиты', submenu: [
          { label: 'Изменить последний коммит (amend)…', click: act(opAmend) },
          { label: 'Отменить коммит (revert)…', click: act(opRevert) },
          { label: 'Cherry-pick из другой ветки…', click: act(opCherry) },
          { label: 'Объединить последние N (squash)…', hint: W2, click: act(opSquash) },
          { label: 'Интерактивный rebase…', hint: W2, click: act(rebaseDialog) },
          { label: 'Reset: оставить изменения (soft, mixed)…', hint: W2, click: act(opReset) },
          { label: 'Reflog: найти потерянный коммит', click: act((g) => opDiag(g, 'reflog')) },
        ] },
        { label: 'Stash', submenu: [
          { label: 'Спрятать изменения…', click: act(opStash) },
          { label: 'Спрятанное: применить, показать, удалить…', click: act(opStashList) },
        ] },
        { label: 'Теги', submenu: [
          { label: 'Создать тег на текущем коммите…', click: act(opTag) },
          { label: 'Список тегов и удаление…', click: act(opTagList) },
        ] },
        { label: 'Спросить Claude', submenu: [
          { label: 'Ревью текущих изменений', click: act((g) => askClaude(g, 'review')) },
          { label: 'Объяснить последние коммиты', click: act((g) => askClaude(g, 'log')) },
          { label: 'Описание merge request', click: act((g) => askClaude(g, 'mr')) },
        ] },
        { type: 'separator' },
        { label: 'Опасные операции', submenu: [
          { label: 'Force push (with lease)…', hint: W3, click: act(doForcePush) },
          { label: 'Reset --hard…', hint: W3, click: act((g) => doResetHard(g)) },
          { label: 'Удалить ветку на сервере…', hint: W3, click: act(doDeleteRemote) },
          { label: 'Удалить неотслеживаемые файлы (clean)…', hint: W3, click: act(doClean) },
          { type: 'separator' },
          { label: 'Защищённые ветки…', click: act(async () => { await protectSettings(); }) },
        ] },
      ]).catch(() => {});
    };
    {
      const row = el('div'); row.classList.add('bar'); row.style.flexWrap = 'nowrap'; let busy = false;
      const fetchOne = async () => { const g = await repoNow(); if (!g) return; note('git fetch: ' + nameOf(g.top) + '…', 4000); const r = await gitRun(g.top, ['fetch', '--all', '--prune']); if (r.code) return gitFail('Fetch', r); note('Данные с сервера получены: ' + nameOf(g.top), 5000); await afterGit(g); };
      for (const [t, tip, f] of [['Fetch', 'Узнать, что нового на сервере. Файлы не меняются', fetchOne], ['Pull', 'Получить изменения с сервера (только fast-forward)', pull], ['Push', 'Отправить коммиты на сервер (спросит подтверждение)', push], ['Коммит', 'Перейти к сообщению коммита (вкладка «Изменения» слева)', async () => { setTab('changes'); msg.focus(); }], ['Ветки', 'Переключить ветку, создать новую, получить ветки с сервера (fetch)', branches]]) {
        const b = el('button', 'btn', t); b.title = tip; gbtn[t] = b; b.onclick = async () => { if (busy) return; busy = true; try { await f(); } catch (e) { note(t + ': ' + e.message, 9000); } finally { busy = false; } }; row.appendChild(b);
      }
      { const hist = el('button', 'btn', 'История'); hist.title = 'Граф коммитов, действия над коммитом'; gbtn['История'] = hist; hist.onclick = async () => { try { const g = await repoNow(); if (g) await historyDialog(g); } catch (e) { note('История: ' + e.message, 9000); } }; const more = el('button', 'btn', '⋯ Git'); more.title = 'Merge, rebase, cherry-pick, revert, stash, теги, опасные операции'; more.onclick = () => gitMenu(); gbtn['⋯ Git'] = more; row.append(hist, more); }
      rhCrumb = el('div', 'n'); rhName = el('div'); rhName.style.cssText = 'font-size:19px;font-weight:700;line-height:1.15'; rhBranch = el('button', 'btn small'); rhBranch.title = 'Переключить или создать ветку'; rhBranch.onclick = () => gbtn['Ветки'].click(); rhStat = el('span', 'n'); gbtn['Ветки'].style.display = 'none';
      const l2 = el('div'); l2.style.cssText = 'display:flex;align-items:center;gap:8px;margin-top:3px;flex-wrap:wrap'; igInfo.style.cssText += ';max-width:380px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap'; l2.append(rhBranch, rhStat, igInfo);
      const rl = el('div'); rl.style.cssText = 'display:flex;flex-direction:column;min-width:0'; rl.append(rhCrumb, rhName, l2);
      const rh = el('div'); rh.style.cssText = 'display:flex;align-items:flex-end;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:0 2px 6px'; row.style.flexWrap = 'wrap'; rh.append(rl, row); right.prepend(rh); rh.after(gsync); rh.after(gop);
    }
    const edOpts = () => ({ theme: monacoTheme(), automaticLayout: true, minimap: { enabled: true }, fontSize: DZ.clampSize(D().edit.size), fontFamily: DZ.monoCss(D().edit.family), fontLigatures: false, tabSize: 2, insertSpaces: true, detectIndentation: false, renderWhitespace: 'boundary', bracketPairColorization: { enabled: true }, guides: { indentation: true }, wordWrap: 'off', quickSuggestions: { other: true, strings: true, comments: false }, suggestOnTriggerCharacters: true, scrollBeyondLastLine: false, model: null });
    const SVGNS = 'http://www.w3.org/2000/svg';
    const laneSvg = (r, w, h) => { const X = (i) => i * 14 + 8; const m = h / 2; const sv = document.createElementNS(SVGNS, 'svg'); sv.setAttribute('width', String(w * 14 + 6)); sv.setAttribute('height', String(h)); sv.setAttribute('aria-hidden', 'true'); const ln = (x1, y1, x2, y2, i) => { const l = document.createElementNS(SVGNS, 'line'); for (const [k, v] of Object.entries({ x1, y1, x2, y2, stroke: PAL[i % PAL.length], 'stroke-width': 2 })) l.setAttribute(k, String(v)); sv.appendChild(l); }; for (const i of r.through) ln(X(i), 0, X(i), h, i); if (!r.isNew) ln(X(r.col), 0, X(r.col), m, r.col); for (const p of r.parentCols) ln(X(r.col), m, X(p), h, p); const dot = document.createElementNS(SVGNS, 'circle'); for (const [k, v] of Object.entries({ cx: X(r.col), cy: m, r: 4.5, fill: PAL[r.col % PAL.length], stroke: '#0d0f13', 'stroke-width': 1.5 })) dot.setAttribute(k, String(v)); sv.appendChild(dot); return sv; };
    // ---- left column as in the design: a compact repository list on top, tabs for the selected repository below it
    const plural = (n, a, b, c) => (n % 10 === 1 && n % 100 !== 11 ? a : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? b : c);
    const lpbody = el('div'); lpbody.style.cssText = 'flex:1;min-height:0;display:flex;flex-direction:column;border:1px solid var(--line2);border-radius:8px;overflow:hidden';
    const lptabs = el('div'); lptabs.style.cssText = 'display:flex;gap:2px;padding:3px;background:var(--raise);border-radius:8px';
    const LPT = [['changes', 'Изменения'], ['files', 'Файлы'], ['branches', 'Ветки'], ['history', 'История']]; const lpBtn = {}; const lps = {}; let lpMode = 'changes';
    for (const [k, l] of LPT) { const b = el('button', 'tab pin', l); b.style.cssText = 'flex:1;min-width:0;justify-content:center;text-align:center;padding:6px 2px;font-size:12px;white-space:nowrap'; b.onclick = () => setTab(k); lpBtn[k] = b; lptabs.appendChild(b); const pn = el('div'); pn.style.cssText = 'display:none;flex-direction:column;flex:1;min-height:0'; lps[k] = pn; lpbody.appendChild(pn); }
    function setTab(k) { lpMode = k; for (const [kk] of LPT) { lpBtn[kk].classList.toggle('on', kk === k); lps[kk].style.display = kk === k ? 'flex' : 'none'; } refreshLeft(); }
    function refreshLeft() { if (lpMode === 'changes') refreshChanges(); else if (lpMode === 'branches') paintBranches(); else if (lpMode === 'history') paintHistory(); }
    bF.textContent = 'Дерево'; ftree.style.cssText = 'overflow:auto;flex:1;min-height:0;font-size:13px;padding:2px 2px 6px'; lt.style.cssText += ';padding:4px'; sbar.style.cssText += ';padding:0 4px 4px'; res.style.padding = '4px'; outl.style.cssText += ';border:0';
    lps.files.append(lt, sbar, ftree, res, outl);
    let ftreeFor = '';
    function onPicked() { if (ftreeFor !== picked) { ftreeFor = picked; ftree.textContent = ''; if (picked) loadRepoTree(picked); } refreshLeft(); }
    // list header: count and the actions that add repositories (the buttons themselves are built below and stay in a hidden bar)
    const meta = el('div'); meta.style.cssText = 'display:flex;align-items:center;gap:6px'; const metaT = el('span', 'n'); metaT.style.flex = '1';
    const clBtn = el('button', 'btn small primary', 'Клонировать'); const addBtn = el('button', 'btn small', 'Репозитории ▾'); meta.append(metaT, clBtn, addBtn); rbar.style.display = 'none';
    clBtn.onclick = () => { const b = [...rbar.children].find((x) => x.textContent === 'Клонировать'); if (b) b.click(); };
    addBtn.onclick = () => desktop.Menu.popup([...rbar.children].filter((b) => b.textContent !== 'Клонировать').map((b) => ({ label: b.textContent.replace(/^\+ /, ''), click: () => b.click() }))).catch(() => {});
    tree.style.cssText += ';flex:0 1 auto;max-height:36%;min-height:110px'; left.textContent = '';
    // drag handles: between the list and the work area (width) and between the repository list and its tabs (height); sizes are remembered
    const mkSplit = (vertical, onMove, onReset) => { const h = el('div'); h.tabIndex = 0; h.setAttribute('role', 'separator'); h.setAttribute('aria-orientation', vertical ? 'vertical' : 'horizontal'); h.title = 'Потяните, чтобы изменить размер. Двойной клик: по умолчанию'; h.style.cssText = 'flex:none;display:flex;align-items:center;justify-content:center;touch-action:none;' + (vertical ? 'width:10px;cursor:col-resize' : 'height:10px;cursor:row-resize'); const g = el('div'); g.style.cssText = 'border-radius:2px;background:var(--line2);transition:background .12s;' + (vertical ? 'width:3px;height:44px' : 'height:3px;width:44px'); h.appendChild(g);
      h.onmouseenter = () => { g.style.background = 'var(--accent)'; }; h.onmouseleave = () => { if (!h.__drag) g.style.background = 'var(--line2)'; };
      h.onpointerdown = (e) => { h.__drag = true; g.style.background = 'var(--accent)'; try { h.setPointerCapture(e.pointerId); } catch (x) { /* no active pointer */ } e.preventDefault(); document.body.style.userSelect = 'none'; };
      h.onpointermove = (e) => { if (h.__drag) onMove(e.clientX, e.clientY, false); };
      h.onpointerup = (e) => { if (!h.__drag) return; h.__drag = false; g.style.background = 'var(--line2)'; document.body.style.userSelect = ''; try { h.releasePointerCapture(e.pointerId); } catch (x) { /* released */ } onMove(e.clientX, e.clientY, true); };
      h.ondblclick = onReset; h.onkeydown = (e) => { const d = { ArrowLeft: -24, ArrowUp: -24, ArrowRight: 24, ArrowDown: 24 }[e.key]; if (d) { e.preventDefault(); onMove(null, null, true, d); } };
      return h; };
    const applyW = (w) => { body.style.gridTemplateColumns = (w ? w + 'px' : 'clamp(300px,24vw,460px)') + ' 10px minmax(0,1fr)'; };
    const vsp = mkSplit(true, (x, y, fin, d) => { const r = body.getBoundingClientRect(); const cw = left.getBoundingClientRect().width; let w = d ? cw + d : x - r.left; w = Math.max(240, Math.min(w, r.width - 420)); c.splitW = Math.round(w); applyW(c.splitW); if (fin) save(); }, () => { c.splitW = 0; applyW(0); save(); });
    const applyH = (h) => { if (h) { tree.style.flex = '0 0 ' + h + 'px'; tree.style.maxHeight = 'none'; } else { tree.style.flex = '0 1 auto'; tree.style.maxHeight = '36%'; } };
    const hsp = mkSplit(false, (x, y, fin, d) => { const lr = left.getBoundingClientRect(); const tr = tree.getBoundingClientRect(); let h = d ? tr.height + d : y - tr.top; h = Math.max(70, Math.min(h, lr.height - 230)); c.splitH = Math.round(h); applyH(c.splitH); if (fin) save(); }, () => { c.splitH = 0; applyH(0); save(); });
    left.append(rf, meta, tree, hsp, lptabs, lpbody); body.style.gap = '0'; body.insertBefore(vsp, right); applyW(+c.splitW || 0); applyH(+c.splitH || 0); right.style.paddingLeft = '2px'; left.style.paddingRight = '2px';

    // ---- «Изменения»: message, commit, what is in the index and what is not
    const chg = { staged: [], unstaged: [], conflicts: [] };
    const chgHead = el('div'); chgHead.style.cssText = 'display:flex;flex-direction:column;gap:6px;padding:8px;border-bottom:1px solid var(--line2)';
    const msgWrap = el('div'); msgWrap.style.position = 'relative'; const msg = el('textarea'); msg.rows = 3; msg.placeholder = 'Сообщение коммита (Ctrl+Enter: закоммитить)'; msg.setAttribute('aria-label', 'Сообщение коммита'); msg.style.cssText = 'width:100%;box-sizing:border-box;resize:vertical;padding-bottom:28px';
    const gen = el('button', 'btn small ghost', '✎ Claude'); gen.style.cssText = 'position:absolute;right:6px;bottom:6px'; gen.title = 'Claude предложит сообщение по diff (секретные файлы не отправляются)'; msgWrap.append(msg, gen);
    const crow = el('div'); crow.style.cssText = 'display:flex;gap:4px'; const cbtn = el('button', 'btn primary', 'Закоммитить'); cbtn.style.cssText = 'flex:1;padding:8px'; const cmore = el('button', 'btn', '▾'); cmore.title = 'Коммит и Push, изменить последний коммит'; crow.append(cbtn, cmore); chgHead.append(msgWrap, crow);
    const chgList = el('div'); chgList.style.cssText = 'flex:1;min-height:0;overflow:auto;padding:4px'; lps.changes.append(chgHead, chgList);
    const ntfsCache = new Map();
    const ntfsOf = async (top) => { if (!isWin) return []; if (!ntfsCache.has(top)) ntfsCache.set(top, (async () => ((await gitRun(top, ['ls-tree', '-r', '-z', '--name-only', 'HEAD'])).out.split(String.fromCharCode(0)).some(WT.isWinInvalidPath) ? ['-c', 'core.protectNTFS=false'] : []))()); return ntfsCache.get(top); };
    const LET = { 'новый': ['N', 'var(--ok)'], 'удалён': ['D', 'var(--err)'], 'конфликт': ['!', 'var(--prod)'], 'переименован': ['R', 'var(--accent)'], 'добавлен': ['A', 'var(--ok)'] };
    let chgT = 0; let chgSoon = 0;
    const refreshChangesSoon = () => { clearTimeout(chgSoon); chgSoon = setTimeout(() => { if (picked) queueStat(picked, true); refreshChanges(); if (ovFor) showOvr(ovFor); }, 450); };
    const paintCommitBtn = () => { const n = chg.staged.length; const u = chg.unstaged.length; cbtn.textContent = n ? '✓ Закоммитить ' + n + ' ' + plural(n, 'файл', 'файла', 'файлов') : u ? 'Закоммитить все изменения (' + u + ')' : 'Нечего коммитить'; cbtn.disabled = !n && !u; cbtn.title = n ? 'Коммит файлов из раздела «В индексе»' : u ? 'В индексе пусто: добавятся все изменённые файлы (спросит)' : ''; };
    const stageArgs = async (top, paths, on) => (on ? [...(await ntfsOf(top)), '--literal-pathspecs', 'add', '--', ...paths] : ['--literal-pathspecs', 'reset', '-q', '--', ...paths]);
    const gitHere = async () => { const g = await repoNow(); return g; };
    async function stageSome(paths, on) { const g = await gitHere(); if (!g) return; const r = await gitRun(g.top, await stageArgs(g.top, paths, on)); if (r.code) return gitFail(on ? 'Добавить в индекс' : 'Убрать из индекса', r); await refreshChanges(); queueStat(picked, true); }
    async function stageAll(on) { const g = await gitHere(); if (!g) return; const r = await gitRun(g.top, on ? [...(await ntfsOf(g.top)), 'add', '-A'] : ['reset', '-q']); if (r.code) return gitFail(on ? 'Добавить всё' : 'Убрать всё', r); await refreshChanges(); queueStat(picked, true); }
    async function discard(e) {
      const g = await gitHere(); if (!g) return; const full = joinP(g.top, ...e.path.split('/')); if (openIn(g).some((f) => f.dirty && f.full === full)) return note('Файл открыт с несохранёнными правками: сначала сохраните или закройте его.', 8000);
      const fresh = e.xy === '??'; if (!(await confirmBox(fresh ? 'Удалить новый файл?' : 'Отменить изменения в файле?', [e.path, fresh ? 'Файла нет в git: он будет удалён с диска, вернуть нельзя.' : 'Правки пропадут: файл вернётся к состоянию последнего коммита' + (e.xy[0] !== ' ' ? ' (и убирается из индекса)' : '') + '.'], fresh ? 'Удалить' : 'Отменить правки'))) return;
      const r = await gitRun(g.top, fresh ? ['clean', '-f', '--', e.path] : ['--literal-pathspecs', 'restore', '--source=HEAD', '--staged', '--worktree', '--', e.path]); if (r.code) return gitFail('Отмена изменений', r); await afterGit(g, true);
    }
    const chgRow = (e, mode, p) => {
      const r = el('div'); r.dataset.full = joinP(p, ...e.path.split('/')); r.style.cssText = 'display:flex;gap:7px;align-items:center;padding:3px 6px;border-radius:6px;cursor:pointer;white-space:nowrap'; const [ch, col] = LET[e.kind] || ['M', 'var(--warn)']; const k = el('span', '', ch); k.style.cssText = 'flex:none;width:12px;font-weight:700;font-size:12px;color:' + col; const i = e.path.lastIndexOf('/');
      const fn = el('span', '', e.path.slice(i + 1)); fn.style.cssText = 'flex:none;max-width:60%;overflow:hidden;text-overflow:ellipsis;' + (e.kind === 'удалён' ? 'text-decoration:line-through;' : ''); const dr = el('span', 'n', i >= 0 ? e.path.slice(0, i) : ''); dr.style.cssText = 'flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis'; r.title = e.path + ' · ' + (e.kind || 'изменён');
      const act = el('span'); act.style.cssText = 'display:none;gap:2px;flex:none'; const mkA = (t, tip, f) => { const b = el('button', 'btn small ghost', t); b.title = tip; b.style.padding = '0 7px'; b.onclick = (ev) => { ev.stopPropagation(); f(); }; act.appendChild(b); };
      if (mode === 'unstaged') { mkA('↶', 'Отменить изменения в файле', () => discard(e)); mkA('+', 'Добавить в коммит', () => stageSome([e.path], true)); } else if (mode === 'staged') mkA('−', 'Убрать из коммита', () => stageSome([e.path], false));
      r.append(k, fn, dr, act); r.onmouseenter = () => { act.style.display = 'flex'; if (!r.dataset.sel) r.style.background = 'var(--raise)'; }; r.onmouseleave = () => { act.style.display = 'none'; if (!r.dataset.sel) r.style.background = ''; };
      r.onclick = async () => { if (mode === 'conflict') { const g = await gitHere(); if (g) await conflictDialog(g); return; } openDiff(p, e.path, mode === 'staged', e); };
      r.oncontextmenu = (ev) => { ev.preventDefault(); ev.stopPropagation(); pick(p); const full = r.dataset.full; desktop.Menu.popup([{ label: 'Показать diff', click: () => openDiff(p, e.path, mode === 'staged', e) }, { label: 'Открыть файл', enabled: e.kind !== 'удалён', click: () => openFile(p, e.path) }, { type: 'separator' }, ...(mode === 'unstaged' ? [{ label: 'Добавить в коммит', click: () => stageSome([e.path], true) }, { label: e.xy === '??' ? 'Удалить файл…' : 'Отменить изменения…', click: () => discard(e) }] : mode === 'staged' ? [{ label: 'Убрать из коммита', click: () => stageSome([e.path], false) }] : []), { type: 'separator' }, { label: 'Копировать путь', click: () => navigator.clipboard.writeText(e.path).catch(() => {}) }, { label: 'Показать в проводнике', click: () => desktop.shell.reveal(full).catch(() => {}) }]).catch(() => {}); };
      return r;
    };
    async function refreshChanges() {
      const p = picked; const t = ++chgT; if (!p) { chgList.textContent = ''; chgList.appendChild(el('div', 'n', 'Выберите репозиторий в списке выше.')).style.padding = '10px'; chg.staged = []; chg.unstaged = []; chg.conflicts = []; paintCommitBtn(); updateHeader(); return; }
      const st = await gitRun(p, ['status', '--porcelain=v1', '-z', '--untracked-files=all']); if (t !== chgT) return;
      chgList.textContent = ''; if (st.code) { chgList.appendChild(el('div', 'n', 'Это не git-репозиторий.')).style.padding = '10px'; return; }
      const list = WT.parseStatus(st.out); chg.conflicts = list.filter((e) => e.kind === 'конфликт'); chg.staged = list.filter((e) => e.kind !== 'конфликт' && e.xy[0] !== ' ' && e.xy[0] !== '?'); chg.unstaged = list.filter((e) => e.kind !== 'конфликт' && e.unstaged);
      const sec = (title, color, label, fn, items, mode) => { if (!items.length) return; const h = el('div'); h.style.cssText = 'display:flex;align-items:center;justify-content:space-between;padding:8px 6px 3px;font-size:11px;letter-spacing:.04em;text-transform:uppercase;color:' + color; h.appendChild(el('span', '', title + ' · ' + items.length)); if (label) { const b = el('button', 'btn small ghost', label); b.style.textTransform = 'none'; b.onclick = fn; h.appendChild(b); } chgList.appendChild(h); for (const e of items.slice(0, 300)) chgList.appendChild(chgRow(e, mode, p)); if (items.length > 300) chgList.appendChild(el('div', 'n', '…и ещё ' + (items.length - 300))).style.padding = '4px 8px'; };
      sec('Конфликты', 'var(--prod)', 'Разрешить…', async () => { const g = await gitHere(); if (g) await conflictDialog(g); }, chg.conflicts, 'conflict');
      sec('В индексе', 'var(--muted)', 'убрать все', () => stageAll(false), chg.staged, 'staged'); sec('Изменения', 'var(--muted)', 'добавить все', () => stageAll(true), chg.unstaged, 'unstaged');
      if (!list.length) { const d = el('div', '', '✓ Всё закоммичено'); d.style.cssText = 'padding:14px 8px;color:var(--ok)'; chgList.appendChild(d); }
      lpBtn.changes.textContent = 'Изменения' + (list.length ? ' ' + list.length : ''); paintCommitBtn(); markActive(cur && cur.full); updateHeader();
    }
    async function doCommit(opts) {
      const g = await gitHere(); if (!g) return; const text = msg.value.trim(); if (!text) { note('Введите сообщение коммита.', 5000); msg.focus(); return; }
      await refreshChanges(); const cand = chg.staged.length ? chg.staged : chg.unstaged; if (!cand.length) return note('Нечего коммитить: изменений нет.', 6000);
      const secrets = []; for (const e of cand) if (e.kind !== 'удалён' && ED.isSecretFile(e.path)) { const t = await desktop.fs.readFile(joinP(g.top, ...e.path.split('/')), 'utf8').catch(() => ''); if (t && !/^\$ANSIBLE_VAULT;/.test(t)) secrets.push(e.path); }
      if (secrets.length && !(await confirmBox('В коммит попадут файлы с секретами', [...secrets, 'Значения секретов останутся в истории git навсегда. Зашифруйте их в vault или уберите из коммита.'], 'Всё равно закоммитить'))) return;
      if (!chg.staged.length) { if (!(await confirmBox('В индексе пусто', ['Добавить все изменённые файлы (' + chg.unstaged.length + ') и закоммитить?'], 'Добавить и закоммитить'))) return; const a = await gitRun(g.top, [...(await ntfsOf(g.top)), 'add', '-A']); if (a.code) return gitFail('git add', a); }
      const un = openIn(g).filter((f) => f.dirty).map((f) => f.rel); if (un.length) note('Не сохранены и в коммит не попадут: ' + un.join(', '), 7000);
      const r = await gitRun(g.top, [...(await ntfsOf(g.top)), 'commit', '-m', text]); if (r.code) return gitFail('Коммит', r);
      msg.value = ''; note('Закоммичено: ' + firstLine(r.out), 7000); await afterGit(g); if (opts && opts.push && gbtn.Push) gbtn.Push.click();
    }
    let cbusy = false; const runCommit = async (o) => { if (cbusy) return; cbusy = true; try { await doCommit(o); } catch (e) { note('Коммит: ' + e.message, 9000); } finally { cbusy = false; } };
    cbtn.onclick = () => runCommit(); msg.onkeydown = (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); runCommit(); } };
    cmore.onclick = () => desktop.Menu.popup([{ label: 'Закоммитить и отправить (Push)', click: () => runCommit({ push: true }) }, { type: 'separator' }, { label: 'Изменить последний коммит (amend)…', click: async () => { const g = await gitHere(); if (g) await opAmend(g); } }, { label: 'Коммит через окно выбора файлов…', click: () => commit() }]).catch(() => {});
    gen.onclick = async () => { const g = await gitHere(); if (!g) return; const src = chg.staged.length ? chg.staged : chg.unstaged; if (!src.length) return note('Нет изменений.', 5000); gen.disabled = true; gen.textContent = '✎ думает…'; try { const t = await suggestMessage(g, src.map((e) => e.path)); if (t) { msg.value = t; msg.focus(); } } catch (e) { note('Claude: ' + e.message, 9000); } finally { gen.disabled = false; gen.textContent = '✎ Claude'; } };

    // ---- diff view in the work area: HEAD on the left, the file on the right
    const dov = el('div'); dov.style.cssText = 'position:absolute;inset:0;z-index:6;background:var(--bg);display:none;flex-direction:column;gap:8px;border:1px solid var(--line2);border-radius:8px;padding:8px'; hostWrap.appendChild(dov);
    let dEd = null; let dOwn = []; let dIdx = 0;
    const hideDiff = () => { dov.style.display = 'none'; if (dEd) { try { dEd.setModel(null); dEd.dispose(); } catch (e) { /* closed */ } dEd = null; } for (const m of dOwn) m.dispose(); dOwn = []; };
    async function openDiff(p, rel, staged, e) {
      const full = joinP(p, ...rel.split('/')); const base = await git(['show', 'HEAD:' + rel], p); const orig = base.code ? '' : base.out; let f = null; let modText = ''; const gone = !!e && e.kind === 'удалён'; const ro = staged || gone;
      if (staged) { const ix = await git(['show', ':' + rel], p); modText = ix.code ? '' : ix.out; } else if (!gone) { await openFile(p, rel); f = files.get(full); if (!f) return; }
      hideDiff(); hideOvr(); markActive(full); dov.textContent = ''; dov.style.display = 'flex';
      const lang = ED.languageFor(rel); const om = monaco.editor.createModel(orig, lang); dOwn.push(om); let mm = f ? f.model : null; if (!mm) { mm = monaco.editor.createModel(modText, lang); dOwn.push(mm); }
      const hd0 = el('div'); hd0.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap'; const ttl = el('div'); ttl.style.cssText = 'display:flex;align-items:baseline;gap:8px;min-width:0'; const fnm = el('b', '', rel.split('/').pop()); const sub = el('span', 'n', rel.includes('/') ? rel.replace(/\/[^/]*$/, '') : ''); const tg = el('span', 'tag', staged ? 'индекс ↔ HEAD' : 'файл ↔ HEAD'); ttl.append(fnm, tg, sub);
      const ctl = el('div'); ctl.style.cssText = 'display:flex;align-items:center;gap:6px;flex-wrap:wrap'; const cnt = el('span', 'n', 'Блоков: …'); const up = el('button', 'btn small', '↑'); const dn = el('button', 'btn small', '↓'); up.title = 'Предыдущий блок'; dn.title = 'Следующий блок';
      const rv = el('button', 'btn small', 'Откатить блок'); rv.title = 'Вернуть блок как в HEAD (до сохранения отменяется Ctrl+Z)'; const hs = el('button', 'btn small', 'История файла'); const ak = el('button', 'btn small', 'Спросить Claude'); const ed = el('button', 'btn small', 'Править файл'); const cl = el('button', 'btn small ghost', '✕'); cl.title = 'Закрыть diff';
      ctl.append(cnt, up, dn); if (!ro) ctl.append(rv); ctl.append(hs); if (f) ctl.append(ak); if (f) ctl.append(ed); ctl.append(cl); hd0.append(ttl, ctl); const host = el('div'); host.style.cssText = 'flex:1;min-height:0;border:1px solid var(--line2);border-radius:8px;overflow:hidden'; dov.append(hd0, host);
      dEd = monaco.editor.createDiffEditor(host, { theme: monacoTheme(), automaticLayout: true, fontSize: DZ.clampSize(D().edit.size), fontFamily: DZ.monoCss(D().edit.family), fontLigatures: false, renderSideBySide: true, originalEditable: false, readOnly: ro, minimap: { enabled: false }, scrollBeyondLastLine: false, renderWhitespace: 'boundary', ignoreTrimWhitespace: false }); dEd.setModel({ original: om, modified: mm }); dIdx = 0;
      const chs = () => dEd.getLineChanges() || []; const upd = () => { const c0 = chs(); cnt.textContent = c0.length ? 'Блок ' + (Math.min(dIdx, c0.length - 1) + 1) + ' из ' + c0.length : 'Отличий нет'; };
      const go = (d) => { const c0 = chs(); if (!c0.length) return; dIdx = (dIdx + d + c0.length) % c0.length; const x = c0[dIdx]; const ln = x.modifiedEndLineNumber === 0 ? x.modifiedStartLineNumber + 1 : x.modifiedStartLineNumber; const me = dEd.getModifiedEditor(); me.revealLineInCenter(ln); me.setPosition({ lineNumber: Math.max(1, ln), column: 1 }); upd(); };
      dEd.onDidUpdateDiff(() => { upd(); if (!dEd._first && chs().length) { dEd._first = true; go(0); } }); up.onclick = () => go(-1); dn.onclick = () => go(1); cl.onclick = () => { hideDiff(); if (f) show(f); else if (picked) showOvr(picked); };
      rv.onclick = () => { const x = chs()[dIdx]; if (!x || !f) return; const eol = mm.getEOL(); const ol = x.originalEndLineNumber === 0 ? [] : om.getLinesContent().slice(x.originalStartLineNumber - 1, x.originalEndLineNumber); let range; let text;
        if (x.modifiedEndLineNumber === 0) { const at = x.modifiedStartLineNumber; if (at >= mm.getLineCount()) { range = new monaco.Range(at, mm.getLineMaxColumn(at), at, mm.getLineMaxColumn(at)); text = eol + ol.join(eol); } else { range = new monaco.Range(at + 1, 1, at + 1, 1); text = ol.join(eol) + eol; } }
        else if (ol.length) { range = new monaco.Range(x.modifiedStartLineNumber, 1, x.modifiedEndLineNumber, mm.getLineMaxColumn(x.modifiedEndLineNumber)); text = ol.join(eol); }
        else if (x.modifiedEndLineNumber < mm.getLineCount()) { range = new monaco.Range(x.modifiedStartLineNumber, 1, x.modifiedEndLineNumber + 1, 1); text = ''; } else if (x.modifiedStartLineNumber > 1) { range = new monaco.Range(x.modifiedStartLineNumber - 1, mm.getLineMaxColumn(x.modifiedStartLineNumber - 1), x.modifiedEndLineNumber, mm.getLineMaxColumn(x.modifiedEndLineNumber)); text = ''; } else { range = mm.getFullModelRange(); text = ''; }
        mm.pushEditOperations([], [{ range, text }], () => null); note('Блок возвращён. Сохраните файл (Ctrl+S), чтобы это попало на диск.', 6000); };
      hs.onclick = () => { if (f) { cur = f; } const b = tools['История файла']; if (f && b) b.click(); else (async () => { const l = ED.parseLog((await git(['log', '--format=%h%x09%an%x09%at%x09%s', '-n', '40', '--', rel], p)).out); textModal('История: ' + rel, l.map((x) => x.hash + '  ' + x.author + ', ' + relAge(x.time) + '  ' + x.subject).join('\n') || 'Пусто'); })(); };
      ak.onclick = () => { const b = tools['В Claude']; if (b) b.click(); }; ed.onclick = () => { hideDiff(); if (f) show(f); };
    }

    // ---- «Ветки»
    const brHead = el('div'); brHead.style.cssText = 'display:flex;gap:4px;padding:8px;border-bottom:1px solid var(--line2)'; const brQ = el('input'); brQ.placeholder = 'Поиск ветки'; brQ.style.flex = '1'; brQ.setAttribute('aria-label', 'Поиск ветки'); const brNew = el('button', 'btn small primary', '+ Новая'); const brFe = el('button', 'btn small', 'Fetch'); brHead.append(brQ, brNew, brFe);
    const brList = el('div'); brList.style.cssText = 'flex:1;min-height:0;overflow:auto;padding:4px'; lps.branches.append(brHead, brList); let brData = []; let brT = 0;
    const trackText = (t) => { const a = /ahead (\d+)/.exec(t || ''); const b = /behind (\d+)/.exec(t || ''); return (a ? '↑' + a[1] : '') + (a && b ? ' ' : '') + (b ? '↓' + b[1] : '') + (/gone/.test(t || '') ? 'нет на сервере' : ''); };
    async function paintBranches() {
      const p = picked; const t = ++brT; if (!p) { brList.textContent = ''; brList.appendChild(el('div', 'n', 'Выберите репозиторий.')).style.padding = '10px'; return; }
      const r = await gitRun(p, ['for-each-ref', '--format=%(refname)%09%(HEAD)%09%(symref)%09%(upstream:track,nobracket)%09%(contents:subject)', 'refs/heads', 'refs/remotes']); if (t !== brT) return;
      const local = []; const remote = []; for (const l of r.out.split(/\r?\n/)) { const [ref, head, sym, track, subj] = l.split('\t'); if (!ref || sym) continue; if (ref.startsWith('refs/heads/')) local.push({ name: ref.slice(11), current: head === '*', track, subj }); else if (ref.startsWith('refs/remotes/')) remote.push({ name: ref.slice(13), remote: true, subj }); }
      const have = new Set(local.map((b) => b.name)); brData = [...local, ...remote.filter((b) => !have.has(b.name.slice(b.name.indexOf('/') + 1)))]; drawBranches();
    }
    function drawBranches() {
      brList.textContent = ''; const f = brQ.value.trim().toLowerCase(); const items = brData.filter((b) => b.name.toLowerCase().includes(f)); if (!items.length) { brList.appendChild(el('div', 'n', 'Ничего не найдено.')).style.padding = '10px'; return; }
      const sec = (title, arr) => { if (!arr.length) return; const h = el('div', '', title + ' · ' + arr.length); h.style.cssText = 'padding:8px 6px 3px;font-size:11px;letter-spacing:.04em;text-transform:uppercase;color:var(--muted)'; brList.appendChild(h);
        for (const b of arr) { const r = el('div'); r.style.cssText = 'display:flex;align-items:center;gap:6px;padding:4px 6px;border-radius:6px;cursor:pointer;' + (b.current ? 'background:var(--sel);box-shadow:inset 2px 0 var(--accent)' : ''); r.title = b.subj || ''; const nm = el('span', 'mono', b.name); nm.style.cssText = 'flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;' + (b.current ? 'font-weight:700' : ''); r.appendChild(nm);
          if (b.current) r.appendChild(el('span', 'tag', 'текущая')); const tr = trackText(b.track); if (tr) { const s = el('span', 'tag', tr); s.style.cssText = 'color:var(--accent)'; r.appendChild(s); }
          r.onmouseenter = () => { if (!b.current) r.style.background = 'var(--raise)'; }; r.onmouseleave = () => { if (!b.current) r.style.background = ''; };
          r.onclick = async () => { if (b.current) return; const g = await gitHere(); if (g) { await switchBranch(g, b); paintBranches(); } };
          r.oncontextmenu = (ev) => { ev.preventDefault(); const act = (f) => async () => { try { const g = await gitHere(); if (g) await f(g); } catch (e) { note('Git: ' + e.message, 9000); } };
            desktop.Menu.popup([{ label: 'Переключиться', enabled: !b.current, click: act(async (g) => { await switchBranch(g, b); paintBranches(); }) }, { label: 'Слить в текущую (merge)…', enabled: !b.current, click: act(async (g) => { if (!needSaved(g)) return; const inc = await commitLabels(g, 'HEAD..' + b.name, 20); if (!inc.length) return note('В ' + b.name + ' нет ничего нового.', 6000); if (!(await confirmBox('Слить ' + b.name + ' в ' + g.branch + '?', ['Новых коммитов: ' + inc.length, ...inc.slice(0, 8)], 'Слить'))) return; await execOp(g, 'Merge', GO.merge(b.name), 'Слияние выполнено.'); }) },
              { label: 'Rebase текущей на неё…', enabled: !b.current, click: act(async (g) => { if (!needSaved(g)) return; const mine = await commitLabels(g, b.name + '..HEAD', 30); if (!mine.length) return note('Нечего переносить.', 6000); const pushed = await onServer(g, 'HEAD'); if (!(await confirmBox('Rebase на ' + b.name + '?', ['Переносится коммитов: ' + mine.length, ...mine.slice(0, 8), ...rewriteWarn(pushed)], 'Начать rebase'))) return; await execOp(g, 'Rebase', GO.rebase(b.name), 'Rebase выполнен.'); }) },
              { type: 'separator' }, { label: 'Удалить локальную ветку…', enabled: !b.current && !b.remote, click: act(async (g) => { if (!(await confirmBox('Удалить ветку ' + b.name + '?', ['Только локальная ветка; на сервере она останется.', 'Git откажется удалять ветку с неслитыми коммитами.'], 'Удалить'))) return; const r = await gitRun(g.top, GO.branchDelete(b.name, false)); if (!r.code) { await afterGit(g); return note('Ветка удалена: ' + b.name, 6000); } if (!/not fully merged/i.test(r.err)) return gitFail('Удалить ветку', r); const un = await commitLabels(g, 'HEAD..' + b.name, 20); if (!(await confirmBox('В ветке ' + b.name + ' есть коммиты, которых нет в других ветках', [...un.slice(0, 10), 'Удалить всё равно?'], 'Удалить с коммитами'))) return; await execOp(g, 'Удалить ветку', GO.branchDelete(b.name, true), 'Ветка удалена: ' + b.name); }) },
              { label: 'Копировать имя', click: () => navigator.clipboard.writeText(b.name).catch(() => {}) }]).catch(() => {}); };
          brList.appendChild(r); } };
      sec('Локальные', items.filter((b) => !b.remote)); sec('На сервере', items.filter((b) => b.remote));
    }
    brQ.oninput = drawBranches; brNew.onclick = () => newBranch(); brFe.onclick = async () => { const g = await gitHere(); if (!g) return; brFe.disabled = true; const r = await gitRun(g.top, ['fetch', '--all', '--prune']); brFe.disabled = false; if (r.code) return gitFail('Fetch', r); note('Список веток обновлён.', 4000); await afterGit(g); };

    // ---- «История»
    const hiHead = el('div'); hiHead.style.cssText = 'display:flex;gap:4px;align-items:center;padding:8px;border-bottom:1px solid var(--line2)'; const hiT = el('span', 'n', 'Последние коммиты всех веток'); hiT.style.flex = '1'; const hiAll = el('button', 'btn small', 'Полный граф…'); hiHead.append(hiT, hiAll);
    const hiList = el('div'); hiList.style.cssText = 'flex:1;min-height:0;overflow:auto'; lps.history.append(hiHead, hiList); let hiT0 = 0;
    async function paintHistory() {
      const p = picked; const t = ++hiT0; if (!p) { hiList.textContent = ''; hiList.appendChild(el('div', 'n', 'Выберите репозиторий.')).style.padding = '10px'; return; }
      const r = await gitRun(p, ['log', '--all', '--date-order', '-n', '80', '--format=' + GG.LOG_FORMAT]); if (t !== hiT0) return; const commits = GG.parseLog(r.out); hiList.textContent = ''; if (!commits.length) { hiList.appendChild(el('div', 'n', 'Коммитов нет.')).style.padding = '10px'; return; }
      const L = GG.layout(commits); const w = Math.min(L.width, 6);
      commits.forEach((cm, i) => { const row = el('div'); row.style.cssText = 'display:flex;align-items:center;gap:6px;height:26px;padding:0 8px 0 2px;cursor:pointer;white-space:nowrap'; row.title = cm.short + ' · ' + cm.author + ' · ' + new Date(cm.time).toLocaleString('ru-RU') + '\n' + cm.subject; const sv = el('span'); sv.style.cssText = 'flex:none;line-height:0'; sv.appendChild(laneSvg(L.rows[i], w, 26)); row.appendChild(sv);
        for (const rf0 of cm.refs.slice(0, 2)) { const tg = el('span', 'tag', rf0.name); tg.style.cssText = 'flex:none;max-width:110px;overflow:hidden;text-overflow:ellipsis;' + (rf0.current ? 'background:var(--accent);color:var(--ink)' : rf0.kind === 'tag' ? 'background:var(--warnbg);color:var(--warn)' : rf0.kind === 'remote' ? 'background:var(--raise);color:var(--muted)' : ''); row.appendChild(tg); }
        const sb = el('span', '', cm.subject); sb.style.cssText = 'flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;font-size:12px'; const ag = el('span', 'n', relAge(cm.time)); ag.style.cssText = 'flex:none;font-size:11px'; row.append(sb, ag);
        row.onmouseenter = () => { row.style.background = 'var(--raise)'; }; row.onmouseleave = () => { row.style.background = ''; };
        row.onclick = async () => textModal('Коммит ' + cm.short + ' · ' + cm.subject, (await git(['show', '--no-color', '--stat', '-p', cm.hash], p)).out);
        row.oncontextmenu = (ev) => { ev.preventDefault(); const act = (f) => async () => { try { const g = await gitHere(); if (g) await f(g); } catch (e) { note('Git: ' + e.message, 9000); } };
          desktop.Menu.popup([{ label: 'Показать коммит', click: () => row.click() }, { label: 'Копировать хеш', click: () => navigator.clipboard.writeText(cm.hash).catch(() => {}) }, { type: 'separator' },
            { label: 'Новая ветка отсюда…', click: act(async (g) => { const n = await dialog({ title: 'Новая ветка от ' + cm.short, value: '', ok: 'Создать' }); if (!n || !n.trim()) return; if (!WT.isSafeBranch(n.trim())) return note('Недопустимое имя ветки.', 6000); await execOp(g, 'Ветка', ['switch', '-c', n.trim(), cm.hash], 'Создана ветка ' + n.trim()); }) },
            { label: 'Cherry-pick в текущую', click: act(async (g) => { if (!needSaved(g)) return; if (!(await confirmBox('Перенести коммит?', [cm.short + ' ' + cm.subject, 'Копия добавится в ' + g.branch], 'Перенести'))) return; await execOp(g, 'Cherry-pick', GO.cherryPick([cm.hash]), 'Коммит перенесён.'); }) },
            { label: 'Revert этого коммита', click: act(async (g) => { if (!needSaved(g)) return; if (!(await confirmBox('Отменить коммит?', [cm.short + ' ' + cm.subject, 'Будет создан новый обратный коммит.'], 'Отменить коммит'))) return; await execOp(g, 'Revert', GO.revert(cm.hash), 'Создан отменяющий коммит.'); }) },
            { type: 'separator' }, { label: 'Полный граф с остальными действиями…', click: act(historyDialog) }]).catch(() => {}); };
        hiList.appendChild(row); });
    }
    hiAll.onclick = async () => { const g = await gitHere(); if (g) await historyDialog(g); };
    window.addEventListener('focus', function onF() { if (!document.body.contains(box)) { window.removeEventListener('focus', onF); return; } if (picked) { queueStat(picked, true); refreshLeft(); } });
    // ---- header above the work area: which repository, which branch, what is waiting
    function updateHeader() {
      if (!rhName) return; rhCrumb.textContent = picked && groupOf(picked) ? groupOf(picked) + ' /' : ' '; rhName.textContent = picked ? nameOf(picked) : 'Репозиторий не выбран'; rhBranch.textContent = '⎇ ' + (gi.branch || 'HEAD') + ' ▾';
      const parts = []; if (gi.behind) parts.push('↓' + gi.behind); if (gi.ahead) parts.push('↑' + gi.ahead); const n = chg.staged.length + chg.unstaged.length + chg.conflicts.length; if (n) parts.push(n + ' ' + plural(n, 'изменён', 'изменено', 'изменено')); rhStat.textContent = parts.join(' · ');
    }
    // ---- repository overview: shown in the editor area when a repository is clicked, until a file is opened
    const ovr = el('div'); ovr.style.cssText = 'position:absolute;inset:0;z-index:5;background:var(--bg);overflow:auto;padding:20px 26px;display:none;border:1px solid var(--line2);border-radius:8px'; hostWrap.style.position = 'relative'; hostWrap.appendChild(ovr);
    let ovT = 0; let ovFor = '';
    const hideOvr = () => { ovT++; ovFor = ''; ovr.style.display = 'none'; };
    const IMG = /\.(png|jpe?g|gif|webp|bmp|ico|svg)$/i;
    const human = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + ' МБ' : n > 1024 ? Math.round(n / 1024) + ' КБ' : n + ' Б');
    // a file that is not edited as text (picture, binary, too big): what it is and what can be done with it
    async function showOther(rt, rel, full, size, why) {
      ovT++; ovFor = ''; ovr.style.display = 'block'; ovr.textContent = ''; markActive(full);
      const h = el('div', '', rel.split('/').pop()); h.style.cssText = 'font-size:20px;font-weight:700'; const sub = el('div', 'n', rt + ' · ' + rel + ' · ' + human(size) + ' · ' + why); sub.style.cssText = 'margin:2px 0 14px;word-break:break-all'; ovr.append(h, sub);
      const bar0 = el('div'); bar0.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px';
      const mk = (t, f, cls) => { const b = el('button', 'btn' + (cls ? ' ' + cls : ''), t); b.onclick = f; bar0.appendChild(b); };
      mk('Открыть в программе системы', async () => { try { await desktop.shell.open(full); } catch (e) { note('Не открылось: ' + e.message, 8000); } }, 'primary'); mk('Показать в папке', () => desktop.shell.reveal(full).catch((e) => note(e.message, 6000))); mk('Копировать путь', () => navigator.clipboard.writeText(full).catch(() => {}));
      if (size <= 1.5e7 && !/\0/.test(why) && why.startsWith('большой')) mk('Показать как текст', async () => { const t = await desktop.fs.readFile(full, 'utf8').catch(() => ''); textModal(rel, t.slice(0, 400000)); });
      ovr.appendChild(bar0);
      if (IMG.test(rel) && size <= 3e7) { const box = el('div'); box.style.cssText = 'border:1px solid var(--line2);border-radius:8px;padding:12px;background:var(--term);display:flex;justify-content:center'; const im = document.createElement('img'); im.style.cssText = 'max-width:100%;max-height:62vh;object-fit:contain'; im.alt = rel; im.src = encodeURI('file:///' + full.replace(/\\/g, '/').replace(/^\/+/, '')).replace(/#/g, '%23'); im.onerror = () => { box.textContent = 'Картинку не удалось показать здесь: откройте в программе системы.'; }; box.appendChild(im); ovr.appendChild(box); }
    }
    const markActive = (full) => { for (const r of lpbody.querySelectorAll('[data-full]')) { const on = !!full && r.dataset.full === full; r.style.background = on ? 'var(--sel)' : ''; r.style.boxShadow = on ? 'inset 2px 0 0 var(--accent)' : ''; r.style.fontWeight = on ? '600' : ''; } };
    const TKIND = { 'новый': 'var(--ok)', 'удалён': 'var(--err)', 'конфликт': 'var(--prod)' };
    // files with changes are tinted in the tree, so what is not committed is visible at a glance
    async function paintTreeStatus(p) {
      const st = await git(['status', '--porcelain', '-z'], p); const m = new Map(WT.parseStatus(st.out).map((e) => [e.path, e])); const s0 = p === ftreeFor ? ftree : null; if (!s0) return;
      for (const r of s0.querySelectorAll('[data-rel]')) { const e = m.get(r.dataset.rel); const nmEl = r.firstChild; if (!nmEl) continue; if (e) { r.style.color = TKIND[e.kind] || 'var(--warn)'; r.title = r.dataset.rel + ' · ' + (e.kind || 'изменён'); } else { r.style.color = ''; r.title = r.dataset.rel; } }
      for (const r of s0.querySelectorAll('[data-dir]')) { const d = r.dataset.dir + '/'; r.style.color = [...m.keys()].some((k) => k.startsWith(d)) ? 'var(--warn)' : ''; }
    }
    const KIND_COLOR = { 'новый': 'var(--ok)', 'удалён': 'var(--err)', 'конфликт': 'var(--prod)' };
    async function showOvr(p) {
      const t = ++ovT; ovFor = p; ovr.style.display = 'block'; if (!ovr.firstChild) ovr.appendChild(el('div', 'n', 'Читаю состояние…'));
      const st = await git(['status', '--porcelain', '-b', '-z'], p); const lg = await git(['log', '-n', '14', '--format=%h%x09%an%x09%at%x09%s'], p);
      if (t !== ovT) return;
      const sum = WT.statusSummary(st.out); const list = WT.parseStatus(st.out); const commits = ED.parseLog(lg.out);
      ovr.textContent = '';
      const head = el('div'); head.style.cssText = 'display:flex;align-items:center;gap:10px;flex-wrap:wrap'; const nm = el('div', '', nameOf(p)); nm.style.cssText = 'font-size:22px;font-weight:700'; head.appendChild(nm);
      const tg = (txt, cls) => { const s = el('span', 'tag' + (cls ? ' ' + cls : ''), txt); head.appendChild(s); return s; };
      if (sum.branch) tg('⎇ ' + sum.branch); if (groupOf(p)) tg(groupOf(p)); if (sum.ahead) tg('↑' + sum.ahead + ' не отправлено'); if (sum.behind) tg('↓' + sum.behind + ' ждёт на сервере'); if (sum.conflicts) tg('⚠ конфликтов: ' + sum.conflicts, 'prod');
      ovr.appendChild(head); const pth = el('div', 'n', p); pth.style.cssText = 'margin:2px 0 14px;word-break:break-all'; ovr.appendChild(pth);
      const btns = el('div'); btns.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;margin-bottom:18px';
      const big = (label, tip, name, cls) => { const b = el('button', 'btn' + (cls ? ' ' + cls : ''), label); b.title = tip; b.style.cssText = 'padding:9px 16px;font-size:14px'; b.onclick = () => { pick(p); if (gbtn[name]) gbtn[name].click(); }; btns.appendChild(b); };
      big('Fetch', 'Узнать, что нового на сервере', 'Fetch'); big('Pull' + (sum.behind ? ' ↓' + sum.behind : ''), 'Получить изменения', 'Pull', sum.behind ? 'primary' : ''); big('Push' + (sum.ahead ? ' ↑' + sum.ahead : ''), 'Отправить коммиты', 'Push', sum.ahead && !sum.behind ? 'primary' : ''); big('Коммит', 'Выбрать файлы и закоммитить', 'Коммит', list.length && !sum.ahead ? 'primary' : ''); big('Ветки', 'Переключить или создать ветку', 'Ветки'); big('История', 'Граф коммитов', 'История'); big('⋯ Git', 'Все остальные операции', '⋯ Git');
      const sec = (title) => { const h = el('div', '', title); h.style.cssText = 'font-size:12px;letter-spacing:.04em;text-transform:uppercase;color:var(--muted);margin:6px 0 6px'; ovr.appendChild(h); const box = el('div'); box.style.cssText = 'border:1px solid var(--line2);border-radius:8px;margin-bottom:18px;overflow:hidden'; ovr.appendChild(box); return box; };
      const box1 = sec('Изменения · ' + list.length);
      if (!list.length) { const d = el('div', '', '✓ Рабочая папка чиста: всё закоммичено'); d.style.cssText = 'padding:12px 14px;color:var(--ok)'; box1.appendChild(d); }
      for (const e of list.slice(0, 200)) {
        const r = el('div'); r.style.cssText = 'display:flex;gap:10px;align-items:center;padding:6px 12px;border-top:1px solid var(--line2);cursor:pointer'; const k = el('span', '', e.kind || 'изменён'); k.style.cssText = 'flex:none;width:96px;font-size:12px;color:' + (KIND_COLOR[e.kind] || 'var(--warn)'); const i = e.path.lastIndexOf('/'); const fn = el('span', '', e.path.slice(i + 1)); fn.style.fontWeight = '600'; const dir = el('span', 'n', i >= 0 ? e.path.slice(0, i) : ''); dir.style.cssText = 'flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap'; r.append(k, fn, dir); if (/^[MARCUD]/.test(e.xy)) r.appendChild(el('span', 'tag', 'в индексе'));
        r.onclick = () => { if (e.kind === 'удалён') return note('Файл удалён: открывать нечего.', 4000); hideOvr(); openFile(p, e.path); };
        r.oncontextmenu = (ev) => { ev.preventDefault(); desktop.Menu.popup([{ label: 'Открыть', enabled: e.kind !== 'удалён', click: () => { hideOvr(); openFile(p, e.path); } }, { label: 'Показать изменения (diff)', enabled: e.kind !== 'удалён' && e.kind !== 'новый', click: async () => textModal('Изменения: ' + e.path, (await git(['diff', 'HEAD', '--no-color', '--', e.path], p)).out || 'Нет отличий от HEAD') }, { label: 'Копировать путь', click: () => navigator.clipboard.writeText(e.path).catch(() => {}) }]).catch(() => {}); };
        box1.appendChild(r);
      }
      if (list.length > 200) box1.appendChild(el('div', 'n', '…и ещё ' + (list.length - 200))).style.padding = '8px 12px';
      const box2 = sec('Последние коммиты'); if (!commits.length) { const d = el('div', 'n', 'Коммитов нет.'); d.style.padding = '12px 14px'; box2.appendChild(d); }
      for (const cm of commits) { const r = el('div'); r.style.cssText = 'display:flex;gap:10px;align-items:center;padding:6px 12px;border-top:1px solid var(--line2);cursor:pointer'; const h = el('span', 'mono n', cm.hash); const s = el('span', '', cm.subject); s.style.cssText = 'flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap'; const a = el('span', 'n', cm.author + ' · ' + relAge(cm.time)); a.style.flex = 'none'; r.append(h, s, a); r.onclick = async () => textModal('Коммит ' + cm.hash, (await git(['show', '--no-color', '--stat', '-p', cm.hash], p)).out); box2.appendChild(r); }
    }
    // Panes: one editor, or two side by side (files from different repositories visible at once). The tab strip is shared; a click shows the file in the active pane.
    function makePane() {
      const host = el('div'); host.style.cssText = 'min-height:0;min-width:0;border:1px solid var(--line2);border-radius:8px;overflow:hidden'; hostWrap.appendChild(host);
      const p = { host, editor: monaco.editor.create(host, edOpts()), cur: null, blameDeco: [] };
      p.editor.onDidFocusEditorText(() => focusPane(p)); p.editor.onDidChangeCursorPosition(() => { if (p === pane) showBlame(); }); p.editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => save());
      host.addEventListener('mousedown', () => { if (pane !== p) focusPane(p); }, true);
      panes.push(p); hostWrap.style.gridTemplateColumns = 'repeat(' + panes.length + ',minmax(0,1fr))'; return p;
    }
    async function context(f) { const inf = await repoInfo(f.root); if (cur !== f) return; wsInfo = Object.assign({}, inf, { cur: f.rel }); refreshGi(); }
    function focusPane(p) {
      pane = p; editor = p.editor; cur = p.cur; if (cur && picked !== cur.root) { picked = cur.root; markPicked(); onPicked(); } window.__odEditor = editor; for (const q of panes) q.host.style.borderColor = panes.length > 1 && q === p ? 'var(--accent)' : '';
      if (cur) { const sec = ED.isSecretFile(cur.rel, cur.model.getValue()); badge.style.display = sec ? '' : 'none'; badge.textContent = sec ? 'Секретный файл: Claude его не видит' : ''; drawProblems(cur); showBlame(); context(cur); if (leftMode === 'outline') paintOutline(); }
      drawTabs();
    }
    pane = makePane(); editor = pane.editor; window.__odEditor = editor;
    splitBtn.onclick = () => {
      if (panes.length > 1) { const p2 = panes.pop(); p2.editor.dispose(); p2.host.remove(); hostWrap.style.gridTemplateColumns = 'minmax(0,1fr)'; splitBtn.textContent = 'Две панели'; focusPane(panes[0]); return; }
      const first = pane; const p2 = makePane(); splitBtn.textContent = 'Одна панель'; const other = [...files.values()].find((f) => f !== first.cur) || first.cur; if (other) { p2.cur = other; p2.editor.setModel(other.model); } focusPane(first);
    };
    const rootsOpen = () => new Set([...files.values()].map((f) => f.root));
    const lens = (f) => { const ms = monaco.editor.getModelMarkers({ resource: f.model.uri }); f.lensDeco = f.model.deltaDecorations(f.lensDeco || [], ms.flatMap((m) => { const er = m.severity === monaco.MarkerSeverity.Error; const mc = f.model.getLineMaxColumn(m.startLineNumber); return [{ range: new monaco.Range(m.startLineNumber, 1, m.startLineNumber, 1), options: { isWholeLine: true, className: er ? 'od-err' : 'od-warn' } }, { range: new monaco.Range(m.startLineNumber, mc, m.startLineNumber, mc), options: { afterContentClassName: afterCls(er ? 'error' : 'warn', '● ' + m.message.slice(0, 140)) } }]; })); if (f === cur) drawProblems(f); };
    const drawProblems = (f) => { const ms = monaco.editor.getModelMarkers({ resource: f.model.uri }).sort((a, b) => a.startLineNumber - b.startLineNumber); prob.textContent = ''; const err = ms.filter((m) => m.severity === monaco.MarkerSeverity.Error).length; const h = el('div', 'n', ms.length ? 'Проблемы: ' + err + ' ошибок, ' + (ms.length - err) + ' предупреждений' : '✓ Замечаний нет'); h.style.color = ms.length ? (err ? '#ff8a80' : '#e6c07b') : '#4cc9b0'; prob.appendChild(h); for (const m of ms.slice(0, 40)) { const d = el('div', '', (m.severity === monaco.MarkerSeverity.Error ? '✖ ' : '⚠ ') + m.startLineNumber + ': ' + m.message + (m.source ? '  [' + m.source + ']' : '')); d.style.cssText = 'cursor:pointer;color:' + (m.severity === monaco.MarkerSeverity.Error ? '#ff8a80' : '#e6c07b'); d.onclick = () => { editor.revealLineInCenter(m.startLineNumber); editor.setPosition({ lineNumber: m.startLineNumber, column: 1 }); editor.focus(); }; prob.appendChild(d); } };
    const diagnose = (f) => { const text = f.model.getValue(); let issues = VAL.check(f.rel, text).map((i) => ({ line: i.line, col: 1, level: i.level, msg: i.msg, source: 'ops-deck' })); if (/\.ya?ml$/.test(f.rel) && !yamlOn) issues = issues.concat(ED.yamlDiagnostics(text, (t, o) => window.jsyaml.load(t, o))); issues = issues.concat(extMarkers[f.full] || []).concat(ED.schemaDiagnostics(f.rel, text).filter((x) => !yamlOn || /^Стадии/.test(x.msg))); if (cfg().strictAnsible && /\.ya?ml$/.test(f.rel)) issues = issues.concat(ED.ansibleStrict(text)); if (!ED.isSecretFile(f.rel, text)) issues = issues.concat(ED.findSecrets(text)); else if (/vault/i.test(f.rel) && text.trim() && !/^\$ANSIBLE_VAULT;/.test(text)) issues.push({ line: 1, col: 1, level: 'warn', msg: 'Файл похож на vault, но не зашифрован: ansible-vault encrypt', source: 'secrets' }); const yl = new Set(issues.filter((i) => i.source === 'js-yaml').map((i) => i.line)); if (yamlOn) for (const m of monaco.editor.getModelMarkers({ resource: f.model.uri, owner: 'yaml' })) yl.add(m.startLineNumber); issues = issues.filter((i) => !(i.source === 'ops-deck' && /повторяется|табуляц|YAML/i.test(i.msg) && yl.has(i.line))); const seen = new Set(); issues = issues.filter((i) => { const k = i.line + i.msg; if (seen.has(k)) return false; seen.add(k); return true; }); monaco.editor.setModelMarkers(f.model, 'opsdeck', issues.map((i) => ({ startLineNumber: i.line, endLineNumber: i.line, startColumn: i.col || 1, endColumn: (i.col || 1) + 200, message: i.msg, source: i.source, severity: i.level === 'error' ? monaco.MarkerSeverity.Error : monaco.MarkerSeverity.Warning }))); lens(f); if (leftMode === 'outline' && cur === f) paintOutline(); };
    const gitInfo = async (f) => { const d = await git(['diff', '-U0', '--', f.rel], f.root); const h = ED.parseDiffHunks(d.out); const deco = []; for (const [arr, cls] of [[h.added, 'od-g-add'], [h.modified, 'od-g-mod'], [h.deleted, 'od-g-del']]) for (const n of arr) deco.push({ range: new monaco.Range(n, 1, n, 1), options: { linesDecorationsClassName: cls } }); f.gutterDeco = f.model.deltaDecorations(f.gutterDeco || [], deco); try { f.blameRows = await localGitBlame(f.full); } catch (e) { f.blameRows = []; } };
    const showBlame = () => { if (!cur || !pane) return; const p = editor.getPosition(); const r = blameOn && p ? (cur.blameRows || []).find((b) => b.line === p.lineNumber) : null; const mc = p ? cur.model.getLineMaxColumn(p.lineNumber) : 1; pane.blameDeco = editor.deltaDecorations(pane.blameDeco || [], r && r.hash && !/^0+$/.test(r.hash) ? [{ range: new monaco.Range(p.lineNumber, mc, p.lineNumber, mc), options: { afterContentClassName: afterCls('blame', r.author + ', ' + relAge(r.time) + ' · ' + r.summary.slice(0, 80)) } }] : []); };
    blBtn.onclick = () => { blameOn = !blameOn; blBtn.textContent = 'Автор строки: ' + (blameOn ? 'вкл' : 'выкл'); showBlame(); };
    // Two rows: repositories with open files, then the files of the repository of the active pane.
    const lastIn = new Map(); const closers = new Map();
    const drawTabs = () => {
      const open = [...files.values()]; const at = cur ? cur.root : (open[0] && open[0].root); if (cur) lastIn.set(cur.root, cur);
      rtabs.textContent = ''; rtabs.style.display = open.length ? '' : 'none';
      for (const t of ED.repoTabs(open)) { const b = el('button', 'tab' + (t.root === at ? ' on' : ''), (t.dirty ? '● ' : '') + t.label + ' (' + t.count + ')'); b.style.cssText = 'flex:0 0 auto;max-width:none;font-weight:600'; b.title = t.root; b.onclick = () => { const last = lastIn.get(t.root); show(open.includes(last) ? last : open.find((f) => f.root === t.root)); }; rtabs.appendChild(b); }
      tabs.textContent = ''; for (const f of open.filter((g) => g.root === at)) { const shown = panes.some((p) => p.cur === f); const b = el('button', 'tab pin' + (shown ? ' on' : ''), (f.dirty ? '● ' : '') + f.rel.split('/').pop()); b.title = f.root + '\n' + f.rel; b.onclick = () => show(f); const x2 = el('span', '', ' ×'); x2.onclick = async (e) => { e.stopPropagation(); if (f.dirty && !(await confirmBox('Закрыть без сохранения?', [f.rel], 'Закрыть'))) return; files.delete(f.full); for (const p of panes) if (p.cur === f) { const rest = [...files.values()].sort((g, h) => (h.root === f.root) - (g.root === f.root)); const n = rest.find((g) => !panes.some((q) => q !== p && q.cur === g)) || rest[0] || null; p.cur = n; p.editor.setModel(n ? n.model : null); } f.model.dispose(); focusPane(pane); }; b.appendChild(x2); closers.set(f, x2.onclick); b.oncontextmenu = (ev) => { ev.preventDefault(); desktop.Menu.popup([{ label: 'Закрыть', click: () => closers.get(f)({ stopPropagation() {} }) }, { label: 'Закрыть остальные', click: async () => { for (const g of open.filter((o) => o.root === f.root && o !== f)) { await closers.get(g)({ stopPropagation() {} }); } } }, { type: 'separator' }, { label: 'Копировать путь', click: () => navigator.clipboard.writeText(f.full).catch(() => {}) }, { label: 'Показать в проводнике', click: () => desktop.shell.reveal(f.full).catch(() => {}) }]).catch(() => {}); }; tabs.appendChild(b); } };
    const show = (f) => { hideOvr(); hideDiff(); markActive(f.full); pane.cur = f; cur = f; paintEol(); editor.setModel(f.model); if (leftMode === 'outline') paintOutline(); focusPane(pane); if (f.reveal) { editor.revealLineInCenter(f.reveal); editor.setPosition({ lineNumber: f.reveal, column: 1 }); f.reveal = 0; } editor.focus(); };
    async function openFile(rt, rel, line) {
      const full = joinP(rt, ...rel.split('/'));
      if (files.has(full)) { files.get(full).reveal = line || 0; return show(files.get(full)); }
      const st = await desktop.fs.stat(full).catch(() => null); if (!st) return note('Файл недоступен: ' + rel, 7000); if ((st.size || 0) > 1.5e6) return showOther(rt, rel, full, st.size || 0, 'большой для правки (больше 1,5 МБ)');
      if (IMG.test(rel) && !/\.svg$/i.test(rel)) return showOther(rt, rel, full, st.size || 0, 'картинка');
      let text; try { text = await desktop.fs.readFile(full, 'utf8'); } catch (e) { return note('Не читается: ' + e.message, 7000); } if (text.includes('\0')) return showOther(rt, rel, full, st.size || 0, 'бинарный файл');
      let model = null; let f = null;
      try {
        const uri = monaco.Uri.file('/' + slug(rt) + '/' + rel); const stale = monaco.editor.getModel(uri); if (stale) stale.dispose(); // a model left over from an earlier open would make createModel fail
        model = monaco.editor.createModel(text, ED.languageFor(rel), uri); f = { root: rt, rel, full, model, dirty: false, orig: text, reveal: line || 0, lensDeco: [], gutterDeco: [], blameRows: [] }; files.set(full, f);
        model.onDidChangeContent(() => { const d = model.getValue() !== f.orig; if (d !== f.dirty) { f.dirty = d; drawTabs(); } clearTimeout(f.t); f.t = setTimeout(() => diagnose(f), 350); });
        const inf = await repoInfo(rt); const ec = inf.ecText ? ED.parseEditorConfig(inf.ecText, rel) : {}; f.ec = ec; const mo = {}; if (ec.indentStyle) mo.insertSpaces = ec.indentStyle === 'space'; if (typeof ec.indentSize === 'number') mo.tabSize = ec.indentSize; if (Object.keys(mo).length) model.updateOptions(mo);
        // Line endings to write: as git stores the file (LF even when core.autocrlf shows CRLF on disk), else as the repository, else as the file.
        { const ls = await git(['ls-files', '--eol', '--', rel], rt).catch(() => ({ out: '' })); const pe = ED.pickEol({ ec: ec.eol, fileIndex: ls.out, repo: await repoEol(rt), text }); f.eol = pe.eol; f.eolWhy = pe.why; model.setEOL(pe.eol === '\r\n' ? monaco.editor.EndOfLineSequence.CRLF : monaco.editor.EndOfLineSequence.LF); f.orig = model.getValue(); f.dirty = false; }
        show(f); diagnose(f); gitInfo(f).then(showBlame);
        } catch (e) {
        if (f) files.delete(full); if (model) { try { model.dispose(); } catch (x) { /* already gone */ } } drawTabs();
        note('Не удалось открыть ' + rel + ': ' + (e && e.message ? e.message : e), 15000); dbgLog('openFile', rel + ': ' + (e && e.stack ? e.stack : e));
      }
    }
    async function save() {
      if (!cur) return; const f = cur; { const rule = { trim: cfg().trimOnSave !== false }; if (f.eol) rule.eol = f.eol; for (const k of ['trim', 'eol', 'finalNewline']) if (f.ec && f.ec[k] !== undefined) rule[k] = f.ec[k]; const cv = f.model.getValue(); const t = ED.applyEditorConfig(cv, rule); if (t !== cv) f.model.setValue(t); } diagnose(f);
      const errs = monaco.editor.getModelMarkers({ resource: f.model.uri }).filter((m) => m.severity === monaco.MarkerSeverity.Error && m.source !== 'ansible-lint'); if (errs.length && !(await confirmBox('В файле есть ошибки (' + errs.length + ')', errs.slice(0, 6).map((m) => 'строка ' + m.startLineNumber + ': ' + m.message), 'Сохранить всё равно'))) return;
      const secs = monaco.editor.getModelMarkers({ resource: f.model.uri }).filter((m) => m.source === 'secrets'); if (secs.length && cfg().secretsBlock) return void (await confirmBox('Сохранение заблокировано: в файле секреты (' + secs.length + ')', [...secs.slice(0, 6).map((m) => 'строка ' + m.startLineNumber), 'Уберите секреты в vault или добавьте в конец строки «# noqa: secret» (ложное срабатывание). Блокировка включается в настройках.'], 'Понятно')); if (secs.length && !(await confirmBox('В файле похоже на секреты (' + secs.length + ')', secs.slice(0, 6).map((m) => 'строка ' + m.startLineNumber + ': ' + m.message.replace(/^Секрет в файле /, '')), 'Сохранить всё равно'))) return;
      try { await desktop.fs.writeFile(f.full, f.model.getValue(), 'utf8'); } catch (e) { return note('Не сохранилось: ' + e.message, 9000); } f.orig = f.model.getValue(); f.dirty = false; drawTabs(); note('Сохранено: ' + f.rel, 4000);
      gitInfo(f).then(showBlame); refreshChangesSoon();
      if (/\.ya?ml$/.test(f.rel)) { const run = async (argv) => { try { const w = AN.wrap(await ansibleRunner(f.root), argv, f.root); const r = await runCmd(w.file, w.args, w.cwd ? { cwd: w.cwd } : undefined); return r.out + '\n' + r.err; } catch (e) { return ''; } }; const [yl, al] = await Promise.all([run(['yamllint', '-f', 'parsable', f.rel]), run(['ansible-lint', '-p', '--nocolor', f.rel])]); extMarkers[f.full] = ED.parseYamllint(yl).concat(ED.parseAnsibleLint(al).filter((m) => m.line)); diagnose(f); if (extMarkers[f.full].length) note('После сохранения линтеры нашли замечаний: ' + extMarkers[f.full].length, 9000); }
    }
    saveBtn.onclick = () => save();
    // ---- repositories: groups, drag and drop, bulk add, file trees
    const IGN = new Set(['.git', 'node_modules', '__pycache__', '.idea']);
    const expanded = new Set(root ? [root] : []); const closedG = new Set(); const subs = new Map();
    const groupOf = (p) => c.repoGroups[p] || '';
    const groupNames = () => [...new Set([...c.repoGroupList, ...Object.values(c.repoGroups)])];
    function setGroup(p, g) { if (g) { c.repoGroups[p] = g; if (!c.repoGroupList.includes(g)) c.repoGroupList.push(g); } else delete c.repoGroups[p]; save(); paintRepos(); }
    const isDirSt = (st) => (typeof st.isDirectory === 'function' ? st.isDirectory() : st.isDirectory === true);
    async function drawDir(dir, rel, holder, depth, rp) {
      let names = []; try { names = await desktop.fs.readdir(dir); } catch (e) { return; } const ents = [];
      for (const n of names) { const nm = typeof n === 'string' ? n : n.name; if (!nm || IGN.has(nm)) continue; const full = joinP(dir, nm); const st = await desktop.fs.stat(full).catch(() => null); if (st) ents.push({ nm, full, dir: isDirSt(st) }); }
      ents.sort((a, b) => (a.dir ? 0 : 1) - (b.dir ? 0 : 1) || a.nm.localeCompare(b.nm));
      for (const e of ents) { const r = rel ? rel + '/' + e.nm : e.nm; const row = el('div', '', (e.dir ? '▸ ' : '   ') + (!e.dir && ED.isSecretFile(r) ? '(секрет) ' : '') + e.nm); row.style.cssText = 'cursor:pointer;padding:1px 4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-left:' + depth * 12 + 'px'; row.title = r; holder.appendChild(row); if (e.dir) row.dataset.dir = r; else { row.dataset.rel = r; row.dataset.full = e.full; } row.oncontextmenu = (ev) => { ev.preventDefault(); ev.stopPropagation(); pick(rp); fileMenu(rp, r, e); };
        if (e.dir) { const sub = el('div'); sub.style.display = 'none'; holder.appendChild(sub); let loaded = false; const key = rp + '|' + r; row.onclick = async () => { const open = sub.style.display === 'none'; if (open) openDirs.add(key); else openDirs.delete(key); sub.style.display = open ? 'block' : 'none'; row.firstChild.textContent = (open ? '▾ ' : '▸ ') + e.nm; if (!loaded) { loaded = true; await drawDir(e.full, r, sub, depth + 1, rp); markActive(cur && cur.full); paintTreeStatus(rp).catch(() => {}); } }; if (openDirs.has(key)) row.onclick(); } else row.onclick = () => openFile(rp, r); }
    }
    const openDirs = new Set(); // folders left open in the tree, so a reload keeps them open
    const forget = (fullPath) => { for (const f of [...files.values()]) if (f.full === fullPath || f.full.startsWith(fullPath + '/') || f.full.startsWith(fullPath + '\\')) { files.delete(f.full); for (const p of panes) if (p.cur === f) { p.cur = null; p.editor.setModel(null); } f.model.dispose(); } cur = pane.cur; focusPane(pane); };
    function fileMenu(rp, r, e) {
      const dirPart = e.dir ? r : r.replace(/[^/]*$/, '').replace(/\/$/, '');
      desktop.Menu.popup([
        ...(e.dir ? [] : [{ label: 'Открыть', click: () => openFile(rp, r) }, { label: 'Показать изменения (diff)', click: async () => textModal('Изменения: ' + r, (await git(['diff', 'HEAD', '--no-color', '--', r], rp)).out || 'Нет отличий от HEAD') }, { label: 'История файла', click: async () => { const l = ED.parseLog((await git(['log', '--format=%h%x09%an%x09%at%x09%s', '-n', '60', '--follow', '--', r], rp)).out); if (!l.length) return note('Истории нет: файл не закоммичен.', 6000); const labels = l.map((x) => x.hash + '  ' + x.author + ', ' + relAge(x.time) + '  ' + x.subject.slice(0, 80)); const p0 = await pickFrom('История: ' + r, labels); if (!p0) return; textModal('Коммит ' + p0.split(' ')[0] + ' · ' + r, (await git(['show', '--no-color', '--format=%h %an, %ad%n%s%n', p0.split(' ')[0], '--', r], rp)).out); } }, { type: 'separator' }]),
        { label: 'Новый файл здесь…', click: () => newFileIn(rp, dirPart) },
        { label: 'Новая папка…', click: async () => { const n = await dialog({ title: 'Новая папка', text: 'Внутри ' + (dirPart || nameOf(rp)), value: '', ok: 'Создать' }); if (!n || !n.trim() || /[\\/:*?"<>|]|^\.\.?$/.test(n.trim())) return n && note('Недопустимое имя папки.', 6000); await desktop.fs.mkdir(joinP(rp, ...(dirPart ? dirPart.split('/') : []), n.trim()), { recursive: true }); await loadRepoTree(rp); markActive(cur && cur.full); } },
        { label: 'Переименовать…', click: async () => {
          const old = r.split('/').pop(); const n = await dialog({ title: 'Переименовать', text: r, value: old, ok: 'Переименовать' }); if (!n || !n.trim() || n.trim() === old) return; if (/[\\/:*?"<>|]|^\.\.?$/.test(n.trim())) return note('Недопустимое имя.', 6000);
          if ([...files.values()].some((f) => f.dirty && (f.full === e.full || f.full.startsWith(e.full + '/') || f.full.startsWith(e.full + '\\')))) return note('Сначала сохраните или закройте несохранённые файлы.', 7000);
          const to = joinP(rp, ...(dirPart ? dirPart.split('/') : []), n.trim()); if (await desktop.fs.exists(to)) return note('Такое имя уже есть.', 6000);
          try { await desktop.fs.rename(e.full, to); } catch (x) { return note('Не переименовалось: ' + x.message, 8000); } forget(e.full); await afterGit({ dir: rp, top: rp }, true); await loadRepoTree(rp); note('Переименовано: ' + n.trim(), 5000); } },
        { type: 'separator' },
        { label: 'Копировать относительный путь', click: () => navigator.clipboard.writeText(r).catch(() => {}) },
        { label: 'Копировать полный путь', click: () => navigator.clipboard.writeText(e.full).catch(() => {}) },
        { label: 'Показать в проводнике', click: () => desktop.shell.reveal(e.full).catch((x) => note(x.message, 6000)) },
        ...(e.dir ? [{ label: 'Терминал здесь', click: () => { minimize(); addTab('терминал · ' + e.nm, 'shell', shellCandidates(), e.full); } }] : [{ label: 'Открыть в программе системы', click: () => desktop.shell.open(e.full).catch((x) => note('Не открылось: ' + x.message, 8000)) }]),
        { type: 'separator' },
        { label: 'Удалить (в корзину)…', click: async () => {
          if ([...files.values()].some((f) => f.dirty && (f.full === e.full || f.full.startsWith(e.full + '/') || f.full.startsWith(e.full + '\\')))) return note('Сначала сохраните или закройте несохранённые файлы.', 7000);
          if (!(await confirmBox('Удалить ' + (e.dir ? 'папку' : 'файл') + ' «' + e.nm + '»?', [r, 'Уйдёт в корзину Windows: вернуть можно оттуда.' + (e.dir ? ' Вместе со всем внутри.' : '')], 'В корзину'))) return;
          try { await desktop.shell.trash(e.full); } catch (x) { return note('Не удалилось: ' + x.message, 8000); } forget(e.full); await afterGit({ dir: rp, top: rp }, true); await loadRepoTree(rp); note('Перемещено в корзину: ' + e.nm, 6000); } },
      ]).catch(() => {});
    }
    async function loadRepoTree(p) { const s = p === ftreeFor ? ftree : null; if (!s) return; s.textContent = ''; s.appendChild(el('div', 'n', 'Читаю…')); const tmp = el('div'); await drawDir(p, '', tmp, 1, p); s.textContent = ''; while (tmp.firstChild) s.appendChild(tmp.firstChild); if (!s.firstChild) s.appendChild(el('div', 'n', 'Пусто.')).style.marginLeft = '12px'; markActive(cur && cur.full); paintTreeStatus(p).catch(() => {}); }
    async function newFileIn(p, pre) { pre = pre ? pre.replace(/\/?$/, '/') : ''; const n0 = await dialog({ title: 'Новый файл в ' + nameOf(p), text: 'Путь относительно репозитория, например roles/x/tasks/main.yml', value: pre, ok: 'Создать' }); const n = n0; if (!n || /(^|[\\/])\.\.([\\/]|$)|^[\\/]|[\r\n]/.test(n)) return; const full = joinP(p, ...n.trim().split(/[\\/]/)); try { const dirp = full.replace(/[\\/][^\\/]*$/, ''); await desktop.fs.mkdir(dirp, { recursive: true }); if (!(await desktop.fs.exists(full))) await desktop.fs.writeFile(full, '', 'utf8'); } catch (e) { return note(e.message, 7000); } await loadRepoTree(p); openFile(p, n.trim().replace(/\\/g, '/')); }
    async function repoMenu(p) {
      const go = (name) => () => { pick(p); if (gbtn[name]) gbtn[name].click(); };
      const grp = [...groupNames().filter((g) => g !== groupOf(p)).map((g) => ({ label: g, click: () => setGroup(p, g) })), ...(groupOf(p) ? [{ label: '(без группы)', click: () => setGroup(p, '') }] : []), { label: 'Новая группа…', click: async () => { const nm = await dialog({ title: 'Название группы', text: '', value: '', ok: 'Создать' }); if (nm && nm.trim()) setGroup(p, nm.trim()); } }];
      desktop.Menu.popup([
        { label: 'Обзор репозитория', click: () => { pick(p); showOvr(p); } },
        { type: 'separator' },
        { label: 'Fetch', click: go('Fetch') }, { label: 'Pull', click: go('Pull') }, { label: 'Push', click: go('Push') }, { label: 'Коммит…', click: go('Коммит') },
        { type: 'separator' },
        { label: 'Ветки…', click: go('Ветки') }, { label: 'История и граф…', click: go('История') }, { label: 'Другие операции Git…', click: go('⋯ Git') },
        { type: 'separator' },
        { label: 'Терминал здесь', click: () => { minimize(); addTab('терминал · ' + nameOf(p), 'shell', shellCandidates(), p); } },
        { label: 'Новый файл…', click: () => newFileIn(p) },
        { label: 'Перенести в группу', submenu: grp },
        { label: 'Обновить дерево и статус', click: async () => { expanded.add(p); infos.delete(p); queueStat(p, true); paintRepos(); if (ovFor === p) showOvr(p); } },
        { label: 'Копировать путь', click: () => navigator.clipboard.writeText(p).catch(() => {}) },
        { type: 'separator' },
        { label: 'Убрать из списка', click: async () => { if (!(await confirmBox('Убрать «' + nameOf(p) + '» из списка?', ['Папка на диске остаётся нетронутой.'], 'Убрать'))) return; c.workspaces = c.workspaces.filter((x) => x !== p); delete c.repoGroups[p]; expanded.delete(p); if (ovFor === p) hideOvr(); save(); paintRepos(); } },
      ]).catch(() => {});
    }
    // Badges in the repository list: changed files, conflicts, commits ahead/behind the server. Read lazily, three repositories at a time.
    const repoStat = new Map(); const badgeEls = new Map(); const statQueue = []; let statRun = 0;
    let statF = 'all'; const groupEls = new Map(); const chipEls = {}; let rpT = 0;
    const okStat = (p) => { if (statF === 'all') return true; const s = repoStat.get(p); return !!(s && !s.error && ((statF === 'changed' && s.changed) || (statF === 'behind' && s.behind) || (statF === 'conflict' && s.conflicts))); };
    const addTag = (host, t, css, tip) => { const b = el('span', 'tag', t); b.style.cssText = css; b.title = tip; host.appendChild(b); };
    const renderGroup = (g) => { const host = groupEls.get(g); if (!host) return; host.textContent = ''; const ms = c.workspaces.filter((p) => (groupOf(p) || '') === g).map((p) => repoStat.get(p)).filter((s) => s && !s.error); const conf = ms.filter((s) => s.conflicts).length; const chg = ms.filter((s) => s.changed).length; const beh = ms.filter((s) => s.behind).length; if (conf) addTag(host, '⚠ ' + conf, 'color:var(--prod);background:var(--prodbg)', 'Репозиториев с конфликтами: ' + conf); if (chg) addTag(host, '● ' + chg, 'color:var(--warn);background:var(--warnbg)', 'Репозиториев с изменениями: ' + chg); if (beh) addTag(host, '↓ ' + beh, 'color:var(--accent);background:var(--sel)', 'Репозиториев, отстающих от сервера: ' + beh); };
    const CHIP = { all: 'Все', changed: '● Изменённые', behind: '↓ Отстают', conflict: '⚠ Конфликт' };
    const paintChips = () => { if (!chipEls.all) return; const ss = c.workspaces.map((p) => repoStat.get(p)).filter((s) => s && !s.error); const n = { all: c.workspaces.length, changed: ss.filter((s) => s.changed).length, behind: ss.filter((s) => s.behind).length, conflict: ss.filter((s) => s.conflicts).length }; for (const [k, b] of Object.entries(chipEls)) { b.textContent = CHIP[k] + ' ' + n[k]; b.classList.toggle('on', statF === k); } };
    const repaintSoon = () => { if (statF === 'all') return; clearTimeout(rpT); rpT = setTimeout(paintRepos, 400); };
    const paintOne = (p) => {
      const host = badgeEls.get(p); if (!host) return; host.textContent = ''; const s = repoStat.get(p); if (!s || s.error) return;
      host.onmouseenter = async () => { if (!s.changed && !s.conflicts) return; const l = WT.parseStatus((await git(['status', '--porcelain', '-z'], p)).out); const tip = l.slice(0, 20).map((e) => (e.kind || 'изменён') + ': ' + e.path).join('\n') + (l.length > 20 ? '\n…и ещё ' + (l.length - 20) : ''); host.title = tip; for (const b of host.children) b.title = tip; };
      const add = (t, css, tip) => { const b = el('span', 'tag', t); b.style.cssText = css; b.title = tip; host.appendChild(b); };
      if (s.conflicts) add('⚠ ' + s.conflicts, 'color:var(--prod);background:var(--prodbg)', 'Файлов в конфликте: ' + s.conflicts);
      if (s.changed) add('● ' + s.changed, 'color:var(--warn);background:var(--warnbg)', 'Изменённых файлов: ' + s.changed);
      if (s.ahead || s.behind) add((s.ahead ? '↑' + s.ahead : '') + (s.ahead && s.behind ? ' ' : '') + (s.behind ? '↓' + s.behind : ''), 'color:var(--accent);background:var(--sel)', (s.ahead ? 'Не отправлено на сервер: ' + s.ahead + '. ' : '') + (s.behind ? 'Есть на сервере, но нет у вас: ' + s.behind + '.' : ''));
      if (s.gone) add('нет на сервере', 'color:var(--warn);background:var(--warnbg)', 'Ветка на сервере удалена');
      if (!host.firstChild) add('✓', 'color:var(--ok);background:none;font-size:12px', 'Чисто, всё синхронизировано');
      if (s.branch) { const bs = el('span', 'n', s.branch); bs.style.cssText = 'max-width:90px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px'; host.insertBefore(bs, host.firstChild); }
    };
    const renderBadge = (p) => { paintOne(p); renderGroup(groupOf(p) || ''); paintChips(); repaintSoon(); };
    const loadStat = async (p) => { const r = await runCmd('git', ['-C', p, 'status', '--porcelain', '-b', '-z', '--untracked-files=normal'], { timeout: 30000 }); repoStat.set(p, r.code ? { error: true } : WT.statusSummary(r.out)); renderBadge(p); };
    const pumpStat = () => { while (statRun < 3 && statQueue.length) { const p = statQueue.shift(); statRun++; loadStat(p).catch(() => {}).finally(() => { statRun--; pumpStat(); }); } };
    const queueStat = (p, force) => { if (!force && repoStat.has(p)) return paintOne(p); if (!statQueue.includes(p)) statQueue.push(p); pumpStat(); };
    function paintRepos() {
      tree.textContent = ''; subs.clear(); repoRows.clear(); badgeEls.clear(); groupEls.clear(); const q = rf.value.trim().toLowerCase();
      const repos = c.workspaces.filter((p) => !q || p.toLowerCase().includes(q) || groupOf(p).toLowerCase().includes(q)).filter(okStat); hdt.textContent = 'Репозитории: ' + c.workspaces.length + (q || statF !== 'all' ? ' (показано ' + repos.length + ')' : ''); metaT.textContent = c.workspaces.length + ' ' + plural(c.workspaces.length, 'репозиторий', 'репозитория', 'репозиториев') + (q || statF !== 'all' ? ', показано ' + repos.length : '');
      if (!c.workspaces.length) { const e = el('div', 'n', 'Репозиториев пока нет. «+ Папка» добавляет один, «Из папки…» находит все репозитории внутри папки, «Клонировать» берёт из git. Папки из проводника можно перетащить сюда.'); e.style.cssText = 'padding:8px;line-height:1.5'; tree.appendChild(e); return; }
      const names = groupNames(); const sections = names.map((g) => [g, repos.filter((p) => groupOf(p) === g)]); sections.push(['', repos.filter((p) => !groupOf(p))]);
      const dropOn = (node, g) => { node.addEventListener('dragover', (ev) => { if (/opsdeck-repo/.test([...(ev.dataTransfer.types || [])].join(',')) || true) { ev.preventDefault(); node.style.outline = '1px dashed var(--accent)'; } }); node.addEventListener('dragleave', () => { node.style.outline = ''; }); node.addEventListener('drop', (ev) => { node.style.outline = ''; const m = /^opsdeck-repo:(.+)$/.exec(ev.dataTransfer.getData('text/plain') || ''); if (!m) return; ev.preventDefault(); ev.stopPropagation(); setGroup(m[1], g); }); };
      for (const [g, list] of sections) {
        if ((q || statF !== 'all' || (!g && names.length)) && !list.length) continue; if (!g && !names.length && !list.length) continue;
        const sec = el('div'); tree.appendChild(sec); const hasHead = !!g || names.length > 0; const shut = hasHead && !q && statF === 'all' && closedG.has(g);
        if (hasHead) { const h = el('div'); h.style.cssText = 'display:flex;align-items:center;gap:6px;padding:4px 4px;margin-top:4px;font-size:12px;color:var(--muted);cursor:pointer;user-select:none;position:sticky;top:0;background:var(--bg);z-index:1'; const t1 = el('span', '', (shut ? '▸ ' : '▾ ') + (g || 'Без группы') + '  ' + list.length); t1.style.flex = '1'; h.appendChild(t1); const gb = el('span'); gb.style.cssText = 'display:inline-flex;gap:4px;flex:none'; groupEls.set(g, gb); h.appendChild(gb); renderGroup(g); h.onclick = () => { if (closedG.has(g)) closedG.delete(g); else closedG.add(g); paintRepos(); };
          if (g) { const ren = el('span', '', '✎'); ren.title = 'Переименовать группу'; ren.onclick = async (ev) => { ev.stopPropagation(); const nn = await dialog({ title: 'Название группы', text: '', value: g, ok: 'Сохранить' }); if (!nn || !nn.trim() || nn.trim() === g) return; for (const p of Object.keys(c.repoGroups)) if (c.repoGroups[p] === g) c.repoGroups[p] = nn.trim(); c.repoGroupList = c.repoGroupList.map((x) => (x === g ? nn.trim() : x)); if (c.cloneRoots[g]) { c.cloneRoots[nn.trim()] = c.cloneRoots[g]; delete c.cloneRoots[g]; } save(); paintRepos(); }; const del = el('span', '', '×'); del.title = 'Удалить группу (репозитории останутся без группы)'; del.onclick = async (ev) => { ev.stopPropagation(); if (!(await confirmBox('Удалить группу «' + g + '»?', ['Репозитории останутся в списке без группы.'], 'Удалить'))) return; for (const p of Object.keys(c.repoGroups)) if (c.repoGroups[p] === g) delete c.repoGroups[p]; c.repoGroupList = c.repoGroupList.filter((x) => x !== g); delete c.cloneRoots[g]; save(); paintRepos(); }; h.append(ren, del); }
          sec.appendChild(h); dropOn(h, g); }
        dropOn(sec, g); if (shut) continue;
        for (const p of list) {
          const wrap = el('div'); sec.appendChild(wrap); const row = el('div'); row.draggable = true; row.addEventListener('dragstart', (ev) => { ev.dataTransfer.setData('text/plain', 'opsdeck-repo:' + p); ev.dataTransfer.effectAllowed = 'move'; });
          row.style.cssText = 'display:flex;align-items:center;gap:6px;padding:3px 4px;border-radius:6px;cursor:pointer;margin-left:' + (hasHead ? 10 : 0) + 'px'; const nm = el('span', '', nameOf(p)); nm.style.cssText = 'flex:1;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis'; row.title = p; const more = el('span', '', '⋯'); more.title = 'Действия с репозиторием'; more.style.cssText = 'padding:0 6px'; more.onclick = (ev) => { ev.stopPropagation(); repoMenu(p); }; const bd = el('span'); bd.style.cssText = 'display:inline-flex;gap:4px;flex:none'; badgeEls.set(p, bd); row.append(nm, bd, more); queueStat(p); wrap.appendChild(row); repoRows.set(p, row); if (p === picked) row.style.background = 'var(--raise)';
          row.oncontextmenu = (ev) => { ev.preventDefault(); pick(p); repoMenu(p); }; row.onclick = () => { pick(p); if (!openIn({ dir: p, top: p }).length) showOvr(p); };
        }
      }
    }
    rf.oninput = paintRepos;
    { const cbar = el('div'); cbar.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap'; for (const k of Object.keys(CHIP)) { const b = el('button', 'chip'); b.title = k === 'all' ? 'Показать все репозитории' : 'Показать только: ' + CHIP[k].replace(/^\S+ /, '').toLowerCase(); b.onclick = () => { statF = k; paintChips(); paintRepos(); }; chipEls[k] = b; cbar.appendChild(b); } rf.after(cbar); paintChips(); }
    const addRepo = (p, g) => { p = String(p).trim().replace(/[\\/]+$/, ''); if (!p) return false; if (!c.workspaces.includes(p)) c.workspaces.push(p); if (g) { c.repoGroups[p] = g; if (!c.repoGroupList.includes(g)) c.repoGroupList.push(g); } return true; };
    const rb = (t, tip, f) => { const b = el('button', 'btn small' + (t === 'Клонировать' ? ' primary' : ''), t); b.title = tip; b.onclick = f; rbar.appendChild(b); };
    rb('+ Папка', 'Добавить одну папку с репозиторием', async () => { const p = await dialog({ title: 'Папка репозитория', text: 'Полный путь на этом компьютере.', value: '', browse: true, ok: 'Добавить' }); if (!p) return; if (!(await desktop.fs.exists(p.trim()).catch(() => false))) return note('Папка не найдена.', 6000); addRepo(p.trim()); expanded.add(p.trim().replace(/[\\/]+$/, '')); save(); paintRepos(); });
    rb('Из папки…', 'Найти все репозитории (папки с .git) внутри выбранной папки и добавить сразу пачкой', async () => {
      const p = await dialog({ title: 'Папка с репозиториями', text: 'Ищу репозитории на два уровня вглубь. Найденные добавятся в одну группу (название можно изменить на следующем шаге).', value: '', browse: true, ok: 'Искать' }); if (!p) return; const base = p.trim().replace(/[\\/]+$/, ''); if (!(await desktop.fs.exists(base).catch(() => false))) return note('Папка не найдена.', 6000);
      note('Ищу репозитории…', 4000); const found = []; const hasGit = (d) => desktop.fs.exists(joinP(d, '.git')).catch(() => false);
      if (await hasGit(base)) found.push(base);
      const kids = async (d) => { const out = []; for (const n of await desktop.fs.readdir(d).catch(() => [])) { const nm = typeof n === 'string' ? n : n.name; if (!nm || IGN.has(nm) || nm.startsWith('.')) continue; const full = joinP(d, nm); const st = await desktop.fs.stat(full).catch(() => null); if (st && isDirSt(st)) out.push(full); } return out; };
      for (const d1 of await kids(base)) { if (found.length >= 500) break; if (await hasGit(d1)) found.push(d1); else for (const d2 of await kids(d1)) { if (found.length >= 500) break; if (await hasGit(d2)) found.push(d2); } }
      const fresh = found.filter((x) => !c.workspaces.includes(x)); if (!found.length) return note('Репозиториев (папок с .git) не найдено.', 8000); if (!fresh.length) return note('Все найденные репозитории (' + found.length + ') уже в списке.', 8000);
      const g = await dialog({ title: 'Добавить репозиториев: ' + fresh.length, text: 'Группа для них. Пусто: без группы.' + (found.length >= 500 ? ' Показаны первые 500.' : ''), value: nameOf(base), ok: 'Добавить' }); if (g === null) return; for (const x of fresh) addRepo(x, g.trim()); if (g.trim() && !c.cloneRoots[g.trim()]) c.cloneRoots[g.trim()] = base; save(); paintRepos(); note('Добавлено: ' + fresh.length, 6000);
    });
    rb('+ Группа', 'Создать пустую группу; репозитории перетаскиваются на её заголовок', async () => { const nm = await dialog({ title: 'Название группы', text: 'Например, проект или команда. Репозитории потом перетаскиваются на заголовок группы мышью.', value: '', ok: 'Создать' }); if (!nm || !nm.trim()) return; if (!c.repoGroupList.includes(nm.trim())) c.repoGroupList.push(nm.trim()); save(); paintRepos(); });
    rb('Fetch всех', 'Узнать, что нового на сервере, для всех репозиториев списка. Файлы не меняются', async () => {
      const q = c.workspaces.slice(); const total = q.length; let bad = 0; if (!total) return; note('Fetch: репозиториев ' + total + '…', 5000);
      const w = async () => { while (q.length) { const p = q.shift(); const r = await runCmd('git', ['-C', p, 'fetch', '--all', '--prune'], { timeout: 120000 }).catch(() => ({ code: 1 })); if (r.code) bad++; queueStat(p, true); } };
      await Promise.all([w(), w(), w()]); note('Fetch готов: ' + (total - bad) + ' из ' + total + (bad ? ', с ошибками: ' + bad : ''), 8000);
    });
    // Clone into a chosen group and folder. A group remembers its folder, so the next clone lands next to the others.
    const cloneDialog = async () => {
      const dflt = await opsPath('repos'); const rootFor = (g) => (g && c.cloneRoots[g]) || c.cloneRoot || dflt;
      const req = await modal((b2, c2) => {
        b2.appendChild(el('div', 'od-title', 'Клонировать репозиторий'));
        const lab = (t) => { const d = el('div', 'n', t); d.style.cssText = 'font-size:12px;margin:8px 0 2px'; return d; };
        const url = el('input'); url.placeholder = 'git@сервер:проект/репозиторий.git или https://…'; url.setAttribute('aria-label', 'Адрес репозитория');
        const grp = el('select'); grp.setAttribute('aria-label', 'Группа'); let last = '';
        const fillGrp = (sel) => { grp.textContent = ''; for (const [v, l] of [['', '(без группы)'], ...groupNames().map((n) => [n, n]), ['__new__', '+ Новая группа…']]) { const o = el('option', '', l); o.value = v; grp.appendChild(o); } grp.value = sel; last = sel; };
        fillGrp(c.lastCloneGroup && groupNames().includes(c.lastCloneGroup) ? c.lastCloneGroup : '');
        const dir = el('input'); dir.setAttribute('aria-label', 'Папка для клонов'); dir.value = rootFor(grp.value); let manual = false; dir.style.flex = '1';
        const br = el('button', 'btn', '::files Выбрать папку…'); br.onclick = async () => { const r = await pickDirectory(); if (r) { dir.value = r.path; manual = true; paint(); } };
        const drow = el('div', 'bar'); drow.append(dir, br);
        const fin = el('div', 'n'); fin.style.cssText = 'font-size:12px;word-break:break-all;margin-top:4px';
        const chips = el('div', 'chips'); chips.style.marginTop = '4px';
        const mkChk = (t, on) => { const l = el('label', 'chk'); const i2 = el('input'); i2.type = 'checkbox'; i2.checked = on; const tt = el('span', 't', t); l.append(i2, tt); return [l, i2]; };
        const [remL, rem] = mkChk('Запомнить эту папку для выбранной группы', true); const [openL, opn] = mkChk('Открыть репозиторий после клонирования', true);
        const paint = () => {
          const name = WT.repoNameFromUrl(url.value); fin.textContent = name ? 'Будет создана папка: ' + WT.joinRepoPath(dir.value, name) : (url.value.trim() ? 'Не удалось определить имя папки по адресу' : '');
          const roots = [...new Set([...Object.values(c.cloneRoots), c.cloneRoot, ...c.cloneRecent, dflt].filter(Boolean))].slice(0, 6); chips.textContent = ''; for (const r of roots) { const b = el('button', 'tag', r); b.style.cssText = 'cursor:pointer;border:0'; b.onclick = () => { dir.value = r; manual = true; paint(); }; chips.appendChild(b); }
          remL.style.display = grp.value ? '' : 'none';
        };
        grp.onchange = async () => {
          if (grp.value === '__new__') { const nm = await dialog({ title: 'Название группы', text: '', value: '', ok: 'Создать' }); if (!nm || !nm.trim()) { fillGrp(last); return; } if (!c.repoGroupList.includes(nm.trim())) c.repoGroupList.push(nm.trim()); fillGrp(nm.trim()); }
          last = grp.value; if (!manual) dir.value = rootFor(grp.value); paint();
        };
        url.oninput = paint; dir.oninput = () => { manual = true; paint(); };
        const foot = el('div', 'od-foot'); const no = el('button', 'btn', 'Отмена'); no.onclick = () => c2(null); const go = el('button', 'btn primary', 'Клонировать');
        go.onclick = () => {
          const u = url.value.trim(); if (!WT.isSafeCloneUrl(u)) return note('Адрес не похож на адрес git-репозитория. Он не должен начинаться с «-» и содержать пробелов.', 8000);
          const name = WT.repoNameFromUrl(u); if (!name) return note('По адресу не определить имя папки.', 7000);
          if (!dir.value.trim()) return note('Укажите папку для клона.', 6000);
          c2({ url: u, name, group: grp.value, root: dir.value.trim().replace(/[\\/]+$/, ''), remember: rem.checked, open: opn.checked });
        };
        foot.append(no, go); b2.append(lab('Адрес'), url, lab('Группа'), grp, lab('Куда клонировать'), drow, fin, chips, remL, openL, foot); paint(); url.focus();
        b2.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target !== grp) go.click(); });
      }, 640);
      if (!req) return;
      if (!(await ensureComponent('git'))) return;
      const dest = WT.joinRepoPath(req.root, req.name);
      if (await desktop.fs.exists(dest).catch(() => false)) return note('Папка уже существует: ' + dest, 9000);
      await desktop.fs.mkdir(req.root, { recursive: true }).catch(() => {});
      note('Клонирую ' + req.name + '…', 8000);
      const r = await runCmd('git', WT.cloneArgs(req.url, dest));
      if (!(await desktop.fs.exists(dest).catch(() => false))) return textModal('Клонирование не удалось', (r.err + '\n' + r.out).trim() || 'git завершился без сообщения');
      addRepo(dest, req.group); c.lastCloneGroup = req.group;
      if (req.remember) { if (req.group) c.cloneRoots[req.group] = req.root; else c.cloneRoot = req.root; }
      c.cloneRecent = [req.root, ...c.cloneRecent.filter((x) => x !== req.root)].slice(0, 5);
      expanded.add(dest); save(); paintRepos(); note('Склонировано: ' + dest, 8000);
      if (req.open) pick(dest);
    };
    rb('Клонировать', 'Клонировать репозиторий из git в выбранную группу и папку', () => cloneDialog());
    tree.addEventListener('dragover', (ev) => { ev.preventDefault(); });
    tree.addEventListener('opsdeck-files', async (ev) => { let ps = []; try { ps = JSON.parse(ev.detail); } catch (e) { return; } let n = 0; for (const full of ps) { const st = await desktop.fs.stat(full).catch(() => null); if (st && isDirSt(st) && addRepo(full)) n++; } if (n) { save(); paintRepos(); note('Добавлено папок: ' + n, 5000); } else note('Перетащите папки, не файлы.', 5000); });
    // text search through one repository, a group or all of them
    sq.onkeydown = async (e) => { if (e.key !== 'Enter') return; const q = sq.value.trim(); if (!q) { res.style.display = 'none'; ftree.style.display = 'block'; return; }
      const here = rootNow(); const targets = scope.value === 'all' ? c.workspaces.slice() : scope.value === 'group' ? c.workspaces.filter((p) => groupOf(p) === groupOf(here)) : [here].filter(Boolean);
      if (!targets.length) return note('Сначала откройте файл или раскройте репозиторий.', 5000);
      ftree.style.display = 'none'; res.style.display = 'block'; res.textContent = ''; res.appendChild(el('div', 'n', 'Ищу в репозиториях: ' + targets.length + '…')); let total = 0; const rows = []; let lastErr = '';
      for (const rp of targets) { if (total >= 300) break; const r = await git(['grep', '-n', '-I', '-i', '-F', '--max-count=5', '-e', q], rp); if (r.err.trim() && !r.out) lastErr = firstLine(r.err); for (const h of ED.parseGrep(r.out, 300 - total)) { rows.push({ rp, h }); total++; } }
      res.textContent = ''; if (!rows.length) res.appendChild(el('div', 'n', lastErr && targets.length === 1 ? 'git grep: ' + lastErr : 'Ничего не найдено.')); if (total >= 300) res.appendChild(el('div', 'n', 'Показаны первые 300 совпадений.'));
      for (const { rp, h } of rows) { const d = el('div'); d.style.cssText = 'cursor:pointer;padding:2px 4px;border-bottom:1px solid var(--raise)'; d.appendChild(el('b', '', (targets.length > 1 ? nameOf(rp) + ' / ' : '') + h.file + ':' + h.line)); d.appendChild(el('div', 'n', h.text)); d.onclick = () => openFile(rp, h.file, h.line); res.appendChild(d); } };
    x.onclick = async () => { if ([...files.values()].some((f) => f.dirty) && !(await confirmBox('Есть несохранённые файлы', ['Закрыть всё без сохранения?'], 'Закрыть'))) return; for (const f of files.values()) f.model.dispose(); for (const p of panes) p.editor.dispose(); close(null); };
    paintRepos(); drawTabs(); refreshGi(); onPicked(); setTab('changes'); if (picked && !files.size) showOvr(picked);
    // What is open here, for the snapshot taken when the app closes (only while this editor is on screen).
    repoFilesNow = () => (box.isConnected ? [...files.values()].map((f) => ({ root: f.root, rel: f.rel, dirty: !!f.dirty })) : []);
    if (pendingRepoFiles) { const list = pendingRepoFiles; pendingRepoFiles = null; (async () => { for (const f of list) { try { await openFile(f.root, f.rel); } catch (e) { /* file gone */ } } })(); }
  }, 1320);
}
async function workspacePick() { await workspaceDialog(null); }

/* ---------- Two-pane file browser: this computer ⇄ a host (ls / scp / mv / rm over ssh, keys without prompts) ---------- */
// Host picker with the same groups as the «Хосты» list: open tabs on top, folders collapsed, a search opens everything that matches.
// extra: items shown above the tree (e.g. «Этот компьютер»). Resolves to the alias, an extra item or null.
function pickHost(title, opts = {}) {
  const open = [...new Set((window.__tabs || []).map((t) => t.sshAlias).filter((a) => a && state.hosts[a]))];
  const recent = ((state.ui.recentHosts || []).filter((a) => state.hosts[a] && !open.includes(a))).slice(0, 6);
  const shut = new Set(Object.keys(state.folders || {})); let looseShut = true;
  return modal((box, close) => {
    box.appendChild(el('div', 'od-title', title));
    const q = el('input'); q.placeholder = 'Быстрый поиск хоста'; q.setAttribute('aria-label', 'Поиск хоста'); box.appendChild(q);
    const quick = el('div'); quick.style.cssText = 'display:flex;flex-direction:column;gap:6px'; box.appendChild(quick);
    const pl = el('div', 'panel'); pl.style.cssText = 'max-height:52vh;overflow:auto;min-height:120px'; box.appendChild(pl);
    const chip = (a, kind) => { const b = el('button', 'btn small', a); if (kind) b.title = kind; b.onclick = () => close(a); return b; };
    const drawQuick = () => {
      quick.textContent = ''; if (q.value.trim()) return;
      const row = (label, list, kind) => { if (!list.length) return; const r = el('div', 'bar'); r.appendChild(el('span', 'n', label)).style.cssText = 'font-size:12px;color:var(--muted);min-width:86px'; for (const a of list) r.appendChild(chip(a, kind)); quick.appendChild(r); };
      row('', opts.extra || []); row('Открыты:', open, 'Открыта вкладка'); row('Недавние:', recent, 'Недавно выбирали');
    };
    let first = null;
    const draw = () => {
      pl.textContent = ''; first = null; drawQuick();
      const view = { ...state, ui: { ...state.ui, looseCollapsed: looseShut }, folders: Object.fromEntries(Object.entries(state.folders || {}).map(([id, f]) => [id, { ...f, collapsed: shut.has(id) }])) };
      const rows = T.flatten(view, { q: q.value, tags: [], fav: false });
      for (const r of rows) {
        if (r.kind === 'folder') {
          const d = el('div', 'row folder'); d.style.paddingLeft = 6 + r.depth * 14 + 'px'; d.style.cursor = 'pointer';
          d.append(el('span', 'chev', r.collapsed ? '▸' : '▾'), el('span', '', r.name), el('span', 'n', String(r.count)));
          d.onclick = () => { if (r.id === null) looseShut = !looseShut; else if (shut.has(r.id)) shut.delete(r.id); else shut.add(r.id); draw(); };
          pl.appendChild(d); continue;
        }
        const h = state.hosts[r.alias]; const d = el('div', 'row host'); d.style.paddingLeft = 6 + r.depth * 14 + 'px'; d.style.cursor = 'pointer';
        const dot = el('span', 'dot'); if ((h.tags || []).includes('prod')) dot.style.background = 'var(--err)';
        const nm = el('span', 'name mono', r.alias); nm.title = h.hostName || r.alias; d.append(dot, nm);
        if (open.includes(r.alias)) d.appendChild(el('span', 'tag', 'открыт'));
        for (const t of (h.tags || []).slice(0, 2)) d.appendChild(el('span', 'tag' + (t === 'prod' ? ' prod' : ''), t));
        d.onclick = () => close(r.alias); pl.appendChild(d); first = first || r.alias;
      }
      if (!rows.length) { const e = el('div', 'od-sub', 'Ничего не найдено'); e.style.padding = '10px'; pl.appendChild(e); }
    };
    q.oninput = draw; q.onkeydown = (e) => { if (e.key === 'Enter' && first) close(first); };
    draw(); setTimeout(() => q.focus(), 0);
    const ft = el('div', 'od-foot'); const c = el('button', 'btn', 'Отмена'); c.onclick = () => close(null); ft.appendChild(c); box.appendChild(ft);
  }, 600).then((a) => { if (a && state.hosts[a]) { state.ui.recentHosts = [a, ...(state.ui.recentHosts || []).filter((x) => x !== a)].slice(0, 10); save(); } return a; });
}

/* ---------- Files: two equal panes, each is this computer or any host; copy between any two (host → host goes through this computer) ---------- */
const shq = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";
async function fileBrowserDialog(startAlias, startLeft) {
  const home = ((await resolveHome()) || '').replace(/[\\/]+$/, '');
  const LOCAL = '';
  const mkPane = (src) => ({ src: src === undefined ? null : src, path: src === LOCAL ? (home || '/') : '/', ents: [], sel: null, opts: [], seq: 0, good: '/', busy: false });
  const A = mkPane(startLeft !== undefined ? startLeft : LOCAL); const B = mkPane(startAlias || null);
  const isProd = (a) => !!(a && state.hosts[a] && (state.hosts[a].tags || []).includes('prod'));
  const label = (p) => (p.src === LOCAL ? 'Этот компьютер' : p.src) + (isProd(p.src) ? '  · PROD' : '');
  const guard = async (p, kind, what) => { const host = state.hosts[p.src] || { tags: [] }; const pol = FB.policy(kind, host); if (p.src === LOCAL && kind !== 'rmdir' && kind !== 'rm') return true; if (pol.level === 'free') return true; if (!(await confirmBox(pol.level === 'strong' ? 'Опасное действие на PROD' : 'Подтвердите', [what, 'Где: ' + label(p)], 'Выполнить'))) return false; if (pol.level === 'strong') { const w = await dialog({ title: 'Введите prod', text: what, value: '', ok: 'Подтвердить', danger: true }); return !!w && w.trim() === 'prod'; } return true; };
  const rrun = (p, cmd) => runCmd('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', ...p.opts, p.src, cmd]);
  const scp = (opts, from, to, recursive) => runCmd('scp', ['-o', 'BatchMode=yes', ...opts, '-p', ...(recursive ? ['-r'] : []), from, to]);
  const join = (p, name) => (p.src === LOCAL ? joinP(p.path, name) : FB.joinRemote(p.path, name));
  return modal((box, close) => {
    box.style.cssText += ';min-height:70vh;flex:1';
    const hdr = el('div'); hdr.style.cssText = 'display:flex;justify-content:space-between;align-items:center'; hdr.appendChild(el('div', 'od-title', 'Файлы')); const cl = el('button', 'btn', 'Закрыть'); cl.onclick = () => close(null); hdr.appendChild(cl); box.appendChild(hdr);
    const msg = el('div', 'n'); msg.style.cssText = 'font-size:12px;color:var(--muted);min-height:18px'; box.appendChild(msg);
    const panes = el('div'); panes.style.cssText = 'display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px;flex:1;min-height:0'; box.appendChild(panes);
    const ui = new Map();
    const other = (p) => (p === A ? B : A);
    for (const p of [A, B]) {
      const w = el('div'); w.style.cssText = 'display:flex;flex-direction:column;gap:6px;min-height:0;min-width:0';
      const head = el('div', 'bar'); const srcBtn = el('button', 'btn'); srcBtn.title = 'Этот компьютер или другой хост'; head.appendChild(srcBtn); const quick = el('div', 'bar'); quick.style.cssText = 'flex:1;min-width:0;gap:4px'; head.appendChild(quick);
      const bar = el('div'); bar.style.cssText = 'display:flex;gap:6px'; const up = el('button', 'btn', '::up'); up.title = 'Вверх'; const path = el('input'); path.style.flex = '1'; path.setAttribute('aria-label', 'Путь'); const rf = el('button', 'btn', '::refresh'); rf.title = 'Обновить'; bar.append(up, path, rf);
      const list = el('div'); list.style.cssText = 'flex:1;overflow:auto;min-height:200px;max-height:calc(100vh - 330px);border:1px solid var(--line2);border-radius:8px;padding:4px';
      const act = el('div', 'bar');
      w.append(head, bar, list, act); panes.appendChild(w);
      ui.set(p, { srcBtn, quick, path, up, rf, list, act, bar });
      srcBtn.onclick = async () => { const a = await pickHost(p === A ? 'Левая панель: что открыть' : 'Правая панель: что открыть', { extra: ['Этот компьютер'] }); if (a === null || a === undefined) return; setSrc(p, a === 'Этот компьютер' ? LOCAL : a); };
      up.onclick = () => { if (p.src === null) return; p.path = p.src === LOCAL ? (p.path.replace(/[\\/]+$/, '').replace(/[\\/][^\\/]*$/, '') || '/') : FB.parentRemote(p.path); load(p); };
      rf.onclick = () => load(p);
      path.onkeydown = (e) => { if (e.key === 'Enter' && p.src !== null) { const back = p.good; p.path = path.value.trim() || '/'; load(p, back); } };
      // Drag and drop: a row onto the other pane copies it there; files from the OS onto a pane copy them in.
      list.addEventListener('dragover', (ev) => { ev.preventDefault(); list.style.outline = '1px dashed var(--accent)'; });
      list.addEventListener('dragleave', () => { list.style.outline = ''; });
      list.addEventListener('drop', async (ev) => { ev.preventDefault(); list.style.outline = ''; const t = ev.dataTransfer.getData('text/plain'); const m = /^opsdeck-pane:([AB]):(.+)$/.exec(t || ''); if (!m) return; const from = m[1] === 'A' ? A : B; if (from === p) return; const e = from.ents.find((x) => x.name === m[2]); if (e) await copy(from, p, e); });
      list.addEventListener('opsdeck-files', async (ev) => { if (p.src === null || p.src === LOCAL) return; let ps = []; try { ps = JSON.parse(ev.detail); } catch (e) { return; } for (const full of ps) { const nm = full.split(/[\\/]/).filter(Boolean).pop(); const st = await desktop.fs.stat(full).catch(() => null); if (!st) continue; await copyPath({ src: LOCAL, opts: [] }, full, p, nm, typeof st.isDirectory === 'function' ? st.isDirectory() : st.isDirectory === true); } await load(p); });
    }
    function drawHead(p) {
      const u = ui.get(p); u.srcBtn.innerHTML = IC.svg(p.src === LOCAL ? 'monitor' : 'server', 15) + '<span>' + esc(p.src === null ? 'Выбрать хост' : label(p)) + '</span>' + IC.svg('down', 13);
      if (isProd(p.src)) u.srcBtn.style.borderColor = 'var(--prodline)'; else u.srcBtn.style.borderColor = '';
      u.quick.textContent = '';
      const open = [...new Set((window.__tabs || []).map((t) => t.sshAlias).filter((a) => a && state.hosts[a]))].filter((a) => a !== p.src).slice(0, 4);
      for (const a of open) { const b = el('button', 'btn small ghost', a); b.title = 'Открыта вкладка: показать здесь'; b.onclick = () => setSrc(p, a); u.quick.appendChild(b); }
      u.bar.style.display = p.src === null ? 'none' : 'flex';
    }
    function drawActions(p) {
      const u = ui.get(p); u.act.textContent = ''; if (p.src === null) return;
      const o = other(p); const arrow = p === A ? '→' : '←';
      const btn = (t, tip, f, cls) => { const b = el('button', 'btn' + (cls ? ' ' + cls : ''), t); b.title = tip; b.onclick = f; u.act.appendChild(b); return b; };
      const cp = btn((p === A ? '' : arrow + ' ') + 'Копировать' + (p === A ? ' ' + arrow : ''), 'Скопировать выбранное в другую панель (можно перетащить строку)', async () => { const e = p.ents.find((x) => x.name === p.sel); if (!e) return note('Выберите файл или папку.', 4000); await copy(p, o, e); }, 'primary');
      if (o.src === null) cp.disabled = true;
      btn('Новая папка', 'Создать папку здесь', () => mkdir(p));
      if (p.src !== LOCAL) { btn('Переименовать', '', () => rename(p)); btn('Посмотреть', 'Первые 200 КБ файла', () => view(p)); btn('Править', 'Открыть в редакторе, перед сохранением кладётся копия', () => edit(p)); }
      btn('Удалить', '', () => remove(p));
    }
    function drawList(p) {
      const u = ui.get(p); u.list.textContent = '';
      if (p.src === null) {
        const w = el('div'); w.style.cssText = 'display:flex;flex-direction:column;gap:10px;padding:14px';
        w.appendChild(el('div', 'od-sub', 'Выберите, что открыть в этой панели.'));
        const open = [...new Set((window.__tabs || []).map((t) => t.sshAlias).filter((a) => a && state.hosts[a]))];
        const recent = (state.ui.recentHosts || []).filter((a) => state.hosts[a] && !open.includes(a)).slice(0, 8);
        const grp = (title, items) => { if (!items.length) return; w.appendChild(el('div', 'n', title)).style.cssText = 'font-size:12px;color:var(--muted)'; const r = el('div', 'bar'); for (const a of items) { const b = el('button', 'btn', '::server ' + a); b.onclick = () => setSrc(p, a); r.appendChild(b); } w.appendChild(r); };
        grp('Открытые сейчас', open); grp('Недавние', recent);
        const all = el('button', 'btn primary', '::list Все хосты по группам…'); all.onclick = () => u.srcBtn.click(); const loc = el('button', 'btn', '::monitor Этот компьютер'); loc.onclick = () => setSrc(p, LOCAL);
        const r2 = el('div', 'bar'); r2.append(all, loc); w.appendChild(r2); u.list.appendChild(w); return;
      }
      for (const e of p.ents) {
        const r = el('div'); r.draggable = true; r.addEventListener('dragstart', (ev) => { ev.dataTransfer.setData('text/plain', 'opsdeck-pane:' + (p === A ? 'A' : 'B') + ':' + e.name); ev.dataTransfer.effectAllowed = 'copy'; });
        r.style.cssText = 'display:flex;gap:8px;padding:2px 6px;border-radius:5px;cursor:pointer;font-size:13px;' + (p.sel === e.name ? 'background:var(--raise)' : '');
        const nm = el('span'); nm.innerHTML = IC.svg(e.type === 'dir' ? 'files' : e.type === 'link' ? 'link' : 'file', 14) + ' ' + esc(e.name); nm.style.cssText = 'flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap'; r.appendChild(nm);
        r.appendChild(el('span', 'n', e.type === 'dir' ? '' : FB.fmtSize(e.size)));
        r.onclick = () => { p.sel = e.name; drawList(p); };
        r.ondblclick = () => { if (p.busy) return; if (e.type === 'dir' || (e.type === 'link' && p.src !== LOCAL)) { const back = p.path; p.path = join(p, e.name); load(p, back); } else if (p.src !== LOCAL) view(p); };
        u.list.appendChild(r);
      }
      if (!p.ents.length) { const e = el('div', 'n', 'Папка пуста.'); e.style.padding = '6px'; u.list.appendChild(e); }
    }
    async function setSrc(p, src) {
      p.src = src; p.sel = null; p.ents = []; p.opts = src && src !== LOCAL ? await sshTarget(src) : [];
      if (src && src !== LOCAL) state.ui.recentHosts = [src, ...(state.ui.recentHosts || []).filter((x) => x !== src)].slice(0, 10), save();
      p.path = src === LOCAL ? (home || '/') : '/';
      drawHead(p); drawActions(p); drawActions(other(p)); drawList(p);
      if (src === null) return;
      if (src !== LOCAL) { const r = await rrun(p, 'pwd'); if (r.out.trim()) p.path = r.out.trim().split(/\r?\n/)[0]; }
      await load(p);
    }
    async function load(p, back) {
      const u = ui.get(p); if (p.src === null) return drawList(p);
      u.path.value = p.path; p.sel = null;
      if (p.src === LOCAL) {
        const ents = [];
        try { for (const n of await desktop.fs.readdir(p.path)) { const nm = typeof n === 'string' ? n : n.name; const st = await desktop.fs.stat(joinP(p.path, nm)).catch(() => null); if (!st) continue; ents.push({ name: nm, type: (typeof st.isDirectory === 'function' ? st.isDirectory() : st.isDirectory === true) ? 'dir' : 'file', size: st.size || 0 }); } }
        catch (e) { msg.textContent = 'Этот компьютер: ' + e.message; if (back && back !== p.path) { p.path = back; return load(p); } }
        p.ents = ents.sort((a, b) => (a.type === 'dir' ? 0 : 1) - (b.type === 'dir' ? 0 : 1) || a.name.localeCompare(b.name)); p.good = p.path; drawList(p); return;
      }
      // Remote: the list is cleared while loading, a failed folder returns to the last good one, an old answer never overwrites a newer one.
      const my = ++p.seq; p.busy = true; u.list.textContent = ''; const wait = el('div', 'n', 'Читаю ' + p.src + ':' + p.path + '…'); wait.style.padding = '6px'; u.list.appendChild(wait); msg.textContent = '';
      const r = await Promise.race([rrun(p, FB.remoteCmd('ls', { path: p.path })), new Promise((res) => setTimeout(() => res({ out: '', err: '', late: true }), 45000))]); if (my !== p.seq) return; p.busy = false;
      const err = (r.err || '').trim();
      if (!r.out.trim() && !err) { msg.textContent = (r.late ? 'Хост не ответил за 45 с' : 'Нет ответа за 30 с') + ': папка очень большая или хост завис.'; if (back && back !== p.path) { p.path = back; return load(p); } p.ents = []; drawList(p); return; }
      if (!r.out.trim() && err) {
        const auth = /permission denied \(|publickey|host key verification|could not resolve|connection (timed out|refused|closed)|no route/i.test(err);
        msg.textContent = (auth ? 'Не подключиться к ' + p.src + ': ' : 'Не открыть ' + p.path + ': ') + firstLine(err) + (auth ? ' (нужен вход по ключу без пароля; логин: ' + ((p.opts.find((x) => /^User=/.test(x)) || '').slice(5) || 'из ~/.ssh/config') + ')' : '');
        if (!auth && back && back !== p.path) { p.path = back; return load(p); }
        p.ents = []; drawList(p); return;
      }
      p.good = p.path; p.ents = FB.parseLs(r.out); const nl = r.out.split(/\r?\n/).filter(Boolean).length; if (nl >= FB.LS_LIMIT + 2) msg.textContent = 'В папке очень много записей: показаны первые ' + FB.LS_LIMIT + '.'; drawList(p);
    }
    // Copy one entry from pane `from` to the current folder of pane `to`.
    async function copy(from, to, e) {
      if (to.src === null) return note('Сначала выберите, что открыть во второй панели.', 5000);
      if (to.ents.some((x) => x.name === e.name) && !(await confirmBox('Перезаписать?', [join(to, e.name) + ' уже есть.'], 'Перезаписать'))) return;
      await copyPath(from, join(from, e.name), to, e.name, e.type === 'dir'); await load(to);
    }
    async function copyPath(from, full, to, name, isDir) {
      const dest = join(to, name); const what = (from.src === LOCAL ? '' : from.src + ':') + full + '  →  ' + (to.src === LOCAL ? '' : to.src + ':') + dest;
      if (from.src === LOCAL && to.src === LOCAL) return note('Копирование внутри этого компьютера делайте в проводнике.', 6000);
      if (to.src !== LOCAL && !(await guard(to, 'upload', 'Скопировать ' + what))) return;
      msg.textContent = 'Копирую ' + what + '…'; let r;
      if (from.src === LOCAL) r = await scp(to.opts, full, to.src + ':' + to.path, isDir);
      else if (to.src === LOCAL) r = await scp(from.opts, from.src + ':' + full, to.path, isDir);
      else if (from.src === to.src) r = await rrun(from, 'cp -a -- ' + shq(full) + ' ' + shq(to.path + '/'));
      else {
        // host → host through a temporary folder on this computer: each host is reached with its own login and key
        const tmp = joinP(home || '.', '.ops-deck', 'tmp', 'copy-' + Date.now()); await desktop.fs.mkdir(tmp, { recursive: true }).catch(() => {});
        msg.textContent = 'Скачиваю с ' + from.src + '…'; r = await scp(from.opts, from.src + ':' + full, tmp, isDir);
        if (!(r.err || '').trim() || (await desktop.fs.exists(joinP(tmp, name)).catch(() => false))) { msg.textContent = 'Загружаю на ' + to.src + '…'; r = await scp(to.opts, joinP(tmp, name), to.src + ':' + to.path, isDir); }
        await desktop.fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
      }
      const err = (r.err || '').trim().split(/\r?\n/).filter((l) => !/^Warning: Permanently added/.test(l)).join('\n');
      journal('COPY ' + what); msg.textContent = err ? 'Ошибка: ' + firstLine(err) : 'Скопировано: ' + what;
    }
    async function mkdir(p) {
      const n = await dialog({ title: 'Имя новой папки', text: label(p) + ': ' + p.path, value: '', ok: 'Создать' }); if (!n || /[\/\\\r\n]/.test(n.trim()) || !n.trim()) return;
      const full = join(p, n.trim());
      if (p.src === LOCAL) await desktop.fs.mkdir(full, { recursive: true }).catch((e) => note(e.message, 6000));
      else { if (!(await guard(p, 'mkdir', 'mkdir ' + full))) return; await rrun(p, FB.remoteCmd('mkdir', { path: full })); }
      load(p);
    }
    async function rename(p) {
      if (!p.sel) return note('Выберите файл или папку.', 4000);
      const n = await dialog({ title: 'Новое имя', text: p.sel, value: p.sel, ok: 'Переименовать' }); if (!n || /[\/\r\n]/.test(n) || n === p.sel) return;
      if (!(await guard(p, 'mv', 'mv ' + p.sel + ' → ' + n))) return; const r = await rrun(p, FB.remoteCmd('mv', { path: join(p, p.sel), to: join(p, n.trim()) })); if (r.err.trim()) note(firstLine(r.err), 8000); load(p);
    }
    async function remove(p) {
      const e = p.ents.find((x) => x.name === p.sel); if (!e) return note('Выберите файл или папку.', 4000);
      const full = join(p, e.name); const kind = e.type === 'dir' ? 'rmdir' : 'rm';
      if (!(await guard(p, kind, (kind === 'rmdir' ? 'Удалить папку со всем содержимым: ' : 'Удалить файл: ') + full))) return;
      if (p.src === LOCAL) await desktop.fs.rm(full, { recursive: true, force: true }).catch((x) => note(x.message, 6000));
      else await rrun(p, FB.remoteCmd(kind, { path: full }));
      journal('DELETE ' + (p.src ? p.src + ':' : '') + full); load(p);
    }
    async function view(p) {
      const e = p.ents.find((x) => x.name === p.sel); if (!e || e.type === 'dir') return note('Выберите файл.', 4000);
      const full = join(p, e.name); msg.textContent = 'Читаю ' + full + '…'; const r = await rrun(p, FB.remoteCmd('head', { path: full })); msg.textContent = '';
      if (!r.out && r.err.trim()) return note('Не открыть ' + full + ': ' + firstLine(r.err), 9000); if (/\0/.test(r.out)) return note('Это бинарный файл, показывать его нечем.', 6000);
      await modal((b2, c2) => { b2.appendChild(el('b', '', p.src + ':' + full)); const pre = el('pre'); pre.style.cssText = 'max-height:60vh;overflow:auto;background:var(--term);padding:8px;border-radius:8px;font-size:12px;white-space:pre-wrap'; pre.textContent = r.out || '(пустой файл)'; b2.appendChild(pre); const x = el('button', 'btn', 'Закрыть'); x.onclick = () => c2(null); const f = el('div', 'od-foot'); f.appendChild(x); b2.appendChild(f); }, 900);
    }
    async function edit(p) {
      const e = p.ents.find((x) => x.name === p.sel); if (!e || e.type === 'dir') return note('Выберите файл.', 4000);
      const path = join(p, e.name); const r = await rrun(p, FB.remoteCmd('cat', { path }));
      if (r.out.trim() === '__TOO_BIG__') return note('Файл больше 1 МБ: править его здесь не буду.', 8000); if (r.err.trim() && !r.out) return note(firstLine(r.err), 8000); if (/\0/.test(r.out)) return note('Это бинарный файл.', 6000);
      await editTextDialog({ title: 'Правка: ' + p.src + ':' + path + (isProd(p.src) ? '  · PROD' : ''), text: r.out, name: e.name, hint: 'Перед сохранением рядом кладётся копия «' + e.name + '.opsdeck-bak-…»',
        save: async (val) => {
          if (!(await guard(p, 'edit', 'Сохранить изменения в ' + path))) return false;
          const tmpL = joinP(home || '/tmp', '.ops-deck', 'edit-' + Date.now() + '.tmp'); const tmpR = '/tmp/.opsdeck-edit-' + Date.now();
          try { await desktop.fs.writeFile(tmpL, val, 'utf8'); } catch (x) { note('Не записать временный файл: ' + x.message, 8000); return false; }
          const u = await scp(p.opts, tmpL, p.src + ':' + tmpR, false); await desktop.fs.rm(tmpL, { force: true }).catch(() => {});
          if (u.err.trim() && !/^Warning: Permanently added/.test(u.err.trim())) { note('Ошибка загрузки: ' + firstLine(u.err), 9000); return false; }
          const rr = await rrun(p, FB.remoteCmd('replace', { path, from: tmpR, stamp: new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14) }));
          journal('EDIT ' + p.src + ':' + path); note(rr.err.trim() ? 'Ошибка: ' + firstLine(rr.err) : 'Сохранено, копия рядом.', 8000); return !rr.err.trim();
        } });
      load(p);
    }
    for (const p of [A, B]) { drawHead(p); drawActions(p); }
    (async () => { await setSrc(A, A.src); await setSrc(B, B.src); })();
  }, 1180);
}

// Session logs on disk: files in the project folders, plus old-style files (<host>-<date>.log) in the root itself (project '').
async function listLogs() {
  const root = (await logRoot()).replace(/[\\/]+$/, ''); const out = [];
  if (!(await desktop.fs.exists(root).catch(() => false))) return { root, files: out };
  const scan = async (dir, project) => {
    for (const e of await desktop.fs.readdir(dir).catch(() => [])) {
      const p = dir + lsep() + e.name;
      if (e.isDirectory && project === '') { await scan(p, e.name); continue; }
      if (!e.isFile || !/\.log$/i.test(e.name)) continue;
      const st = await desktop.fs.stat(p).catch(() => null); if (!st) continue;
      out.push({ path: p, name: e.name, dir, project, size: st.size || 0, mtimeMs: st.mtimeMs || 0, ...SL.parseName(e.name, project || undefined) });
    }
  };
  await scan(root, '');
  return { root, files: out };
}
const logDays = () => (cfg().logDays === undefined ? SL.DEFAULT_DAYS : cfg().logDays);
// Rotation: older than «keep, days» (default half a year; 0 = forever), then the oldest until the total fits the size limit (0 = no limit).
// Logs of open tabs are never removed. Runs at start, every hour, on a new log file and when the settings change.
async function pruneLogs() {
  try {
    const { files } = await listLogs(); if (!files.length) return 0;
    const keep = tabs.filter((t) => t.logFile).map((t) => t.logFile);
    const del = SL.prunePlan(files, { days: logDays(), maxBytes: (cfg().logMaxMB || 0) * 1048576, keep });
    for (const p of del) await desktop.fs.rm(p, { force: true }).catch(() => {});
    // Project folders left empty go too.
    for (const dir of new Set(files.filter((f) => f.project && del.includes(f.path)).map((f) => f.dir))) if (!(await desktop.fs.readdir(dir).catch(() => [1])).length) await desktop.fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    return del.length;
  } catch (e) { return 0; /* cleaning is optional */ }
}

// Viewer: logs grouped by project, newest first; filter by project/host, search inside the files, read one file with a line filter.
function sessionLogsDialog(opts = {}) {
  return modal((box, close) => {
    const top = el('div', 'bar'); top.style.cssText = 'display:flex;gap:8px;align-items:center;flex-wrap:wrap';
    const title = el('b', '', 'Журналы SSH-сессий'); const where = el('span', ''); where.style.cssText = 'color:var(--muted);font-size:12px;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
    const bOpen = el('button', 'btn', '::files Открыть папку'); const bClose = el('button', 'btn', 'Закрыть'); bClose.onclick = () => close(null);
    top.append(title, where, bOpen, bClose); box.appendChild(top);
    if (!cfg().sessionLog) { const w = el('div', '', 'Журнал сейчас выключен: Настройки → Импорт и ssh-конфиг → «Вести журнал SSH-сессий».'); w.style.cssText = 'color:var(--warn,#c90);font-size:12px'; box.appendChild(w); }
    const fl = el('div', 'bar'); fl.style.cssText = 'display:flex;gap:8px;align-items:center';
    const proj = el('select'); proj.style.cssText = fieldCss + ';max-width:220px'; proj.setAttribute('aria-label', 'Проект');
    const q = el('input'); q.placeholder = 'Хост, проект или дата (261207)'; q.value = opts.host || ''; q.style.cssText = fieldCss + ';flex:1'; q.setAttribute('aria-label', 'Фильтр журналов');
    const inText = el('input'); inText.placeholder = 'Текст внутри журналов'; inText.style.cssText = fieldCss + ';flex:1'; inText.setAttribute('aria-label', 'Поиск по содержимому');
    fl.append(proj, q, inText); box.appendChild(fl);
    const body = el('div'); body.style.cssText = 'display:grid;grid-template-columns:minmax(240px,32%) 1fr;gap:10px;min-height:0;height:62vh';
    const list = el('div'); list.style.cssText = 'overflow:auto;border:1px solid var(--line);border-radius:8px;padding:4px';
    const view = el('div'); view.style.cssText = 'display:flex;flex-direction:column;gap:6px;min-width:0;min-height:0';
    body.append(list, view); box.appendChild(body);
    let all = [], root = '', sel = null, hits = null, seq = 0;
    const when = (f) => new Date(f.time || f.mtimeMs).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
    const paintList = () => {
      list.textContent = '';
      const t = q.value.trim().toLowerCase(); const p = proj.value;
      const shown = all.filter((f) => (p === '*' || f.project === p) && (!t || (f.project + ' ' + f.host + ' ' + f.name).toLowerCase().includes(t)) && (!hits || hits.has(f.path)));
      if (!shown.length) { list.appendChild(el('div', '', all.length ? 'Ничего не найдено.' : 'Журналов пока нет.')).style.cssText = 'color:var(--muted);padding:10px'; return; }
      let last = null;
      for (const f of shown) {
        if (f.project !== last) { last = f.project; const h = el('div', '', f.project || 'Старые журналы (до 1.2.3)'); h.style.cssText = 'font-size:11.5px;color:var(--muted);text-transform:uppercase;letter-spacing:.04em;padding:8px 6px 4px'; list.appendChild(h); }
        const r = el('div', 'row host' + (sel && sel.path === f.path ? ' sel' : '')); r.style.cssText = 'display:flex;gap:8px;align-items:baseline;cursor:pointer;padding:4px 6px;border-radius:6px';
        const nm = el('span', 'name', f.host); nm.style.cssText = 'flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
        const tm = el('span', 'tag', when(f)); const sz = el('span', '', FB.fmtSize(f.size)); sz.style.cssText = 'font-size:11px;color:var(--muted)';
        r.append(nm, tm, sz); r.title = f.path + (tabs.some((x) => x.logFile === f.path) ? '\nСессия открыта, журнал пишется' : '');
        r.onclick = () => { sel = f; paintList(); show(f); }; list.appendChild(r);
      }
    };
    const show = async (f) => {
      view.textContent = ''; const my = ++seq;
      const bar = el('div', 'bar'); bar.style.cssText = 'display:flex;gap:6px;align-items:center';
      const name = el('span', '', f.name); name.style.cssText = 'flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px';
      const grep = el('input'); grep.placeholder = 'Только строки с…'; grep.value = inText.value; grep.style.cssText = fieldCss + ';width:200px'; grep.setAttribute('aria-label', 'Фильтр строк');
      const count = el('span', ''); count.style.cssText = 'font-size:11.5px;color:var(--muted)';
      const bExt = el('button', 'btn', 'Открыть'); bExt.title = 'В программе по умолчанию'; bExt.onclick = () => openUrl(f.path);
      const bDel = el('button', 'btn danger', 'Удалить'); bDel.disabled = tabs.some((x) => x.logFile === f.path); if (bDel.disabled) bDel.title = 'Сессия открыта, журнал пишется';
      bDel.onclick = async () => { if (!(await confirmBox('Удалить журнал?', [f.name, 'Файл удаляется с диска без корзины.'], 'Удалить'))) return; await desktop.fs.rm(f.path, { force: true }).catch((e) => note('Не удалось: ' + e.message, 8000)); sel = null; view.textContent = ''; await reload(); };
      bar.append(name, grep, count, bExt, bDel); view.appendChild(bar);
      const pre = el('pre'); pre.style.cssText = 'flex:1;margin:0;overflow:auto;border:1px solid var(--line);border-radius:8px;padding:8px;font:12px/1.45 var(--mono, monospace);white-space:pre-wrap;word-break:break-all;user-select:text';
      view.appendChild(pre); pre.textContent = 'Читаю…';
      let txt = await desktop.fs.readFile(f.path, 'utf8').catch((e) => '[не читается: ' + e.message + ']'); if (my !== seq) return;
      const CAP = 4 * 1048576; let cut = '';
      if (txt.length > CAP) { cut = '[показаны последние 4 МБ из ' + FB.fmtSize(f.size) + '; весь файл: «Открыть»]\n'; txt = txt.slice(-CAP); }
      const lines = txt.replace(/\r?\n$/, '').split('\n');
      const paint = () => {
        const s = grep.value.trim().toLowerCase();
        if (!s) { pre.textContent = cut + txt; count.textContent = lines.length + ' строк'; return; }
        const m = []; lines.forEach((l, i) => { if (l.toLowerCase().includes(s)) m.push(String(i + 1).padStart(6) + '  ' + l); });
        pre.textContent = m.length ? m.join('\n') : 'Нет строк с «' + grep.value.trim() + '».'; count.textContent = m.length + ' из ' + lines.length;
      };
      grep.oninput = paint; paint(); if (!grep.value) pre.scrollTop = pre.scrollHeight;
    };
    // Search inside files: reads them one by one (newest first) and keeps the ones that contain the text.
    let searchSeq = 0;
    const searchText = async () => {
      const s = inText.value.trim().toLowerCase(); const my = ++searchSeq;
      if (!s) { hits = null; paintList(); return; }
      hits = new Set(); paintList();
      for (const f of all) { const t = await desktop.fs.readFile(f.path, 'utf8').catch(() => ''); if (my !== searchSeq) return; if (t.toLowerCase().includes(s)) { hits.add(f.path); paintList(); } }
      if (!hits.size) paintList();
    };
    let deb = null; inText.oninput = () => { clearTimeout(deb); deb = setTimeout(searchText, 400); };
    q.oninput = paintList; proj.onchange = paintList;
    const reload = async () => {
      const r = await listLogs(); root = r.root; all = r.files.sort((a, b) => b.mtimeMs - a.mtimeMs);
      where.textContent = root; where.title = root + '\nВсего ' + all.length + ' файл(ов), ' + FB.fmtSize(all.reduce((a, f) => a + f.size, 0));
      const cur = proj.value || opts.project || '*'; proj.textContent = '';
      const ps = [...new Set(all.map((f) => f.project))].sort((a, b) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)));
      for (const [v, t] of [['*', 'Все проекты'], ...ps.map((p) => [p, p || 'Старые журналы'])]) { const o = el('option', '', t); o.value = v; proj.appendChild(o); }
      proj.value = ps.includes(cur) || cur === '*' ? cur : '*';
      if (inText.value.trim()) searchText(); else paintList();
    };
    bOpen.onclick = async () => { await desktop.fs.mkdir(root, { recursive: true }).catch(() => {}); openUrl(root); };
    reload();
  }, 1100);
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
      box.appendChild(el('div', 'od-title', 'Источники команд'));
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
        note('Клонирую…', 4000); const g = await runCmd('git', ['clone', '-c', 'core.autocrlf=input', '--depth', '1', '--', url.trim(), dest]);
        if (!(await desktop.fs.exists(dest).catch(() => false))) return note('Не склонировалось: ' + firstLine(g.err), 12000);
        sources().push({ name: name.trim(), path: dest, url: url.trim() }); save(); await loadSources(); draw();
      };
      const addDir = el('button', 'btn', '+ Локальная папка'); addDir.onclick = async () => {
        const p = await dialog({ title: 'Папка с командами', text: 'Полный путь. Можно указать папку, которая уже под git.', value: '', browse: true, ok: 'Добавить' }); if (!p) return;
        if (!(await desktop.fs.exists(p.trim()).catch(() => false))) return note('Такой папки нет.', 6000);
        sources().push({ name: p.trim().split(/[\\/]/).filter(Boolean).pop() || 'commands', path: p.trim() }); save(); await loadSources(); draw();
      };
      row.append(addGit, addDir); box.appendChild(row);
      const mine = el('div'); mine.style.cssText = 'margin-top:12px;font-size:12px;color:var(--muted);line-height:1.5'; mine.textContent = 'Мои команды записываются в: …'; box.appendChild(mine);
      mineDir().then((d) => { mine.textContent = 'Мои команды записываются в файл commands.json в папке: ' + d; });
      const chg = el('button', 'btn', 'Другая папка для моих команд…'); chg.onclick = async () => { const p = await dialog({ title: 'Папка для моих команд', browse: true, text: 'Например, папка клона вашего репозитория с командами: тогда файл можно закоммитить. Пусто: стандартная.', value: cfg().commandsDir || '', ok: 'Сохранить' }); if (p === null) return; cfg().commandsDir = p.trim(); save(); mirrorSnippets(); draw(); };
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
    box.appendChild(el('div', 'od-title', 'Значения для «' + s.name + '»'));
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
      const top = el('div'); top.classList.add('bar'); top.appendChild(el('div', '', 'Сохранённые команды')).style.cssText = 'font-weight:600;flex:1';
      const addB = el('button', 'btn primary', '+ Команда'); addB.onclick = async () => { await editSnippet(null); mirrorSnippets(); draw(); };
      const srcB = el('button', 'btn', 'Источники…'); srcB.onclick = async () => { await sourcesDialog(); draw(); };
      const impB = el('button', 'btn', 'Импорт / экспорт…'); impB.onclick = async () => { await snippetsTransfer(); draw(); };
      top.append(srcB, impB, addB); box.appendChild(top);
      const hint = el('div', '', 'Переменные $ИМЯ, ${ИМЯ} и {{имя}} перед запуском спросят значения или возьмут их из .env-файла. Команда с пометкой «только для» показывается лишь на нужных хостах.'); hint.style.cssText = 'font-size:12px;color:var(--muted);line-height:1.5'; box.appendChild(hint);
      const f = el('input'); f.placeholder = 'Поиск по названию, тексту, тегам, папкам'; f.value = query; f.style.cssText = fieldCss; f.oninput = () => { query = f.value; list(); }; box.appendChild(f);
      const tagsAll = [...new Set(allSnippets().flatMap((x) => x.tags || []))].sort();
      if (tagsAll.length) { const tr = el('div'); tr.classList.add('bar'); for (const t of ['', ...tagsAll]) { const b = el('button', 'tab pin' + (t === tag ? ' on' : ''), t || 'Все'); b.onclick = () => { tag = t; draw(); }; tr.appendChild(b); } box.appendChild(tr); }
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
            const btn = (t, tip, f) => { const b = el('button', 'btn', t); b.title = tip; b.classList.add('small'); b.onclick = f; r.appendChild(b); };
            btn('⧉', 'Копировать в буфер', () => useSnippet(s, 'copy'));
            btn('Вставить', 'Вставить в активный терминал без Enter', () => useSnippet(s, 'paste'));
            btn('::play', 'Выполнить в активном терминале (с подтверждением)', () => useSnippet(s, 'run'));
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
    box.appendChild(el('div', 'od-title', s ? 'Изменить команду' : 'Новая команда'));
    const name = labeled(box, 'Название', el('input')); name.value = s ? s.name : '';
    const folders = [...new Set(snippets().map((x) => x.folder).filter(Boolean))];
    const folder = labeled(box, 'Папка', el('input'), folders.length ? 'Уже есть: ' + folders.join(', ') : 'Необязательно: для группировки'); folder.value = s ? s.folder || '' : '';
    const tags = labeled(box, 'Теги', el('input'), 'Через запятую'); tags.value = s ? (s.tags || []).join(', ') : '';
    const only = labeled(box, 'Только для хостов с тегом или группой', el('input'), 'Через запятую, например prod. Пусто: для всех хостов'); only.value = s ? (s.only || []).join(', ') : '';
    const text = labeled(box, 'Текст команды или скрипта', el('textarea'), 'Переменные: $ИМЯ, ${ИМЯ}, {{имя}}'); text.style.minHeight = '140px'; text.style.fontFamily = 'monospace'; text.value = s ? s.text : '';
    const env = labeled(box, 'Файл переменных (.env)', el('input'), 'Необязательно: путь к файлу ИМЯ=значение. Сами значения в команде не хранятся'); env.value = s ? s.envFile || '' : '';
    const row = el('div'); row.classList.add('od-foot');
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
  // Three answers, not yes/no: «Отмена» (or Esc) stops the broadcast, it does not mean «without Enter».
  const how = await modal((box, close) => {
    box.appendChild(el('div', 'od-title', 'Нажать Enter после текста?'));
    for (const l of ['Без Enter команда только напечатается, и её можно проверить в каждой вкладке.', '', text]) box.appendChild(el('div', 'mono od-code', l));
    const row = el('div', 'od-foot');
    const no = el('button', 'btn', 'Отмена'), type = el('button', 'btn', 'Без Enter'), run = el('button', 'btn primary', 'С Enter, выполнить');
    no.onclick = () => close(null); type.onclick = () => close('type'); run.onclick = () => close('run'); row.append(no, type, run); box.appendChild(row);
  }, 560);
  if (how !== 'type' && how !== 'run') return;
  const enter = how === 'run';
  if (!(await confirmBox('Отправить в ' + sshTabs.length + ' вкладок?', [...sshTabs.map((t) => '• ' + t.title), '', text, '', enter ? 'С нажатием Enter.' : 'Без Enter.'], 'Отправить'))) return;
  for (const t of sshTabs) sendToTab(t, text, enter);
  note('Отправлено в ' + sshTabs.length + ' вкладок.');
}

/* ---------- Claude docked next to a host terminal ---------- */
function hostOfTab(t) { const m = t && t.kind === 'ssh' ? /^ssh · (.+)$/.exec(t.title) : null; return m ? m[1] : null; }
function syncDock() {
  const show = !!dockTab && state.ui.dockOn && state.ui.mode !== 'claude' && !(activeTab && activeTab.docked);
  $('dock').classList.toggle('on', show);
  const bottom = state.ui.dockPos === 'bottom';
  $('main').classList.toggle('dockbottom', bottom);
  if (bottom) { $('dock').style.height = (state.ui.dockSize || 40) + '%'; $('dock').style.width = ''; } else { $('dock').style.width = (state.ui.dockSize || 42) + '%'; $('dock').style.height = ''; }
  if (!$('dock').querySelector('.grip-r')) {
    for (const [cls, vertical] of [['grip-r', false], ['grip-b', true]]) {
      const g = el('div', cls); g.id = 'dockgrip'; $('dock').appendChild(g);
      g.onmousedown = (ev) => {
        ev.preventDefault(); const r = $('main').getBoundingClientRect();
        const mv = (e) => { const p = vertical ? (r.bottom - e.clientY) / r.height : (r.right - e.clientX) / r.width; state.ui.dockSize = Math.round(Math.min(75, Math.max(20, p * 100))); $('dock').style[vertical ? 'height' : 'width'] = state.ui.dockSize + '%'; fitTab(dockTab); fitTab(activeTab); };
        const up = () => { document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up); save(); };
        document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
      };
    }
  }
  if (dockTab) dockTab.host.classList.toggle('on', show);
  { const bd = $('b-dock'); if (bd) { bd.classList.toggle('on', show); bd.style.display = state.ui.mode === 'claude' ? 'none' : ''; } }
  const bar = $('dockbar'); bar.textContent = '';
  if (show) {
    const host = hostOfTab(activeTab);
    const dProv = providers()[dockTab.provider || defaultProviderId()];
    const dCli = PV.cliOf(dProv);
    bar.appendChild(el('b', '', dCli === 'agy' ? 'Antigravity' : 'Claude')).style.fontWeight = '600';
    if (host) {
      const g = BRK.findGrant(grants(), host, Date.now());
      const tag = el('span', 'tag', g ? 'доступ к ' + host + ': ' + (g.mode === 'rw' ? 'чтение и запись' : 'чтение') : 'нет доступа к ' + host); tag.style.cssText = g ? '' : 'color:var(--warn);background:var(--warnbg)'; bar.appendChild(tag);
      const b = el('button', 'btn', g ? 'Права…' : 'Дать доступ'); b.classList.add('small'); b.onclick = () => grantDialog(host); bar.appendChild(b);
    }
    bar.appendChild(el('span')).style.flex = '1';
    const dm = el('button', 'btn', '::sparkle ' + shortModelLabel(dockTab)); dm.classList.add('small'); dm.title = 'Сменить модель для текущей AI-сессии'; dm.onclick = () => openModelMenu(dockTab); bar.appendChild(dm);
    const dh = el('button', 'btn', dCli === 'agy' ? 'В Claude' : 'В Antigravity'); dh.classList.add('small'); dh.title = 'Продолжить эту сессию в другом AI с историей и контекстом'; dh.onclick = () => handoffActiveTab(dockTab); bar.appendChild(dh);
    const tc = el('button', 'btn', 'В консоль'); tc.classList.add('small'); tc.title = 'Выделенное в окне AI вставить в терминал хоста (Ctrl+Shift+L)'; tc.onclick = toConsole; bar.appendChild(tc);
    const pos = el('button', 'btn', bottom ? '::layout Справа' : '::layout Снизу'); pos.classList.add('small'); pos.title = 'Где показывать AI: справа от терминала или под ним'; pos.onclick = () => { state.ui.dockPos = bottom ? 'right' : 'bottom'; state.ui.dockSize = 0; save(); syncDock(); }; bar.appendChild(pos);
    const hide = el('button', 'btn', 'Скрыть'); hide.classList.add('small'); hide.onclick = () => { state.ui.dockOn = false; save(); syncDock(); }; bar.appendChild(hide);
    const cl = el('button', 'btn', 'Закрыть'); cl.classList.add('small'); cl.onclick = () => closeTab(dockTab); bar.appendChild(cl);
    requestAnimationFrame(() => { fitTab(dockTab); fitTab(activeTab); });
    setTimeout(() => { fitTab(dockTab); fitTab(activeTab); }, 60);
  }
}
// "Claude ▸" in the tab bar: show the dock, or start AI in it (choose a project first)
function toggleDock() {
  if (dockTab && dockTab.alive) { state.ui.dockOn = !state.ui.dockOn; save(); syncDock(); return; }
  const projs = Object.values(state.projects || {});
  const start = async (p) => {
    if (dockTab) closeTab(dockTab);
    state.ui.dockOn = true;
    await launchProject(p, null, false, null, { dock: true });
    syncDock();
  };
  const defP = defaultProviderId();
  const base = (p) => String(p).replace(/[\\/]+$/, '').split(/[\\/]/).pop();
  const inDir = (d, prov) => ({ name: base(d), dir: d, extraDirs: [], provider: prov || defP });
  const curRepo = window.__pickedRepo ? window.__pickedRepo() : '';
  const allRepos = cfg().workspaces || [];
  const groups = cfg().repoGroups || {};
  const byGroup = {}; for (const r of allRepos) (byGroup[groups[r] || ''] = byGroup[groups[r] || ''] || []).push(r);
  const repoItems = (list) => list.map((r) => ({ label: base(r), click: () => start(inDir(r)) }));
  const names = Object.keys(byGroup).filter(Boolean).sort();
  const ps = Object.values(providers());
  desktop.Menu.popup([
    ...(curRepo ? [{ label: provShort(defP) + ' рядом · в репозитории ' + base(curRepo), click: () => start(inDir(curRepo)) }] : []),
    ...(allRepos.length ? [{ label: provShort(defP) + ' рядом · в другом репозитории', submenu: names.length ? [...names.map((g) => ({ label: g, submenu: repoItems(byGroup[g]) })), ...repoItems(byGroup[''] || [])] : repoItems(allRepos) }] : []),
    { label: provShort(defP) + ' рядом · в выбранной папке…', click: async () => { const r = await pickDirectory('Папка, в которой запустить AI'); if (r && r.path) start(inDir(r.path)); } },
    ...(ps.length > 1 ? [{ label: 'Выбрать провайдер для док-панели', submenu: ps.map((pr) => ({ label: pr.name, click: () => start({ name: curRepo ? base(curRepo) : 'дом', dir: curRepo || '', extraDirs: [], provider: pr.id }) })) }] : []),
    { type: 'separator' },
    ...projs.map((p) => ({ label: 'Проект ' + p.name + ' (' + provName(p.provider || defP) + ')', click: () => start(p) })),
    { label: provShort(defP) + ' рядом · в домашней папке', click: () => start({ name: 'дом', dir: '', extraDirs: [], provider: defP }) },
  ]).catch(() => {});
}

// Claude tabs are named after their session (the title Claude Code gives the conversation); the launch label is the fallback.
function tabName(t) {
  if (t.kind === 'claude' && t.sessionId) { const x = sessionsAll.find((v) => v.id === t.sessionId); if (x && x.title && !x.title.startsWith('(')) return x.title; }
  return t.title;
}
// Hint text: for a claude tab «Проект: …» first (a saved project or the session's folder), then the session name; otherwise the full name.
function tabTipText(t, name) {
  if (t.kind !== 'claude') return name;
  const dir = t.projDir || ''; const user = Object.values(state.projects || {}).find((p) => S.projectKey(p.dir) === t.projKey);
  const proj = user ? user.name : dir && dir !== '~' ? baseOf(dir) : '';
  return proj ? 'Проект: ' + proj + '\n' + name : name;
}
// A small hint under a tab with its full name, only when the name does not fit.
let tipEl = null;
function hideTip() { if (tipEl) { tipEl.remove(); tipEl = null; } }
function showTip(anchor, text) {
  hideTip(); tipEl = el('div', '', text);
  tipEl.style.cssText = 'position:fixed;z-index:300;max-width:520px;padding:5px 9px;border-radius:6px;background:var(--box);border:1px solid var(--line3);color:var(--text);font-size:12px;line-height:1.35;box-shadow:0 4px 14px rgba(0,0,0,.35);pointer-events:none;white-space:pre-line;overflow-wrap:anywhere';
  document.body.appendChild(tipEl); const r = anchor.getBoundingClientRect();
  tipEl.style.left = Math.max(4, Math.min(window.innerWidth - tipEl.offsetWidth - 4, r.left)) + 'px'; tipEl.style.top = (r.bottom + 4) + 'px';
}
function renderTabs() {
  const bar = $('tabs'); bar.textContent = ''; hideTip();
  for (const t of visibleTabs()) {
    const b = el('button', 'tab' + (t === activeTab ? ' on' : '') + (isProdTab(t) ? ' prod' : ''));
    const name = (t.alive ? '' : '(закрыта) ') + tabName(t); const sp = el('span', '', name); b.append(sp);
    b.onmouseenter = () => { if (sp.scrollWidth > sp.clientWidth + 1) showTip(b, tabTipText(t, name)); };
    b.onmouseleave = hideTip;
    const x = el('button', 'x', '×'); x.setAttribute('aria-label', 'Закрыть вкладку'); x.onclick = (e) => { e.stopPropagation(); closeTab(t); };
    b.appendChild(x); b.onclick = () => activate(t); bar.appendChild(b);
  }
  const cur = bar.querySelector('.tab.on'); if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  $('st1').textContent = activeTab ? tabName(activeTab) : 'Нет открытых вкладок';
}
// Session titles change while Claude works (it writes ai-title records): reread the files of open claude tabs when they change.
const sessPaths = {};
async function sessionPath(id) {
  if (sessPaths[id]) return sessPaths[id];
  for (const d of await desktop.fs.readdir(CLAUDE_DIR).catch(() => [])) {
    const p = CLAUDE_DIR + '/' + d.name + '/' + id + '.jsonl';
    if (await desktop.fs.exists(p).catch(() => false)) return (sessPaths[id] = p);
  }
  return null;
}
let titlesBusy = false;
async function refreshTabTitles() {
  if (titlesBusy) return; titlesBusy = true; let changed = false;
  try {
    for (const t of tabs.filter((x) => x.kind === 'claude' && x.alive)) {
      if (t.cli === 'agy' && !t.sessionId) { await detectAgySessionId(t); continue; }
      if (!t.sessionId) continue;
      if (t.cli === 'agy') {
        const tp = AGY_DIR + '/brain/' + t.sessionId + '/.system_generated/logs/transcript.jsonl';
        const st = await desktop.fs.stat(tp).catch(() => null); if (!st || (st.size || 0) > 60e6) continue;
        const old = sessionsAll.find((v) => v.id === t.sessionId);
        if (old && old.mtime === (st.mtimeMs || 0) && old.size === (st.size || 0)) continue;
        const ann = await desktop.fs.readFile(AGY_DIR + '/annotations/' + t.sessionId + '.pbtxt', 'utf8').catch(() => '');
        const text = await desktop.fs.readFile(tp, 'utf8').catch(() => '');
        const x = S.parseAgySession(text, { id: t.sessionId, title: S.parseAgyAnnotationTitle(ann), size: st.size, mtimeMs: st.mtimeMs, knownCwd: t.projDir || '' });
        if (!x) continue;
        if (x.model && !t.model) { t.model = x.model; syncTabControls(); if (t.docked) syncDock(); }
        state.ui.sessCache = state.ui.sessCache || {}; state.ui.sessCache['agy:' + x.id] = x;
        if (old) { if (old.title !== x.title) changed = true; Object.assign(old, x); } else { sessionsAll.push(x); changed = true; }
        continue;
      }
      const p = await sessionPath(t.sessionId); if (!p) continue;
      const st = await desktop.fs.stat(p).catch(() => null); if (!st || (st.size || 0) > 60e6) continue;
      const old = sessionsAll.find((v) => v.id === t.sessionId);
      if (old && old.mtime === (st.mtimeMs || 0) && old.size === (st.size || 0)) continue;
      const text = await desktop.fs.readFile(p, 'utf8').catch(() => ''); const x = S.parseSession(text, t.sessionId + '.jsonl', st.size, st.mtimeMs); if (!x) continue;
      state.ui.sessCache = state.ui.sessCache || {}; state.ui.sessCache[x.id] = x;
      if (old) { if (old.title !== x.title) changed = true; Object.assign(old, x); } else { sessionsAll.push(x); changed = true; }
    }
  } finally { titlesBusy = false; }
  if (changed) { renderTabs(); if (state.ui.mode === 'claude') renderSessions(); }
}
// ssh runs inside a shell: connection errors and password prompts stay visible, the tab survives a disconnect.
// Host entries in the order ssh reads them: an Include pulls its files in where it stands (`Include config.d/*` at the top puts
// those masks before `Host *`), files of a glob in name order. config.d files the config does not include come last.
async function sshEntries() {
  const parsed = SSH.parseConfig(await desktop.fs.readFile('~/.ssh/config', 'utf8').catch(() => ''), 'config');
  const files = (await desktop.fs.readdir('~/.ssh/config.d').catch(() => [])).filter((f) => f.isFile).map((f) => f.name).sort();
  const read = async (n) => SSH.parseConfig(await desktop.fs.readFile('~/.ssh/config.d/' + n, 'utf8').catch(() => ''), n).entries;
  const used = new Set(); const out = []; let pos = 0;
  for (const inc of parsed.includeAt || []) {
    out.push(...parsed.entries.slice(pos, inc.at)); pos = inc.at;
    for (const v of inc.values) {
      const m = /(?:^|\/)config\.d\/(.+)$/.exec(String(v).replace(/\\/g, '/').replace(/^"|"$/g, '')); if (!m) continue;
      const re = SSH.globToRegExp(m[1]);
      for (const n of files) if (!used.has(n) && re.test(n.toLowerCase())) { used.add(n); out.push(...(await read(n))); }
    }
  }
  out.push(...parsed.entries.slice(pos));
  for (const n of files) if (!used.has(n) && n !== 'opsdeck-managed') out.push(...(await read(n)));
  // what Ops Deck generated comes after all of the user's config, as in ~/.ops-deck/ssh/config
  if (await sshConfigFile()) out.push(...SSH.parseConfig(await desktop.fs.readFile(MANAGED, 'utf8').catch(() => ''), 'ops-deck').entries);
  return out;
}
// What ~/.ssh/config says about this alias: covered by a specific entry or mask (not just «Host *»), and the first User/HostName/Port found (ssh takes the first value).
async function sshInfo(alias) {
  const entries = (await sshEntries().catch(() => [])).filter((e) => e.patterns.some((x) => SSH.matchesHostLine(alias, [x], true)));
  const specific = entries.filter((e) => e.patterns.some((x) => x !== '*' && SSH.matchesHostLine(alias, [x], true)));
  const pick = (k) => { for (const e of entries) if (e.options[k]) return e.options[k]; return undefined; };
  // ssh has the last word: an address it does not see must be passed by us, with the rest of the record
  const hostName = pick('hostname');
  if (hostName && SSH.sshMissesHostName(alias, hostName, (await runCmd('ssh', ['-G', ...(await sshF()), '--', alias])).out)) return { covered: false };
  return { covered: specific.length > 0, user: pick('user'), hostName, port: pick('port'), proxyJump: pick('proxyjump'), keyFile: pick('identityfile') };
}
async function sshCovers(alias) { return (await sshInfo(alias)).covered; }
// Background ssh, scp and rsync (Docker, Files, copying, Claude requests) reach the host exactly like the terminal tab:
// the login asked once, the address, port, key and jump host Ops Deck knows are passed as -o options.
async function sshTarget(alias) { const info = await sshInfo(alias).catch(() => ({})); return [...(await sshF()), ...SSH.targetOpts(alias, info, state.hosts[alias], (state.ui.sshUsers || {})[alias], cfg().defaultSshKey)]; }
// Ops Deck's own ssh config (~/.ops-deck/ssh/config): reads ~/.ssh/config first, then the hosts Ops Deck generated.
// Every ssh, scp and rsync the app starts gets `-F <it>`; ~/.ssh/config and ~/.ssh/config.d are never written.
// A managed file left in ~/.ssh/config.d by older versions (ours, recognised by its header) moves here once.
let sshCfgPath = null;
async function sshConfigFile() {
  if (sshCfgPath !== null) return sshCfgPath;
  try {
    await desktop.fs.mkdir('~/.ops-deck/ssh', { recursive: true });
    const old = await desktop.fs.readFile(OLD_MANAGED, 'utf8').catch(() => null);
    if (old !== null && SSH.isManagedText(old)) {
      if (!(await desktop.fs.exists(MANAGED).catch(() => false))) await desktop.fs.writeFile(MANAGED, old, 'utf8');
      await desktop.fs.rm(OLD_MANAGED).catch(() => {});
    }
    if (!(await desktop.fs.exists(MANAGED).catch(() => false))) await desktop.fs.writeFile(MANAGED, '# Managed by Ops Deck. Do not edit by hand; use "Update from ansible" in the app.\n', 'utf8');
    const want = SSH.wrapperConfig({ managed: MANAGED, win: isWin });
    if ((await desktop.fs.readFile(SSH_WRAPPER, 'utf8').catch(() => '')) !== want) await desktop.fs.writeFile(SSH_WRAPPER, want, 'utf8');
    const home = String((await resolveHome()) || '').replace(/[\\/]+$/, '');
    sshCfgPath = home ? (home + '/.ops-deck/ssh/config').replace(/\\/g, '/') : '';
  } catch (e) { sshCfgPath = ''; }
  return sshCfgPath;
}
async function sshF() { const p = await sshConfigFile(); return p ? ['-F', p] : []; }
async function listSshKeys() {
  try {
    const names = await desktop.fs.readdir('~/.ssh');
    const home = String((await resolveHome()) || '').replace(/[\\/]+$/, '');
    const sep = isWin ? '\\' : '/';
    return (names || [])
      .filter((n) => n && !/\.(pub|bak|old|tmp|ppk)$/i.test(n) && !/^(config|known_hosts|authorized_keys|environment|rc|knock-proxy)/i.test(n) && !n.startsWith('.'))
      .sort()
      .map((n) => ({ name: n, path: home ? home + sep + '.ssh' + sep + n : '~/.ssh/' + n }));
  } catch (e) { return []; }
}
function folderOptions() {
  const out = [{ id: '', label: 'Без списка' }];
  const walk = (ids, depth) => {
    for (const id of ids || []) {
      const f = state.folders[id]; if (!f) continue;
      out.push({ id, label: '\u00a0\u00a0'.repeat(depth) + f.name });
      walk(f.items.filter((i) => i.t === 'f').map((i) => i.id), depth + 1);
    }
  };
  walk(state.root, 0);
  return out;
}
async function hostFormDialog({ mode, alias = '', host = {}, folderId = null, info = {} }) {
  const keys = await listSshKeys();
  const hasSavedPw = alias ? await hasToken(hostSecretId(alias)).catch(() => false) : false;
  const initAuth = host.authMode === 'password' || (hasSavedPw && !host.keyFile) ? 'password' : 'key';
  return modal((box, close) => {
    const isAdd = mode === 'add';
    const isConnect = mode === 'connect';
    box.appendChild(el('div', 'od-title', isAdd ? 'Новый хост' : isConnect ? 'Подключение к «' + alias + '»' : 'Настройки подключения: ' + alias));
    if (isConnect) {
      box.appendChild(el('div', 'od-sub', 'Для этого хоста нет записи в ~/.ssh/config и SSH-правилах. Выберите логин и способ входа (ключ или пароль).'));
    }
    const grid = el('div'); grid.style.cssText = 'display:grid;grid-template-columns:130px minmax(0,1fr);gap:8px 10px;align-items:center';
    const row = (lbl, ctrl) => { const l = el('span', 'n', lbl); l.style.cssText = 'font-size:12px;color:var(--muted)'; grid.append(l, ctrl); };

    const aliasIn = el('input'); aliasIn.placeholder = 'например web-01 (если пусто, возьмётся адрес)'; aliasIn.value = alias || '';
    if (isAdd) row('Имя (алиас)', aliasIn);

    const addrIn = el('input'); addrIn.placeholder = 'IP или домен, например 10.0.0.5'; addrIn.value = info.hostName || host.hostName || (!isAdd ? alias : '');
    row('Адрес', addrIn);

    const userIn = el('input'); userIn.placeholder = 'логин SSH (пусто: локальный пользователь)'; userIn.value = info.user || host.user || (alias && (state.ui.sshUsers || {})[alias]) || state.ui.lastUser || '';
    row('Логин', userIn);

    const portIn = el('input'); portIn.placeholder = '22'; portIn.value = host.port || info.port || ''; portIn.style.maxWidth = '110px';
    row('Порт', portIn);

    const jumpIn = el('input'); jumpIn.placeholder = 'необязательно: jump-хост (ProxyJump)'; jumpIn.value = host.proxyJump || info.proxyJump || '';
    if (!isConnect) row('Jump-хост', jumpIn);

    const folderSel = el('select');
    if (isAdd) {
      for (const f of folderOptions()) { const o = el('option', '', f.label); o.value = f.id; folderSel.appendChild(o); }
      folderSel.value = folderId || '';
      row('Папка', folderSel);
    }

    // Auth mode toggle: SSH key vs Password
    let authMode = initAuth;
    const seg = el('div', 'seg2');
    const bKey = el('button', authMode === 'key' ? 'on' : '', 'Ключ SSH');
    const bPw = el('button', authMode === 'password' ? 'on' : '', 'Пароль');
    bKey.type = 'button'; bPw.type = 'button';
    seg.append(bKey, bPw);
    row('Способ входа', seg);

    const keyWrap = el('div'); keyWrap.style.cssText = 'display:flex;flex-direction:column;gap:6px';
    const defKey = (cfg().defaultSshKey || '').trim();
    const keySel = el('select');
    const addKeyOpt = (val, lbl) => { const o = el('option', '', lbl); o.value = val; keySel.appendChild(o); };
    addKeyOpt('', defKey ? 'По умолчанию (' + defKey.split(/[\\/]/).pop() + ')' : 'По умолчанию (ssh-agent / ~/.ssh)');
    for (const k of keys) addKeyOpt(k.path, k.name + '  (' + k.path + ')');
    addKeyOpt('__custom__', 'Указать свой файл ключа…');
    const keyCustomRow = el('div', 'bar');
    const keyIn = el('input'); keyIn.placeholder = 'Полный путь к файлу ключа'; keyIn.style.flex = '1'; keyIn.value = host.keyFile || info.keyFile || '';
    const keyBrowse = el('button', 'btn small', '::files Обзор…'); keyBrowse.type = 'button';
    keyBrowse.onclick = async () => {
      const home = String((await resolveHome()) || '').replace(/[\\/]+$/, '');
      const def = home ? home + (isWin ? '\\.ssh' : '/.ssh') : undefined;
      const p = await pickFile({ title: 'Выберите файл SSH-ключа', defaultPath: def });
      if (p) { keyIn.value = p; keySel.value = '__custom__'; syncAuthUi(); }
    };
    keyCustomRow.append(keyIn, keyBrowse);
    if (keyIn.value) {
      const match = keys.find((k) => k.path.toLowerCase() === keyIn.value.toLowerCase());
      keySel.value = match ? match.path : '__custom__';
    }
    keySel.onchange = () => { if (keySel.value !== '__custom__') keyIn.value = keySel.value; syncAuthUi(); };
    keyWrap.append(keySel, keyCustomRow);

    const pwWrap = el('div'); pwWrap.style.cssText = 'display:flex;flex-direction:column;gap:6px';
    const pwIn = el('input'); pwIn.type = 'password'; pwIn.autocomplete = 'off';
    pwIn.placeholder = hasSavedPw ? 'пароль уже сохранён (введите новый, чтобы заменить)' : 'введите пароль (или оставьте пустым для ввода в терминале)';
    const savePwLb = el('label'); savePwLb.style.cssText = 'display:inline-flex;align-items:center;font-size:12px;color:var(--muted);cursor:pointer';
    const savePwCb = el('input'); savePwCb.type = 'checkbox'; savePwCb.checked = !isConnect || hasSavedPw;
    savePwLb.append(savePwCb, document.createTextNode('Запомнить пароль (зашифрованно на этом компьютере)'));
    pwWrap.append(pwIn, savePwLb);

    const authLabel = el('span', 'n', 'Ключ'); authLabel.style.cssText = 'font-size:12px;color:var(--muted)';
    const authSlot = el('div'); authSlot.append(keyWrap, pwWrap);
    grid.append(authLabel, authSlot);

    const tags = new Set(host.tags || []);
    if (!isConnect) {
      const tw = el('div'); tw.style.cssText = 'display:flex;gap:14px;flex-wrap:wrap;font-size:13px';
      for (const t of ['prod', 'dev', 'личное']) {
        const lb = el('label'); lb.style.cssText = 'display:inline-flex;align-items:center;cursor:pointer';
        const c = el('input'); c.type = 'checkbox'; c.checked = tags.has(t); c.onchange = () => { if (c.checked) tags.add(t); else tags.delete(t); };
        lb.append(c, document.createTextNode(t)); tw.appendChild(lb);
      }
      row('Теги', tw);
    }

    const rememberLb = el('label'); rememberLb.style.cssText = 'display:inline-flex;align-items:center;font-size:12.5px;color:var(--muted);cursor:pointer;margin-top:4px';
    const rememberCb = el('input'); rememberCb.type = 'checkbox'; rememberCb.checked = true;
    rememberLb.append(rememberCb, document.createTextNode('Запомнить параметры для этого хоста'));

    const syncAuthUi = () => {
      bKey.classList.toggle('on', authMode === 'key');
      bPw.classList.toggle('on', authMode === 'password');
      authLabel.textContent = authMode === 'key' ? 'Ключ' : 'Пароль';
      keyWrap.style.display = authMode === 'key' ? 'flex' : 'none';
      pwWrap.style.display = authMode === 'password' ? 'flex' : 'none';
      keyCustomRow.style.display = keySel.value === '__custom__' ? 'flex' : 'none';
    };
    bKey.onclick = () => { authMode = 'key'; syncAuthUi(); };
    bPw.onclick = () => { authMode = 'password'; syncAuthUi(); pwIn.focus(); };
    syncAuthUi();

    box.appendChild(grid);
    if (isConnect) box.appendChild(rememberLb);

    const collect = (connectNow) => {
      const addr = addrIn.value.trim();
      const name = isAdd ? (aliasIn.value.trim() || addr) : alias;
      if (isAdd && !name) { note('Укажите имя или адрес хоста.', 5000); aliasIn.focus(); return; }
      if (isAdd && state.hosts[name]) { note('Хост «' + name + '» уже есть в списке.', 6000); aliasIn.focus(); return; }
      const port = portIn.value.replace(/\D/g, '');
      const keyFile = authMode === 'key' ? (keySel.value === '__custom__' ? keyIn.value.trim() : keySel.value) : '';
      close({
        alias: name,
        hostName: addr,
        user: userIn.value.trim(),
        port: port && port !== '22' ? Number(port) : undefined,
        proxyJump: isConnect ? (host.proxyJump || '') : jumpIn.value.trim(),
        folderId: isAdd ? folderSel.value : undefined,
        authMode,
        keyFile,
        password: authMode === 'password' ? pwIn.value : '',
        savePassword: authMode === 'password' && savePwCb.checked,
        remember: isConnect ? rememberCb.checked : true,
        tags: [...tags],
        connectNow: !!connectNow,
      });
    };

    const foot = el('div', 'od-foot');
    const cancel = el('button', 'btn', 'Отмена'); cancel.onclick = () => close(null);
    if (isAdd) {
      const saveOnly = el('button', 'btn', 'Сохранить'); saveOnly.onclick = () => collect(false);
      const saveGo = el('button', 'btn primary', 'Сохранить и подключиться'); saveGo.onclick = () => collect(true);
      foot.append(cancel, saveOnly, saveGo);
    } else {
      const ok = el('button', 'btn primary', isConnect ? 'Подключиться' : 'Сохранить'); ok.onclick = () => collect(isConnect);
      foot.append(cancel, ok);
    }
    box.appendChild(foot);
    setTimeout(() => (isAdd ? aliasIn : (!userIn.value ? userIn : (!addrIn.value ? addrIn : (authMode === 'password' ? pwIn : userIn)))).focus(), 0);
  }, 580);
}
async function addHostDialog(folderId) {
  const res = await hostFormDialog({ mode: 'add', folderId });
  if (!res) return;
  T.addHost(state, {
    alias: res.alias,
    hostName: res.hostName || res.alias,
    user: res.user || undefined,
    port: res.port,
    proxyJump: res.proxyJump || undefined,
    keyFile: res.keyFile || undefined,
    authMode: res.authMode,
    authChosen: true,
    tags: res.tags,
    source: 'manual',
  });
  if (res.user) state.ui.lastUser = res.user;
  if (res.folderId) T.addHostRef(state, res.alias, res.folderId);
  if (res.password && res.savePassword) await saveToken(hostSecretId(res.alias), res.password).catch((e) => note('Пароль не сохранён: ' + e.message, 9000));
  save(); render();
  note('Хост «' + res.alias + '» добавлен.', 4000);
  if (res.connectNow) openSsh(res.alias, { skipAuth: true, oncePw: (!res.savePassword && res.password) ? res.password : '' });
}
async function editHostDialog(alias) {
  const h = state.hosts[alias]; if (!h) return;
  const info = await sshInfo(alias).catch(() => ({}));
  const res = await hostFormDialog({ mode: 'edit', alias, host: h, info });
  if (!res) return;
  h.hostName = res.hostName || h.hostName;
  h.user = res.user || undefined;
  h.port = res.port;
  h.proxyJump = res.proxyJump || undefined;
  h.authMode = res.authMode;
  h.keyFile = res.authMode === 'key' ? (res.keyFile || undefined) : undefined;
  h.authChosen = true;
  h.tags = res.tags;
  if (res.user) state.ui.lastUser = res.user;
  if (res.password && res.savePassword) await saveToken(hostSecretId(alias), res.password).catch((e) => note('Пароль не сохранён: ' + e.message, 9000));
  save(); render();
  note('Настройки «' + alias + '» сохранены.', 4000);
}
async function openSsh(alias, force, forward) {
  if (state.hosts[alias]) rememberHost(alias);
  const h = state.hosts[alias] || {};
  const info = await sshInfo(alias).catch(() => ({ covered: false }));
  const known = state.hosts[alias] ? h : null;
  let user = info.user || h.user || (state.ui.sshUsers || {})[alias];
  let addr = (force && force.addr) || info.hostName || h.hostName;
  let port = h.port || info.port;
  let authMode = h.authMode || '';
  const defKey = (cfg().defaultSshKey || '').trim();
  let keyFile = authMode === 'password' ? '' : (h.keyFile || defKey || '');
  let oncePw = (force && force.oncePw) || '';
  let proxyJump = h.proxyJump || '';

  const hasSavedPw = await hasToken(hostSecretId(alias)).catch(() => false);
  const needAuthPrompt = !info.covered && !(force && force.skipAuth) && !h.authChosen && !keyFile && !hasSavedPw;
  if (needAuthPrompt) {
    const res = await hostFormDialog({ mode: 'connect', alias, host: h, info });
    if (!res) return;
    user = res.user;
    addr = res.hostName || addr;
    port = res.port;
    authMode = res.authMode;
    keyFile = authMode === 'password' ? '' : (res.keyFile || defKey || '');
    if (res.user) state.ui.lastUser = res.user;
    if (res.password) {
      if (res.savePassword) await saveToken(hostSecretId(alias), res.password).catch((e) => note('Пароль не сохранён: ' + e.message, 9000));
      else oncePw = res.password;
    }
    if (res.remember) {
      if (known) {
        if (user) h.user = user;
        if (addr) h.hostName = addr;
        h.port = port;
        h.authMode = authMode;
        h.keyFile = authMode === 'key' ? (res.keyFile || undefined) : undefined;
        h.authChosen = true;
      } else if (user) {
        (state.ui.sshUsers = state.ui.sshUsers || {})[alias] = user;
      }
      save(); render();
    }
  } else {
    if (!user) {
      const v = await dialog({ title: 'Пользователь для «' + alias + '»', text: 'Не нашёл логин ни в ~/.ssh/config, ни в inventory/SecureCRT. Введите, запомню для этого хоста. Пусто, подключиться с локальным именем.', value: state.ui.lastUser || '', ok: 'Подключиться' });
      if (v === null) return;
      if (v.trim()) { user = v.trim(); state.ui.lastUser = user; if (known) h.user = user; else (state.ui.sshUsers = state.ui.sshUsers || {})[alias] = user; save(); }
    }
    if (!info.covered && !addr) {
      const v = await dialog({ title: 'Адрес для «' + alias + '»', text: 'Имя не разрешится: нет записи в ~/.ssh/config и адреса в inventory/SecureCRT. Введите IP или FQDN. Пусто, пробовать как есть.', value: '', ok: 'Дальше' });
      if (v === null) return;
      if (v.trim()) { addr = v.trim(); if (known) { h.hostName = addr; save(); } }
    }
  }
  if (/\.ppk$/i.test(keyFile || '')) note('Ключ «' + keyFile + '» в формате PuTTY (.ppk): OpenSSH его не читает. Конвертируйте в PuTTYgen: Conversions → Export OpenSSH key.', 12000);
  let line; const F = await sshF();
  if (info.covered) {
    const a = ['ssh', ...F]; if (user && !info.user) a.push('-l', user); if (addr && (!info.hostName || (force && force.addr)) && addr !== alias) a.push('-o', 'HostName=' + addr); if (keyFile && !(info.keyFile)) a.push('-i', keyFile, '-o', 'IdentitiesOnly=yes'); if (authMode === 'password') a.push('-o', 'PubkeyAuthentication=no'); a.push(alias); line = a.map(q).join(' ');
  } else {
    const a = ['ssh', ...F]; if (proxyJump) a.push('-J', proxyJump); if (port) a.push('-p', String(port)); if (keyFile) a.push('-i', keyFile, '-o', 'IdentitiesOnly=yes'); if (authMode === 'password') a.push('-o', 'PubkeyAuthentication=no');
    a.push((user ? user + '@' : '') + (addr || alias)); line = a.map(q).join(' ');
  }
  if (forward) line = line.replace(/^ssh\b/, 'ssh -N -o ExitOnForwardFailure=yes -L ' + forward.spec);
  journal('USER-SSH ' + alias + (forward ? ' tunnel ' + forward.spec : '') + (state.hosts[alias] && state.hosts[alias].tags.includes('prod') ? ' [prod]' : ''));
  const tb = addTab((forward ? 'tunnel · ' : 'ssh · ') + alias + (forward ? ' :' + forward.local : ''), forward ? 'tunnel' : 'ssh', shellCandidates(), undefined, () => line); tb.sshAlias = forward ? null : alias; tb.forced = !!force; if (oncePw) tb.oncePw = oncePw;
}
// ssh could not resolve the name: ask for the real address (suggesting similar hosts that have one), remember it and reconnect.
async function resolveFix(tab) {
  const alias = tab.sshAlias; const h = state.hosts[alias];
  if (h && h.ip && !tab.forced && h.ip !== h.hostName) { note('Имя «' + (h.hostName || alias) + '» не разрешается, подключаюсь по IP ' + h.ip + ' (из inventory).', 8000); closeTab(tab); return openSsh(alias, { addr: h.ip }); }
  const sim = Object.entries(state.hosts).filter(([a, x]) => a !== alias && x.hostName && x.hostName !== a && ID.score({ alias }, { alias: a, hostName: x.hostName }).score >= 55).slice(0, 4).map(([a, x]) => a + ' → ' + x.hostName);
  const v = await dialog({ title: 'Имя «' + alias + '» не разрешается', text: 'Нет DNS-записи (возможно, это виртуальный адрес или имя из inventory). Введите IP или имя, по которому хост доступен, запомню и подключусь заново.' + (sim.length ? ' Похожие хосты: ' + sim.join('; ') + '.' : ''), value: (h && h.hostName && h.hostName !== alias) ? h.hostName : '', ok: 'Подключиться' });
  if (!v || !v.trim()) return;
  if (h) { h.hostName = v.trim(); save(); }
  closeTab(tab);
  // the address typed here goes to ssh as is, even when a config entry names another one
  if (h) openSsh(alias, { addr: v.trim() }); else note('Хоста «' + alias + '» нет в списке: адрес не сохранён.');
}
async function openClaude(providerId, opts, inWorktree) {
  const pid = providerId || defaultProviderId();
  const prov = providers()[pid] || providers().claude;
  const label = provName(pid);
  const cwd = await dialog({ title: label + ': папка проекта' + (inWorktree ? ' (в отдельном worktree)' : ''), text: 'Рабочая папка для ' + (PV.cliOf(prov) === 'agy' ? 'Antigravity CLI' : 'claude') + '. Пусто, домашняя.', value: state.ui.lastCwd || '', browse: true, ok: 'Запустить' });
  if (cwd === null) return;
  state.ui.lastCwd = cwd; save();
  let dir = cwd.trim() || undefined;
  const name = (dir || '~').replace(/\\/g, '/').split('/').filter(Boolean).pop() || '~';
  const agyModel = opts && opts.model && PV.cliOf(prov) === 'agy' ? opts.model : undefined;
  let spec; try { spec = await providerSpec(pid, agyModel ? { modelOverride: agyModel } : undefined); } catch (e) { return note('Провайдер: ' + e.message, 12000); }
  let wt = null;
  if (dir && (inWorktree || cfg().worktreeAlways)) { wt = await createWorktree(dir); if (wt === false) return; if (wt) dir = wt.path; }
  const sid = newSessionId(pid);
  const agyKnown = PV.cliOf(prov) === 'agy' ? await snapshotAgyIds() : null;
  const args = [...spec.prefix, ...PV.cliArgs(prov, { sessionId: sid, model: agyModel ? undefined : (opts && opts.model) })];
  const tab = runClaude(spec.command, args, dir, label + ' · ' + name + (wt ? ' · ' + wt.branch.replace(/^claude\//, '') : ''), opts);
  if (wt && tab) tab.worktree = wt;
  markAiTab(tab, pid, sid || '', (opts && opts.model) || prov.model || '', agyKnown);
}
// A known session id for a new claude tab, so that the tab can be restored with its conversation after a restart.
// Launchers and Antigravity CLI do not accept --session-id: they get none.
function newSessionId(providerId) {
  const p = providers()[providerId || defaultProviderId()] || providers().claude;
  if (!p || p.kind === 'launcher' || PV.cliOf(p) === 'agy') return null;
  try { return crypto.randomUUID(); } catch (e) { return null; }
}
function claudeMoreMenu() {
  const ps = Object.values(providers());
  desktop.Menu.popup([
    ...ps.map((p) => ({ label: 'Новый чат · ' + p.name, click: () => openClaude(p.id) })),
    { type: 'separator' },
    ...ps.map((p) => ({ label: 'В отдельном worktree · ' + p.name, click: () => openClaude(p.id, undefined, true) })),
    { type: 'separator' },
    { label: 'Сессии и их статус…', click: () => sessionsOverview() },
    { label: 'Провайдеры (Claude и Antigravity)…', click: providersDialog },
  ]).catch(() => {});
}
/* ---------- notifications, action journal, host diagnostics, notes, comparison ---------- */
const notifyMem = { m: {} };
function notifyTick() {
  const live = tabs.filter((t) => t.kind !== 'web');
  const r = ACT.transitions(notifyMem.m, live); notifyMem.m = r.next;
  updateAttention();
  try { const bg = ACT.badge(live); document.title = bg + 'Ops Deck'; setSessCount(Number((/\d+/.exec(bg) || [0])[0])); } catch (e) { /* ignore */ }
  if (cfg().notify === false) return;
  for (const ev of r.events) {
    const t = tabs.find((x) => x.id === ev.id); if (!t) continue;
    const here = document.hasFocus() && activeTab === t;
    if (here && ev.kind !== 'exit') continue;
    if (document.hasFocus()) note(ev.title + ': ' + ev.text, 7000);
    else { try { const n = new Notification('Ops Deck · ' + ev.title, { body: 'Claude ' + ev.text, tag: 'opsdeck-tab-' + ev.id }); n.onclick = () => { try { window.focus(); } catch (e) { /* ignore */ } activate(t); }; } catch (e) { /* notifications unavailable */ } }
  }
}
const maskLines = (t0) => { const t = HD.maskText(t0); const bad = new Set(ED.findSecrets(t).map((x) => x.line)); return String(t).split('\n').map((l, i) => (bad.has(i + 1) ? '<строка со значением секрета скрыта>' : l)).join('\n'); };
async function sshRead(alias, cmd) {
  const target = await sshArgsFor(alias);
  const r = await runCmd('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', ...target, cmd]);
  return { out: fixOctal(r.out), err: fixOctal(r.err) };
}
async function askClaudeAbout(title, body, hint) {
  await desktop.fs.mkdir('~/.ops-deck/handoff', { recursive: true }).catch(() => {});
  const fp = await opsPath('handoff/' + hint + '-' + Date.now() + '.md');
  await desktop.fs.writeFile(fp, body, 'utf8');
  const pid = defaultProviderId(); const prov = providers()[pid];
  let spec; try { spec = await providerSpec(pid); } catch (e) { return note('Провайдер: ' + e.message, 12000); }
  const tb = runClaude(spec.command, [...(spec.prefix || []), ...PV.cliArgs(prov, { prompt: 'Прочитай файл ' + fp + ' и разбери данные из него. Ничего не меняй и не подключайся к хостам: только анализ и предложения.' })], undefined, title);
  markAiTab(tb, pid, '');
}
async function actionJournal() {
  let all = [];
  try { const txt = await desktop.fs.readFile(BROKER + '/journal.log', 'utf8'); all = ACT.parseJournal(txt.split('\n').slice(-6000).join('\n')); } catch (e) { /* no journal yet */ }
  return modal((box, close) => {
    box.appendChild(el('div', 'od-title', 'Журнал действий'));
    box.appendChild(el('div', '', 'Что запускалось на хостах, в Docker и Ansible: вами и Claude (через брокер), что запрещено правилами и что отклонили вы. Хранится на этом компьютере.')).style.cssText = 'color:var(--muted);font-size:12px';
    const bar = el('div'); bar.classList.add('bar');
    const q = el('input'); q.placeholder = 'Поиск: хост, команда'; q.style.flex = '1'; q.setAttribute('aria-label', 'Поиск в журнале');
    const mk = (opts) => { const x = el('select'); for (const [v, l] of opts) { const o = el('option', '', l); o.value = v; x.appendChild(o); } return x; };
    const by = mk([['', 'Кто: все'], ['Claude', 'Claude'], ['вы', 'вы']]); const oc = mk([['', 'Итог: любой'], ['выполнено', 'выполнено'], ['запрещено правилами', 'запрещено правилами'], ['отклонено вами', 'отклонено вами']]); const dy = mk([['1', 'за сутки'], ['7', 'за 7 дней'], ['30', 'за 30 дней'], ['0', 'всё']]); dy.value = '7';
    const cp = el('button', 'btn', 'Копировать отчёт'); const cl = el('button', 'btn', 'Закрыть'); cl.onclick = () => close(null);
    bar.append(q, by, oc, dy); const list = el('div'); list.style.cssText = 'display:flex;flex-direction:column;gap:3px;max-height:56vh;overflow:auto;font-size:12px';
    const cnt = el('div', '', ''); cnt.classList.add('od-sub');
    const row = el('div'); row.classList.add('od-foot'); row.append(cp, cl); box.append(bar, cnt, list, row);
    let shown = [];
    const draw = () => {
      shown = ACT.filterJournal(all, { q: q.value, by: by.value, outcome: oc.value, since: +dy.value ? Date.now() - +dy.value * 86400e3 : 0 }).slice().reverse();
      list.textContent = ''; cnt.textContent = 'Записей: ' + shown.length + ' из ' + all.length;
      for (const e of shown.slice(0, 400)) {
        const r = el('div'); r.style.cssText = 'display:flex;gap:8px;background:var(--bg);border-radius:6px;padding:4px 8px;align-items:baseline';
        const col = e.outcome === 'выполнено' ? 'var(--accent)' : e.outcome === 'отклонено вами' ? 'var(--warn)' : 'var(--err)';
        const when = el('span', 'mono', new Date(e.at).toLocaleString()); when.style.cssText = 'color:var(--muted);min-width:128px';
        const who = el('span', '', e.by); who.style.cssText = 'min-width:46px;color:' + (e.by === 'Claude' ? 'var(--accent)' : 'var(--text)');
        const out = el('span', '', e.outcome); out.style.cssText = 'min-width:130px;color:' + col;
        const tx = el('span', 'mono', (e.host ? e.host + '  ' : '') + e.kind.toLowerCase() + '  ' + e.text); tx.style.cssText = 'flex:1;word-break:break-all';
        r.append(when, who, out, tx); list.appendChild(r);
      }
      if (!shown.length) list.appendChild(el('div', '', 'Записей нет.')).style.color = 'var(--muted)';
    };
    for (const x of [q, by, oc, dy]) x.oninput = draw; for (const x of [by, oc, dy]) x.onchange = draw;
    cp.onclick = () => { copyText(ACT.journalReport(shown)); note('Отчёт скопирован: ' + shown.length + ' записей.'); };
    draw();
  }, 980);
}
function fmtDiagBytes(bytes) {
  const b = Number(bytes) || 0;
  const n = (v) => v.toFixed(1).replace('.', ',');
  if (b >= 1099511627776) return n(b / 1099511627776) + ' ТБ';
  if (b >= 1073741824) return n(b / 1073741824) + ' ГБ';
  if (b >= 1048576) return Math.round(b / 1048576) + ' МБ';
  return Math.round(b / 1024) + ' КБ';
}
function fmtDiagMb(mb) {
  const m = Number(mb) || 0;
  return m >= 1024 ? (m / 1024).toFixed(1).replace('.', ',') + ' ГБ' : Math.round(m) + ' МБ';
}
function fmtDiagUptime(sec, fallback) {
  const s = Number(sec) || 0;
  if (!s) return fallback || 'n/a';
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return d + ' дн ' + h + ' ч';
  if (h > 0) return h + ' ч ' + m + ' мин';
  return m + ' мин';
}
function fmtDiagBoot(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}:\d{2}(?::\d{2})?)/.exec(String(iso || ''));
  return m ? 'с ' + m[3] + '.' + m[2] + '.' + m[1] + ' ' + m[4] : (iso ? 'с ' + iso : '');
}
function diagBar(pct) {
  const p = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
  const b = el('span', 'dg-bar' + (p >= 90 ? ' err' : p >= 75 ? ' warn' : ''));
  const f = el('i'); f.style.width = p + '%'; b.appendChild(f);
  return b;
}
async function diagnoseHost(alias) {
  journal('USER-DIAG ' + alias);
  const hRec = (state.hosts && state.hosts[alias]) || {};
  const addrTxt = [hRec.user, hRec.hostName].filter(Boolean).join('@') || (hRec.hostName || '');
  return modal((box, close) => {
    box.style.cssText += ';max-height:88vh';
    const top = el('div', 'bar');
    const title = el('div', 'od-title', 'Ресурсы хоста'); title.style.margin = '0';
    const sp = el('span'); sp.style.flex = '1';
    const xBtn = el('button', 'btn small ghost', '::x'); xBtn.title = 'Закрыть'; xBtn.onclick = () => close(null);
    top.append(title, sp, xBtn);
    const body = el('div', 'dg-body');
    const foot = el('div', 'od-foot'); foot.style.cssText = 'justify-content:flex-start;flex-wrap:wrap;align-items:center';
    const again = el('button', 'btn', '::refresh Обновить');
    const cp = el('button', 'btn', '::copy Копировать сводку'); cp.disabled = true;
    const aiBtn = el('button', 'btn primary', '::sparkle Отдать AI на разбор'); aiBtn.title = 'AI получит эту сводку файлом и только проанализирует; к хосту он не подключается'; aiBtn.disabled = true;
    const cl = el('button', 'btn', 'Закрыть'); cl.onclick = () => close(null);
    const noteEl = el('span', 'dg-note', 'только чтение · в историю команд сервера не попадает');
    foot.append(again, cp, aiBtn, cl, noteEl);
    box.append(top, body, foot);

    let lastData = null; let lastPr = [];
    const runProbe = async () => {
      again.disabled = true; cp.disabled = true; aiBtn.disabled = true;
      body.textContent = '';
      const ld = el('div', 'dg-muted', 'Подключаюсь к «' + alias + '» и собираю данные…'); ld.style.padding = '24px 4px';
      body.appendChild(ld);
      const t0 = Date.now();
      const r = await sshRead(alias, HD.DIAG_CMD);
      const dt = ((Date.now() - t0) / 1000).toFixed(1).replace('.', ',');
      const d = HD.parseDiag(r.out); const pr = HD.problems(d);
      lastData = d; lastPr = pr;
      again.disabled = false; cp.disabled = !d.ok; aiBtn.disabled = !d.ok;
      body.textContent = '';

      const now = new Date();
      const stamp = String(now.getDate()).padStart(2, '0') + '.' + String(now.getMonth() + 1).padStart(2, '0') + ' ' + now.toTimeString().slice(0, 8);
      const hasErr = pr.some((x) => x.level === 'error');
      const hasWarn = pr.some((x) => x.level === 'warn');
      const statusCls = !d.ok || hasErr ? 'err' : hasWarn ? 'warn' : 'ok';
      const statusTxt = !d.ok ? 'нет ответа' : hasErr ? 'есть критичное' : hasWarn ? 'есть замечания' : 'всё в порядке';

      const hd = el('div', 'dg-head');
      hd.append(el('span', 'dg-host mono', alias));
      if (addrTxt && addrTxt !== alias) hd.append(el('span', 'dg-addr mono', addrTxt));
      else if (d.hostname && d.hostname !== alias) hd.append(el('span', 'dg-addr mono', d.hostname));
      hd.append(el('span', 'dg-pill ' + statusCls, statusTxt));
      hd.append(el('span', 'dg-meta mono', 'данные с самого хоста · ' + stamp + ' · ' + dt + ' с'));
      body.appendChild(hd);

      if (!d.ok) {
        const er = el('div', '', 'Нет ответа: ' + (firstLine(r.err) || 'пустой вывод') + '. Нужен вход по ключу без пароля; для хостов с паролем откройте SSH-вкладку.');
        er.style.cssText = 'color:var(--err);padding:8px 0;font-size:13px';
        body.appendChild(er);
        return;
      }

      // Issues
      body.appendChild(el('div', 'dg-sec', 'Замечания'));
      const iss = el('div', 'dg-issues');
      if (!pr.length) {
        const okRow = el('div', 'dg-issue');
        okRow.append(el('span', 'dg-pill ok', 'ок'), el('span', '', 'Проблем не найдено'));
        iss.appendChild(okRow);
      } else {
        const lab = { error: ['err', 'критично'], warn: ['warn', 'внимание'], info: ['info', 'к сведению'] };
        for (const x of pr) {
          const row = el('div', 'dg-issue');
          const [cls, txt] = lab[x.level] || ['info', 'к сведению'];
          row.append(el('span', 'dg-pill ' + cls, txt), el('span', '', x.text));
          iss.appendChild(row);
        }
      }
      body.appendChild(iss);

      // 4 KPI cards
      const kpis = el('div', 'dg-kpis');
      const kpi = (k, v, extra) => {
        const c = el('div', 'dg-kpi');
        c.append(el('div', 'k', k), el('div', 'v mono', v));
        for (const x of extra || []) if (x) c.appendChild(x);
        return c;
      };
      const cpuLoadPct = d.cores ? Math.min(100, Math.round(100 * d.load[0] / d.cores)) : 0;
      const cpuBarRow = el('div', 'dg-brow'); cpuBarRow.append(el('span', '', 'загрузка'), diagBar(cpuLoadPct), el('span', 'mono', cpuLoadPct + '%'));
      kpis.appendChild(kpi('Процессоры', d.cores ? d.cores + ' vCPU' : 'n/a', [d.cpuModel ? el('div', 's', d.cpuModel) : null, cpuBarRow]));

      const memBarRow = el('div', 'dg-brow'); memBarRow.append(el('span', '', 'занято'), diagBar(d.memUsedPct), el('span', 'mono', d.memUsedPct + '%'));
      const memFreePct = d.memTotal ? Math.max(0, 100 - d.memUsedPct) : 0;
      kpis.appendChild(kpi('Память', d.memTotal ? fmtDiagMb(d.memTotal) : 'n/a', [memBarRow, d.memTotal ? el('div', 's', 'свободно ' + fmtDiagMb(d.memAvail) + ' (' + memFreePct + '%)') : null]));

      if (d.swapTotal > 0) {
        const swRow = el('div', 'dg-brow'); swRow.append(el('span', '', 'занято'), diagBar(d.swapUsedPct), el('span', 'mono', d.swapUsedPct + '%'));
        kpis.appendChild(kpi('Swap', fmtDiagMb(d.swapTotal), [swRow, el('div', 's', 'использовано ' + fmtDiagMb(d.swapUsed))]));
      } else {
        kpis.appendChild(kpi('Swap', 'нет', [el('div', 's', 'не подключён')]));
      }

      kpis.appendChild(kpi('Аптайм', fmtDiagUptime(d.uptimeSec, d.uptime), [d.bootAt ? el('div', 's mono', fmtDiagBoot(d.bootAt)) : null]));
      body.appendChild(kpis);

      const loadSub = el('div', 'dg-muted mono', 'загрузка за 1 / 5 / 15 мин: ' + d.load.map((n) => n.toFixed(2).replace('.', ',')).join(' · ') + (d.cores ? ' при ' + d.cores + ' vCPU' : ''));
      loadSub.style.fontSize = '12px';
      body.appendChild(loadSub);

      // Disks table
      if (d.disks.length) {
        body.appendChild(el('div', 'dg-sec', 'Диски'));
        const tb = el('table', 'dg-table mono');
        tb.innerHTML = '<thead><tr><th>Файловая система</th><th>Точка монтирования</th><th class="r">Размер</th><th class="r">Занято</th><th class="r">Свободно</th><th style="width:140px">Занято</th></tr></thead>';
        const tbd = el('tbody');
        for (const x of d.disks) {
          const tr = el('tr');
          const cBar = el('td'); const br = el('div', 'dg-brow'); br.append(diagBar(x.usedPct), el('span', '', x.usedPct + '%')); cBar.appendChild(br);
          tr.append(el('td', '', x.fs), el('td', '', x.mount), el('td', 'r', fmtDiagBytes(x.size)), el('td', 'r', fmtDiagBytes(x.used)), el('td', 'r', fmtDiagBytes(x.avail)), cBar);
          tbd.appendChild(tr);
        }
        tb.appendChild(tbd); body.appendChild(tb);
      }

      // OS & Platform
      body.appendChild(el('div', 'dg-sec', 'ОС и платформа'));
      const osBox = el('div', 'dg-lines');
      const osL1 = el('div', 'dg-line');
      osL1.append(el('span', '', d.os || 'n/a'));
      if (d.osEol && d.osEol.eol) osL1.append(el('span', 'dg-pill warn', 'без поддержки'));
      else if (d.osEol && d.osEol.until) osL1.append(el('span', 'dg-pill ok', 'до ' + d.osEol.until));
      if (d.kernel) osL1.append(el('span', 'dg-muted', '· ядро'), el('span', 'mono', d.kernel));
      if (d.arch) osL1.append(el('span', 'dg-muted', '·'), el('span', 'mono', d.arch));
      if (d.virt) osL1.append(el('span', 'dg-muted', '· ВМ (' + d.virt + ')'));
      osBox.appendChild(osL1);
      const osL2 = el('div', 'dg-line');
      osL2.append(el('span', 'dg-muted', 'перезагрузка:'));
      if (d.latestKernel && d.kernel && d.latestKernel !== d.kernel) osL2.append(el('span', 'dg-pill warn', 'требуется: установлено ядро ' + d.latestKernel));
      else if (d.rebootRequired) osL2.append(el('span', 'dg-pill warn', 'требуется'));
      else osL2.append(el('span', 'dg-pill ok', 'не требуется'));
      if (d.disks.length) {
        const topD = [...d.disks].sort((a, b) => b.usedPct - a.usedPct)[0];
        osL2.append(el('span', 'dg-muted', '· самый заполненный раздел:'), el('span', 'mono', topD.mount + ' ' + topD.usedPct + '%'));
      }
      osBox.appendChild(osL2);
      body.appendChild(osBox);

      // Network & Time
      if (d.ifaces.length || d.gateway || d.tz || d.ntpSynced !== null) {
        body.appendChild(el('div', 'dg-sec', 'Сеть и время'));
        const netBox = el('div', 'dg-lines');
        if (d.ifaces.length) {
          const l1 = el('div', 'dg-line mono');
          l1.textContent = d.ifaces.map((i) => i.name + ' ' + i.addr).join('  ·  ');
          netBox.appendChild(l1);
        }
        if (d.gateway) {
          const l2 = el('div', 'dg-line'); l2.append(el('span', 'dg-muted', 'шлюз по умолчанию'), el('span', 'mono', d.gateway));
          netBox.appendChild(l2);
        }
        if (d.tz || d.ntpSynced !== null) {
          const l3 = el('div', 'dg-line');
          l3.append(el('span', 'dg-muted', 'часовой пояс'), el('span', 'mono', d.tz || 'n/a'));
          if (d.ntpSynced === true) l3.append(el('span', 'dg-pill ok', 'время синхронизировано'));
          else if (d.ntpSynced === false) l3.append(el('span', 'dg-pill warn', 'время НЕ синхронизировано'));
          if (d.ntpService) l3.append(el('span', 'dg-muted', '· NTP ' + d.ntpService));
          netBox.appendChild(l3);
        }
        body.appendChild(netBox);
      }

      // State
      body.appendChild(el('div', 'dg-sec', 'Состояние'));
      const stBox = el('div', 'dg-lines');
      const st1 = el('div', 'dg-line');
      st1.append(el('span', 'dg-muted', 'упавшие службы:'));
      if (d.failed.length) { for (const f of d.failed.slice(0, 8)) st1.append(el('span', 'dg-pill err mono', f)); }
      else st1.append(el('span', '', 'нет'));
      st1.append(el('span', 'dg-muted', '· сеансы входа:'), el('span', 'mono', d.sessions.length ? d.sessions.map((s) => s.user + (s.from ? '@' + s.from : '')).slice(0, 4).join(', ') : 'нет'));
      stBox.appendChild(st1);
      if (d.containers.length) {
        const st2 = el('div', 'dg-line');
        const oomC = d.containers.filter((c) => c.oomKilled || c.exitCode === 137);
        const rstC = d.containers.filter((c) => c.restarts > 0);
        const badC = d.containers.filter((c) => !c.oomKilled && c.exitCode !== 137 && /Exited|Restarting|unhealthy|Dead/i.test(c.status));
        st2.append(el('span', 'dg-muted', 'Docker:'), el('span', 'mono', d.containers.length + ' конт.'));
        for (const c of oomC.slice(0, 6)) st2.append(el('span', 'dg-pill err mono', c.name + ' · OOM'));
        for (const c of rstC.slice(0, 6)) st2.append(el('span', 'dg-pill warn mono', c.name + ' · рестартов: ' + c.restarts));
        for (const c of badC.slice(0, 6)) st2.append(el('span', 'dg-pill warn mono', c.name));
        stBox.appendChild(st2);
      }
      if (d.ports.length) {
        const uniqP = [...new Set(d.ports)];
        const st3 = el('div', 'dg-line');
        st3.append(el('span', 'dg-muted', 'слушающие порты (' + uniqP.length + '):'), el('span', 'mono', uniqP.slice(0, 12).join(', ') + (uniqP.length > 12 ? ' …' : '')));
        stBox.appendChild(st3);
      }
      body.appendChild(stBox);

      // Top memory processes
      if (d.topMem.length) {
        body.appendChild(el('div', 'dg-sec', 'Память · крупнейшие процессы'));
        const tm = el('div', 'mono', d.topMem.slice(0, 5).map((p) => p.name + ' ' + fmtDiagMb(p.rssMb)).join('  ·  '));
        tm.style.fontSize = '12.5px';
        body.appendChild(tm);
      }

      // Service & system logs
      if ((d.critLogs && d.critLogs.length) || (d.failLogs && d.failLogs.length) || d.errors.length || d.logsRestricted) {
        body.appendChild(el('div', 'dg-sec', 'Логи сервисов и системы'));
        if (d.logsRestricted && !(d.critLogs && d.critLogs.length) && !(d.failLogs && d.failLogs.length) && !d.errors.length) {
          const lr = el('div', 'dg-issue');
          lr.append(el('span', 'dg-pill info', 'ограничено'), el('span', 'dg-muted', 'Системные логи (journalctl / dmesg) недоступны текущему пользователю: нужны права группы adm или systemd-journal'));
          body.appendChild(lr);
        }
        if (d.svcErrors && d.svcErrors.length) {
          const svRow = el('div', 'dg-line');
          svRow.append(el('span', 'dg-muted', 'источники ошибок:'));
          for (const sv of d.svcErrors.slice(0, 8)) {
            svRow.append(el('span', 'dg-pill ' + (sv.crit ? 'err' : 'warn') + ' mono', sv.unit + ' · ' + sv.count));
          }
          body.appendChild(svRow);
        }
        if (d.critLogs && d.critLogs.length) {
          const clist = el('div', 'dg-issues');
          for (const c of d.critLogs.slice(0, 10)) {
            const row = el('div', 'dg-issue');
            row.style.alignItems = 'flex-start';
            row.append(
              el('span', 'dg-pill err', c.reason || 'критично'),
              el('span', 'dg-pill mono', c.unit),
              el('span', 'mono', maskLines(c.line)),
            );
            row.lastChild.style.cssText = 'font-size:11.5px;word-break:break-word;flex:1';
            clist.appendChild(row);
          }
          body.appendChild(clist);
        }
        if (d.failLogs && d.failLogs.length) {
          for (const fl of d.failLogs) {
            const hd2 = el('div', 'dg-line');
            hd2.append(el('span', 'dg-pill err mono', fl.unit), el('span', 'dg-muted', 'последние строки лога'));
            const pre = el('pre', 'od-code mono', maskLines(fl.lines.join('\n')));
            pre.style.cssText = 'flex:0 0 auto;max-height:20vh;overflow:auto;margin:2px 0 4px;white-space:pre-wrap;font-size:11px';
            body.append(hd2, pre);
          }
        }
        if (d.errors.length) {
          const det = el('details');
          det.style.flex = '0 0 auto';
          if (!d.critLogs.length && d.errors.length <= 8) det.open = true;
          const sm = el('summary', 'dg-muted', 'Последние ошибки журнала (err, ' + d.errors.length + ')');
          sm.style.cssText = 'cursor:pointer;font-size:12px;margin-top:2px';
          const pre = el('pre', 'od-code mono', maskLines(d.errors.join('\n')));
          pre.style.cssText = 'flex:0 0 auto;max-height:22vh;overflow:auto;margin:6px 0 0;white-space:pre-wrap;font-size:11px';
          det.append(sm, pre); body.appendChild(det);
        }
      }
    };

    again.onclick = () => runProbe();
    const diagLogsText = (d) => [
      ...(d.critLogs && d.critLogs.length ? ['Критичные ошибки логов:', ...d.critLogs.map((c) => '[' + c.unit + ' / ' + c.reason + '] ' + c.line), ''] : []),
      ...(d.failLogs && d.failLogs.length ? d.failLogs.flatMap((fl) => ['Лог ' + fl.unit + ':', ...fl.lines, '']) : []),
      ...(d.errors.length ? ['Ошибки журнала:', ...d.errors] : []),
    ].join('\n');
    cp.onclick = () => { if (!lastData) return; copyText(maskLines([...lastPr.map((x) => '- ' + x.text), '', ...HD.summary(lastData), '', diagLogsText(lastData)].join('\n'))); note('Сводка скопирована.', 3000); };
    aiBtn.onclick = async () => { if (!lastData) return; close(null); await askClaudeAbout('AI · разбор ' + alias, '# Диагностика хоста ' + alias + '\n\nСнято командой только на чтение. Строки с секретами скрыты.\n\n## Найденные проблемы\n' + (lastPr.map((x) => '- ' + x.text).join('\n') || '- нет') + '\n\n## Сводка\n' + HD.summary(lastData).join('\n') + '\n\n## Логи сервисов и системы\n' + (maskLines(diagLogsText(lastData)) || 'нет') + '\n', 'diag'); };
    runProbe();
  }, 860);
}
function hostNotesDialog(alias) {
  const h = state.hosts[alias]; if (!h) return;
  const n = ACT.cleanNotes(h.notes || {});
  return modal((box, close) => {
    box.appendChild(el('div', 'od-title', 'Заметки и чек-лист: ' + alias));
    box.appendChild(el('div', '', 'Хранится только на этом компьютере и не передаётся Claude. Не пишите сюда пароли и токены.')).style.cssText = 'color:var(--muted);font-size:12px';
    const ta = el('textarea'); ta.value = n.text; ta.rows = 8; ta.style.cssText = 'width:100%;resize:vertical'; ta.setAttribute('aria-label', 'Заметки');
    const list = el('div'); list.style.cssText = 'display:flex;flex-direction:column;gap:4px';
    const add = el('input'); add.placeholder = 'Новый пункт чек-листа, Enter'; add.setAttribute('aria-label', 'Новый пункт');
    const draw = () => { list.textContent = ''; n.items.forEach((it, i) => { const r = el('div'); r.classList.add('bar'); const c = el('input'); c.type = 'checkbox'; c.checked = it.done; c.onchange = () => { it.done = c.checked; }; const t = el('span', '', it.t); t.style.cssText = 'flex:1;' + (it.done ? 'text-decoration:line-through;color:var(--muted)' : ''); const x = el('button', 'btn', '×'); x.onclick = () => { n.items.splice(i, 1); draw(); }; c.addEventListener('change', draw); r.append(c, t, x); list.appendChild(r); }); };
    add.onkeydown = (e) => { if (e.key === 'Enter' && add.value.trim()) { n.items.push({ t: add.value.trim(), done: false }); add.value = ''; draw(); } };
    const row = el('div'); row.style.cssText = 'display:flex;gap:8px;justify-content:space-between';
    const clr = el('button', 'btn', 'Снять отметки'); clr.onclick = () => { n.items.forEach((i) => { i.done = false; }); draw(); };
    const r2 = el('div'); r2.style.cssText = 'display:flex;gap:8px'; const no = el('button', 'btn', 'Отмена'); no.onclick = () => close(null); const ok = el('button', 'btn primary', 'Сохранить');
    ok.onclick = () => { n.text = ta.value; const c = ACT.cleanNotes(n); if (c.text.trim() || c.items.length) h.notes = c; else delete h.notes; save(); render(); close(true); };
    r2.append(no, ok); row.append(clr, r2); box.append(ta, add, list, row); draw();
  }, 560);
}
async function compareHostsDialog(preA) {
  const names = Object.keys(state.hosts).sort((a, b) => a.localeCompare(b));
  if (names.length < 2) return note('Нужно минимум два хоста в списке.');
  return modal((box, close) => {
    box.appendChild(el('div', 'od-title', 'Сравнить два хоста'));
    box.appendChild(el('div', '', 'Только чтение: на каждом хосте выполняются команды просмотра через ваш ssh (вход по ключу). Секретные файлы (vault, .env, ключи) не сравниваются.')).style.cssText = 'color:var(--muted);font-size:12px';
    const mk = () => { const x = el('select'); for (const a of names) { const o = el('option', '', a); o.value = a; x.appendChild(o); } return x; };
    const A = mk(); const B = mk(); if (preA) A.value = preA; B.value = names.find((x) => x !== A.value) || names[0];
    const sel = el('div'); sel.classList.add('bar'); sel.append(A, el('span', '', '⇄'), B);
    const checks = {}; const cb = el('div'); cb.style.cssText = 'display:flex;gap:12px;flex-wrap:wrap';
    for (const [k, it] of Object.entries(HD.ITEMS)) { const l = el('label'); l.classList.add('bar'); const c = el('input'); c.type = 'checkbox'; c.checked = ['os', 'packages', 'services', 'ports'].includes(k); checks[k] = c; l.append(c, document.createTextNode(it.label)); cb.appendChild(l); }
    const files = el('input'); files.placeholder = 'Файлы для сравнения, пути через запятую: /etc/nginx/nginx.conf, /etc/hosts'; files.setAttribute('aria-label', 'Файлы');
    const go = el('button', 'btn primary', 'Сравнить'); const cl = el('button', 'btn', 'Закрыть'); cl.onclick = () => close(null); const cp = el('button', 'btn', 'Копировать'); const cc = el('button', 'btn', 'Отдать Claude'); cc.disabled = true;
    const out = el('pre', 'mono'); out.style.cssText = 'white-space:pre-wrap;background:var(--bg);border-radius:8px;padding:8px;font-size:12px;max-height:50vh;overflow:auto;margin:0'; const row = el('div'); row.classList.add('od-foot'); row.append(cp, cc, go, cl);
    box.append(sel, cb, files, row, out);
    let report = '';
    go.onclick = async () => {
      const a = A.value, b = B.value; if (a === b) return note('Выберите разные хосты.');
      journal('USER-COMPARE ' + a + ' ' + b); go.disabled = true; out.textContent = 'Собираю данные…'; const L = [];
      try {
        for (const [k, it] of Object.entries(HD.ITEMS)) {
          if (!checks[k].checked) continue; const [ra, rb] = await Promise.all([sshRead(a, it.cmd), sshRead(b, it.cmd)]);
          L.push('== ' + it.label); if (!ra.out.trim() || !rb.out.trim()) { L.push('нет данных: ' + (!ra.out.trim() ? a : b) + ' ' + firstLine(!ra.out.trim() ? ra.err : rb.err)); continue; }
          const d = HD.diffMaps(HD.parseKv(ra.out), HD.parseKv(rb.out));
          L.push('одинаково: ' + d.same + ', различается: ' + d.differ.length + ', только на ' + a + ': ' + d.onlyA.length + ', только на ' + b + ': ' + d.onlyB.length);
          for (const x of d.differ.slice(0, 150)) L.push('  ≠ ' + x.k + ': ' + a + '=' + x.a + '  ' + b + '=' + x.b);
          for (const x of d.onlyA.slice(0, 80)) L.push('  − только ' + a + ': ' + x); for (const x of d.onlyB.slice(0, 80)) L.push('  + только ' + b + ': ' + x);
        }
        const paths = files.value.split(',').map((x) => x.trim()).filter(Boolean); const bad = paths.filter((x) => !HD.SAFE_PATH.test(x) || x.includes('..') || HD.isSecretPath(x) || ED.isSecretFile(x, '')); const good = paths.filter((x) => !bad.includes(x));
        if (bad.length) L.push('== Файлы пропущены (не абсолютный путь или секретный): ' + bad.join(', '));
        if (good.length) {
          const [ra, rb] = await Promise.all([sshRead(a, HD.fileHashCmd(good)), sshRead(b, HD.fileHashCmd(good))]); const ha = HD.parseKv(ra.out.split('\n').map((l) => { const i = l.indexOf('\t'); return i < 0 ? l : l.slice(i + 1) + '\t' + l.slice(0, i); }).join('\n')); const hb = HD.parseKv(rb.out.split('\n').map((l) => { const i = l.indexOf('\t'); return i < 0 ? l : l.slice(i + 1) + '\t' + l.slice(0, i); }).join('\n'));
          L.push('== Файлы');
          for (const f of good) {
            const x = ha.get(f); const y = hb.get(f);
            if (x === undefined || y === undefined || !/^[0-9a-f]{64}$/.test(x || '') || !/^[0-9a-f]{64}$/.test(y || '')) { L.push('  ? ' + f + ': ' + a + '=' + (x || 'нет') + '  ' + b + '=' + (y || 'нет')); continue; }
            if (x === y) { L.push('  = ' + f + ': одинаковый'); continue; }
            L.push('  ≠ ' + f + ': различается');
            const [ca, cb2] = await Promise.all([sshRead(a, HD.fileCatCmd(f)), sshRead(b, HD.fileCatCmd(f))]);
            if (ED.isSecretFile(f, ca.out) || ED.isSecretFile(f, cb2.out)) { L.push('    (содержимое не показываю: похоже на секретный файл)'); continue; }
            const ld = HD.lineDiff(maskLines(ca.out), maskLines(cb2.out)); if (!ld) { L.push('    (файл слишком большой для построчного сравнения)'); continue; }
            L.push('    --- ' + a, '    +++ ' + b, ...HD.diffHunks(ld).slice(0, 200).map((l) => '    ' + l));
          }
        }
      } catch (e) { L.push('Ошибка: ' + e.message); }
      report = L.join('\n') || 'Ничего не выбрано.'; out.textContent = report; go.disabled = false; cc.disabled = false;
    };
    cp.onclick = () => copyText(report);
    cc.onclick = async () => { close(null); await askClaudeAbout('claude · сравнение ' + A.value + ' и ' + B.value, '# Сравнение хостов ' + A.value + ' и ' + B.value + '\n\nСнято командами только на чтение. Строки с секретами скрыты.\n\n```\n' + maskLines(report) + '\n```\n', 'compare'); };
  }, 820);
}
/* ---------- git worktree per Claude session + sessions overview ---------- */
async function gitRoot(dir) {
  if (!dir) return null;
  const r = await runCmd('git', ['-C', dir, 'rev-parse', '--show-toplevel']);
  const t = (r.out || '').trim().split('\n')[0].trim();
  return t && !/fatal|not a git/i.test(r.err || '') ? t : null;
}
// null: not a repository (run as usual), false: cancelled or failed, object: the new worktree.
async function createWorktree(dir, task) {
  const root = await gitRoot(dir);
  if (!root) { note('Папка не в git-репозитории: worktree не нужен, запускаю как обычно.', 7000); return null; }
  const base = (await runCmd('git', ['-C', root, 'rev-parse', '--abbrev-ref', 'HEAD'])).out.trim() || 'HEAD';
  const rname = root.replace(/\\/g, '/').split('/').filter(Boolean).pop();
  const branch = await dialog({ title: 'Новая ветка и worktree', text: 'Claude будет работать в отдельной копии «' + rname + '» от ветки ' + base + ', основная папка не затрагивается. Создаётся только новая локальная ветка, ничего не отправляется. Имя ветки:', value: WT.suggestBranch(task), ok: 'Создать' });
  if (branch === null) return false;
  const b = branch.trim();
  if (!WT.isSafeBranch(b)) { note('Недопустимое имя ветки «' + b + '»: латиница, цифры, . _ - /', 9000); return false; }
  const wtPath = WT.worktreePath((await resolveHome()) || '', root, b);
  if (await desktop.fs.exists(wtPath).catch(() => false)) { note('Папка worktree уже есть: ' + wtPath, 9000); return false; }
  await desktop.fs.mkdir(wtPath.replace(/[\\/][^\\/]+$/, ''), { recursive: true }).catch(() => {});
  const r = await runCmd('git', WT.addArgs(root, wtPath, b));
  if (!(await desktop.fs.exists(wtPath).catch(() => false))) { note('Не удалось создать worktree: ' + firstLine(r.err), 15000); return false; }
  note('Создан worktree ' + b + ' (от ' + base + ').', 6000);
  return { root, path: wtPath, branch: b, base };
}
async function removeWorktree(wt, tab) {
  if (tab && tab.alive) return note('Сначала закройте сессию claude в этом worktree.', 7000);
  const st = await runCmd('git', ['-C', wt.path, 'status', '--porcelain']);
  const ah = await runCmd('git', ['-C', wt.root, 'rev-list', '--count', (wt.base || 'HEAD') + '..' + wt.branch]);
  const risk = WT.removalRisk(st.out, (ah.out || '').trim());
  const lines = [wt.path, 'Ветка: ' + wt.branch, ...risk.lines];
  if (risk.dirty) lines.push('Git не удалит worktree с незакоммиченными изменениями, а приложение не использует --force: сначала закоммитьте или откатите изменения в этой папке.');
  if (!(await confirmBox('Удалить worktree?', lines, 'Удалить worktree'))) return;
  const r = await runCmd('git', WT.removeArgs(wt.root, wt.path));
  if (await desktop.fs.exists(wt.path).catch(() => false)) return note('Git отказался удалить: ' + firstLine(r.err), 15000);
  note('Worktree удалён. Ветка ' + wt.branch + ' осталась.', 7000);
  if (await confirmBox('Удалить и ветку ' + wt.branch + '?', ['Используется git branch -d: если в ветке есть невлитые коммиты, git откажется и ветка останется.'], 'Удалить ветку')) {
    const b = await runCmd('git', WT.branchDeleteArgs(wt.root, wt.branch));
    note(/Deleted branch/i.test(b.out + b.err) ? 'Ветка удалена.' : 'Ветка осталась: ' + firstLine(b.err || b.out), 12000);
  }
}
async function sessionsOverview() {
  return modal((box, close) => {
    box.appendChild(el('div', 'od-title', 'Сессии и их статус'));
    const list = el('div'); list.style.cssText = 'display:flex;flex-direction:column;gap:6px';
    const disk = el('div'); disk.style.cssText = 'display:flex;flex-direction:column;gap:6px';
    const hint = el('div', '', 'Живые терминалы и claude. «ждёт вашего ответа», вопрос на подтверждение в терминале. Worktree живут в ~/.ops-deck/worktrees и не попадают в репозиторий.'); hint.classList.add('od-sub');
    const row = el('div'); row.classList.add('od-foot'); const cl = el('button', 'btn', 'Закрыть'); cl.onclick = () => close(null); row.appendChild(cl);
    box.append(hint, list, el('div', '', 'Worktree на диске'), disk, row);
    const COL = { ask: 'var(--warn)', busy: 'var(--accent)', idle: 'var(--muted)', start: 'var(--muted)', done: 'var(--faint)' };
    const paint = () => {
      if (!box.isConnected) { clearInterval(iv); return; }
      list.textContent = '';
      const ov = WT.overview(tabs.filter((t) => t.kind !== 'web'));
      if (!ov.length) list.appendChild(el('div', '', 'Открытых сессий нет.')).style.color = 'var(--muted)';
      for (const o of ov) {
        const t = tabs.find((x) => x.id === o.id); if (!t) continue;
        const r = el('div'); r.style.cssText = 'display:flex;gap:8px;align-items:center;background:var(--bg);border-radius:8px;padding:6px 8px';
        const dot = el('span', '', '●'); dot.style.color = COL[o.state.id]; dot.title = o.state.label;
        const ttl = el('div', '', o.title); ttl.style.cssText = 'flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
        const st = el('span', '', o.state.label); st.style.cssText = 'color:' + COL[o.state.id] + ';font-size:12px;min-width:130px';
        const go = el('button', 'btn', 'Открыть'); go.onclick = () => { close(null); if (t.docked) { toClaude(); } else { if (state.ui.mode === 'claude' !== (t.kind === 'claude')) { try { setMode(t.kind === 'claude' ? 'claude' : 'hosts'); } catch (e) { /* ignore */ } } activate(t); } };
        r.append(dot, ttl, st, go);
        if (t.worktree) { const w = el('button', 'btn', '::branch ' + t.worktree.branch.replace(/^claude\//, '')); w.title = t.worktree.path; w.onclick = () => desktop.Menu.popup([{ label: 'Удалить worktree…', click: () => removeWorktree(t.worktree, t) }, { label: 'Копировать путь', click: () => copyText(t.worktree.path) }]).catch(() => {}); r.appendChild(w); }
        list.appendChild(r);
      }
    };
    const iv = setInterval(paint, 1000); paint();
    (async () => {
      const roots = new Set(); for (const p of Object.values(state.projects || {})) { const r = await gitRoot(p.dir).catch(() => null); if (r) roots.add(r); } for (const t of tabs) if (t.worktree) roots.add(t.worktree.root);
      let n = 0;
      for (const root of roots) {
        const l = WT.ownWorktrees(WT.parseWorktreeList((await runCmd('git', ['-C', root, 'worktree', 'list', '--porcelain'])).out));
        for (const w of l) {
          n++; const live = tabs.find((t) => t.worktree && t.worktree.path.replace(/\\/g, '/') === w.path.replace(/\\/g, '/') && t.alive);
          const r = el('div'); r.style.cssText = 'display:flex;gap:8px;align-items:center;background:var(--bg);border-radius:8px;padding:6px 8px';
          const ttl = el('div', '', w.branch + '  ·  ' + w.path); ttl.style.cssText = 'flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px';
          const ru = el('button', 'btn', 'AI здесь'); ru.onclick = async () => { const pid = defaultProviderId(); let spec; try { spec = await providerSpec(pid); } catch (e) { return note('Провайдер: ' + e.message, 12000); } close(null); const tb = runClaude(spec.command, spec.prefix, w.path, provShort(pid) + ' · ' + w.branch.replace(/^claude\//, '') + ' ⎇'); tb.worktree = { root, path: w.path, branch: w.branch, base: '' }; markAiTab(tb, pid, ''); };
          const rm = el('button', 'btn', 'Удалить…'); rm.disabled = !!live; rm.onclick = () => removeWorktree({ root, path: w.path, branch: w.branch, base: '' }, live);
          r.append(ttl, ru, rm); disk.appendChild(r);
        }
      }
      if (!n) disk.appendChild(el('div', '', 'Нет.')).style.color = 'var(--muted)';
    })();
  }, 760);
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
    ['Действие', 'Сессии и их статус', () => sessionsOverview()],
    ['Действие', 'Журнал действий', () => actionJournal()],
    ['Действие', 'Сравнить два хоста', () => compareHostsDialog()],
    ['Действие', 'Новый claude в отдельном worktree', () => openClaude('claude', undefined, true)],
    ['Действие', 'Сохранённые команды', () => snippetsDialog()],
    ['Действие', 'Отправить текст во все SSH-вкладки', () => broadcastDialog()],
    ['Действие', 'SSH-туннель (проброс порта)', () => tunnelDialog()],
    ['Действие', 'Копировать файл на хост / с хоста', () => copyFileDialog()],
    ['Действие', 'Новый claude', () => openClaude('claude', 'claude')],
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
const AGY_DIR = '~/.gemini/antigravity-cli';
const agyRun = (args, ms = 30000) => withTimeout(isWin ? runCmd('cmd.exe', ['/c', 'agy', ...args]) : runCmd('agy', args), ms, { out: '', err: 'нет ответа за ' + ms / 1000 + ' с', code: 124 });

function setMode(mode, keepTab) {
  if (!DZ.MODES.some((m) => m.id === mode)) mode = 'hosts';
  const isPage = !!PAGE_MODES[mode];
  dbgLog('mode', 'раздел: ' + mode);
  state.ui.mode = mode; if (!isPage) state.ui.baseMode = mode; save();
  const page = $('page'); page.classList.remove('on'); page.textContent = '';
  $('hostpane').style.display = mode === 'hosts' ? 'contents' : 'none';
  $('claudepane').style.display = mode === 'claude' ? 'flex' : 'none';
  $('side').style.display = isPage && D().nav !== 'side' ? 'none' : '';
  if (mode === 'claude') { if (!sessionsAll.length) scanSessions(); else renderSessions(); }
  if (!keepTab && !isPage) pickVisible();
  syncDock(); drawModes(); syncProd(); syncTabControls();
  if (isPage) Promise.resolve().then(PAGE_MODES[mode]).catch((e) => note('Ошибка: ' + e.message, 9000));
}
// Sections that open as a page in the work area (the same builders as the old windows, rendered by modal() into #page).
const withPage = (f) => () => { pageTarget = $('page'); $('page').classList.add('on'); return f(); };
const PAGE_MODES = {
  docker: withPage(() => dockerDialog()),
  ansible: withPage(() => ansibleDialog()),
  files: withPage(() => fileBrowserDialog()),
  journal: withPage(() => actionJournal()),
  repos: async () => { pageTarget = $('page'); $('page').classList.add('on'); const c = cfg(); await workspaceDialog(c.lastRepo && (c.workspaces || []).includes(c.lastRepo) ? c.lastRepo : null); },
};
// A section from a menu: as a page when it is switched on in «Разделы», otherwise as a window like before.
const openSection = (id, windowFn) => { if (DZ.enabledModes(D().modes).some((m) => m.id === id)) setMode(id); else windowFn(); };
const isProdTab = (t) => { const h = hostOfTab(t); return !!(h && state.hosts[h] && (state.hosts[h].tags || []).includes('prod')); };
function syncProd() {
  const on = isProdTab(activeTab) && !PAGE_MODES[state.ui.mode] && state.ui.mode !== 'claude';
  $('terms').classList.toggle('prodframe', on);
  $('st1').classList.toggle('prod-st', on);
}

async function scanSessions() {
  $('scount').textContent = 'Читаю историю…';
  const found = [];
  state.ui.sessCache = state.ui.sessCache || {};
  state.ui.agyCwd = state.ui.agyCwd || {};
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
        sessPaths[id] = p;
        const c = state.ui.sessCache[id];
        if (c && c.mtime === (st.mtimeMs || 0) && c.size === (st.size || 0)) { found.push({ cli: 'claude', ...c }); continue; }
        if ((st.size || 0) > 60e6) { found.push({ id, cli: 'claude', cwd: '', title: '(очень большой файл)', started: 0, size: st.size, mtime: st.mtimeMs || 0 }); continue; }
        const text = await desktop.fs.readFile(p, 'utf8').catch(() => '');
        const s = S.parseSession(text, f.name, st.size, st.mtimeMs);
        if (s) { s.cli = 'claude'; found.push(s); state.ui.sessCache[id] = s; fresh++; }
        if (fresh % 5 === 0) $('scount').textContent = 'Читаю историю… ' + found.length;
      }
    }
  } catch (e) { note('История Claude недоступна: ' + e.message); }
  // Antigravity CLI sessions (~/.gemini/antigravity-cli/brain/<id>/ + `agy conversations list`)
  try {
    const agyMeta = new Map();
    const lr = await agyRun(['conversations', 'list', '--limit', '200', '--sort', 'age'], 10000).catch(() => ({ out: '' }));
    for (const row of S.parseAgyConversations(lr.out)) agyMeta.set(row.id, row);
    const brainDirs = await desktop.fs.readdir(AGY_DIR + '/brain').catch(() => []);
    for (const d of brainDirs) {
      if (!d.isDirectory && d.isDirectory !== undefined) continue;
      if (/^[0-9a-f-]{32,40}$/i.test(d.name) && !agyMeta.has(d.name)) agyMeta.set(d.name, { id: d.name, cli: 'agy', size: 0, mtime: 0, title: '' });
    }
    const histTxt = agyMeta.size ? await desktop.fs.readFile(AGY_DIR + '/history.jsonl', 'utf8').catch(() => '') : '';
    const history = histTxt ? S.parseAgyHistory(histTxt) : [];
    for (const [id, meta] of agyMeta.entries()) {
      const tp = AGY_DIR + '/brain/' + id + '/.system_generated/logs/transcript.jsonl';
      const st = await desktop.fs.stat(tp).catch(() => null);
      if (st) sessPaths[id] = tp;
      const mtime = (st && st.mtimeMs) || meta.mtime || 0;
      const size = (st && st.size) || meta.size || 0;
      const knownCwd = state.ui.agyCwd[id] || '';
      const ck = 'agy:' + id;
      const c = state.ui.sessCache[ck];
      if (c && c.mtime === mtime && c.size === size && (!knownCwd || c.cwd === knownCwd) && (!meta.title || c.title === meta.title)) {
        found.push(c); continue;
      }
      let title = meta.title || '';
      if (!title) {
        const ann = await desktop.fs.readFile(AGY_DIR + '/annotations/' + id + '.pbtxt', 'utf8').catch(() => '');
        if (ann) title = S.parseAgyAnnotationTitle(ann);
      }
      const text = st && size <= 60e6 ? await desktop.fs.readFile(tp, 'utf8').catch(() => '') : '';
      const s = S.parseAgySession(text, { id, title, size, mtimeMs: mtime, history, knownCwd });
      if (s) { found.push(s); state.ui.sessCache[ck] = s; fresh++; }
    }
  } catch (e) { /* agy not installed or no conversations yet */ }
  sessionsAll = found; if (fresh) save(); renderSessions(); renderTabs();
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

// Deleting claude sessions: the transcript <id>.jsonl and its folder <id>/ (subagents, tool output) go to the Recycle Bin,
// so a mistake can be undone there. The project's memory/ folder is never touched. Sessions open in a tab are skipped.
async function deleteSessions(list, title) {
  const live = new Set(tabs.filter((t) => t.alive && t.sessionId).map((t) => t.sessionId));
  const busy = list.filter((s) => live.has(s.id)); const todo = list.filter((s) => !live.has(s.id));
  if (!todo.length) return note(busy.length ? 'Эта сессия открыта во вкладке: сначала закройте вкладку.' : 'Нечего удалять.', 7000);
  const canTrash = !!(desktop.shell && desktop.shell.trash);
  const lines = todo.slice(0, 8).map((s) => s.title + ' · ' + ago(s.mtime)); if (todo.length > 8) lines.push('…и ещё ' + (todo.length - 8));
  if (busy.length) lines.push('Открытые во вкладках пропускаю: ' + busy.length);
  lines.push(canTrash ? 'Файлы истории уйдут в корзину, их можно восстановить оттуда. Память проекта (memory) остаётся.' : 'Корзина недоступна: файлы истории будут удалены без возможности восстановления.');
  if (!(await confirmBox(title, lines, canTrash ? 'В корзину' : 'Удалить навсегда'))) return;
  const home = String((await desktop.os.homedir()) || '').replace(/[\\/]+$/, '');
  const abs = (p) => (p.startsWith('~') ? home + p.slice(1) : p).replace(/\//g, isWin ? '\\' : '/');
  let ok = 0; const errs = [];
  for (const s of todo) {
    if (s.cli === 'agy') {
      try {
        const r = await agyRun(['conversations', 'clean', '--yes', s.id], 20000);
        if (r.code) throw new Error(firstLine(r.err || r.out) || 'agy не удалил сессию');
        ok++; delete sessPaths[s.id]; if (state.ui.sessCache) delete state.ui.sessCache['agy:' + s.id]; if (state.ui.agyCwd) delete state.ui.agyCwd[s.id]; if (state.pinned) delete state.pinned[s.id];
        sessionsAll = sessionsAll.filter((x) => x.id !== s.id);
      } catch (e) { errs.push(s.title + ': ' + e.message); }
      continue;
    }
    const f = sessPaths[s.id]; if (!f) { errs.push(s.title + ': файл не найден'); continue; }
    const dir = f.slice(0, -6);
    try {
      if (canTrash) { await desktop.shell.trash(abs(f)); if (await desktop.fs.exists(dir).catch(() => false)) await desktop.shell.trash(abs(dir)); }
      else { await desktop.fs.rm(f, { force: true }); await desktop.fs.rm(dir, { recursive: true, force: true }); }
      ok++; delete sessPaths[s.id]; if (state.ui.sessCache) delete state.ui.sessCache[s.id]; if (state.pinned) delete state.pinned[s.id];
      sessionsAll = sessionsAll.filter((x) => x.id !== s.id);
      dbgLog('sessions', 'удалена сессия ' + s.id + (canTrash ? ' (в корзину)' : ''));
    } catch (e) { errs.push(s.title + ': ' + e.message); }
  }
  if (selProj !== null && !projectViews().some((v) => v.key === selProj)) selProj = null;
  save(); renderSessions(); renderTabs();
  note('Удалено сессий: ' + ok + (errs.length ? ' · не удалось: ' + errs.length + ' (' + errs[0] + ')' : ''), errs.length ? 12000 : 5000);
  return ok;
}

// Moving claude sessions to another project: the transcript goes to that folder's ~/.claude/projects/<slug>, its cwd records
// are rewritten to the new folder (so «Продолжить» runs claude there), and the folder <id>/ (subagents, tool output) moves along.
// The old transcript goes to the Recycle Bin, so a mistake can be undone. Sessions open in a tab are skipped.
function moveTargets(exceptKey) {
  return projectViews().filter((v) => v.key !== exceptKey && v.dir && v.key !== '~');
}
function moveMenuItems(list, exceptKey) {
  const items = moveTargets(exceptKey).slice(0, 30).map((v) => ({ label: v.name + (v.user ? '' : ' (папка)'), click: () => moveSessions(list, v.dir, v.name) }));
  if (items.length) items.push({ type: 'separator' });
  items.push({ label: 'Другая папка…', click: async () => { const d = await dialog({ title: 'Перенести в папку', text: 'Сессии будут продолжаться в этой папке.', value: '', browse: true, ok: 'Перенести' }); if (d && d.trim()) moveSessions(list, d.trim(), baseOf(d.trim())); } });
  return items;
}
async function moveSessions(list, toDir, toName) {
  const live = new Set(tabs.filter((t) => t.alive && t.sessionId).map((t) => t.sessionId));
  const toKey = S.projectKey(toDir);
  const todo = list.filter((s) => !live.has(s.id) && S.projectKey(s.cwd) !== toKey); const busy = list.filter((s) => live.has(s.id));
  if (!todo.length) return note(busy.length ? 'Сессия открыта во вкладке: сначала закройте вкладку.' : 'Сессии уже в этом проекте.', 7000);
  if (!(await desktop.fs.exists(toDir).catch(() => false))) return note('Папки «' + toDir + '» нет на этом компьютере.', 9000);
  const lines = todo.slice(0, 8).map((s) => s.title + ' · ' + baseOf(s.cwd)); if (todo.length > 8) lines.push('…и ещё ' + (todo.length - 8));
  if (busy.length) lines.push('Открытые во вкладках пропускаю: ' + busy.length);
  lines.push('Продолжение сессии будет запускать claude в папке ' + toDir + '. Старые файлы истории уйдут в корзину.');
  if (!(await confirmBox('Перенести в «' + toName + '»?', lines, 'Перенести'))) return;
  const home = String((await desktop.os.homedir()) || '').replace(/[\\/]+$/, '');
  const abs = (p) => (p.startsWith('~') ? home + p.slice(1) : p).replace(/\//g, isWin ? '\\' : '/');
  const destDir = CLAUDE_DIR + '/' + S.claudeSlug(toDir);
  await desktop.fs.mkdir(destDir, { recursive: true });
  const canTrash = !!(desktop.shell && desktop.shell.trash);
  let ok = 0; const errs = []; const srcDirs = new Set();
  for (const s of todo) {
    if (s.cli === 'agy') {
      state.ui.agyCwd = state.ui.agyCwd || {}; state.ui.agyCwd[s.id] = toDir;
      const moved = Object.assign({}, s, { cwd: toDir });
      if (state.ui.sessCache) state.ui.sessCache['agy:' + s.id] = moved;
      sessionsAll = sessionsAll.map((x) => (x.id === s.id ? moved : x));
      ok++; continue;
    }
    const f = sessPaths[s.id]; if (!f) { errs.push(s.title + ': файл не найден'); continue; }
    srcDirs.add(f.slice(0, f.lastIndexOf('/')));
    const nf = destDir + '/' + s.id + '.jsonl';
    try {
      if (abs(nf).toLowerCase() !== abs(f).toLowerCase() && (await desktop.fs.exists(nf).catch(() => false))) throw new Error('в целевом проекте уже есть файл этой сессии');
      const text = await desktop.fs.readFile(f, 'utf8');
      const r = S.moveTranscript(text, s.cwd, toDir);
      await desktop.fs.writeFile(nf + '.part', r.text, 'utf8');
      const back = await desktop.fs.readFile(nf + '.part', 'utf8');
      if (back.length !== r.text.length) throw new Error('копия записалась не полностью');
      if (abs(nf).toLowerCase() === abs(f).toLowerCase()) await desktop.fs.rm(f, { force: true });
      else if (canTrash) await desktop.shell.trash(abs(f)); else await desktop.fs.rm(f, { force: true });
      await desktop.fs.rename(nf + '.part', nf);
      const od = f.slice(0, -6), nd = destDir + '/' + s.id;
      if (await desktop.fs.exists(od).catch(() => false)) await desktop.fs.rename(od, nd).catch((e) => errs.push(s.title + ': папка вложений не перенесена (' + e.message + ')'));
      const st = await desktop.fs.stat(nf).catch(() => ({}));
      sessPaths[s.id] = nf;
      const moved = Object.assign({}, s, { cwd: toDir, mtime: st.mtimeMs || s.mtime, size: st.size || s.size });
      if (state.ui.sessCache) state.ui.sessCache[s.id] = moved;
      sessionsAll = sessionsAll.map((x) => (x.id === s.id ? moved : x));
      dbgLog('sessions', 'перенесена сессия ' + s.id + ' в ' + toDir + ' (cwd: ' + r.changed + ')');
      ok++;
    } catch (e) { errs.push(s.title + ': ' + e.message); await desktop.fs.rm(nf + '.part', { force: true }).catch(() => {}); }
  }
  // a project folder of Claude left empty (no sessions, no memory/) is removed too
  for (const d of srcDirs) { const left = await desktop.fs.readdir(d).catch(() => null); if (left && !left.length) await desktop.fs.rm(d, { recursive: true, force: true }).catch(() => {}); }
  if (selProj !== null && !projectViews().some((v) => v.key === selProj)) selProj = null;
  save(); renderSessions(); renderTabs();
  note('Перенесено сессий: ' + ok + ' в «' + toName + '»' + (errs.length ? ' · ошибки: ' + errs.length + ' (' + errs[0] + ')' : ''), errs.length ? 12000 : 6000);
  return ok;
}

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
    r.title = v.dir + (v.user && v.user.extraDirs.length ? '\n+ ' + v.user.extraDirs.join('\n+ ') : '') + '\nДвойной клик, новый claude в проекте';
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
    const isAgy = s.cli === 'agy';
    r.append(el('span', 'name', (state.pinned[s.id] ? '📌 ' : '') + s.title));
    if (live) r.appendChild(el('span', 'live', '●'));
    r.appendChild(el('span', 'tag' + (isAgy ? ' agy' : ''), isAgy ? 'AGY' : 'Claude'));
    if (selProj === null) r.appendChild(el('span', 'tag', v.name));
    r.appendChild(el('span', 'n', ago(s.mtime)));
    r.title = s.title + '\n' + (isAgy ? 'Antigravity CLI' : 'Claude Code') + (s.model ? ' · ' + s.model : '') + '\n' + s.cwd + '\n' + s.id + (s.ai ? '' : '\n(название по первому сообщению)');
    r.ondblclick = () => resumeSession(s);
    r.oncontextmenu = (e) => { e.preventDefault(); desktop.Menu.popup([
      { label: live ? 'Перейти к открытой вкладке' : 'Продолжить сессию (' + (isAgy ? 'Antigravity' : 'Claude') + ')', click: () => resumeSession(s) },
      { label: isAgy ? 'Продолжить в Claude (история и контекст)…' : 'Продолжить в Antigravity (история и контекст)…', icon: 'sparkle', click: () => continueInOpposite(s) },
      { label: 'Продолжить на другом провайдере…', click: () => continueElsewhere(s) },
      { label: state.pinned[s.id] ? 'Открепить' : 'Закрепить', click: () => { state.pinned[s.id] = !state.pinned[s.id]; save(); renderSessions(); } },
      { label: 'Скопировать ссылку opsdeck://', click: () => copyLink({ type: 'session', id: s.id }) },
      { label: 'Отложить в очередь передачи…', click: () => queueForLater(s) },
      ...(s.cwd ? [{ label: 'Открыть папку сессии в VS Code', click: () => openFolderInCode(s.cwd) }] : []),
      { label: 'Скопировать ID сессии', click: () => copyText(s.id) },
      { type: 'separator' },
      { label: 'Перенести в проект', enabled: !live, hint: live ? 'открыта во вкладке' : '', submenu: moveMenuItems([s], S.projectKey(s.cwd)) },
      { label: 'Удалить сессию…', icon: 'trash', enabled: !live, hint: live ? 'открыта во вкладке' : 'Del', click: () => deleteSessions([s], 'Удалить сессию «' + s.title.slice(0, 60) + '»?') },
    ]).catch(() => {}); };
    r.tabIndex = 0; r.onkeydown = (e) => { if (e.key === 'Delete' && !live) { e.preventDefault(); deleteSessions([s], 'Удалить сессию «' + s.title.slice(0, 60) + '»?'); } };
    box.appendChild(r);
  }
  if (!shown.length) box.appendChild(el('div', '', 'Ничего нет. Запустите Claude, Antigravity или создайте проект.')).style.cssText = 'color:var(--muted);padding:12px';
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
  return PV.cliOf(p) === 'agy' ? 'agy' : 'claude';
}
/* ---------- providers ---------- */
function providers() {
  const defs = PV.defaultProviders();
  if (!state.providers) state.providers = { ...defs };
  if (!state.providers.claude) state.providers.claude = { ...defs.claude };
  if (!state.providers.agy && !state.ui.agyProviderRemoved) state.providers.agy = { ...defs.agy };
  return state.providers;
}
function defaultProviderId() {
  const d = cfg().defaultProvider;
  return d && providers()[d] ? d : 'claude';
}
const provName = (id) => (providers()[id] || { name: id }).name;
const provShort = (id) => PV.cliOf(providers()[id]) === 'agy' ? 'agy' : 'claude';
function markAiTab(tab, providerId, sessionId, model, agyKnown) {
  if (!tab) return;
  const pid = providerId || defaultProviderId();
  const prov = providers()[pid] || providers().claude;
  tab.provider = pid;
  tab.cli = PV.cliOf(prov);
  tab.sessionId = sessionId || '';
  tab.model = model || prov.model || '';
  if (agyKnown) tab.agyKnown = agyKnown;
  syncTabControls();
  if (tab.docked) syncDock();
}
async function snapshotAgyIds() {
  const ids = new Set();
  try {
    const lr = await agyRun(['conversations', 'list', '--limit', '50', '--sort', 'age'], 6000);
    for (const r of S.parseAgyConversations(lr.out)) ids.add(r.id);
    for (const d of await desktop.fs.readdir(AGY_DIR + '/brain').catch(() => [])) if (/^[0-9a-f-]{32,40}$/i.test(d.name)) ids.add(d.name);
  } catch (e) { /* agy not installed */ }
  return ids;
}
async function detectAgySessionId(tab) {
  if (!tab || tab.cli !== 'agy') return tab && tab.sessionId ? tab.sessionId : '';
  if (tab.sessionId) return tab.sessionId;
  try {
    const lr = await agyRun(['conversations', 'list', '--limit', '30', '--sort', 'age'], 8000);
    const rows = S.parseAgyConversations(lr.out);
    const fresh = tab.agyKnown ? rows.find((r) => !tab.agyKnown.has(r.id)) : null;
    const hit = fresh || rows.find((r) => r.status === 'active') || rows[0];
    if (hit) {
      tab.sessionId = hit.id;
      if (tab.projDir) { state.ui.agyCwd = state.ui.agyCwd || {}; state.ui.agyCwd[hit.id] = tab.projDir; save(); }
      return hit.id;
    }
  } catch (e) { /* ignore */ }
  return '';
}
async function opsPath(rel) { const h = ((await resolveHome()) || '').replace(/[\\/]+$/, ''); const full = h + '/.ops-deck/' + rel; return isWin ? full.replace(/\//g, '\\') : full; }
const secretFile = (id) => opsPath('secrets/' + id + (isWin ? '.dpapi' : '.token'));
// Linux and macOS: tokens are encrypted by the OS store through Electron safeStorage (libsecret / KWallet / Keychain) into <id>.safe.
// Without a store (no keyring) or outside the app they stay in <id>.token with mode 600, as before. Windows keeps DPAPI (.dpapi).
const safeFile = (id) => opsPath('secrets/' + id + '.safe');
const useSafe = () => !isWin && hasShell() && !!(shellInfo && shellInfo.secrets && shellInfo.secrets.ok);
async function hasToken(id) { if (!isWin && (await desktop.fs.exists(await safeFile(id)).catch(() => false))) return true; return desktop.fs.exists(await secretFile(id)).catch(() => false); }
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
  } else if (useSafe()) {
    const sf = await safeFile(id);
    await desktop.fs.writeFile(sf, await desktop.shell.encrypt(token.trim()), 'utf8');
    await runCmd('chmod', ['600', sf]);
    await desktop.fs.rm(dest, { force: true }).catch(() => {});
  } else {
    await desktop.fs.writeFile(dest, token.trim(), 'utf8');
    await runCmd('chmod', ['600', dest]);
  }
}
async function deleteToken(id) { await desktop.fs.rm(await secretFile(id)).catch(() => {}); if (!isWin) await desktop.fs.rm(await safeFile(id)).catch(() => {}); }
async function readToken(id) {
  const f = await secretFile(id);
  if (!isWin) {
    const sf = await safeFile(id);
    if (await desktop.fs.exists(sf).catch(() => false)) { if (!hasShell()) return null; return (await desktop.shell.decrypt((await desktop.fs.readFile(sf, 'utf8')).trim()).catch(() => '')) || null; }
    if (!(await desktop.fs.exists(f).catch(() => false))) return null;
    const plain = (await desktop.fs.readFile(f, 'utf8').catch(() => '')).trim() || null;
    if (plain && useSafe()) await saveToken(id, plain).catch(() => {}); // an old plain file: encrypted on first read
    return plain;
  }
  if (!(await desktop.fs.exists(f).catch(() => false))) return null;
  const ps = "$s=Get-Content -LiteralPath '" + f.replace(/'/g, "''") + "' | ConvertTo-SecureString; $b=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($s); [Runtime.InteropServices.Marshal]::PtrToStringAuto($b)";
  const r = await runCmd('powershell', ['-NoProfile', '-Command', ps]);
  return (r.out || '').replace(/\r?\n$/, '') || null;
}
// Host passwords: stored encrypted on this PC only (never in state.json, never visible to Claude). Used only to answer an ssh «password:» prompt.
const hostSecretId = (alias) => 'host-' + Array.from(new TextEncoder().encode(String(alias).toLowerCase())).map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 80);
async function answerPasswordPrompt(tab) {
  const alias = tab.sshAlias; const h = state.hosts[alias] || {};
  let pw = tab.oncePw || null;
  if (pw) tab.oncePw = null;
  else pw = await readToken(hostSecretId(alias)).catch(() => null);
  if (!pw) {
    const who = (h.user ? h.user + '@' : '') + (h.hostName || alias);
    pw = await dialog({ title: 'Пароль для ' + who, text: 'Ввести в ssh и запомнить на этом компьютере в зашифрованном виде. Отмена, введёте в терминале сами. Лучше ключи; пароль нужен хостам без ключа.', value: '', ok: 'Ввести и запомнить', secret: true });
    if (!pw) { tab.term.focus(); return; }
    await saveToken(hostSecretId(alias), pw).catch((e) => note('Пароль не сохранён: ' + e.message, 9000));
  }
  if (tab.alive && tab.pty) tab.pty.write(pw + '\r').catch(() => {});
  tab.term.focus();
}
// A launcher cannot ask the OS store itself: with an encrypted token the page writes it to <id>.once (mode 600) just before the start,
// and the launcher reads and deletes that file at once.
async function writeOnceToken(id) {
  if (isWin || !(await desktop.fs.exists(await safeFile(id)).catch(() => false))) return;
  const tok = await readToken(id); if (!tok) throw new Error('токен не расшифрован: хранилище системы недоступно');
  const once = await opsPath('secrets/' + id + '.once');
  await desktop.fs.writeFile(once, tok, 'utf8'); await runCmd('chmod', ['600', once]);
  setTimeout(() => { desktop.fs.rm(once, { force: true }).catch(() => {}); }, 60000); // not started: do not leave it lying around
}
async function writeScripts(p, opts) {
  await desktop.fs.mkdir('~/.ops-deck/run', { recursive: true });
  const secretPath = await secretFile(p.id);
  if (PV.needsToken(p)) await writeOnceToken(p.id);
  const modelOverride = opts && opts.modelOverride !== undefined ? opts.modelOverride : undefined;
  let settingsPath = '';
  if (p.kind === 'agy-api') {
    settingsPath = await opsPath('run/' + p.id + '.settings.json');
    await desktop.fs.writeFile(settingsPath, PV.agySettings(p, { modelOverride }), 'utf8');
  }
  const script = await opsPath('run/' + p.id + (isWin ? '.ps1' : '.sh'));
  await desktop.fs.writeFile(script, PV.renderLauncher(p, { platform: isWin ? 'win32' : 'linux', secretPath, settingsPath, modelOverride }), 'utf8');
  return script;
}
// {command, prefix} for starting claude or agy through provider `id`; token providers go through a generated script.
async function providerSpec(id, opts) {
  const p = providers()[id || defaultProviderId()] || providers().claude;
  const modelOverride = opts && opts.modelOverride !== undefined ? opts.modelOverride : undefined;
  if (PV.needsToken(p)) {
    if (!(await hasToken(p.id))) throw new Error('для «' + p.name + '» не сохранён токен, откройте «Провайдеры»');
    return PV.launchSpec(p, { platform: isWin ? 'win32' : 'linux', scriptPath: await writeScripts(p, { modelOverride }) });
  }
  if (p.kind === 'agy' && Object.keys(p.extraEnv || {}).length) {
    return PV.launchSpec(p, { platform: isWin ? 'win32' : 'linux', scriptPath: await writeScripts(p, { modelOverride }) });
  }
  const pEff = p.kind === 'agy' && modelOverride !== undefined ? { ...p, model: modelOverride } : p;
  return PV.launchSpec(pEff, { platform: isWin ? 'win32' : 'linux' });
}
async function testProvider(p) {
  if (!PV.needsToken(p)) return { ok: true, text: 'Для этого типа проверка не нужна, проверьте запуском.' };
  if (!(await hasToken(p.id))) return { ok: false, text: 'Токен не сохранён.' };
  const script = await opsPath('run/test-' + p.id + (isWin ? '.ps1' : '.sh'));
  await desktop.fs.mkdir('~/.ops-deck/run', { recursive: true });
  await desktop.fs.writeFile(script, PV.renderTest(p, { platform: isWin ? 'win32' : 'linux', secretPath: await secretFile(p.id) }), 'utf8');
  await writeOnceToken(p.id);
  const r = isWin ? await runCmd('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script]) : await runCmd('sh', [script]);
  await desktop.fs.rm(script).catch(() => {});
  return PV.interpretTest(r.out + '\n' + r.err);
}

/* ---------- native model switcher (Claude and Antigravity) ---------- */
const modelCache = {};
async function fetchProviderModels(p, force) {
  if (!p) return PV.modelsForProvider(null, []);
  const key = p.id + ':' + (p.kind || '') + ':' + (p.baseUrl || '');
  const cached = modelCache[key];
  if (!force && cached && Date.now() - cached.at < 300000) return cached.list;
  let fetched = [];
  const cli = PV.cliOf(p);
  try {
    if (p.kind === 'agy') {
      const r = await agyRun(['models'], 15000);
      fetched = PV.parseAgyModels(r.out);
    } else if (PV.needsToken(p) && (await hasToken(p.id))) {
      const script = await opsPath('run/models-' + p.id + (isWin ? '.ps1' : '.sh'));
      await desktop.fs.mkdir('~/.ops-deck/run', { recursive: true });
      await desktop.fs.writeFile(script, PV.renderModelsFetch(p, { platform: isWin ? 'win32' : 'linux', secretPath: await secretFile(p.id) }), 'utf8');
      await writeOnceToken(p.id);
      const r = isWin ? await runCmd('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script]) : await runCmd('sh', [script]);
      await desktop.fs.rm(script).catch(() => {});
      fetched = p.kind === 'agy-api' ? PV.parseGeminiModelsJson(r.out) : PV.parseEndpointModelsJson(r.out);
    } else if (cli === 'claude') {
      const st = CC.parseSettings((await readText((await claudeHome()) + '/settings.json')) || '');
      if (st.ok && st.model) fetched.push({ id: st.model, label: st.model + ' (settings.json)' });
    }
  } catch (e) { /* fall back to configured/default presets */ }
  const list = PV.modelsForProvider(p, fetched);
  modelCache[key] = { at: Date.now(), list };
  return list;
}
function shortModelLabel(tab) {
  const p = tab ? (providers()[tab.provider || defaultProviderId()] || providers().claude) : null;
  const m = (tab && tab.model) || (p && p.model) || '';
  if (!m) return 'Модель';
  return m.length > 26 ? m.slice(0, 24) + '…' : m;
}
function syncTabControls() {
  const bm = $('b-model'), bh = $('b-handoff');
  if (!bm || !bh) return;
  const t = activeTab;
  const show = !!(t && t.kind === 'claude' && !t.docked && !PAGE_MODES[state.ui.mode]);
  bm.style.display = show ? '' : 'none';
  bh.style.display = show ? '' : 'none';
  if (!show) return;
  const p = providers()[t.provider || defaultProviderId()] || providers().claude;
  const isAgy = PV.cliOf(p) === 'agy';
  bm.innerHTML = IC.svg('sparkle', 14) + '<span>' + esc(shortModelLabel(t)) + '</span>' + IC.svg('down', 12);
  bm.title = 'Модель (' + (isAgy ? 'Antigravity' : 'Claude') + ' · ' + p.name + '). Нажмите для смены.';
  bh.innerHTML = IC.svg('branch', 14) + '<span>' + (isAgy ? 'В Claude' : 'В Antigravity') + '</span>';
  bh.title = 'Продолжить эту сессию в ' + (isAgy ? 'Claude' : 'Antigravity') + ' с историей и контекстом';
}
async function switchTabModel(tab, modelId, label) {
  if (!tab) return;
  const pid = tab.provider || defaultProviderId();
  const p = providers()[pid] || providers().claude;
  const cli = PV.cliOf(p);
  if (cli === 'claude') {
    if (!tab.alive || !tab.pty) return note('Вкладка завершена: откройте новую сессию с нужной моделью.');
    tab.pty.write('/model ' + modelId + '\r').catch(() => {});
    tab.model = modelId;
    syncTabControls(); if (tab.docked) syncDock();
    tab.term.focus();
    note('Модель переключена: ' + (label || modelId), 4000);
    return;
  }
  // Antigravity CLI: resume the exact conversation with `--model <modelId>` (or relaunch a fresh tab with `--model`).
  const convId = await detectAgySessionId(tab);
  const wasDocked = !!tab.docked;
  const dir = tab.projDir || undefined;
  const title = tab.title;
  const wt = tab.worktree || null;
  let spec;
  try { spec = await providerSpec(pid, { modelOverride: modelId }); } catch (e) { return note('Провайдер: ' + e.message, 12000); }
  const extraDirs = (Object.values(state.projects || {}).find((x) => x.dir === dir) || {}).extraDirs || [];
  const args = [...spec.prefix, ...PV.cliArgs(p, { resumeId: convId || undefined, extraDirs })];
  const agyKnown = convId ? null : await snapshotAgyIds();
  closeTab(tab);
  const next = runClaude(spec.command, args, dir, title, wasDocked ? { dock: true } : undefined);
  if (wt && next) next.worktree = wt;
  markAiTab(next, pid, convId || '', modelId, agyKnown);
  note('Antigravity переключён на модель: ' + (label || modelId) + (convId ? ' (сессия продолжена)' : ''), 5000);
}
async function openModelMenu(tab) {
  if (!tab) return;
  const pid = tab.provider || defaultProviderId();
  const p = providers()[pid] || providers().claude;
  const cli = PV.cliOf(p);
  const curModel = tab.model || p.model || '';
  const list = await fetchProviderModels(p, false);
  const items = [];
  let lastGrp = '';
  for (const m of list) {
    if (m.group && m.group !== lastGrp) { items.push({ type: 'header', label: m.group }); lastGrp = m.group; }
    const same = curModel && (curModel === m.id || curModel.toLowerCase() === m.label.toLowerCase());
    items.push({
      label: m.label,
      hint: m.label !== m.id ? m.id : '',
      type: 'checkbox',
      checked: !!same,
      click: () => switchTabModel(tab, m.id, m.label),
    });
  }
  if (!items.length) items.push({ label: 'Список моделей пуст', enabled: false });
  items.push({ type: 'separator' });
  items.push({
    label: 'Ввести ID модели вручную…',
    click: async () => {
      const v = await dialog({ title: 'Сменить модель (' + p.name + ')', text: 'Введите идентификатор модели (например sonnet, opus, gemini-2.5-pro, gemini-4-neon-high).', value: curModel, ok: 'Применить' });
      if (v && v.trim()) switchTabModel(tab, v.trim(), v.trim());
    },
  });
  if (tab.alive && tab.pty) {
    items.push({
      label: 'Открыть /model в терминале',
      click: () => { tab.pty.write('/model\r').catch(() => {}); tab.term.focus(); },
    });
  }
  items.push({
    label: 'Обновить список моделей',
    icon: 'refresh',
    click: async () => {
      note('Обновляю список моделей…', 4000);
      await fetchProviderModels(p, true);
      openModelMenu(tab);
    },
  });
  desktop.Menu.popup(items).catch(() => {});
}
const fieldCss = 'width:100%';
// A dialog opened with embed() renders into a pane (settings window) instead of an overlay. Only the first modal() call takes the pane.
let embedTarget = null;
let zTop = 90; // every new dialog goes above the previous ones
function embed(pane, fn) {
  embedTarget = pane; setTimeout(() => { if (embedTarget === pane) embedTarget = null; }, 3000);
  Promise.resolve().then(fn).catch((e) => note('Ошибка: ' + e.message, 9000));
}
let pageTarget = null; // set by setMode() for the section pages: the next modal() renders into the page instead of an overlay
function modal(build, width = 560) {
  if (pageTarget) {
    const host = pageTarget; pageTarget = null;
    return new Promise((resolve) => {
      host.textContent = ''; host.classList.add('on');
      // The page fills the work area, so a dialog's bottom row (Образы, Закрыть…) sits at the bottom edge, not in the middle.
      const wrap = el('div'); wrap.style.cssText = 'display:flex;flex-direction:column;width:100%;min-height:100%';
      const box = el('div', 'od-page'); box.style.cssText = 'display:flex;flex-direction:column;gap:var(--gap);width:100%;flex:1'; wrap.appendChild(box); host.appendChild(wrap);
      const close = (v) => { if (PAGE_MODES[state.ui.mode]) setMode(state.ui.baseMode || 'hosts'); resolve(v); };
      build(box, close);
    });
  }
  if (embedTarget) {
    const pane = embedTarget; embedTarget = null;
    return new Promise((resolve) => {
      pane.textContent = '';
      const box = el('div'); box.style.cssText = 'display:flex;flex-direction:column;gap:var(--gap);width:100%'; pane.appendChild(box);
      const close = (v) => { if (pane.__reopen) pane.__reopen(); resolve(v); };
      // A pane has no window to close: hide the dialogs' own «Закрыть» buttons (they get redrawn, so watch for it).
      const hideClose = () => { for (const b of box.querySelectorAll('button')) if (b.textContent === 'Закрыть') b.style.display = 'none'; };
      new MutationObserver(hideClose).observe(box, { childList: true, subtree: true });
      build(box, close); hideClose();
    });
  }
  return new Promise((resolve) => {
    const wrap = el('div', 'od-scrim'); wrap.style.zIndex = ++zTop;
    const box = el('div', 'od-box'); box.style.setProperty('--w', width + 'px');
    const close = (v) => { wrap.remove(); resolve(v); };
    wrap.appendChild(box); document.body.appendChild(wrap);
    wrap.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !wrap.__noEsc) close(null); });
    wrap.addEventListener('mousedown', (e) => { if (e.target === wrap && !wrap.__sticky) close(null); });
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
async function pickProvider(title, current, filterFn) {
  const list = Object.values(providers()).filter((p) => !filterFn || filterFn(p));
  if (!list.length) return null;
  return modal((box, close) => {
    box.appendChild(el('div', 'od-title', title));
    for (const p of list) {
      const sub = p.kind === 'endpoint' ? '  ·  ' + p.baseUrl.replace(/^https?:\/\//, '') : p.kind === 'agy-api' ? '  ·  ' + (p.baseUrl ? p.baseUrl.replace(/^https?:\/\//, '') : 'Gemini API') : '';
      const b = el('button', 'btn' + (p.id === current ? ' primary' : ''), p.name + sub);
      b.style.textAlign = 'left'; b.onclick = () => close(p.id); box.appendChild(b);
    }
    const c = el('button', 'btn', 'Отмена'); c.onclick = () => close(null); box.appendChild(c);
  }, 480);
}
async function editProvider(existing, kind0) {
  const kind = (existing && existing.kind) || kind0 || 'endpoint';
  const p0 = existing || { kind, authVar: 'ANTHROPIC_AUTH_TOKEN', extraEnv: {} };
  return modal((box, close) => {
    const titleMap = { endpoint: 'Новый Claude endpoint', 'agy-api': 'Новый Antigravity (API-ключ)', agy: 'Antigravity (аккаунт)', launcher: 'Свой скрипт запуска' };
    box.appendChild(el('div', 'od-title', existing ? 'Провайдер: ' + existing.name : (titleMap[kind] || 'Новый провайдер')));
    const descMap = {
      endpoint: 'Любой Anthropic-совместимый endpoint (GLM, Kimi, свой прокси, LiteLLM, Ollama и т. п.). Настройки действуют только во вкладках этого провайдера.',
      'agy-api': 'Antigravity CLI (agy) с вашим GEMINI_API_KEY. Передаётся через --settings на одну вкладку, глобальный ~/.gemini/antigravity-cli/settings.json не меняется.',
      agy: 'Antigravity CLI (agy) через вход в аккаунт Google (OAuth / keyring). Можно задать модель и уровень рассуждений по умолчанию.',
      launcher: 'Свой скрипт запуска (.cmd, .ps1, .sh), который сам настраивает окружение и запускает CLI.',
    };
    box.appendChild(el('div', '', descMap[kind] || '')).style.cssText = 'color:var(--muted);line-height:1.5;font-size:12px';
    const name = labeled(box, 'Название', el('input')); name.value = p0.name || (kind === 'agy-api' ? 'Antigravity (Gemini API)' : '');
    let url = null, tok = null, auth = null, model = null, small = null, opus = null, sonnet = null, haiku = null, effort = null, extraModels = null, cmd = null, cliSel = null, extra = null;
    if (kind === 'endpoint') {
      url = labeled(box, 'Базовый URL', el('input'), 'Например https://open.bigmodel.cn/api/anthropic, без /v1/messages'); url.value = p0.baseUrl || '';
      tok = labeled(box, 'Токен', el('input'), existing && existing.hasToken ? 'Токен сохранён. Оставьте пустым, чтобы не менять.' : 'Хранится зашифрованно на этом компьютере, в state.json не попадает.'); tok.type = 'password'; tok.autocomplete = 'off';
      auth = labeled(box, 'Как передавать токен', el('select'));
      for (const [v, l] of [['ANTHROPIC_AUTH_TOKEN', 'Authorization: Bearer (ANTHROPIC_AUTH_TOKEN)'], ['ANTHROPIC_API_KEY', 'x-api-key (ANTHROPIC_API_KEY)']]) { const o = el('option', '', l); o.value = v; auth.appendChild(o); } auth.value = p0.authVar || 'ANTHROPIC_AUTH_TOKEN';
      const g = el('div'); g.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:8px';
      const mk = (label, key) => { const i = labeled(g, label, el('input')); i.value = p0[key] || ''; return i; };
      model = mk('Основная модель', 'model'); small = mk('Быстрая модель (small)', 'small'); opus = mk('Вместо opus', 'opus'); sonnet = mk('Вместо sonnet', 'sonnet'); haiku = mk('Вместо haiku', 'haiku');
      box.appendChild(g);
    } else if (kind === 'agy-api' || kind === 'agy') {
      if (kind === 'agy-api') {
        tok = labeled(box, 'GEMINI_API_KEY', el('input'), existing && existing.hasToken ? 'Ключ сохранён. Оставьте пустым, чтобы не менять.' : 'Ключ из Google AI Studio. Хранится зашифрованно на этом компьютере.'); tok.type = 'password'; tok.autocomplete = 'off';
        url = labeled(box, 'Базовый URL (необязательно)', el('input'), 'Пусто: официальный Gemini API. Для прокси: GOOGLE_GEMINI_BASE_URL (например https://proxy.example.com)'); url.value = p0.baseUrl || '';
      }
      const g = el('div'); g.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:8px';
      model = labeled(g, 'Модель по умолчанию (необязательно)', el('input'), kind === 'agy-api' ? 'Например gemini-2.5-pro' : 'Например gemini-4-neon-high'); model.value = p0.model || '';
      effort = labeled(g, 'Уровень рассуждений (effort)', el('select'));
      for (const [v, l] of [['', 'По умолчанию'], ['low', 'low'], ['medium', 'medium'], ['high', 'high'], ['xhigh', 'xhigh'], ['max', 'max']]) { const o = el('option', '', l); o.value = v; effort.appendChild(o); }
      effort.value = p0.effort || '';
      box.appendChild(g);
      if (kind === 'agy-api') {
        extraModels = labeled(box, 'Доп. модели (необязательно)', el('input'), 'Через запятую: добавляются в customModelsConfig для /model'); extraModels.value = (p0.extraModels || []).join(', ');
      }
    } else if (kind === 'launcher') {
      cmd = labeled(box, 'Путь к скрипту', el('input'), 'Например C:\\tools\\launch-ai.cmd или /usr/local/bin/my-cli'); cmd.value = p0.cmd || '';
      cliSel = labeled(box, 'Тип CLI внутри скрипта', el('select'));
      for (const [v, l] of [['claude', 'Claude Code (claude)'], ['agy', 'Antigravity CLI (agy)']]) { const o = el('option', '', l); o.value = v; cliSel.appendChild(o); }
      cliSel.value = p0.cli || 'claude';
    }
    if (kind !== 'launcher') {
      extra = labeled(box, 'Доп. переменные окружения', el('textarea'), 'По одной в строке: ИМЯ=значение'); extra.rows = 2; extra.value = Object.entries(p0.extraEnv || {}).map(([k, v]) => k + '=' + v).join('\n');
    }
    const msg = el('div'); msg.style.cssText = 'min-height:18px;font-size:12px;line-height:1.4;white-space:pre-wrap'; box.appendChild(msg);
    const row = el('div'); row.classList.add('od-foot');
    const no = el('button', 'btn', 'Отмена'); const yes = el('button', 'btn primary', 'Сохранить');
    row.append(no);
    if (kind === 'endpoint' || kind === 'agy-api') {
      const test = el('button', 'btn', 'Проверить соединение');
      test.onclick = async () => { const p = collect(); const s = await store(p); if (!s) return; msg.style.color = 'var(--muted)'; msg.textContent = 'Проверяю…'; const r = await testProvider(s); msg.style.color = r.ok ? 'var(--accent)' : 'var(--err)'; msg.textContent = r.text; };
      row.append(test);
    }
    row.append(yes); box.appendChild(row);
    const collect = () => {
      const extraEnv = {};
      if (extra) for (const ln of extra.value.split('\n')) { const m = /^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*)$/.exec(ln); if (m) extraEnv[m[1]] = m[2].trim(); }
      if (kind === 'endpoint') return PV.normalize({ id: existing ? existing.id : undefined, name: name.value, kind, baseUrl: url.value, authVar: auth.value, model: model.value, small: small.value, opus: opus.value, sonnet: sonnet.value, haiku: haiku.value, extraEnv });
      if (kind === 'agy-api') return PV.normalize({ id: existing ? existing.id : undefined, name: name.value, kind, baseUrl: url.value, model: model.value, effort: effort.value, extraModels: extraModels.value.split(',').map((x) => x.trim()).filter(Boolean), extraEnv });
      if (kind === 'agy') return PV.normalize({ id: existing ? existing.id : undefined, name: name.value, kind, model: model.value, effort: effort.value, extraEnv });
      return PV.normalize({ id: existing ? existing.id : undefined, name: name.value, kind: 'launcher', cmd: cmd.value, cli: cliSel.value });
    };
    const store = async (p) => {
      const errs = PV.validate(p); if (errs.length) { msg.style.color = 'var(--err)'; msg.textContent = errs.join('; '); return false; }
      if (!existing) { let id = p.id, n = 1; while (providers()[id]) id = p.id + '-' + (++n); p.id = id; }
      if (tok && tok.value.trim()) { try { await saveToken(p.id, tok.value); } catch (e) { msg.style.color = 'var(--err)'; msg.textContent = e.message; return false; } tok.value = ''; }
      providers()[p.id] = p;
      delete modelCache[p.id + ':' + (p.kind || '') + ':' + (p.baseUrl || '')];
      save(); return p;
    };
    yes.onclick = async () => { const s = await store(collect()); if (s) close(s.id); };
    no.onclick = () => close(null);
    name.focus();
  }, 620);
}
async function providersDialog() {
  const render1 = async (box, close) => {
    box.textContent = '';
    box.appendChild(el('div', 'od-title', 'Провайдеры (Claude и Antigravity)'));
    box.appendChild(el('div', '', 'Куда Claude Code и Antigravity CLI отправляют запросы. Ключи хранятся зашифрованно и задаются только для своей вкладки, не меняя глобальные конфиги.')).style.cssText = 'color:var(--muted);line-height:1.5;font-size:12px';
    const defId = defaultProviderId();
    const kindTag = { official: 'Claude', endpoint: 'Claude endpoint', agy: 'Antigravity', 'agy-api': 'Antigravity API', launcher: 'свой скрипт' };
    for (const p of Object.values(providers())) {
      const r = el('div', 'row host'); r.style.flexWrap = 'wrap';
      r.append(el('span', 'name', p.name), el('span', 'tag' + (PV.cliOf(p) === 'agy' ? ' agy' : ''), kindTag[p.kind] || p.kind));
      if (p.id === defId) r.appendChild(el('span', 'tag', 'по умолчанию'));
      if (p.kind === 'endpoint') { r.appendChild(el('span', 'n mono', p.baseUrl.replace(/^https?:\/\//, ''))); r.appendChild(el('span', 'tag', (await hasToken(p.id)) ? 'токен есть' : 'нет токена')); }
      if (p.kind === 'agy-api') { r.appendChild(el('span', 'n mono', p.baseUrl ? p.baseUrl.replace(/^https?:\/\//, '') : 'Gemini API')); r.appendChild(el('span', 'tag', (await hasToken(p.id)) ? 'ключ есть' : 'нет ключа')); }
      if (p.kind === 'agy' && p.model) r.appendChild(el('span', 'n mono', p.model));
      if (p.kind === 'launcher') r.appendChild(el('span', 'n mono', p.cmd));
      if (p.id !== defId) {
        const df = el('button', 'btn small', 'По умолчанию'); df.onclick = () => { cfg().defaultProvider = p.id; save(); chrome(); render1(box, close); };
        r.appendChild(df);
      }
      if (p.kind !== 'official') {
        const e = el('button', 'btn small', 'Изменить'); e.onclick = async () => { await editProvider({ ...p, hasToken: await hasToken(p.id) }); render1(box, close); };
        r.appendChild(e);
      }
      if (p.kind !== 'official') {
        const d = el('button', 'btn small', 'Удалить'); d.onclick = async () => { if (await dialog({ title: 'Удалить провайдер «' + p.name + '»?', text: 'Сохранённый токен тоже будет удалён.', ok: 'Удалить', danger: true })) { if (p.id === 'agy') state.ui.agyProviderRemoved = true; if (cfg().defaultProvider === p.id) cfg().defaultProvider = 'claude'; delete providers()[p.id]; await deleteToken(p.id); save(); chrome(); render1(box, close); } };
        r.appendChild(d);
      }
      box.appendChild(r);
    }
    const row = el('div'); row.style.cssText = 'display:flex;gap:8px;justify-content:space-between;flex-wrap:wrap;margin-top:6px';
    const left = el('div'); left.classList.add('bar');
    const addAgy = el('button', 'btn primary', '+ Antigravity (API-ключ)'); addAgy.onclick = async () => { await editProvider(null, 'agy-api'); render1(box, close); };
    const addEp = el('button', 'btn', '+ Claude endpoint'); addEp.onclick = async () => { await editProvider(null, 'endpoint'); render1(box, close); };
    const addScr = el('button', 'btn', '+ Свой скрипт'); addScr.onclick = async () => { await editProvider(null, 'launcher'); render1(box, close); };
    left.append(addAgy, addEp, addScr);
    if (!providers().agy) {
      const addAgyAcc = el('button', 'btn', '+ Antigravity (аккаунт)'); addAgyAcc.onclick = () => { state.ui.agyProviderRemoved = false; providers().agy = { ...PV.defaultProviders().agy }; save(); render1(box, close); };
      left.appendChild(addAgyAcc);
    }
    const done = el('button', 'btn', 'Закрыть'); done.onclick = () => close();
    row.append(left, done); box.appendChild(row);
  };
  return modal((box, close) => { render1(box, close); }, 820);
}
async function findSessionFile(id, cli) {
  if (cli === 'agy' || !cli) {
    const af = AGY_DIR + '/brain/' + id + '/.system_generated/logs/transcript.jsonl';
    if (await desktop.fs.exists(af).catch(() => false)) return { path: af, cli: 'agy' };
  }
  if (cli !== 'agy') {
    const dirs = await desktop.fs.readdir(CLAUDE_DIR).catch(() => []);
    for (const d of dirs) { const f = CLAUDE_DIR + '/' + d.name + '/' + id + '.jsonl'; if (await desktop.fs.exists(f).catch(() => false)) return { path: f, cli: 'claude' }; }
  }
  return null;
}
// Handoff: rich brief + full clean transcript are written to ~/.ops-deck/handoff and tracked in a queue (pending → started → done).
async function makeBrief(s, to) {
  const found = await findSessionFile(s.id, s.cli);
  if (!found) { note('Файл истории сессии не найден.'); return null; }
  const text = await desktop.fs.readFile(found.path, 'utf8').catch(() => '');
  let branch = '';
  if (s.cwd) { const br = await runCmd('git', ['-C', s.cwd, 'branch', '--show-current']).catch(() => ({ out: '' })); branch = (br.out || '').trim(); }
  const artifacts = [];
  if (found.cli === 'agy') {
    const bdir = AGY_DIR + '/brain/' + s.id;
    for (const e of await desktop.fs.readdir(bdir).catch(() => [])) if (e.isFile && /\.md$/i.test(e.name)) artifacts.push(bdir + '/' + e.name);
  }
  await desktop.fs.mkdir('~/.ops-deck/handoff', { recursive: true });
  const stamp = s.id.slice(0, 8) + '-' + to;
  const bp = await opsPath('handoff/' + stamp + '.md');
  const fp = await opsPath('handoff/' + stamp + '-full.md');
  const bundle = PV.handoffBundle(text, { cli: found.cli, title: s.title, cwd: s.cwd, branch, sessionId: s.id, fullPath: fp, artifacts });
  const safeBrief = maskLines(bundle.brief);
  const safeFull = maskLines(bundle.full);
  await desktop.fs.writeFile(bp, safeBrief, 'utf8');
  if (bundle.turnsCount > 0) await desktop.fs.writeFile(fp, safeFull, 'utf8');
  return { bp, fp: bundle.turnsCount > 0 ? fp : '', brief: safeBrief, turnsCount: bundle.turnsCount, filesCount: bundle.filesCount };
}
const handoffProject = (cwd) => Object.values(state.projects || {}).find((x) => x.dir === cwd) || { dir: cwd, extraDirs: [], name: String(cwd || '').replace(/\\/g, '/').split('/').filter(Boolean).pop() || 'сессия' };
function queueAdd(s, to, bp, status, fp) {
  state.ui.handoffQueue = state.ui.handoffQueue || [];
  const e = { id: s.id.slice(0, 8) + '-' + to + '-' + Date.now().toString(36), session: s.id, fromCli: s.cli || 'claude', title: s.title, cwd: s.cwd, to, brief: bp, full: fp || '', created: Date.now(), status };
  state.ui.handoffQueue.push(e); save(); return e;
}
async function startHandoff(e) {
  const p = handoffProject(e.cwd);
  const fullHint = e.full ? ' Если понадобятся ранние детали, полная история лежит в ' + e.full + '.' : '';
  await launchProject({ ...p, provider: e.to }, null, false, 'Прочитай файл ' + e.brief + ': это полная передача контекста и истории предыдущей сессии.' + fullHint + ' Продолжи работу с того места, где она остановилась; если что-то неясно, уточни у пользователя.');
  e.status = 'started'; e.started = Date.now(); save();
}
// One-click cross-CLI continuation: Claude -> Antigravity or Antigravity -> Claude.
async function continueInOpposite(s) {
  const wantCli = s.cli === 'agy' ? 'claude' : 'agy';
  const cands = Object.values(providers()).filter((p) => PV.cliOf(p) === wantCli);
  if (!cands.length) {
    note('Нет провайдера для ' + (wantCli === 'agy' ? 'Antigravity' : 'Claude') + '. Добавьте его в окне «Провайдеры».', 9000);
    return providersDialog();
  }
  const to = cands.length === 1 ? cands[0].id : await pickProvider('Продолжить «' + s.title + '» в ' + (wantCli === 'agy' ? 'Antigravity' : 'Claude') + ':', cands[0].id, (p) => PV.cliOf(p) === wantCli);
  if (!to) return;
  const r = await makeBrief(s, to); if (!r) return;
  const e = queueAdd(s, to, r.bp, 'pending', r.fp);
  await startHandoff(e);
  note('Сессия передана в «' + provName(to) + '» (' + r.turnsCount + ' сообщений, файлов: ' + r.filesCount + '). Контекст: ' + r.bp, 10000);
}
// New tab on another provider that starts from full context & history of the old session.
async function continueElsewhere(s) {
  const to = await pickProvider('Продолжить «' + s.title + '» на провайдере:', null); if (!to) return;
  const r = await makeBrief(s, to); if (!r) return;
  const e = queueAdd(s, to, r.bp, 'pending', r.fp);
  await startHandoff(e);
  note('Новая вкладка на «' + provName(to) + '» (' + r.turnsCount + ' сообщений). Контекст: ' + r.bp, 10000);
}
// Hand off a live AI tab directly to Claude or Antigravity.
async function handoffActiveTab(tab) {
  if (!tab || tab.kind !== 'claude') return;
  const cli = tab.cli || PV.cliOf(providers()[tab.provider || defaultProviderId()]);
  const sid = cli === 'agy' ? (await detectAgySessionId(tab)) : tab.sessionId;
  if (!sid) return note('У этой вкладки ещё нет сохранённой истории (отправьте хотя бы одно сообщение).', 7000);
  const existing = sessionsAll.find((x) => x.id === sid);
  const s = existing || { id: sid, cli, cwd: tab.projDir || '', title: tabName(tab) };
  return continueInOpposite(s);
}
// Put a session in the queue without starting it (to continue later, on another provider or after a limit resets).
async function queueForLater(s) {
  const to = await pickProvider('Отложить «' + s.title + '». Продолжить на провайдере:', null); if (!to) return;
  const r = await makeBrief(s, to); if (!r) return;
  queueAdd(s, to, r.bp, 'pending', r.fp); note('В очереди передачи. Открыть: Меню → Очередь передачи.', 8000);
}
async function handoffQueueDialog() {
  return modal((box, close) => {
    const draw = async () => {
      box.textContent = ''; box.appendChild(el('div', 'od-title', 'Очередь передачи'));
      const t = el('div', 'tag', 'Сессии, которые вы отложили или передали на другой провайдер. У каждой есть выжимка в ~/.ops-deck/handoff.'); t.style.cssText = 'margin:4px 0 8px;line-height:1.5'; box.appendChild(t);
      const q = (state.ui.handoffQueue || []).slice().reverse();
      if (!q.length) box.appendChild(el('div', 'tag', 'Очередь пуста. «Отложить» и «Продолжить на другом провайдере» есть в меню сессии.'));
      const label = { pending: 'ждёт', started: 'начато', done: 'готово' };
      for (const e of q) {
        const r = el('div', 'row'); r.style.gap = '6px';
        const st = el('span', 'tag', label[e.status] || e.status); if (e.status === 'pending') st.style.color = 'var(--warn)'; if (e.status === 'done') st.style.color = 'var(--accent)';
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
  const box = el('div'); box.style.cssText = 'font:12px/1.5 ui-monospace,Consolas,monospace;background:var(--bg);border:1px solid var(--line2);border-radius:6px;padding:8px;max-height:260px;overflow:auto;white-space:pre-wrap';
  for (const l of CC.foldDiff(d, 2)) {
    const r = el('div', '', (l.t === '…' ? '⋯' : l.t + ' ' + l.s));
    r.style.color = l.t === '+' ? 'var(--accent)' : l.t === '-' ? 'var(--err)' : 'var(--muted)'; box.appendChild(r);
  }
  if (!d.added && !d.removed) box.textContent = 'Изменений нет.';
  return box;
}
function confirmBox(title, lines, ok) {
  return modal((box, close) => {
    box.appendChild(el('div', 'od-title', title));
    for (const l of lines) box.appendChild(el('div', 'mono od-code', l));
    const row = el('div', 'od-foot');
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
      const bar = el('div'); bar.classList.add('bar');
      for (const [id, l] of [['mcp', 'MCP-серверы'], ['skills', 'Skills'], ['plugins', 'Плагины'], ['md', 'CLAUDE.md']]) { const b = el('button', 'btn' + (id === tab ? ' primary' : ''), l); b.onclick = () => { tab = id; draw(); }; bar.appendChild(b); }
      const x = el('button', 'btn', 'Закрыть'); x.style.marginLeft = 'auto'; x.onclick = () => close(); bar.appendChild(x);
      box.append(bar, body); body.textContent = '';
      body.appendChild(el('div', '', 'Установка, удаление и правки, только после вашего подтверждения; перед записью файлы копируются в .bak-opsdeck-*.')).style.cssText = 'color:var(--muted);font-size:12px';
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
        let args; try { args = CC.mcpAddArgs({ name: name.value.trim(), transport: tr.value, target: tg.value.trim() }); } catch (e) { m.style.color = 'var(--err)'; m.textContent = e.message; return; }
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
      const load = async () => { const t = await readText(sel.value.trim()); orig = t === null ? '' : t; ta.value = orig; state.ui.mdPath = sel.value.trim(); save(); view.textContent = ''; m.style.color = 'var(--muted)'; m.textContent = t === null ? 'Файла нет, будет создан при сохранении.' : t.split('\n').length + ' строк, ' + t.length + ' знаков.'; };
      const row = el('div'); row.style.cssText = 'display:flex;gap:8px';
      const ld = el('button', 'btn', 'Открыть'), df = el('button', 'btn', 'Показать изменения'), sv = el('button', 'btn primary', 'Сохранить');
      ld.onclick = load;
      df.onclick = () => { view.textContent = ''; view.appendChild(diffView(CC.lineDiff(orig, ta.value))); };
      sv.onclick = async () => { const d = CC.lineDiff(orig, ta.value); if (!d.added && !d.removed) { m.textContent = 'Изменений нет.'; return; } if (!(await confirmBox('Сохранить ' + sel.value.trim() + '?', ['+' + d.added + ' / −' + d.removed + ' строк', 'Предыдущая версия сохранится рядом как .bak-opsdeck-…']))) return; await safeWrite(sel.value.trim(), ta.value); await load(); m.style.color = 'var(--accent)'; m.textContent = 'Сохранено.'; };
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
    const r = await runCmd('git', ['clone', '-c', 'core.autocrlf=input', p.repo, p.dir]);
    if (!(await desktop.fs.exists(p.dir).catch(() => false))) return note('Не удалось клонировать: ' + (firstLine(r.err) || 'git не найден'), 15000);
  }
  const pid = p.provider || defaultProviderId();
  const prov = providers()[pid] || providers().claude;
  const agyModel = opts && opts.model && PV.cliOf(prov) === 'agy' ? opts.model : undefined;
  let spec;
  try { spec = await providerSpec(pid, agyModel ? { modelOverride: agyModel } : undefined); } catch (e) { return note('Провайдер: ' + e.message, 12000); }
  let wt = null;
  if (!resumeId && p.dir && cfg().worktreeAlways) { wt = await createWorktree(p.dir, customPrompt || p.name); if (wt === false) return; }
  const sid = resumeId ? null : newSessionId(pid);
  const prompt = customPrompt || (withPrompt && p.promptFile ? 'Прочитай файл ' + p.promptFile + ' и выполни описанную в нём задачу.' : '');
  const agyKnown = !resumeId && PV.cliOf(prov) === 'agy' ? await snapshotAgyIds() : null;
  const args = [...spec.prefix, ...PV.cliArgs(prov, { resumeId, extraDirs: p.extraDirs, sessionId: sid, prompt, model: agyModel ? undefined : (opts && opts.model) })];
  const tab = runClaude(spec.command, args, (wt ? wt.path : p.dir) || undefined, provName(pid) + ' · ' + p.name + (wt ? ' · ' + wt.branch.replace(/^claude\//, '') : ''), opts);
  if (wt && tab) tab.worktree = wt;
  markAiTab(tab, pid, resumeId || sid || '', (opts && opts.model) || prov.model || '', agyKnown);
  renderSessions();
}
function pickProviderForCli(wantCli, preferredId) {
  if (preferredId && providers()[preferredId] && PV.cliOf(providers()[preferredId]) === wantCli) return preferredId;
  const def = defaultProviderId();
  if (PV.cliOf(providers()[def]) === wantCli) return def;
  const hit = Object.values(providers()).find((p) => PV.cliOf(p) === wantCli);
  return hit ? hit.id : (wantCli === 'agy' ? 'agy' : 'claude');
}
function resumeSession(s) {
  const open = tabs.find((t) => t.sessionId === s.id && t.alive);
  if (open) return activate(open);
  const baseProj = Object.values(state.projects || {}).find((x) => x.dir === s.cwd) || { dir: s.cwd, extraDirs: [], provider: defaultProviderId(), name: (s.cwd || '~').replace(/\\/g, '/').split('/').filter(Boolean).pop() || 'сессия' };
  const wantCli = s.cli === 'agy' ? 'agy' : 'claude';
  const pid = pickProviderForCli(wantCli, baseProj.provider);
  launchProject({ ...baseProj, provider: pid }, s.id);
}
async function addProjectFrom(dir) {
  const name = await dialog({ title: 'Название проекта', value: (dir || '').replace(/\\/g, '/').split('/').filter(Boolean).pop() || '', ok: 'Далее' });
  if (name === null) return;
  const d = await dialog({ title: 'Основная папка', value: dir || state.ui.lastCwd || '', browse: true, ok: 'Далее' }); if (!d) return;
  const extra = await dialog({ title: 'Дополнительные папки для доступа', text: 'Через ; (необязательно). Claude получит их как --add-dir.', value: '', ok: 'Далее' }); if (extra === null) return;
  const prov = await pickProvider('Провайдер проекта по умолчанию', 'claude'); if (!prov) return;
  S.addProject(state, { name: name.trim() || d, dir: d.trim(), extraDirs: extra.split(';').map((x) => x.trim()), provider: prov });
  save(); renderSessions();
}
function projectMenu(v) {
  const p = v.user;
  const ps = Object.values(providers());
  if (!p) {
    const openAi = ps.length <= 5
      ? ps.map((pr) => ({ label: 'Новый чат · ' + pr.name, click: () => launchProject({ name: v.name, dir: v.dir, extraDirs: [], provider: pr.id }) }))
      : [{ label: 'Новый чат в этой папке', submenu: ps.map((pr) => ({ label: pr.name, click: () => launchProject({ name: v.name, dir: v.dir, extraDirs: [], provider: pr.id }) })) }];
    return desktop.Menu.popup([{ label: 'Открыть папку в VS Code', click: () => openFolderInCode(v.dir) }, { type: 'separator' }, ...openAi, { type: 'separator' }, { label: 'Сделать проектом (с доп. папками и провайдером)…', click: () => addProjectFrom(v.dir) }, ...(v.sessions.length ? [{ type: 'separator' }, { label: 'Перенести все сессии (' + v.sessions.length + ') в', submenu: moveMenuItems(v.sessions, v.key) }, { label: 'Удалить все сессии (' + v.sessions.length + ')…', icon: 'trash', click: () => deleteSessions(v.sessions, 'Удалить все сессии «' + v.name + '»?') }] : [])]).catch(() => {});
  }
  const defPid = p.provider || defaultProviderId();
  desktop.Menu.popup([
    { label: 'Запустить (' + provName(defPid) + ')', click: () => launchProject(p) },
    ...(ps.length > 1 ? [{ label: 'Запустить в другом агенте', submenu: ps.map((pr) => ({ label: pr.name, click: () => launchProject({ ...p, provider: pr.id }) })) }] : []),
    { label: 'Открыть в VS Code', click: () => openFolderInCode(p.dir, p) },
    ...(p.promptFile ? [{ label: 'Новый чат с задачей (' + p.promptFile.split('/').pop() + ')', click: () => launchProject(p, null, true) }] : []),
    { label: 'Провайдер проекта: ' + provName(defPid) + '…', click: async () => { const to = await pickProvider('Провайдер проекта «' + p.name + '»', defPid); if (to) { p.provider = to; save(); renderSessions(); } } },
    { label: 'Интеграции проекта…', click: () => bindDialog(p, 'Интеграции для «' + p.name + '»') },
    { type: 'separator' },
    ...(v.sessions.length ? [{ label: 'Перенести все сессии (' + v.sessions.length + ') в', submenu: moveMenuItems(v.sessions, v.key) }] : []),
    ...(v.sessions.length ? [{ label: 'Удалить все сессии проекта (' + v.sessions.length + ')…', icon: 'trash', click: () => deleteSessions(v.sessions, 'Удалить все сессии проекта «' + p.name + '»?') }] : []),
    { label: 'Убрать проект из списка (сессии и папки остаются)', click: async () => { if (await dialog({ title: 'Убрать проект «' + p.name + '» из списка?', text: 'Папки проекта и история сессий остаются на диске.', ok: 'Убрать', danger: true })) { delete state.projects[p.id]; save(); renderSessions(); } } },
    ...(v.sessions.length ? [{ label: 'Удалить проект вместе с сессиями (' + v.sessions.length + ')…', icon: 'trash', click: async () => { const n = await deleteSessions(v.sessions, 'Удалить проект «' + p.name + '» и все его сессии?'); if (n !== undefined && !sessionsAll.some((x) => S.projectKey(x.cwd) === v.key)) { delete state.projects[p.id]; if (selProj === v.key) selProj = null; save(); renderSessions(); } } }] : []),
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
    const r = await runCmd('git', ['clone', '-c', 'core.autocrlf=input', p.repo, p.dir]);
    if (!(await desktop.fs.exists(p.dir).catch(() => false))) { note('Не удалось клонировать: ' + (firstLine(r.err) || 'git не найден'), 15000); return false; }
  }
  return true;
}
async function openFolderInCode(dir, p) {
  if (!dir) return note('У проекта нет папки.');
  if (p && !(await ensureRepo(p))) return;
  const r = await codeRun([dir]);
  if (/not recognized|не является|ENOENT|not found|не найден/i.test(r.err)) return note('Команда `code` не найдена. В VS Code: Ctrl+Shift+P → «Shell Command: Install \'code\' command in PATH» (на Windows она обычно ставится вместе с VS Code, перезапустите приложение).', 15000);
  note('Открываю в VS Code: ' + dir);
}
async function openHostInCode(alias) {
  const h = state.hosts[alias] || {};
  if (!(await sshCovers(alias).catch(() => false))) note('Remote-SSH берёт данные из ~/.ssh/config, а для «' + alias + '» там нет записи, запишите конфиг (Хосты ▾ → SSH-правила), иначе подключение может не пройти.', 15000);
  const path = await dialog({ title: 'VS Code на ' + alias, text: 'Папка на сервере. Пусто, домашняя.', value: h.codePath || '', ok: 'Открыть' });
  if (path === null) return;
  h.codePath = path.trim(); save();
  const r = await codeRun(['--remote', 'ssh-remote+' + alias, h.codePath || '~']);
  if (/not recognized|не является|ENOENT|not found|не найден/i.test(r.err)) return note('Команда `code` не найдена (см. «Подготовить VS Code»).', 12000);
  note('Открываю ' + alias + ' в VS Code (Remote-SSH). Первый раз он ставит на сервер свой агент: это занимает минуту.', 12000);
}
const VSIX = window.OpsCore.vsix;
function codeResult(r) {
  const t = String((r && r.out) || '') + '\n' + String((r && r.err) || '');
  if (/was successfully installed/i.test(t)) return 'установлено';
  if (/already installed/i.test(t)) return 'уже установлено';
  const lines = t.split(/\r?\n/).map((x) => x.trim()).filter((x) => x && !/DeprecationWarning|--trace-deprecation|^\(node:|^Installing extensions|^Installing extension/i.test(x));
  return lines.length ? lines[lines.length - 1].slice(0, 100) : 'готово';
}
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
  const exts = [['ms-vscode-remote.remote-ssh', 'Remote-SSH, работа на хостах'], ['anthropic.claude-code', 'Claude Code, claude внутри VS Code'], ['redhat.ansible', 'Ansible (необязательно)']];
  if (!(await confirmBox('Подготовить VS Code ' + v + '?', [...exts.map(([id, d]) => 'code --install-extension ' + id + '   # ' + d), 'code --install-extension ' + VSIX.name + '   # Ops Deck: Jira и GitLab из VS Code через приложение (без токенов в редакторе)'], 'Установить'))) return;
  const out = [];
  for (const [id] of exts) { const r = await codeRun(['--install-extension', id, '--force'], 120000); out.push(id + ': ' + codeResult(r)); }
  try { const f = await writeVsix(); const r = await codeRun(['--install-extension', f, '--force'], 120000); out.push('Ops Deck: ' + codeResult(r)); } catch (e) { out.push('Ops Deck: не установлено (' + e.message + ')'); }
  note(out.join('\n'), 20000);
}

/* ---------- identity: the same machine in ansible, ~/.ssh/config and SecureCRT ---------- */
function pairLine(r) { const A = state.hosts[r.a], B = state.hosts[r.b]; return r.a + (A && A.hostName ? ' (' + A.hostName + ')' : '') + '  ↔  ' + r.b + (B && B.hostName ? ' (' + B.hostName + ')' : ''); }
// Pairs that look like one machine but were not merged on their own, and fields where sources disagreed.
async function reviewDialog() {
  return modal((box, close) => {
    box.appendChild(el('div', 'od-title', 'Проверить совпадения'));
    box.appendChild(el('div', '', 'Одна машина узнаётся по IP, одинаковому имени или имени + домену, такие записи объединяются сами. Здесь только «похоже, но не уверен»: имена совпадают, адреса нет.')).style.cssText = 'color:var(--muted);font-size:12px';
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
      box.appendChild(el('div', 'od-title', 'Источники расходятся (' + cf.length + '): применён более приоритетный'));
      const pre = el('div', 'mono'); pre.style.cssText = 'background:var(--bg);border-radius:8px;padding:8px;max-height:150px;overflow:auto;font-size:12px;white-space:pre-wrap';
      pre.textContent = cf.slice(-40).map((c) => c.alias + ' · ' + c.field + ': взято «' + c.kept + '», другое «' + c.other + '» (' + c.from + ')').join('\n'); box.appendChild(pre);
    }
    const row = el('div'); row.classList.add('od-foot');
    const c = el('button', 'btn', 'Закрыть'); c.onclick = () => close(); row.appendChild(c); box.appendChild(row);
  }, 700);
}

// Reset: everything the app added about hosts. The user's own ssh config, inventories and SecureCRT are never touched.
async function resetDialog() {
  const cnt = Object.keys(state.hosts).length, folders = Object.keys(state.folders).length;
  const hasManaged = await desktop.fs.exists(MANAGED).catch(() => false);
  const main = await desktop.fs.readFile('~/.ssh/config', 'utf8').catch(() => '');
  const hasInclude = /^\s*Include\s+~\/\.ssh\/config\.d\/opsdeck-managed\s*$/mi.test(main);
  let secrets = []; try { secrets = (await desktop.fs.readdir('~/.ops-deck/secrets')).filter((f) => f.isFile && /^host-/.test(f.name)).map((f) => f.name); } catch (e) { /* none */ }
  return modal((box, close) => {
    box.appendChild(el('div', 'od-title', 'Сбросить'));
    box.appendChild(el('div', '', 'Ваши ~/.ssh/config, inventory и SecureCRT не меняются. Отметьте, что убрать из Ops Deck.')).style.cssText = 'color:var(--muted);font-size:12px';
    const groups = [
      { id: 'a', on: true, title: 'Хосты и списки', text: 'Хостов: ' + cnt + ', папок: ' + folders + ', кэш SecureCRT, список «Проверить совпадения». Импорт вернёт всё заново.' },
      { id: 'b', on: true, title: 'SSH-конфиг, который написал Ops Deck', text: (hasManaged ? 'Хосты в ~/.ops-deck/ssh/managed очистятся. ' : '') + 'SSH-правила (маски, knock) очистятся. Ваш ~/.ssh/config не меняется' + (hasInclude ? '; строка «Include ~/.ssh/config.d/opsdeck-managed» в нём осталась от старых версий и больше не нужна, её можно удалить вручную.' : '.') },
      { id: 'c', on: false, title: 'Пароли и разрешения Claude', text: 'Сохранённых паролей: ' + secrets.length + '; разрешений Claude на хосты: ' + (state.ui.grants || []).length + '.' },
    ];
    const on = {}; for (const g of groups) on[g.id] = g.on;
    for (const g of groups) {
      const row = el('label'); row.style.cssText = 'display:flex;gap:8px;align-items:flex-start;border:1px solid var(--line);border-radius:10px;padding:10px;cursor:pointer';
      const c = el('input'); c.type = 'checkbox'; c.checked = g.on; c.onchange = () => { on[g.id] = c.checked; };
      const t = el('div'); t.append(el('div', '', g.title), el('div', '', g.text)); t.lastChild.style.cssText = 'color:var(--muted);font-size:12px;margin-top:2px';
      row.append(c, t); box.appendChild(row);
    }
    const row = el('div'); row.classList.add('od-foot');
    const no = el('button', 'btn', 'Отмена'); no.onclick = () => close();
    const go = el('button', 'btn primary', 'Сбросить выбранное'); go.style.cssText = 'background:var(--err);border-color:var(--err)';
    go.onclick = async () => {
      if (!on.a && !on.b && !on.c) return close();
      const parts = [on.a && 'хосты и списки', on.b && 'ssh-файлы Ops Deck', on.c && 'пароли и разрешения'].filter(Boolean).join(', ');
      if (!(await dialog({ title: 'Точно сбросить?', text: parts + '. Это нельзя отменить.', ok: 'Сбросить', danger: true }))) return;
      const done = [];
      if (on.a) { T.clearAll(state); state.ui.review = []; state.ui.conflicts = []; state.ui.crtSessions = []; done.push('хосты и списки'); }
      if (on.b) {
        if (hasManaged) await desktop.fs.writeFile(MANAGED, '# Managed by Ops Deck. Do not edit by hand; use "Update from ansible" in the app.\n', 'utf8').catch(() => {});
        state.ui.sshRulesText = ''; done.push('ssh-файлы');
      }
      if (on.c) { for (const f of secrets) await desktop.fs.rm('~/.ops-deck/secrets/' + f).catch(() => {}); state.ui.grants = []; await publishGrants().catch(() => {}); done.push('пароли и разрешения'); }
      save(); render(); close(); note('Сброшено: ' + done.join(', ') + '.');
    };
    row.append(no, go); box.appendChild(row);
  }, 560);
}

/* ---------- ansible inventory -> hosts + managed ssh config ---------- */
const MANAGED = '~/.ops-deck/ssh/managed'; // hosts Ops Deck generated, read after the user's config through SSH_WRAPPER
const SSH_WRAPPER = '~/.ops-deck/ssh/config';
const OLD_MANAGED = '~/.ssh/config.d/opsdeck-managed'; // versions before 1.2.2 wrote here
async function runCmd(cmd, args, opts) {
  const cp = desktop.childProcess;
  const qa = (x) => (/[\s"&|<>^]/.test(x) ? '"' + String(x).replace(/"/g, '\\"') + '"' : x);
  let r;
  try {
    r = cp?.execFile ? await cp.execFile(cmd, args, Object.assign({ maxBuffer: 64e6 }, opts || {})) : await cp.exec([cmd, ...args].map(qa).join(' '), Object.assign({ maxBuffer: 64e6 }, opts || {}));
  } catch (e) { return { out: String(e.stdout || ''), err: String(e.stderr || e.message || e), code: 1 }; }
  if (typeof r === 'string') return { out: r, err: '', code: 0 };
  return { out: String(r?.stdout ?? ''), err: String(r?.stderr ?? '') + (r?.error ? ' ' + (r.error.message || r.error) : ''), code: r?.code ?? (r?.error ? 1 : 0) };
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
    if (!f.isFile || f.name === 'opsdeck-managed') continue; // managed file is ours: never counts as coverage
    add(await desktop.fs.readFile('~/.ssh/config.d/' + f.name, 'utf8').catch(() => ''), f.name);
  }
  return { entries, matches };
}
const SKIP_COPY = /(^|[\\/])(\.git|node_modules|\.idea|\.vscode)([\\/]|$)/;
// Folder picker: a browser folder input. If the page gets no real path from it, the picked tree is copied into ~/.ops-deck/inventories.
async function pickDirectory(title) {
  if (desktop && desktop.pickDirectory) { const p = await desktop.pickDirectory({ title: title || 'Выберите папку' }).catch((e) => { note('Окно выбора папки не открылось: ' + e.message, 8000); return null; }); return p ? { path: p, snapshot: false } : null; }
  return new Promise((resolve) => {
    const i = document.createElement('input'); i.type = 'file'; i.webkitdirectory = true; i.multiple = true;
    i.onchange = async () => {
      const files = [...i.files]; if (!files.length) return resolve(null);
      const rel0 = files[0].webkitRelativePath; const top = rel0.split('/')[0];
      const p0 = files[0].path || (desktop && desktop.getPathForFile ? desktop.getPathForFile(files[0]) : '');
      if (p0) { return resolve({ path: p0.slice(0, p0.length - (rel0.length - top.length)), snapshot: false }); }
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
    const wrap = el('div'); wrap.style.cssText = 'position:fixed;inset:0;background:var(--scrim);display:flex;justify-content:center;padding:140px 0 24px;z-index:80';
    const box = el('div'); box.style.cssText = 'width:520px;max-width:92%;height:fit-content;max-height:100%;overflow:auto;box-sizing:border-box;background:var(--box);border:1px solid var(--line3);border-radius:12px;padding:16px;display:flex;flex-direction:column;gap:10px';
    box.appendChild(el('div', 'od-title', 'Обновить хосты из ansible'));
    box.appendChild(el('div', '', 'Выберите папку с репозиториями inventory, приложение само найдёт в ней все inventory, прочитает хосты и разложит по папкам (имя папки = имя inventory).')).style.color = 'var(--muted)';
    const row = el('div'); row.style.cssText = 'display:flex;gap:8px';
    const input = el('input'); input.value = initial || ''; input.placeholder = 'C:\\path\\to\\inventories  или  /path/to/inventories'; input.setAttribute('aria-label', 'Папка с inventory');
    input.style.cssText = 'flex:1;background:var(--raise);border:1px solid var(--line2);border-radius:6px;color:var(--text);padding:8px 10px';
    const browse = el('button', 'btn', 'Обзор…');
    row.append(input, browse); box.appendChild(row);
    const hint = el('div', '', ''); hint.classList.add('od-sub'); box.appendChild(hint);
    const btns = el('div'); btns.classList.add('od-foot');
    const no = el('button', 'btn', 'Отмена'); const yes = el('button', 'btn primary', 'Найти и добавить');
    btns.append(no, yes); box.appendChild(btns); wrap.appendChild(box); document.body.appendChild(wrap);
    const done = (v) => { wrap.remove(); resolve(v); };
    browse.onclick = async () => { const r = await pickDirectory(); if (r) { input.value = r.path; hint.textContent = r.snapshot ? `Выбрана папка, скопировано файлов: ${r.count}. Копия лежит в ~/.ops-deck/inventories, после изменений в репозитории выберите папку заново.` : ''; } };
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
  if (r.review) note('Есть похожие записи, Хосты ▾ → «Проверить совпадения».', 8000);
}


// Where a host record comes from: file and line in the inventories and ssh config, plus the SecureCRT session.
// The files are read now, so it also works for hosts imported long ago.
async function findHostSources(alias) {
  const h = state.hosts[alias] || {};
  const names = [alias, ...(h.aliasNames || [])];
  const found = [];
  const sources = [];
  if (state.ui.inventoryDir) sources.push(...await discoverInventories(state.ui.inventoryDir).catch(() => []));
  for (const line of String(state.ui.inventories || '').split('\n')) { const i = line.indexOf('='); if (i > 0) sources.push({ name: line.slice(0, i).trim(), path: line.slice(i + 1).trim() }); }
  for (const { name, path } of sources) {
    const sep = path.includes('\\') && !path.includes('/') ? '\\' : '/';
    const list = await desktop.fs.readdir(path).catch(() => null);
    const files = list ? list.filter((f) => f.isFile && /^(hosts|inventory)|\.(ini|ya?ml|inv)$/i.test(f.name)).map((f) => path.replace(/[\\/]+$/, '') + sep + f.name) : [path];
    for (const file of files) for (const m of INV.findLines(await desktop.fs.readFile(file, 'utf8').catch(() => ''), names)) found.push({ where: 'inventory ' + name + ': ' + file + ':' + m.line, text: m.text });
  }
  const low = names.map((n) => n.toLowerCase());
  for (const e of await sshEntries().catch(() => [])) if (e.patterns.some((p) => low.includes(p.toLowerCase()))) found.push({ where: 'ssh-config ' + e.file + ':' + e.line, text: e.text.trim() });
  for (const s of state.ui.crtSessions || []) if (low.includes(s.name.toLowerCase()) || low.includes(s.name.trim().replace(/\s+/g, '-').toLowerCase())) found.push({ where: 'SecureCRT, папка ' + (state.ui.crtDir || '?'), text: s.name + ' → ' + s.hostName });
  return found;
}
async function whereDialog(alias) {
  const h = state.hosts[alias] || {};
  const found = await findHostSources(alias);
  return modal((box, close) => {
    box.appendChild(el('div', 'od-title', 'Откуда хост «' + alias + '»'));
    box.appendChild(el('div', '', (h.hostName ? 'Адрес: ' + h.hostName : 'Адрес не задан: если его нет и в ssh-config, ssh получит имя «' + alias + '» как есть. Добавьте ansible_ssh_host в строку inventory и обновите хосты.') + ((h.aliasNames || []).length ? ' Другие имена: ' + h.aliasNames.join(', ') + '.' : ''))).style.cssText = 'font-size:12px';
    const pre = el('pre', 'mono', found.length ? found.map((f) => f.where + '\n    ' + f.text).join('\n') : 'Не нашёл ни в inventory, ни в ssh-config, ни среди сессий SecureCRT. Возможно, хост добавлен из другой папки inventory или из PuTTY / MobaXterm.');
    pre.style.cssText = 'background:var(--term);border:1px solid var(--line);border-radius:8px;padding:10px;margin:0;white-space:pre-wrap;word-break:break-all;user-select:text;font-size:12px;max-height:360px;overflow:auto';
    box.appendChild(pre);
    const row = el('div'); row.classList.add('od-foot');
    const c = el('button', 'btn', 'Закрыть'); c.onclick = () => close(); row.appendChild(c); box.appendChild(row);
  }, 760);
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
  const text = `Масок из правил: ${rules.length}. Knock добавится для: ${r.knockAdded.join(', ') || 'нет'}; уже настроен в вашем конфиге для: ${r.knockExisting.join(', ') || 'нет'}. Одиночных хостов: ${r.toAdd.length}; уже покрыто масками или дублями: ${r.skipped.length}. Файл целиком принадлежит приложению.`;
  if (!(await dialog({ title: 'Обновить ssh-конфиг Ops Deck (~/.ops-deck/ssh/managed)?', text: text + ' Ваш ~/.ssh/config не меняется: Ops Deck читает его первым, свой файл после него.', ok: 'Записать' }))) return;
  await sshConfigFile();
  await desktop.fs.writeFile(MANAGED, r.text, 'utf8');
  note('ssh-конфиг Ops Deck записан.');
}
function sshRulesDialog() {
  return new Promise((resolve) => {
    const wrap = el('div'); wrap.style.cssText = 'position:fixed;inset:0;background:var(--scrim);display:flex;justify-content:center;padding:70px 0 24px;z-index:80';
    const box = el('div'); box.style.cssText = 'width:760px;max-width:94%;height:fit-content;max-height:100%;overflow:auto;box-sizing:border-box;background:var(--box);border:1px solid var(--line3);border-radius:12px;padding:16px;display:flex;flex-direction:column;gap:10px';
    box.appendChild(el('div', 'od-title', 'SSH-правила по маскам'));
    box.appendChild(el('div', '', 'Одна маска на строку: маска | Опция=значение | … | knock=команда. В команде {host} заменится на адрес хоста. Пример: *.lab.test | User=ops | ProxyJump=pam | knock=knock {host} 7000 8000 9000. Knock добавляется только если в вашем конфиге его для этой маски ещё нет.')).style.cssText = 'color:var(--muted);line-height:1.5';
    const ta = el('textarea'); ta.value = state.ui.sshRulesText || ''; ta.rows = 10; ta.spellcheck = false; ta.setAttribute('aria-label', 'SSH-правила');
    ta.style.cssText = 'background:var(--term);border:1px solid var(--line2);border-radius:8px;color:var(--text);padding:10px;font:12px "JetBrains Mono",monospace;resize:vertical';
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
  if (!isWin) return note('PuTTY хранит сессии в реестре Windows. На Linux берутся ~/.putty/sessions, пока не поддержано.', 9000);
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
let brokerPollBusy = false;
const brokerInFlight = new Set();
const confirmQueue = [];
let confirmActive = false;
const askBadgeUpdaters = new Set();
function refreshAskBadges() { for (const fn of askBadgeUpdaters) { try { fn(); } catch (e) { /* ignore */ } } }
function runNextConfirm() {
  if (confirmActive) return;
  while (confirmQueue.length) {
    const entry = confirmQueue.shift();
    if (entry.cancelled) continue;
    confirmActive = true;
    entry.start(() => { confirmActive = false; runNextConfirm(); });
    return;
  }
}
function enqueueConfirm(entry) { confirmQueue.push(entry); runNextConfirm(); }
function blockBareButtonKeys(btn) {
  btn.type = 'button';
  btn.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && !e.ctrlKey && !e.metaKey) e.preventDefault();
  });
}
function confirmModLabel() { return isWin || !/mac/i.test(navigator.platform) ? 'Ctrl' : 'Cmd'; }
async function syncBrokerMcp() {
  if (!window.OpsCore.brokerMcpSource) return;
  try {
    const p = BROKER + '/mcp.js';
    const cur = await desktop.fs.readFile(p, 'utf8').catch(() => '');
    if (cur !== window.OpsCore.brokerMcpSource) {
      await desktop.fs.mkdir(BROKER, { recursive: true });
      await desktop.fs.writeFile(p, window.OpsCore.brokerMcpSource, 'utf8');
    }
  } catch (e) { /* ignore */ }
}
const grants = () => (state.ui.grants = state.ui.grants || []);
// The broker folder appears with the first Claude grant; create it here too, or user actions before that are lost.
function journal(line) { dbgLog('journal', line); desktop.fs.mkdir(BROKER, { recursive: true }).catch(() => {}).then(() => desktop.fs.appendFile(BROKER + '/journal.log', new Date().toISOString() + ' ' + line.replace(/\s+/g, ' ').slice(0, 600) + '\n', 'utf8')).catch(() => {}); }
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
async function sshArgsFor(alias) { return [...(await sshTarget(alias)), alias]; }
async function respond(id, obj) { await desktop.fs.writeFile(BROKER + '/responses/' + id + '.json', JSON.stringify({ id, ...obj }), 'utf8'); }
function confirmCommand(req, tags, reason) {
  return new Promise((resolve) => {
    const prod = tags.includes('prod');
    const desc = String((req && (req.description || req.reason)) || '').trim();
    const askTitle = 'Claude просит выполнить команду на ' + req.host;
    let settled = false;
    let closeUi = null;
    let focusUi = null;
    let untrack = () => {};
    const finish = (v) => {
      if (settled) return;
      settled = true;
      entry.cancelled = true;
      if (closeUi) closeUi();
      untrack();
      resolve(v);
    };
    const entry = {
      cancelled: false,
      start(onRelease) {
        if (settled) { onRelease(); return; }
        const wrap = el('div'); wrap.style.cssText = 'position:fixed;inset:0;background:var(--scrim);display:flex;justify-content:center;align-items:center;padding:24px 16px;z-index:120';
        // Long commands (heredocs, scripts): the box never grows past the viewport, the command scrolls inside, the buttons stay visible.
        const box = el('div'); box.tabIndex = -1; box.style.cssText = 'width:760px;max-width:calc(100vw - 32px);max-height:calc(100vh - 48px);box-sizing:border-box;background:var(--box);border:1px solid ' + (prod ? 'var(--err)' : 'var(--line3)') + ';border-radius:12px;box-shadow:0 24px 64px var(--shadow);padding:16px;display:flex;flex-direction:column;gap:10px;min-height:0;overflow:hidden;outline:none';
        const head = el('div'); head.style.cssText = 'display:flex;align-items:center;gap:8px;flex:0 0 auto';
        head.appendChild(el('div', 'od-title', 'Claude просит выполнить команду'));
        const qBadge = el('span', 'tag'); qBadge.style.cssText = 'margin-left:auto;display:none';
        head.appendChild(qBadge);
        box.appendChild(head);
        const h = el('div'); h.style.cssText = 'display:flex;align-items:center;gap:6px;flex-wrap:wrap;flex:0 0 auto';
        h.append(el('span', 'mono', req.host)); if (prod) h.appendChild(el('span', 'tag prod', 'prod')); box.appendChild(h);
        if (desc) {
          const dEl = el('div', '', desc);
          dEl.className = 'od-cmd-desc';
          dEl.style.cssText = 'color:var(--text);font-size:13.5px;line-height:1.45;background:var(--panel);border:1px solid var(--line);border-left:3px solid var(--accent);border-radius:6px;padding:8px 10px;max-height:120px;overflow-y:auto;white-space:pre-wrap;word-break:break-word;flex:0 0 auto';
          box.appendChild(dEl);
        }
        const pre = el('pre', 'mono', req.command);
        pre.style.cssText = 'background:var(--term);border:1px solid var(--line);border-radius:8px;padding:10px 12px;margin:0;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;user-select:text;font-size:13px;line-height:1.45;flex:0 1 auto;min-height:3em;max-height:min(42vh,360px);overflow-y:auto;overflow-x:auto;overscroll-behavior:contain';
        box.appendChild(pre);
        const nLines = String(req.command).split('\n').length;
        if (nLines > 12) { const ln = el('div', '', 'Команда: ' + nLines + ' строк, прокрутите поле, чтобы прочитать её целиком.'); ln.style.cssText = 'color:var(--muted);font-size:12px;flex:0 0 auto'; box.appendChild(ln); }
        const rEl = el('div', '', reason); rEl.style.cssText = 'color:var(--muted);font-size:12px;flex:0 0 auto'; box.appendChild(rEl);
        const row = el('div'); row.classList.add('od-foot'); row.style.cssText = 'flex:0 0 auto;align-items:center';
        const mod = confirmModLabel();
        const hint = el('span', '', mod + '+Enter: выполнить · ' + mod + '+Backspace: отклонить');
        hint.style.cssText = 'margin-right:auto;color:var(--faint);font-size:11.5px';
        const no = el('button', 'btn', 'Отклонить'); const yes = el('button', 'btn primary', 'Выполнить');
        blockBareButtonKeys(no); blockBareButtonKeys(yes);
        row.append(hint, no, yes); box.appendChild(row); wrap.appendChild(box); document.body.appendChild(wrap);

        // Do not steal focus from another application or auto-focus action buttons.
        // If Ops Deck is already focused, only blur the previous control so typing does not hit a hidden terminal or button.
        if (document.hasFocus() && document.activeElement && document.activeElement !== document.body && document.activeElement.blur) {
          try { document.activeElement.blur(); } catch (e) { /* ignore */ }
        }

        const openedAt = Date.now();
        let focusedAt = document.hasFocus() ? openedAt : 0;
        const onWinFocus = () => { focusedAt = Date.now(); };
        const onKeyDown = (e) => {
          const act = BRK.confirmKeyAction(e, { openedAt, focusedAt, now: Date.now(), hasFocus: document.hasFocus(), inTextInput: false });
          if (!act) return;
          e.preventDefault(); e.stopPropagation();
          finish(act === 'approve');
        };
        const updateBadge = () => {
          const more = Math.max(0, asks.size - 1);
          qBadge.style.display = more > 0 ? '' : 'none';
          if (more > 0) qBadge.textContent = 'Ещё в очереди: ' + more;
        };
        askBadgeUpdaters.add(updateBadge); updateBadge();
        window.addEventListener('focus', onWinFocus);
        document.addEventListener('keydown', onKeyDown, true);
        no.onclick = () => finish(false);
        yes.onclick = () => finish(true);
        focusUi = () => { try { box.focus({ preventScroll: true }); } catch (e) { /* ignore */ } };
        closeUi = () => {
          closeUi = null; focusUi = null;
          askBadgeUpdaters.delete(updateBadge);
          window.removeEventListener('focus', onWinFocus);
          document.removeEventListener('keydown', onKeyDown, true);
          wrap.remove();
          onRelease();
        };
      },
    };
    untrack = trackAsk({ title: askTitle, host: req.host, description: desc }, () => finish(false), () => { if (focusUi) focusUi(); });
    enqueueConfirm(entry);
  });
}
// ---- Claude → integrations (through the same request files as the host broker) ----
const claudeBranches = new Set(); // branches Claude created in this app session: "integration|project|branch"
async function publishIntegrations() {
  const list = IG.list(state).map((i) => ({ name: i.name, kind: i.kind, url: i.url, revoked: !!i.revoked, defaultFor: Object.values(state.projects || {}).filter((p) => p.integrations && p.integrations[i.kind] === i.id).map((p) => p.name) }));
  try { await desktop.fs.mkdir(BROKER, { recursive: true }); await desktop.fs.writeFile(BROKER + '/integrations.json', JSON.stringify(list, null, 1), 'utf8'); } catch (e) { permHint(e); }
}
function approveIntegration({ title, lines, message, remember }) {
  return new Promise((resolve) => {
    let settled = false;
    let closeUi = null;
    let focusUi = null;
    let untrack = () => {};
    const finish = (v) => {
      if (settled) return;
      settled = true;
      entry.cancelled = true;
      if (closeUi) closeUi();
      untrack();
      resolve(v);
    };
    const entry = {
      cancelled: false,
      start(onRelease) {
        if (settled) { onRelease(); return; }
        let released = false;
        const release = () => { if (released) return; released = true; onRelease(); };
        modal((box, close) => {
          const wrap = box.parentElement;
          if (wrap) { wrap.__sticky = true; wrap.__noEsc = true; }
          box.tabIndex = -1; box.style.outline = 'none';
          box.appendChild(el('div', 'od-title', title));
          const listWrap = el('div'); listWrap.style.cssText = 'display:flex;flex-direction:column;gap:6px;max-height:min(42vh,340px);overflow-y:auto;overscroll-behavior:contain';
          for (const l of lines) { const d = el('div', 'mono', l); d.style.cssText = 'background:var(--bg);border-radius:6px;padding:8px;word-break:break-all;font-size:12px;white-space:pre-wrap'; listWrap.appendChild(d); }
          box.appendChild(listWrap);
          let input = null;
          if (message !== undefined) { box.appendChild(el('div', 'tag', 'Сообщение коммита (можно изменить; ключ задачи не обязателен):')).style.margin = '10px 0 4px'; input = el('input'); input.value = message; input.style.width = '100%'; box.appendChild(input); }
          let sel = null;
          if (remember) { const r = el('div'); r.style.cssText = 'margin-top:10px;display:flex;gap:8px;align-items:center'; r.appendChild(el('span', 'tag', 'Запомнить для ' + (typeof remember === 'string' ? remember : 'этого репозитория и ветки') + ':')); sel = el('select'); for (const [v, t] of [['', 'нет, спрашивать каждый раз'], ['hour', 'на час'], ['day', 'на день'], ['week', 'на неделю'], ['forever', 'навсегда']]) sel.appendChild(new Option(t, v)); r.appendChild(sel); box.appendChild(r); }
          const row = el('div'); row.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;align-items:center;margin-top:12px';
          const mod = confirmModLabel();
          const hint = el('span', '', mod + '+Enter: разрешить · ' + mod + '+Backspace: отклонить');
          hint.style.cssText = 'margin-right:auto;color:var(--faint);font-size:11.5px';
          const no = el('button', 'btn', 'Отклонить'), yes = el('button', 'btn primary', 'Разрешить');
          blockBareButtonKeys(no); blockBareButtonKeys(yes);
          const submit = () => finish({ message: input ? input.value.trim() : undefined, remember: sel ? sel.value : '' });
          no.onclick = () => finish(null); yes.onclick = submit;
          row.append(hint, no, yes); box.appendChild(row);
          if (document.hasFocus() && document.activeElement && document.activeElement !== document.body && document.activeElement.blur) {
            try { document.activeElement.blur(); } catch (e) { /* ignore */ }
          }
          const openedAt = Date.now();
          let focusedAt = document.hasFocus() ? openedAt : 0;
          const onWinFocus = () => { focusedAt = Date.now(); };
          const onKeyDown = (e) => {
            const tag = e.target && e.target.tagName;
            const inText = tag === 'INPUT' || tag === 'TEXTAREA' || (e.target && e.target.isContentEditable);
            const act = BRK.confirmKeyAction(e, { openedAt, focusedAt, now: Date.now(), hasFocus: document.hasFocus(), inTextInput: inText });
            if (!act) return;
            e.preventDefault(); e.stopPropagation();
            if (act === 'approve') submit(); else finish(null);
          };
          window.addEventListener('focus', onWinFocus);
          document.addEventListener('keydown', onKeyDown, true);
          focusUi = () => { try { box.focus({ preventScroll: true }); } catch (e) { /* ignore */ } };
          closeUi = () => {
            closeUi = null; focusUi = null;
            window.removeEventListener('focus', onWinFocus);
            document.removeEventListener('keydown', onKeyDown, true);
            close(null);
            release();
          };
        }, 620).finally(release);
      },
    };
    untrack = trackAsk({ title: 'Claude просит подтверждение: ' + title }, () => finish(null), () => { if (focusUi) focusUi(); });
    enqueueConfirm(entry);
  });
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
  const isLocal = !req.host || req.host === 'local';
  if (isLocal && cfg().claudeLocalDocker === false) return deny('локальный Docker для Claude выключен в настройках');
  const known = isLocal ? '' : resolveHostLoose(req.host); const alias = isLocal ? '' : known || req.host;
  if (!isLocal && !BRK.findGrant(grants(), alias, Date.now()) && !BRK.findGrant(grants(), req.host, Date.now())) return deny('нет доступа к хосту «' + req.host + '»: сначала выдайте его в Ops Deck (host_list)');
  const a = req.args || {}; const host = state.hosts[alias] || { tags: [] }; const prod = (host.tags || []).includes('prod');
  const map = { ps: 'ps', logs: 'logs', stats: 'stats', inspect: 'inspect', images: 'images', start: 'start', stop: 'stop', restart: 'restart', pause: 'pause', unpause: 'unpause', exec: 'execCmd', rm: 'rm', prune: 'prune', compose_up: 'composeUp', compose_pull: 'composePull', compose_restart: 'composeRestart', compose_down: 'composeDown' };
  const kind = map[req.action]; if (!kind) return deny('неизвестное действие docker: ' + req.action);
  let argv; try { argv = DK.cmd(kind, { id: a.container, ids: a.container ? [a.container] : undefined, tail: Math.min(+a.tail || 200, 2000), since: a.since, command: a.command, project: a.project, what: a.what, follow: false }); } catch (e) { return deny('параметры: ' + e.message); }
  if (a.project !== undefined && !/^[\w.-]+$/.test(String(a.project))) return deny('имя проекта недопустимо');
  if (kind === 'stats') argv = DK.cmd('stats');
  const readOnly = DK.READ.includes(kind) || kind === 'execCmd' && false;
  if (!readOnly) {
    const always = ['execCmd', 'rm', 'prune', 'composeDown'].includes(kind);
    const line = (alias || 'этот компьютер') + ': ' + DK.shellLine(argv);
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
    if (ED.isSecretFile(rel) || /(^|[\\/])(\.vault[^\\/]*|[^\\/]*vault[^\\/]*\.ya?ml|cred|credentials?|\.ssh|[^\\/]*\.(pem|key|pfx|kdbx))([\\/]|$)/i.test(rel)) return deny('файлы с секретами для Claude недоступны');
    try { return respond(req.id, { status: 'ok', stdout: clip(await desktop.fs.readFile(joinP(repo.path, ...rel.split(/[\\/]/)), 'utf8'), 60000) }); } catch (e) { return deny('файл не читается'); }
  }
  if (act !== 'check' && act !== 'run') return deny('неизвестное действие ansible: ' + act);
  if (!pb) return deny('нет такого плейбука');
  const params = { playbook: pb.rel, inventory: inv ? inv.rel : '', limit: a.limit || '', tags: a.tags || [], skipTags: [], mode: act === 'run' ? 'run' : 'checkdiff', verbosity: Math.min(+a.verbosity || 0, 4), extraVars: a.extra_vars || {}, become: false };
  let argv; try { argv = AN.buildArgv(params); } catch (e) { return deny('параметры: ' + e.message); }
  const hs = AN.hostsForPolicy(invData, params.limit, (n) => (n && (state.hosts[n] || Object.values(state.hosts).find((h) => h.hostName === n))) || null, acfg().prodMarkers);
  const pol = AN.runPolicy(params, hs, claudeChecks.last, Date.now());
  if (act === 'run' && pol.needs.includes('check-or-type-prod')) return deny('на prod сначала нужен успешный check с теми же параметрами (action check)');
  const lines = ['Репозиторий: ' + repo.name, 'Команда: ' + AN.shellLine(argv), 'Хосты: ' + (hs.map((h) => h.name).slice(0, 12).join(', ') || (invData ? 'все из inventory' : 'неизвестно (inventory не найден, список определит ansible)')) + (pol.prod.length ? '  · PROD: ' + pol.prod.join(', ') : '')];
  if (act === 'run' && pol.needs.includes('nolimit')) lines.push('БЕЗ --limit: затронет все хосты inventory.');
  const cls = act === 'check' ? 'ansible_check' : pol.prod.length || pol.needs.includes('nolimit') ? null : 'ansible_run';
  const ok = await askClaudeOp(req, cls, repo.name, pb.rel + '|' + params.limit, act === 'check' ? 'Claude просит проверку Ansible (check)' : 'Claude просит РЕАЛЬНЫЙ запуск Ansible', lines, 'этого плейбука и этих хостов');
  if (!ok) return respond(req.id, { status: 'denied', reason: 'пользователь отклонил' });
  journal(`ANSIBLE ${act} ${AN.shellLine(argv)}`);
  const run = AN.wrap(await ansibleRunner(repo.path), argv, repo.path); const r = await runCmd(run.file, run.args, run.cwd ? { cwd: run.cwd } : undefined); const text = r.out + (r.err ? '\n' + r.err : ''); const res = AN.parseOutput(text);
  if (act === 'check') claudeChecks.last = { params: Object.assign({}, params, { mode: 'check' }), ok: res.finished && !res.failed, at: Date.now() };
  try { const h = await ansibleHistory(); h.push(AN.historyEntry(params, hs.map((x) => x.name), res, text, Date.now(), 'Claude')); await ansibleSaveHistory(h); } catch (e) { /* history is optional */ }
  return respond(req.id, { status: 'ok', stdout: JSON.stringify({ finished: res.finished, failed: res.failed, changed: res.changed, recap: res.recap, errors: res.errors.slice(0, 20) }, null, 1) + '\n\n' + clip(text, 20000) });
}
async function handleRequestObj(req) {
  if (!req || !req.id || !/^[\w-]+$/.test(req.id)) return;
  if (req.kind === 'integration') return handleIntegrationRequest(req);
  if (req.kind === 'docker') return handleDockerRequest(req);
  if (req.kind === 'ansible') return handleAnsibleRequest(req);
  if (String(req.host).startsWith('-')) return respond(req.id, { status: 'denied', reason: 'недопустимое имя хоста' });
  const known = resolveHostLoose(req.host);
  const grantOnly = !known && BRK.findGrant(grants(), req.host, Date.now());
  if (!known && !grantOnly) {
    const isMask = grants().some((g) => g.pattern === req.host);
    const why = isMask ? '«' + req.host + '»: это маска доступа, а не хост. Укажите конкретный хост: список подходящих есть в host_list (matching_hosts).' : 'хост не найден в inventory приложения';
    journal(`DENY ${req.host}: ${why}`); return respond(req.id, { status: 'denied', reason: why });
  }
  const alias = known || req.host; req.host = alias;
  const host = state.hosts[alias] || { tags: [] };
  const d = BRK.decide({ grants: grants(), alias: req.host, command: req.command, tags: host.tags || [] });
  if (d.action === 'deny') { journal(`DENY ${req.host}: ${req.command}, ${d.reason}`); return respond(req.id, { status: 'denied', reason: d.reason }); }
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
async function handleRequest(file) {
  const path = BROKER + '/requests/' + file;
  let req; try { req = JSON.parse(await desktop.fs.readFile(path, 'utf8')); } catch (e) { return; }
  await desktop.fs.rm(path, { force: true }).catch(() => {});
  return handleRequestObj(req);
}
async function pollBroker() {
  if (brokerPollBusy || !state.ui.brokerOn) return;
  brokerPollBusy = true;
  try {
    const files = (await desktop.fs.readdir(BROKER + '/requests').catch(() => []))
      .filter((f) => f.isFile && f.name.endsWith('.json') && !brokerInFlight.has(f.name));
    const batch = [];
    for (const f of files) {
      brokerInFlight.add(f.name);
      const path = BROKER + '/requests/' + f.name;
      let req = null;
      try { req = JSON.parse(await desktop.fs.readFile(path, 'utf8')); } catch (e) { /* incomplete write, retry next tick */ }
      if (req) {
        await desktop.fs.rm(path, { force: true }).catch(() => {});
        batch.push({ name: f.name, req });
      } else {
        brokerInFlight.delete(f.name);
      }
    }
    batch.sort((a, b) => (Number(a.req.ts) || 0) - (Number(b.req.ts) || 0));
    for (const item of batch) {
      handleRequestObj(item.req)
        .catch((e) => dbgLog('broker', 'request error: ' + ((e && e.message) || e)))
        .finally(() => brokerInFlight.delete(item.name));
    }
  } finally { brokerPollBusy = false; }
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
async function installBrokerAgy() {
  const ok = await dialog({ title: 'Подключить Antigravity CLI к брокеру?', text: 'Будет записан файл ~/.ops-deck/broker/mcp.js и выполнена команда «agy mcp add ops-deck-broker». Antigravity получит те же инструменты брокера (хосты, GitLab, Jira, GitHub, Docker, Ansible) по вашим правилам доступа и с подтверждением на prod.', ok: 'Подключить' });
  if (!ok) return;
  await desktop.fs.mkdir(BROKER, { recursive: true });
  await desktop.fs.writeFile(BROKER + '/mcp.js', window.OpsCore.brokerMcpSource, 'utf8');
  const home = ((await resolveHome()) || '').replace(/[\\/]+$/, '');
  const mcpPath = isWin ? home + '\\.ops-deck\\broker\\mcp.js' : home + '/.ops-deck/broker/mcp.js';
  const r = await agyRun(['mcp', 'add', 'ops-deck-broker', '--', 'node', mcpPath], 20000);
  const first = !state.ui.brokerOn; state.ui.brokerOn = true; state.ui.brokerAgyOn = true; save(); await publishGrants(); if (first) window.dispatchEvent(new Event('ops-broker-on'));
  note('Брокер подключён к Antigravity. ' + (firstLine(r.out) || firstLine(r.err) || 'Перезапустите agy, чтобы он увидел инструменты.'), 12000);
}
function grantDialog(prefillPattern) {
  return new Promise((resolve) => {
    const wrap = el('div'); wrap.style.cssText = 'position:fixed;inset:0;background:var(--scrim);display:flex;justify-content:center;padding-top:60px;z-index:' + (++zTop) + '';
    const box = el('div'); box.style.cssText = 'width:640px;max-width:94%;height:fit-content;max-height:86vh;overflow:auto;background:var(--box);border:1px solid var(--line3);border-radius:12px;padding:16px;display:flex;flex-direction:column;gap:10px';
    const render1 = () => {
      box.textContent = '';
      box.appendChild(el('div', 'od-title', 'Доступ Claude к хостам'));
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
      const host = el('input'); host.placeholder = 'хост или маска, напр. *.lab.test'; host.value = prefillPattern || ''; host.setAttribute('aria-label', 'Хост или маска');
      const mode = el('select'); for (const [v, l] of [['ro', 'только чтение'], ['rw', 'чтение и запись']]) { const o = el('option', '', l); o.value = v; mode.appendChild(o); }
      const dur = el('select'); for (const [v, l] of [['3600000', '1 час'], ['28800000', '8 часов'], ['86400000', 'сутки'], ['0', 'пока не отзову']]) { const o = el('option', '', l); o.value = v; dur.appendChild(o); }
      for (const i of [host, mode, dur]) i.style.cssText = 'background:var(--raise);border:1px solid var(--line2);border-radius:6px;color:var(--text);padding:7px 8px';
      const add = el('button', 'btn primary', 'Выдать');
      add.onclick = async () => { const p = host.value.trim(); if (!p) return; state.ui.grants = grants().filter((y) => y.pattern !== p); /* a new grant for the same host replaces the old one (ro -> rw and back), never two at once */ grants().push({ pattern: p, mode: mode.value, expires: +dur.value ? Date.now() + +dur.value : 0, confirmEach: false }); save(); await publishGrants(); journal(`GRANT ${p} ${mode.value}`); render1(); };
      form.append(host, mode, dur, add); box.appendChild(form);
      const row = el('div'); row.style.cssText = 'display:flex;gap:8px;justify-content:space-between;flex-wrap:wrap;margin-top:6px';
      const left = el('div'); left.classList.add('bar');
      const inst = el('button', 'btn', state.ui.brokerOn ? 'Переустановить для Claude' : 'Подключить Claude'); inst.onclick = installBroker;
      const instAgy = el('button', 'btn', state.ui.brokerAgyOn ? 'Переустановить для Antigravity' : 'Подключить Antigravity'); instAgy.onclick = installBrokerAgy;
      left.append(inst, instAgy);
      const close = el('button', 'btn', 'Закрыть'); close.onclick = () => { wrap.remove(); resolve(); };
      row.append(left, close); box.appendChild(row);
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
      box.appendChild(el('div', 'od-title', 'Расход токенов (по локальной истории Claude)'));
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
          const track = el('span'); track.style.cssText = 'flex:1;height:8px;background:var(--panel2,var(--raise));border-radius:4px;overflow:hidden';
          const fill = el('span'); fill.style.cssText = 'display:block;height:100%;width:' + Math.min(100, w) + '%;background:var(--accent,var(--accent))'; track.appendChild(fill);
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
      box.appendChild(el('div', 'od-title', 'Интеграции'));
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
          if (mine.length && (await confirmBox('Удалить и запомненные разрешения?', ['Для «' + i.name + '» запомнено разрешений Claude: ' + mine.length + '.', 'Без токена они всё равно не сработают, но после нового токена снова начнут действовать, если их оставить.', '', '«Отмена», оставить их.'], 'Удалить разрешения'))) state.ui.pushGrants = (state.ui.pushGrants || []).filter((g) => g.integration !== i.id);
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
    box.appendChild(el('div', 'od-title', title));
    const t = el('div', '', 'Какая интеграция используется по умолчанию. Если не выбрано, берётся единственная этого вида, а при нескольких приложение спросит.'); t.style.cssText = 'font-size:12px;color:var(--muted);margin:4px 0 8px;line-height:1.5'; box.appendChild(t);
    for (const k of Object.keys(IG.KINDS)) {
      const opts = IG.list(state, k); const row = el('div', 'row'); row.appendChild(el('span', 'name', IG.KINDS[k].title));
      const sel = el('select'); sel.appendChild(new Option('(не выбрано)', ''));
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
async function gitlabDialog(startId, pre) {
  const lab = IG.list(state, 'gitlab').filter((i) => !i.revoked);
  if (!lab.length) { note('Сначала добавьте GitLab: Меню → Интеграции.', 9000); return integrationsDialog(); }
  return modal((box, close) => {
    let id = (startId && state.integrations[startId]) ? startId : lab[0].id, tab = (pre && pre.tab) || 'pipes', project = (pre && pre.project) || '', ref = (pre && pre.ref) || '', pipeline = null, job = null, file = null, tree = [], treePath = '';
    const body = el('div'); body.style.cssText = 'display:flex;flex-direction:column;gap:8px;max-height:70vh;overflow:auto';
    const stTag = (s) => { const t = el('span', 'tag', s); const c = /fail|error|cancel/i.test(s) ? 'var(--err)' : /success|passed|online/i.test(s) ? 'var(--accent)' : /running|pending|created|manual/i.test(s) ? 'var(--warn)' : ''; if (c) t.style.color = c; return t; };
    const msg = (t, err) => { const d = el('div', 'tag', t); if (err) d.style.color = 'var(--err)'; return d; };
    const row = (...kids) => { const r = el('div', 'row'); r.append(...kids); return r; };
    const btn = (t, f, cls) => { const b = el('button', 'btn' + (cls ? ' ' + cls : ''), t); b.onclick = f; return b; };
    const draw = async () => {
      box.textContent = ''; body.textContent = '';
      box.appendChild(el('div', 'od-title', 'GitLab'));
      const top = el('div'); top.style.cssText = 'display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:8px 0';
      if (lab.length > 1) { const s = el('select'); for (const i of lab) s.appendChild(new Option(i.name, i.id)); s.value = id; s.onchange = () => { id = s.value; project = ''; pipeline = job = file = null; draw(); }; top.appendChild(s); }
      for (const [k, t] of [['pipes', 'Пайплайны'], ['files', 'Файлы'], ['runners', 'Раннеры'], ['mrs', 'Merge requests']]) { const tb = btn(t, () => { tab = k; draw(); }, tab === k ? 'on' : ''); if (tab === k) tb.style.cssText = 'border-color:var(--accent,var(--accent));color:var(--accent,var(--accent))'; top.appendChild(tb); }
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
        const pre = el('pre', 'mono'); pre.style.cssText = 'background:var(--bg);border-radius:6px;padding:8px;font-size:12px;white-space:pre-wrap;max-height:55vh;overflow:auto'; pre.textContent = r.ok ? r.data : 'Не удалось: ' + r.error; body.appendChild(pre); pre.scrollTop = pre.scrollHeight; return;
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
        const ta = el('textarea'); ta.value = file.text; ta.style.cssText = 'width:100%;height:50vh;font-family:monospace;font-size:12px;background:var(--bg);color:inherit;border:1px solid var(--line2);border-radius:6px;padding:8px'; body.appendChild(ta);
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
function pickFrom(title, items, opts = {}) {
  // A list of hosts is shown like the «Хосты» list: groups, open tabs first, quick search.
  if (opts.hosts && items.some((x) => state.hosts[x])) return pickHost(title, { extra: items.filter((x) => !state.hosts[x]) });
  const open = opts.hosts ? new Set((window.__tabs || []).map((t) => t.sshAlias).filter(Boolean)) : new Set();
  const ordered = open.size ? [...items.filter((x) => open.has(x)), ...items.filter((x) => !open.has(x))] : items.slice();
  return modal((box, close) => {
    box.appendChild(el('div', 'od-title', title));
    let q = null;
    if (opts.search !== false && ordered.length > 6) { q = el('input'); q.placeholder = 'Поиск' + (open.size ? '. Открытые вкладки наверху' : ''); q.setAttribute('aria-label', 'Поиск'); box.appendChild(q); }
    const pl = el('div', 'panel'); pl.style.cssText = 'max-height:56vh;overflow:auto'; box.appendChild(pl);
    const draw = () => {
      pl.textContent = ''; const f = q ? q.value.trim().toLowerCase() : ''; let first = null; let shown = 0;
      for (const it of ordered) {
        if (f && !it.toLowerCase().includes(f)) continue;
        const r = el('div', 'row host'); r.style.cursor = 'pointer'; const nm = el('span', '', it); nm.style.flex = '1'; r.appendChild(nm);
        if (open.has(it)) r.appendChild(el('span', 'tag', 'открыт'));
        r.onclick = () => close(it); pl.appendChild(r); first = first || it; shown++;
      }
      if (!shown) { const e = el('div', 'od-sub', 'Ничего не найдено'); e.style.padding = '10px'; pl.appendChild(e); }
      draw.first = first;
    };
    draw();
    if (q) { q.oninput = draw; q.onkeydown = (e) => { if (e.key === 'Enter' && draw.first) close(draw.first); }; setTimeout(() => q.focus(), 0); }
    const ft = el('div', 'od-foot'); const c = el('button', 'btn', 'Отмена'); c.onclick = () => close(null); ft.appendChild(c); box.appendChild(ft);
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
      box.appendChild(el('div', 'od-title', 'Сводка времени'));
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
        const key = el('input'); key.value = r.key; key.placeholder = 'PROJ-123'; key.style.width = '110px'; key.disabled = !!r.pub; key.onchange = () => { r.key = key.value.trim().toUpperCase(); edit(); refresh(); };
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
          b2.textContent = ''; b2.appendChild(el('div', 'od-title', 'Журнал публикаций'));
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
  const project = await dialog({ title: 'Динамика бэклога', text: 'Ключ проекта Jira (например PROJ). За 6 месяцев: сколько задач создано и закрыто и сколько их остаётся открытыми на конец месяца.', value: state.ui.jiraProject || '', ok: 'Посчитать' });
  if (!project) return; state.ui.jiraProject = project.trim().toUpperCase(); save();
  const months = []; const now = new Date(); for (let i = 5; i >= 0; i--) { const d = new Date(now.getFullYear(), now.getMonth() - i, 1); const e = new Date(d.getFullYear(), d.getMonth() + 1, 1); months.push([WD.localDay(d.getTime()), WD.localDay(e.getTime())]); }
  return modal((box, close) => {
    box.appendChild(el('div', 'od-title', 'Динамика бэклога · ' + state.ui.jiraProject));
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
        const mid = el('span'); mid.append(bar(r.created, 'var(--warn)'), el('span', 'n', 'создано ' + r.created)); const mid2 = el('span'); mid2.append(bar(r.resolved, '#3ecfb0'), el('span', 'n', 'закрыто ' + r.resolved));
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
      box.appendChild(el('div', 'od-title', 'Локальные модели (Ollama)'));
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
      const opts = (sel, cur) => { sel.appendChild(el('option', '', '(не выбрана)')).value = ''; for (const m of models || []) { const o = el('option', '', m.name); o.value = m.name; sel.appendChild(o); } sel.value = cur || ''; };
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
  // Where the app can update itself, ask the updater (the same latest*.yml it would install from); otherwise the GitHub API.
  if (desktop.update) {
    const sup = await desktop.update.support().catch(() => ({ ok: false }));
    if (sup.ok) {
      try {
        const r = await desktop.update.check();
        state.ui.lastUpdateCheck = Date.now();
        const res = r.available ? { state: 'newer', tag: 'v' + r.version, url: 'https://github.com/' + UPD.REPO + '/releases/tag/v' + r.version, text: 'Доступна версия v' + r.version + ' (у вас ' + APP_VERSION + ').' } : { state: 'current', text: 'Установлена актуальная версия ' + APP_VERSION + '.' };
        state.ui.updateInfo = res.state === 'newer' ? res : null; save(); paintUpd();
        if (manual || res.state === 'newer') note(res.text + (res.state === 'newer' ? ' Обновить: «Настройки → Обновления и первый запуск → Обновить».' : ''), 15000);
        return res;
      } catch (e) { /* no update data for this platform yet: the GitHub API below */ }
    }
  }
  let rel = null, err = '';
  try { const r = await fetch(UPD.releaseUrl(), { headers: { Accept: 'application/vnd.github+json' } }); if (r.status === 404) rel = null; else if (r.ok) rel = await r.json(); else err = 'HTTP ' + r.status; }
  catch (e) {
    const r = await runCmd('curl', ['-sS', '-m', '15', '-H', 'Accept: application/vnd.github+json', UPD.releaseUrl()]);
    const j = tryJson(r.out); if (j && j.tag_name) rel = j; else if (!j) err = firstLine(r.err) || 'нет связи с GitHub';
  }
  state.ui.lastUpdateCheck = Date.now(); save();
  if (err) { if (manual) note('Проверка обновлений не удалась: ' + err); return { state: 'error', text: err }; }
  const res = UPD.evaluate(APP_VERSION, rel);
  state.ui.updateInfo = res.state === 'newer' ? res : null; save(); paintUpd();
  if (manual || res.state === 'newer') note(res.text + (res.state === 'newer' ? ' Обновить: «Настройки → Обновления и первый запуск → Обновить».' : ''), 15000);
  return res;
}
/* ---------- in-app update: download (only the changed blocks where the format allows), then restart into the new version ---------- */
let updState = null; // { phase: 'download' | 'ready' | 'error', percent, version, message }
const updPainters = new Set();
const paintUpd = () => { for (const f of [...updPainters]) { try { f(); } catch (e) { updPainters.delete(f); } } };
function onUpdateEvent(ev) {
  if (ev.type === 'progress') updState = { phase: 'download', percent: ev.percent || 0 };
  else if (ev.type === 'downloaded') updState = { phase: 'ready', version: ev.version };
  else if (ev.type === 'error') updState = { phase: 'error', message: ev.message };
  if (ev.type === 'progress') setTaskProgress((ev.percent || 0) / 100); else if (ev.type === 'error') { setTaskProgress(1, 'error'); setTimeout(() => setTaskProgress(-1), 5000); } else setTaskProgress(-1);
  paintUpd();
}
const releasePage = () => (state.ui.updateInfo && state.ui.updateInfo.url) || 'https://github.com/Torivald/ops-deck/releases/latest';
async function runUpdate() {
  if (!desktop.update) return openUrl(releasePage());
  const sup = await desktop.update.support().catch((e) => ({ ok: false, why: e.message }));
  if (!sup.ok) { note(sup.why + ' Открываю страницу релиза.', 15000); return openUrl(releasePage()); }
  if (updState && updState.phase === 'ready') return installUpdate();
  if (updState && updState.phase === 'download') return;
  updState = { phase: 'download', percent: 0 }; paintUpd();
  try {
    const r = await desktop.update.check();
    if (!r.available) { updState = null; paintUpd(); return note('У вас последняя версия.', 6000); }
    await desktop.update.download();
    updState = { phase: 'ready', version: r.version }; paintUpd();
    await installUpdate();
  } catch (e) {
    updState = { phase: 'error', message: e.message }; paintUpd();
    note('Обновление не удалось: ' + e.message + '. Установщик можно скачать со страницы релиза.', 15000);
  }
}
async function installUpdate() {
  if (!(await closeGuard('update'))) { note('Обновление скачано и будет предложено снова: «Настройки → Обновления».', 8000); return; }
  await desktop.update.install();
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
  // [category, icon, [[key, title, search words], ...]]: one entry in a category means the category name is the item
  const SECTIONS = [
    ['Внешний вид', 'sun', [['look', 'Тема, скины и оформление', 'тема скин светлая тёмная киберпанк cyberpunk dnd матрица liquid glass vscode telegram discord акцент цвет кнопки углы обои фон масштаб плотность монитор 4k шрифт']]],
    ['Разделы', 'layout', [['modes', 'Разделы и расположение', 'разделы режимы docker ansible репозитории файлы журнал переключатель сверху слева']]],
    ['Терминал и шрифты', 'type', [['term', 'Шрифты консоли и редактора', 'шрифт консоль терминал редактор размер палитра цвета jetbrains cascadia fira контраст']]],
    ['Claude', 'sparkle', [['claudeopt', 'Запуск и сессии', 'worktree ветка сессия docker локально'], ['providers', 'Провайдеры', 'провайдер токен api endpoint'], ['manager', 'Менеджер Claude', 'mcp skills плагины claude.md'], ['local', 'Локальные модели', 'ollama модель gpu']]],
    ['Доступ и безопасность', 'shield', [['grants', 'Доступ Claude к хостам', 'доступ брокер хост права'], ['security', 'Защита данных', 'секреты пароли токены редактор логи маска'], ['perms', 'Разрешения приложения', 'разрешения полный доступ уведомления']]],
    ['Интеграции', 'plug', [['int', 'Подключения', 'jira gitlab github токен'], ['worklog', 'Сводка времени', 'ворклог время tempo']]],
    ['Уведомления', 'bell', [['notify', 'Уведомления', 'уведомления claude ждёт ответа завершил']]],
    ...(desktop.shell ? [['Система', 'monitor', [['system', 'Трей, ссылки и запуск', 'трей значок горячая клавиша автозапуск при входе ссылки opsdeck протокол сон jump list секреты шифрование падения отчёт']]]] : []),
    ['Дополнительно', 'dots', [['general', 'Обновления и первый запуск', 'обновление версия мастер'], ['hosts', 'Импорт и ssh-конфиг', 'импорт ssh config inventory securecrt putty журнал'], ['vscode', 'VS Code', 'vscode remote'], ['components', 'Компоненты', 'git docker ansible установка'], ['about', 'О приложении', 'версия репозиторий']]],
  ];
  const flat = SECTIONS.flatMap(([, , l]) => l);
  return new Promise((resolve) => {
    const wrap = el('div', 'od-scrim'); wrap.style.zIndex = ++zTop; wrap.style.paddingTop = 'min(6vh,56px)';
    const win = el('div', 'set-win');
    const nav = el('div', 'set-nav');
    const pane = el('div', 'set-pane');
    const closeAll = () => { wrap.remove(); resolve(); };
    wrap.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeAll(); });
    wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) closeAll(); });
    let cur = flat.some(([k]) => k === startSection) ? startSection : (state.ui.settingsSection && flat.some(([k]) => k === state.ui.settingsSection) ? state.ui.settingsSection : 'look');
    const items = {};
    const head = (t, sub) => { pane.appendChild(el('h2', '', t)); if (sub) pane.appendChild(el('div', 'sub', sub)); };
    const btnRow = (list) => { const r = el('div'); r.classList.add('bar'); for (const [t, f, cls] of list) { const b = el('button', 'btn' + (cls ? ' ' + cls : ''), t); b.onclick = f; r.appendChild(b); } pane.appendChild(r); return r; };
    const action = (title, hint, label, f) => { const r = el('div', 'set-item'); const t = el('div', 't'); t.appendChild(el('div', '', title)); t.appendChild(el('div', 'h', hint)); const b = el('button', 'btn', label); b.onclick = f; r.append(t, b); pane.appendChild(r); };
    const embedded = (fn) => { pane.__reopen = () => show(cur); embed(pane, fn); };
    // a row of option cards: choice('Тема', [[value, title, hint]], current, (value) => ...)
    const choice = (title, opts, current, onPick, hint) => {
      pane.appendChild(el('div', '', title)).style.cssText = 'font-weight:600;margin-top:6px'; if (hint) pane.appendChild(el('div', 'sub', hint));
      const g = el('div', 'opt-grid');
      for (const [v, t, h] of opts) { const b = el('button', 'opt' + (String(v) === String(current) ? ' on' : '')); b.appendChild(el('span', '', t)); if (h) b.appendChild(el('span', 's', h)); b.onclick = () => { onPick(v); show(cur); }; g.appendChild(b); }
      pane.appendChild(g);
    };
    const monoSample = () => { const t = termTheme(); const box = el('div', 'mono'); box.style.cssText = 'background:' + t.background + ';color:' + t.foreground + ';border:1px solid var(--line2);border-radius:var(--r);padding:10px 12px;line-height:1.5;font-size:' + DZ.clampSize(D().term.size) + 'px;font-family:' + DZ.monoCss(D().term.family); const line = (parts) => { const d = el('div'); for (const [c, tx] of parts) { const sp = el('span', '', tx); if (c) sp.style.color = t[c]; d.appendChild(sp); } box.appendChild(d); }; line([['green', 'user@prod-web-01'], ['', ':'], ['blue', '~/deploy'], ['', '$ systemctl status nginx']]); line([['green', '● active (running)'], ['brightBlack', '  since Mon 2026-12-07 09:12']]); line([['red', 'error: '], ['yellow', 'worker 3 exited (code 1)'], ['', '  0123456789 {}[]()  O0 l1I']]); return box; };
    function show(key) {
      cur = key; state.ui.settingsSection = key; for (const [k, b] of Object.entries(items)) b.classList.toggle('on', k === key);
      pane.textContent = ''; pane.__reopen = null;
      if (key === 'look') {
        head('Тема, скины и оформление', 'Тёмная тема Ops Deck стоит по умолчанию. Выберите готовый скин или настройте акцентный цвет, форму кнопок, текстуру и обои как в Telegram и Discord. Масштаб запоминается отдельно для каждого монитора.');
        const renderThemes = (parent) => {
          parent.appendChild(el('div', '', 'Тема оформления')).style.cssText = 'font-weight:600;margin-top:6px';
          const g = el('div', 'theme-grid');
          const curT = D().theme;
          const addCard = (id, name, hint, colors) => {
            const b = el('button', 'theme-card' + (curT === id ? ' on' : ''));
            b.appendChild(el('span', 'tn', name));
            if (hint) b.appendChild(el('span', 'th', hint));
            const bar = el('span', 'theme-bar');
            for (const c of colors) { const i = el('i'); i.style.background = c; bar.appendChild(i); }
            b.appendChild(bar);
            b.onclick = () => { setD({ theme: id }); show(cur); };
            g.appendChild(b);
          };
          addCard('auto', 'Как в системе', 'следует за Windows или Linux', [DZ.THEMES.dark['--bg'], DZ.THEMES.dark['--accent'], DZ.THEMES.light['--bg'], DZ.THEMES.light['--accent']]);
          for (const tm of DZ.THEME_LIST) {
            const v = DZ.THEMES[tm.id];
            addCard(tm.id, tm.name, tm.hint, [v['--bg'], v['--panel'], v['--accent'], v['--ok']]);
          }
          parent.appendChild(g);
        };
        renderThemes(pane);
        pane.appendChild(el('div', '', 'Акцентный цвет')).style.cssText = 'font-weight:600;margin-top:8px';
        pane.appendChild(el('div', 'sub', 'Перекрывает основной цвет кнопок, вкладок и выделения с автоматической проверкой контраста.'));
        {
          const row = el('div', 'acc-row');
          const curA = D().accent || 'theme';
          for (const a of DZ.ACCENTS) {
            const b = el('button', 'acc-dot' + (curA === a.id ? ' on' : ''));
            b.title = a.name; b.setAttribute('aria-label', a.name);
            b.style.background = a.color || 'conic-gradient(#4cc9b0,#fcee0a,#ff2a6d,#6b7cff,#4cc9b0)';
            b.onclick = () => { setD({ accent: a.id }); show(cur); };
            row.appendChild(b);
          }
          pane.appendChild(row);
        }
        choice('Форма кнопок и углов', DZ.SHAPES.map((s) => [s.id, s.name, s.hint]), D().shape || 'theme', (v) => setD({ shape: v }));
        choice('Фон и текстура', DZ.BACKGROUNDS.map((b) => [b.id, b.name, b.hint]), D().bgfx || 'theme', (v) => setD({ bgfx: v }));
        {
          pane.appendChild(el('div', '', 'Обои и прозрачность панелей')).style.cssText = 'font-weight:600;margin-top:6px';
          const wr = el('div', 'bar');
          const wi = el('input'); wi.style.flex = '1'; wi.placeholder = 'путь к картинке (png, jpg, webp) или пусто'; wi.value = D().bgImage || '';
          wi.onchange = () => { setD({ bgImage: wi.value.trim() }); show(cur); };
          const wb = el('button', 'btn', '::files Выбрать обои…');
          wb.onclick = async () => { const f = await pickFile({ title: 'Обои для Ops Deck', filters: [{ name: 'Изображения', extensions: ['png', 'jpg', 'jpeg', 'webp'] }] }); if (!f) return; setD({ bgImage: f }); show(cur); };
          const wc = el('button', 'btn', 'Убрать');
          wc.onclick = () => { setD({ bgImage: '' }); show(cur); };
          wr.append(wi, wb, wc); pane.appendChild(wr);
          const pr = el('div', 'bar'); pr.style.marginTop = '4px';
          const curOp = Number(D().panelOpacity ?? 84);
          pr.appendChild(el('span', 'sub', 'Плотность панелей: ' + curOp + '%'));
          const sl = el('input'); sl.type = 'range'; sl.min = '55'; sl.max = '98'; sl.value = String(curOp); sl.style.cssText = 'flex:1;max-width:240px;min-height:auto;padding:0;border:0;background:transparent';
          sl.oninput = () => { setD({ panelOpacity: Number(sl.value) }); pr.firstChild.textContent = 'Плотность панелей: ' + sl.value + '%'; };
          const rst = el('button', 'btn small ghost', 'Сбросить оформление');
          rst.onclick = () => { setD({ theme: 'dark', accent: 'theme', shape: 'theme', bgfx: 'theme', bgImage: '', panelOpacity: 84 }); show(cur); };
          pr.append(sl, rst); pane.appendChild(pr);
        }
        choice('Масштаб интерфейса', DZ.SCALES.map((v) => [v, v + '%', v === DZ.suggestScale(display.width) ? 'предложено' : '']), curScale(), (v) => setScale(v), 'Для монитора ' + display.id + ': ' + display.width + ' на ' + display.height + ' логических пикселей, масштаб системы ' + Math.round((display.factor || 1) * 100) + '%. Горячие клавиши: Ctrl+Плюс, Ctrl+Минус, Ctrl+0.');
        choice('Плотность', [['auto', 'Авто', 'компактная до FullHD, просторная выше'], ['compact', 'Компактная', 'больше строк на экране'], ['spacious', 'Просторная', 'крупнее отступы']], D().density, (v) => setD({ density: v }));
        choice('Расположение разделов', [['top', 'Сверху', 'переключатель в верхней панели'], ['rail', 'Колонка слева', 'значки как в VS Code'], ['side', 'В боковой панели', 'Хосты и Claude, остальное в меню']], D().nav, (v) => setD({ nav: v }));
        choice('Шрифт интерфейса', [['inter', 'Inter', 'встроен в приложение'], ['system', 'Системный', 'Segoe UI или шрифт системы']], D().uiFont, (v) => setD({ uiFont: v }));
      } else if (key === 'modes') {
        head('Разделы', 'Хосты и Claude есть всегда. Остальное можно включить: раздел появится в переключателе и откроется на всю рабочую область, а Claude останется доступен кнопкой справа.');
        for (const m of DZ.MODES.filter((x) => !x.fixed)) toggleRow(pane, m.title, { docker: 'Контейнеры, логи, нагрузка, compose', ansible: 'Плейбуки, check, запуск, история', repos: 'Просмотр и правка файлов репозитория', files: 'Компьютер и хост рядом', journal: 'Что запускали вы и Claude' }[m.id], () => DZ.enabledModes(D().modes).some((x) => x.id === m.id), (v) => { const cur2 = new Set(D().modes); if (v) cur2.add(m.id); else cur2.delete(m.id); setD({ modes: [...cur2] }); });
      } else if (key === 'term') {
        head('Шрифты консоли и редактора', 'Консоль, редактор и интерфейс настраиваются отдельно. Лигатуры выключены: знаки в командах выглядят так, как их печатали.');
        const fonts = Object.entries(DZ.MONO).map(([v, f]) => [v, f.name, '']);
        const num = (label, get, set) => { const r = el('label'); r.style.cssText = 'display:flex;flex-direction:column;gap:4px;max-width:160px'; r.appendChild(el('span', '', label)); const i = el('input'); i.type = 'number'; i.min = 9; i.max = 26; i.value = get(); i.onchange = () => { set(DZ.clampSize(i.value)); show(cur); }; r.appendChild(i); return r; };
        choice('Шрифт консоли', fonts, D().term.family, (v) => setD({ term: { ...D().term, family: v } }));
        pane.appendChild(num('Размер консоли', () => D().term.size, (v) => setD({ term: { ...D().term, size: v } })));
        choice('Шрифт редактора', fonts, D().edit.family, (v) => setD({ edit: { ...D().edit, family: v } }));
        pane.appendChild(num('Размер редактора', () => D().edit.size, (v) => setD({ edit: { ...D().edit, size: v } })));
        const pals = [['auto', 'Как у темы', 'Ops Deck']].concat(Object.values(DZ.PALETTES).filter((p) => p.id !== 'opslight' || true).map((p) => [p.id, p.name, '']));
        pane.appendChild(el('div', '', 'Цвета консоли')).style.cssText = 'font-weight:600;margin-top:6px';
        pane.appendChild(el('div', 'sub', 'Все 16 цветов проверены на контраст не ниже 4.5 к 1 относительно фона консоли, поэтому диффы и подсказки Claude читаются в любой палитре.'));
        const g = el('div', 'opt-grid');
        for (const [v, t, h] of pals) { const b = el('button', 'opt' + (D().palette === v ? ' on' : '')); b.appendChild(el('span', '', t)); if (h) b.appendChild(el('span', 's', h)); const pal = DZ.paletteFor(v === 'auto' ? termPaletteId() : v); const sw = el('span', 'swatch'); for (const k of ['red', 'green', 'yellow', 'blue', 'magenta', 'cyan']) { const i = el('i'); i.style.background = pal.theme[k]; sw.appendChild(i); } sw.style.background = pal.theme.background; sw.style.padding = '4px'; sw.style.borderRadius = '6px'; b.appendChild(sw); b.onclick = () => { setD({ palette: v }); show(cur); }; g.appendChild(b); }
        pane.appendChild(g);
        pane.appendChild(el('div', '', 'Предпросмотр')).style.cssText = 'font-weight:600;margin-top:6px'; pane.appendChild(monoSample());
      } else if (key === 'claudeopt') {
        head('Запуск и сессии');
        choice('Провайдер по умолчанию', Object.values(providers()).map((p) => [p.id, p.name, PV.cliOf(p) === 'agy' ? 'Antigravity CLI' : 'Claude Code']), defaultProviderId(), (v) => { cfg().defaultProvider = v; save(); chrome(); }, 'Используется кнопкой быстрого запуска, док-панелью, редактором, разбором конфликтов и диагностикой хостов.');
        toggleRow(pane, 'Каждая новая сессия в своём git worktree', 'Перед запуском создаётся новая локальная ветка claude/… и копия репозитория в ~/.ops-deck/worktrees. Основная папка и существующие ветки не затрагиваются, ничего не отправляется. Папки не из git запускаются как обычно.', () => !!cfg().worktreeAlways, (v) => { cfg().worktreeAlways = v; });
        toggleRow(pane, 'AI может читать Docker на этом компьютере', 'Список контейнеров, логи, статистика, inspect. Изменения всегда спрашивают. На хостах работают выданные вам доступы.', () => cfg().claudeLocalDocker !== false, (v) => { cfg().claudeLocalDocker = v; });
      } else if (key === 'security') {
        head('Защита данных');
        toggleRow(pane, 'Редактор: блокировать сохранение с секретами', 'По умолчанию только предупреждение с подтверждением. При включении файл с паролем или токеном не сохранится, пока вы не уберёте секрет (или не допишете «# noqa: secret» к ложному срабатыванию).', () => !!cfg().secretsBlock, (v) => { cfg().secretsBlock = v; });
        toggleRow(pane, 'Скрывать пароли и токены в журнале SSH', 'Рекомендуется держать включённым. Это фильтр, а не гарантия.', () => cfg().logMask !== false, (v) => { cfg().logMask = v; });
      } else if (key === 'notify') {
        head('Уведомления', 'Только для сессий Claude. Хосты и обычные терминалы не уведомляют.');
        toggleRow(pane, 'Claude ждёт ответа или закончил', 'Системное уведомление, когда окно не в фокусе, и заметка в приложении, если открыта другая вкладка. В заголовке окна и на кнопке «Сессии» видно число сессий, которые ждут вас.', () => cfg().notify !== false, (v) => { cfg().notify = v; if (v) { try { Notification.requestPermission(); } catch (e) { /* ignore */ } } });
      } else if (key === 'system') {
        head('Трей, ссылки и запуск', 'Как Ops Deck встроен в систему: значок в трее, горячая клавиша, автозапуск, ссылки opsdeck://.');
        embedded(() => systemSettings(pane));
      } else if (key === 'general') {
        head('Обновления и первый запуск');
        toggleRow(pane, 'Проверять обновления раз в сутки', 'Запрос к GitHub за описанием последнего релиза (latest.yml). Ничего не отправляется, кроме самого запроса. «Обновить» ставит новую версию поверх текущей: на Windows и в AppImage скачиваются только изменившиеся части, пакеты .deb и .rpm скачиваются целиком и ставятся с паролем администратора.', () => cfg().updateCheck, (v) => { cfg().updateCheck = v; });
        const um = el('div'); um.style.cssText = 'font-size:12px;color:var(--muted);min-height:16px'; um.textContent = state.ui.updateInfo ? state.ui.updateInfo.text + ' ' + state.ui.updateInfo.url : (state.ui.lastUpdateCheck ? 'Последняя проверка: ' + new Date(state.ui.lastUpdateCheck).toLocaleString() : 'Обновления ещё не проверялись.'); pane.appendChild(um);
        const ub = btnRow([['Проверить обновления', async () => { um.textContent = 'Проверяю…'; const r = await checkUpdates(true); um.textContent = r.text + (r.url ? ' ' + r.url : ''); paintBtn(); }]]);
        // «Обновить» installs over the current version (Windows installer and AppImage download only what changed), restarts and offers to restore the tabs.
        const upd = el('button', 'btn primary'); ub.appendChild(upd); upd.onclick = () => runUpdate();
        const paintBtn = () => {
          if (upd.isConnected) upd.__seen = true; else if (upd.__seen) { updPainters.delete(paintBtn); return; }
          const st = updState; const avail = state.ui.updateInfo;
          upd.style.display = avail || st ? '' : 'none'; upd.disabled = !!(st && st.phase === 'download');
          upd.textContent = st && st.phase === 'download' ? 'Скачиваю обновление… ' + (st.percent || 0) + '%' : st && st.phase === 'ready' ? 'Перезапустить и обновить' : 'Обновить' + (avail && avail.tag ? ' до ' + avail.tag : '');
          if (st && st.phase === 'error') um.textContent = 'Обновление не удалось: ' + st.message;
        };
        updPainters.add(paintBtn); paintBtn();
        action('Что нового', 'Изменения последних версий (из CHANGELOG).', 'Открыть', async () => { closeAll(); await whatsNewDialog(WN.parseChangelog(CHANGELOG_MD || '').slice(0, 5), 'Что нового в Ops Deck'); });
        action('Мастер первого запуска', 'Тема и масштаб, шрифты консоли, разделы, подключения, Claude.', 'Открыть', async () => { closeAll(); await wizard(); });
      } else if (key === 'perms') {
        head('Разрешения приложения', 'Что приложению разрешено на этом компьютере.');
        const pm = el('div'); pm.style.cssText = 'font-size:12px;color:var(--muted)'; pm.textContent = 'Проверяю…'; pane.appendChild(pm);
        permCall('state', [], ['full-access']).then((t) => {
          const names = { 'full-access': 'Полный доступ (терминалы, файлы)', notifications: 'Уведомления', shortcuts: 'Глобальные сочетания', overlay: 'Окно поверх остальных', 'menu-bar': 'Значок в панели меню' };
          let obj = null; try { obj = JSON.parse(String(t).replace(/^[^{]*/, '')).permissions; } catch (e) { /* plain text */ }
          pm.textContent = ''; pm.style.cssText = 'display:flex;flex-direction:column;gap:8px';
          if (!obj) { pm.textContent = t; return; }
          for (const [k, v] of Object.entries(obj)) { const ok = /grant|true/i.test(String(v)); const unavailable = /unavailable/i.test(String(v)); const r = el('div'); r.style.cssText = 'display:flex;align-items:center;gap:10px;font-size:13px;color:var(--text)'; r.append(el('span', 'tag' + (ok || unavailable ? '' : ' prod'), ok ? 'выдано' : unavailable ? 'недоступно' : 'нет'), el('span', '', names[k] || k)); pm.appendChild(r); }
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
            const c = CMP.CATALOG[id]; const r = el('div'); r.style.cssText = 'display:flex;gap:10px;align-items:center;padding:8px 0;border-bottom:1px solid var(--line)';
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
        const t = el('div'); t.style.cssText = 'font-size:13px;line-height:1.7;color:var(--text)'; t.innerHTML = ''; t.textContent = 'Центр управления: терминалы и SSH, сессии Claude, брокер доступа, провайдеры, интеграции с Jira, GitLab и GitHub.'; pane.appendChild(t);
        const rp = el('div', 'mono', 'https://github.com/Torivald/ops-deck'); rp.style.cssText = 'font-size:12px;color:var(--muted)'; pane.appendChild(rp);
        btnRow([['Копировать адрес репозитория', async () => { if (await copyText('https://github.com/Torivald/ops-deck')) note('Скопировано.'); }]]);
      } else if (key === 'providers') embedded(providersDialog);
      else if (key === 'manager') embedded(() => claudeManager());
      else if (key === 'local') embedded(localModelsDialog);
      else if (key === 'grants') embedded(() => grantDialog(''));
      else if (key === 'int') embedded(integrationsDialog);
      else if (key === 'hosts') {
        head('Импорт и ssh-конфиг', 'Все источники хостов сливаются в один список: одинаковые адреса и имена объединяются, спорные пары идут в «Проверить совпадения». Ваши ~/.ssh/config, inventory и SecureCRT не меняются.');
        {
          const r = el('div'); r.style.cssText = 'display:flex;flex-direction:column;gap:4px';
          r.appendChild(el('span', '', 'SSH-ключ по умолчанию'));
          const row = el('div', 'bar'); row.style.cssText = 'display:flex;gap:6px;align-items:center';
          const p = el('input'); p.style.cssText = 'flex:1'; p.placeholder = 'пусто: используется ssh-agent / ~/.ssh'; p.value = cfg().defaultSshKey || ''; p.setAttribute('aria-label', 'SSH-ключ по умолчанию');
          p.onchange = () => { const v = p.value.trim(); if (v) cfg().defaultSshKey = v; else delete cfg().defaultSshKey; save(); };
          const pick = el('button', 'btn', '::files Выбрать…');
          const clr = el('button', 'btn', 'Сбросить');
          pick.onclick = async () => { const home = String((await resolveHome()) || '').replace(/[\\/]+$/, ''); const f = await pickFile({ title: 'SSH-ключ по умолчанию', defaultPath: home ? home + (isWin ? '\\.ssh' : '/.ssh') : undefined }); if (!f) return; cfg().defaultSshKey = f; save(); p.value = f; note('Ключ по умолчанию сохранён: ' + f, 5000); };
          clr.onclick = () => { delete cfg().defaultSshKey; save(); p.value = ''; note('Ключ по умолчанию сброшен.', 4000); };
          row.append(p, pick, clr); r.appendChild(row);
          const hh = el('span', '', 'Используется для SSH, диагностики, Docker, файлов и Ansible, если для конкретного хоста не задан свой ключ, запись в ~/.ssh/config или вход по паролю.'); hh.style.cssText = 'font-size:11.5px;color:var(--muted)'; r.appendChild(hh);
          pane.appendChild(r);
        }
        action('Из ~/.ssh/config', 'Хосты из вашего ssh-конфига и подключённых config.d.', 'Импорт', importSsh);
        action('Из ansible inventory', 'Папка inventories: группы, имена, адреса, переменные.', 'Выбрать папку', updateFromAnsible);
        action('Из SecureCRT', 'Сессии SecureCRT, сопоставление с хостами inventory.', 'Импорт', importSecureCrt);
        action('Из PuTTY (реестр Windows)', 'Не проверено на реальных данных.', 'Импорт', importPutty);
        action('Из MobaXterm', 'MobaXterm.ini. Не проверено на реальных данных.', 'Импорт', importMobaXterm);
        action('Проверить совпадения', 'Похожие хосты, которые не объединены автоматически.', 'Открыть', reviewDialog);
        action('SSH-правила', 'Маски, опции и knock для групп хостов.', 'Править', sshRules);
        action('Дополнить ssh-конфиг', 'Блоки и маски для хостов, которых нет в вашем конфиге.', 'Записать…', () => writeManagedConfig(Object.entries(state.hosts).map(([alias, h]) => ({ alias, hostName: h.hostName, user: h.user, port: h.port, proxyJump: h.proxyJump, keyFile: h.keyFile }))));
        toggleRow(pane, 'Вести журнал SSH-сессий', 'Всё, что показал терминал, пишется в файл (только на этом компьютере, без цветов): папка проекта, имя «проект-хост-ГГММДД-ччмм.log», время в имени: последняя запись. Строки, похожие на пароли и токены, скрываются (это фильтр, а не гарантия).', () => cfg().sessionLog, (v) => { cfg().sessionLog = v; });
        toggleRow(pane, 'Скрывать пароли и токены в журнале', 'Рекомендуется держать включённым.', () => cfg().logMask !== false, (v) => { cfg().logMask = v; });
        {
          const r = el('div'); r.style.cssText = 'display:flex;flex-direction:column;gap:4px';
          r.appendChild(el('span', '', 'Папка журналов'));
          const row = el('div', 'bar'); row.style.cssText = 'display:flex;gap:6px;align-items:center';
          const p = el('input'); p.readOnly = true; p.style.cssText = 'flex:1'; p.setAttribute('aria-label', 'Папка журналов'); logRoot().then((v) => { p.value = v; });
          const pick = el('button', 'btn', '::files Выбрать…'); const def = el('button', 'btn', 'По умолчанию'); def.title = '~/.ops-deck/logs';
          pick.onclick = async () => { const d = await pickDirectory('Папка для журналов SSH-сессий'); if (!d || d.snapshot) return; cfg().logDir = d.path; save(); p.value = d.path; note('Новые журналы пишутся в ' + d.path + '. Старые остаются на прежнем месте.', 8000); };
          def.onclick = async () => { delete cfg().logDir; save(); p.value = await logRoot(); };
          row.append(p, pick, def); r.appendChild(row);
          const hh = el('span', '', 'Внутри по папке на проект (верхняя папка хоста в дереве; хосты вне папок идут в «' + SL.NO_PROJECT + '»). Уже открытые вкладки дописывают в прежний файл.'); hh.style.cssText = 'font-size:11.5px;color:var(--muted)'; r.appendChild(hh);
          pane.appendChild(r);
        }
        {
          const row = el('div'); row.style.cssText = 'display:flex;gap:16px;flex-wrap:wrap;align-items:flex-end';
          const num = (label, get, set, max) => { const r = el('label'); r.style.cssText = 'display:flex;flex-direction:column;gap:4px;width:240px'; r.appendChild(el('span', '', label)); const i = el('input'); i.type = 'number'; i.min = 0; i.max = max; i.value = get(); i.onchange = () => { set(Math.max(0, Math.min(max, Math.round(+i.value) || 0))); i.value = get(); save(); pruneLogs().then((n) => { if (n) note('Удалено старых журналов: ' + n, 6000); }); }; r.appendChild(i); row.appendChild(r); };
          num('Хранить, дней (0: всегда)', logDays, (v) => { cfg().logDays = v; }, 36500);
          num('Лимит, МБ (0: без лимита)', () => cfg().logMaxMB || 0, (v) => { cfg().logMaxMB = v; }, 10485760);
          const view = el('button', 'btn', 'Просмотреть журналы…'); view.onclick = () => sessionLogsDialog(); row.appendChild(view);
          pane.appendChild(row);
          const hh = el('span', '', 'По умолчанию журналы хранятся полгода (' + SL.DEFAULT_DAYS + ' дней), размер не ограничен. При превышении лимита первыми удаляются самые старые; журналы открытых вкладок не трогаются.'); hh.style.cssText = 'font-size:11.5px;color:var(--muted)'; pane.appendChild(hh);
        }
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
        const r = el('label'); r.style.cssText = 'display:flex;flex-direction:column;gap:4px;max-width:420px'; r.appendChild(el('span', '', 'Ключи проектов Jira')); const i = el('input'); i.placeholder = 'PROJ, SC'; i.value = (state.ui.jiraPrefixes || []).join(', '); i.onchange = () => { state.ui.jiraPrefixes = i.value.split(/[\s,;]+/).map((x) => x.trim().toUpperCase()).filter(Boolean); save(); }; r.appendChild(i); const hh = el('span', '', 'Через запятую. Если задано, ключами считаются только задачи этих проектов (отсекает UTF-8, CVE-… и подобное). Пусто, любые.'); hh.style.cssText = 'font-size:11.5px;color:var(--muted)'; r.appendChild(hh); pane.appendChild(r);
        btnRow([['Открыть сводку времени', () => worklogDialog()]]);
      }
    }
    const sq = el('input', 'set-search'); sq.placeholder = 'Поиск по настройкам'; sq.setAttribute('aria-label', 'Поиск по настройкам'); nav.appendChild(sq);
    const navBox = el('div'); navBox.style.cssText = 'display:flex;flex-direction:column;gap:2px'; nav.appendChild(navBox);
    const drawNav = () => {
      const q = sq.value.trim().toLowerCase(); navBox.textContent = ''; for (const k of Object.keys(items)) delete items[k];
      for (const [cat, icon, list] of SECTIONS) {
        const shown = list.filter(([k, t, kw]) => !q || (cat + ' ' + t + ' ' + kw).toLowerCase().includes(q)); if (!shown.length) continue;
        if (list.length > 1) navBox.appendChild(el('div', 'grp', cat));
        for (const [k, t] of shown) { const b = el('button', k === cur ? 'on' : ''); b.innerHTML = IC.svg(list.length > 1 ? 'right' : icon, 15) + '<span>' + esc(list.length > 1 ? t : cat) + '</span>'; b.onclick = () => show(k); items[k] = b; navBox.appendChild(b); }
      }
      if (!navBox.children.length) navBox.appendChild(el('div', 'od-sub', 'Ничего не найдено'));
    };
    sq.oninput = drawNav; drawNav();
    const x = el('button', 'btn', 'Закрыть'); x.style.cssText = 'margin-top:auto;align-self:stretch'; x.onclick = closeAll; nav.appendChild(x);
    win.append(nav, pane); wrap.appendChild(win); document.body.appendChild(wrap);
    show(cur);
  });
}
/* ---------- closing the window and the next start: warn about live sessions, offer to restore what was open ---------- */
let repoFilesNow = null; // set by the Repos editor while it is on screen: () => [{ root, rel, dirty }]
let pendingRepoFiles = null; // files to reopen when the Repos editor builds
let closeAsking = false;
const LIVE_KIND = { claude: 'Claude', ssh: 'SSH', tunnel: 'туннель', shell: 'терминал', scp: 'копирование и docker', install: 'установка' };
function sessionSnapshot() {
  const claude = [], ssh = [];
  for (const t of tabs) {
    if (!t.alive) continue;
    if (t.kind === 'claude') claude.push({ title: t.title, name: tabName(t), dir: t.projDir || '', sessionId: t.sessionId || '', provider: t.provider || 'claude', model: t.model || '', docked: !!t.docked });
    else if (t.kind === 'ssh' && t.sshAlias) ssh.push({ alias: t.sshAlias, title: t.title });
  }
  let files = []; try { files = repoFilesNow ? repoFilesNow() : []; } catch (e) { files = []; }
  return { at: Date.now(), claude, ssh, files };
}
async function saveNow() {
  clearTimeout(saveTimer);
  try { await desktop.fs.mkdir('~/.ops-deck', { recursive: true }); await desktop.fs.writeFile(STATE_PATH, JSON.stringify(state, null, 1), 'utf8'); } catch (e) { /* closing anyway */ }
}
// Remembers what is open and asks when something would be lost. why: 'close' | 'update'. Returns true to go on.
async function closeGuard(why) {
  const snap = sessionSnapshot();
  state.ui.lastSession = snap.claude.length || snap.ssh.length || snap.files.length ? snap : null;
  await saveNow();
  const live = tabs.filter((t) => t.alive && t.pty && t.kind !== 'web');
  const dirty = snap.files.filter((f) => f.dirty);
  if (!live.length && !dirty.length && why === 'close') return true;
  const lines = [];
  if (why === 'update') lines.push('Ops Deck закроется, установит новую версию поверх текущей (настройки и хосты сохранятся) и запустится снова.', '');
  if (live.length) {
    lines.push('Открыто вкладок с запущенными процессами: ' + live.length + '. Они будут остановлены: ответ, который Claude пишет сейчас, и команды в терминалах прервутся.');
    for (const t of live.slice(0, 12)) lines.push('• ' + (LIVE_KIND[t.kind] || t.kind) + ': ' + tabName(t));
    if (live.length > 12) lines.push('• … ещё ' + (live.length - 12));
  }
  if (dirty.length) { lines.push('', 'Несохранённые файлы, правки пропадут:'); for (const f of dirty.slice(0, 8)) lines.push('• ' + f.rel); }
  if (state.ui.lastSession) lines.push('', 'При следующем запуске Ops Deck предложит восстановить вкладки Claude (с той же перепиской), SSH-хосты и открытые файлы.');
  return confirmBox(why === 'update' ? 'Перезапустить Ops Deck для обновления?' : 'Закрыть Ops Deck?', lines, why === 'update' ? 'Перезапустить и обновить' : 'Закрыть');
}
async function onCloseRequest() {
  if (closeAsking) return; closeAsking = true;
  try { if (await closeGuard('close')) await desktop.app.confirmClose(); else desktop.app.cancelClose(); }
  finally { closeAsking = false; }
}
// Next start: what was open last time, each item with a checkbox; restore the chosen ones or nothing.
async function offerRestore() {
  const snap = state.ui.lastSession; if (!snap) return;
  state.ui.lastSession = null; save();
  const groups = [
    { key: 'claude', title: 'Вкладки Claude', items: snap.claude || [], label: (c) => (c.name || c.title) + (c.dir ? '  ·  ' + baseOf(c.dir) : ''), full: (c) => (c.name || c.title) + (c.dir ? '\n' + c.dir : '') },
    { key: 'ssh', title: 'Хосты (SSH)', items: (snap.ssh || []).filter((s) => state.hosts[s.alias]), label: (s) => s.alias },
    { key: 'files', title: 'Файлы в «Репозиториях»', items: (snap.files || []).filter((f) => (cfg().workspaces || []).includes(f.root)), label: (f) => f.rel + '  ·  ' + baseOf(f.root), full: (f) => f.root + '\n' + f.rel },
  ].filter((g) => g.items.length);
  if (!groups.length) return;
  const picked = await modal((box, close) => {
    box.appendChild(el('div', 'od-title', 'Восстановить прошлую работу?'));
    box.appendChild(el('div', 'n', 'Открыто при закрытии ' + new Date(snap.at).toLocaleString() + '. Отметьте, что открыть снова.'));
    const checks = [];
    const list = el('div'); list.style.cssText = 'display:flex;flex-direction:column;gap:4px;max-height:55vh;overflow-y:auto;overflow-x:hidden';
    for (const g of groups) {
      const head = el('label', 'chk'); head.style.cssText = 'display:flex;gap:8px;align-items:center;font-weight:600;margin-top:8px;cursor:pointer';
      const all = el('input', 'box'); all.type = 'checkbox'; all.checked = true; head.append(all, el('span', '', g.title + ' (' + g.items.length + ')')); list.appendChild(head);
      const mine = [];
      for (const it of g.items) {
        const row = el('label', 'chk'); row.style.cssText = 'display:flex;gap:8px;align-items:center;padding-left:24px;cursor:pointer;min-width:0';
        const c = el('input', 'box'); c.type = 'checkbox'; c.checked = true; const tx = el('span', '', g.label(it)); tx.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0'; if (g.full) row.title = g.full(it); row.append(c, tx); list.appendChild(row);
        const rec = { g: g.key, it, c }; checks.push(rec); mine.push(c);
        c.onchange = () => { all.checked = mine.every((x) => x.checked); all.classList.toggle('part', !all.checked && mine.some((x) => x.checked)); };
      }
      all.onchange = () => { for (const x of mine) x.checked = all.checked; all.classList.remove('part'); };
    }
    box.appendChild(list);
    const foot = el('div', 'od-foot');
    const no = el('button', 'btn', 'Не восстанавливать'), yes = el('button', 'btn primary', 'Восстановить выбранное');
    no.onclick = () => close(null); yes.onclick = () => close(checks.filter((r) => r.c.checked).map((r) => ({ g: r.g, it: r.it })));
    foot.append(no, yes); box.appendChild(foot);
  }, 640);
  if (!picked || !picked.length) return;
  const cl = picked.filter((p) => p.g === 'claude').map((p) => p.it);
  if (cl.length) {
    if (!sessionsAll.length) await scanSessions().catch(() => {});
    for (const c of cl) {
      const p = Object.values(state.projects || {}).find((x) => x.dir === c.dir) || { dir: c.dir, extraDirs: [], name: (c.dir || '~').replace(/\\/g, '/').split('/').filter(Boolean).pop() || '~' };
      const known = c.sessionId && sessionsAll.some((s) => s.id === c.sessionId);
      const restoreOpts = { ...(c.docked ? { dock: true } : {}), ...(c.model ? { model: c.model } : {}) };
      await launchProject({ ...p, provider: c.provider || p.provider || 'claude' }, known ? c.sessionId : null, false, null, Object.keys(restoreOpts).length ? restoreOpts : undefined);
    }
  }
  for (const p of picked.filter((x) => x.g === 'ssh')) await openSsh(p.it.alias);
  const fl = picked.filter((p) => p.g === 'files').map((p) => p.it);
  if (fl.length) { pendingRepoFiles = fl; cfg().lastRepo = fl[0].root; save(); setMode('repos'); }
}
/* ---------- «Что нового»: once after an update, the CHANGELOG sections of the versions the user has not run yet ---------- */
function whatsNewDialog(sections, title) {
  if (!sections.length) return Promise.resolve();
  return modal((box, close) => {
    box.appendChild(el('div', 'od-title', title || 'Что нового в Ops Deck ' + APP_VERSION));
    const body = el('div'); body.style.cssText = 'max-height:62vh;overflow-y:auto;display:flex;flex-direction:column;gap:6px;padding-right:4px';
    const rich = (tag, text) => { const n = el(tag); for (const p of WN.inline(text)) n.appendChild(p.code ? el('code', 'mono', p.text) : document.createTextNode(p.text)); return n; };
    for (const sec of sections) {
      const h = el('div', '', 'Версия ' + sec.version + (sec.date ? ' · ' + sec.date : '')); h.style.cssText = 'font-weight:600;font-size:15px;margin-top:6px'; body.appendChild(h);
      let ul = null;
      for (const b of WN.blocks(sec.body)) {
        if (b.kind === 'li') { if (!ul) { ul = el('ul'); ul.style.cssText = 'margin:0;padding-left:20px;display:flex;flex-direction:column;gap:4px;line-height:1.45'; body.appendChild(ul); } ul.appendChild(rich('li', b.text)); continue; }
        ul = null;
        const n = rich(b.kind === 'h' ? 'div' : 'p', b.text); n.style.cssText = b.kind === 'h' ? 'color:var(--muted);font-weight:600;margin-top:4px' : 'margin:0'; body.appendChild(n);
      }
    }
    box.appendChild(body);
    const foot = el('div', 'od-foot'); const ok = el('button', 'btn primary', 'Понятно'); ok.onclick = () => close(true); foot.appendChild(ok); box.appendChild(foot);
  }, 720);
}
// At start: remember the running version; after an update show what changed since the previous one.
async function showWhatsNew() {
  const seen = state.ui.lastSeenVersion || ''; const existing = !!state.ui.wizardDone;
  if (seen !== APP_VERSION) { state.ui.lastSeenVersion = APP_VERSION; save(); }
  const secs = WN.unseen(WN.parseChangelog(CHANGELOG_MD || ''), seen, APP_VERSION, existing);
  if (secs.length) await whatsNewDialog(secs, seen && secs.length > 1 ? 'Что нового с версии ' + seen : null);
}
/* ---------- OS integration (desktop shell): tray, opsdeck:// links, taskbar badge and progress, jump list, notifications with buttons, keep-awake ---------- */
const hasShell = () => !!(desktop && desktop.shell);
let shellInfo = null; // desktop.shell.status(): prefs, hotkey, protocol, secrets, autostart, crashes
// Pending Claude requests shown as dialogs: the tray, the taskbar dot and a single grouped notification point to them.
const ASK_NOTIFY_TAG = 'broker-ask';
const ASK_NOTIFY_GROUP = 'ops-deck-broker';
const ASK_NOTIFY_DEBOUNCE_MS = 300;
const asks = new Map(); let askSeq = 0;
let askNotifyTimer = null; let askNotifyShown = false; let askNotifyLastKey = '';

function closeAskNotification() {
  if (askNotifyTimer) { clearTimeout(askNotifyTimer); askNotifyTimer = null; }
  const wasShown = askNotifyShown;
  askNotifyShown = false;
  askNotifyLastKey = '';
  if (!wasShown) return;
  if (hasShell() && desktop.shell.closeNotify) {
    desktop.shell.closeNotify({ tag: ASK_NOTIFY_TAG, group: ASK_NOTIFY_GROUP }).catch(() => {});
  } else if (desktop && desktop.notification && desktop.notification.close) {
    desktop.notification.close({ tag: ASK_NOTIFY_TAG, group: ASK_NOTIFY_GROUP }).catch(() => {});
  }
}
function flushAskNotification() {
  askNotifyTimer = null;
  if (!asks.size) { closeAskNotification(); return; }
  if (document.hasFocus()) {
    if (askNotifyShown) closeAskNotification();
    return;
  }
  const payload = BRK.formatAskNotification([...asks.values()]);
  if (!payload) { closeAskNotification(); return; }
  const key = payload.title + '\0' + payload.body + '\0' + payload.request;
  if (askNotifyShown && key === askNotifyLastKey) return;
  const silent = askNotifyShown;
  askNotifyShown = true;
  askNotifyLastKey = key;
  const opts = {
    title: payload.title,
    body: payload.body,
    request: payload.request,
    action: payload.action,
    tag: ASK_NOTIFY_TAG,
    group: ASK_NOTIFY_GROUP,
    silent,
  };
  if (hasShell()) desktop.shell.notify(opts).catch(() => {});
  else { try { desktop.notification.show(opts); } catch (e) { /* optional */ } }
}
function scheduleAskNotification() {
  if (!asks.size) { closeAskNotification(); return; }
  if (document.hasFocus()) {
    if (askNotifyTimer) { clearTimeout(askNotifyTimer); askNotifyTimer = null; }
    if (askNotifyShown) closeAskNotification();
    return;
  }
  if (askNotifyTimer) clearTimeout(askNotifyTimer);
  askNotifyTimer = setTimeout(flushAskNotification, ASK_NOTIFY_DEBOUNCE_MS);
}
function trackAsk(info, deny, focus) {
  const id = 'q' + (++askSeq);
  const meta = typeof info === 'string' ? { title: info } : (info || {});
  asks.set(id, { id, title: meta.title || 'Ждёт подтверждения', host: meta.host || '', description: meta.description || '', deny, focus });
  scheduleAskNotification();
  updateAttention();
  refreshAskBadges();
  return () => {
    if (asks.delete(id)) {
      scheduleAskNotification();
      updateAttention();
      refreshAskBadges();
    }
  };
}
const busyJobs = new Map(); let busySeq = 0;
function trackBusy(why, promise) { const k = ++busySeq; busyJobs.set(k, why); updateAttention(); Promise.resolve(promise).finally(() => { busyJobs.delete(k); updateAttention(); }); }
let lastAttn = ''; let lastBusy = null;
function updateAttention() {
  if (!hasShell()) return;
  const claudeTabs = tabs.filter((t) => t.kind === 'claude' && t.alive);
  let waiting = 0, working = 0; for (const t of claudeTabs) { const st = WT.sessionState(t).id; if (st === 'ask') waiting++; else if (st === 'busy') working++; }
  const parts = []; if (asks.size) parts.push('Claude просит подтверждение: ' + asks.size); if (waiting) parts.push('Claude ждёт ответа: ' + waiting);
  const a = { count: asks.size + waiting, text: parts.join(', ') }; const k = JSON.stringify(a);
  if (k !== lastAttn) { lastAttn = k; desktop.shell.setAttention(a).catch(() => {}); }
  const why = [working ? 'Claude работает (' + working + ')' : '', ...new Set(busyJobs.values())].filter(Boolean).join(', ');
  if (why !== lastBusy) { lastBusy = why; desktop.shell.setBusy(why).catch(() => {}); }
}
function setTaskProgress(value, mode) { if (hasShell()) desktop.shell.setProgress({ value, mode }).catch(() => {}); }
// Recent hosts for the jump list, the tray and the dock menu: the last opened first, then favourites.
function rememberHost(alias) { state.ui.recentHosts = [alias, ...(state.ui.recentHosts || []).filter((a) => a !== alias)].slice(0, 10); save(); pushRecent(); }
function pushRecent() {
  if (!hasShell()) return;
  const list = [...(state.ui.recentHosts || []), ...Object.keys(state.hosts).filter((a) => state.hosts[a].fav)].filter((a, i, all) => state.hosts[a] && all.indexOf(a) === i).slice(0, 8);
  desktop.shell.setRecent({ hosts: list.map((a) => ({ alias: a, title: state.hosts[a].hostName || a })) }).catch(() => {});
}
function copyLink(action) {
  if (!hasShell()) return note('Ссылки opsdeck:// работают только в приложении Ops Deck.');
  desktop.shell.copyLink(action).then((l) => note('Ссылка скопирована: ' + l, 8000)).catch((e) => note('Ссылка: ' + e.message, 9000));
}
// Links from outside (Jira, wiki, chat), jump list, tray and notification buttons. Links only open things; anything that runs asks first.
async function onShellAction(a) {
  if (!a) return;
  dbgLog('link', JSON.stringify(a));
  try {
    if (a.type === 'ssh') {
      const alias = state.hosts[a.alias] ? a.alias : resolveHostLoose(a.alias);
      if (!alias) return note('Ссылка на хост «' + a.alias + '»: его нет в «Хостах». По ссылкам открываются только известные хосты.', 12000);
      setMode('hosts', true); return openSsh(alias);
    }
    if (a.type === 'terminal') return openShell();
    if (a.type === 'new-claude') return openClaude('claude');
    if (a.type === 'claude') {
      if (!(await desktop.fs.exists(a.dir).catch(() => false))) return note('Ссылка на папку «' + a.dir + '»: такой папки на этом компьютере нет.', 12000);
      const ok = await confirmBox('Запустить Claude по ссылке?', ['Папка: ' + a.dir, 'Claude получит доступ к файлам этой папки.'], 'Запустить');
      if (!ok) return;
      const p = Object.values(state.projects || {}).find((x) => x.dir === a.dir) || { name: baseOf(a.dir) || a.dir, dir: a.dir, extraDirs: [], provider: 'claude' };
      setMode('claude', true); return launchProject(p, null);
    }
    if (a.type === 'session') {
      let s = sessionsAll.find((x) => x.id === a.id);
      if (!s) { await scanSessions().catch(() => {}); s = sessionsAll.find((x) => x.id === a.id); }
      if (!s) return note('Сессии ' + a.id + ' на этом компьютере нет.', 10000);
      return resumeSession(s);
    }
    if (a.type === 'request') {
      const q = asks.get(a.id);
      if (!q) return note('Этот запрос Claude уже закрыт.', 6000);
      if (a.act === 'deny') { q.deny(); note('Отклонено: ' + q.title, 8000); return; }
      if (q.focus) q.focus(); return;
    }
    if (a.type === 'attention') {
      const q = [...asks.values()][0]; if (q) { if (q.focus) q.focus(); return; }
      const t = tabs.find((x) => x.kind === 'claude' && x.alive && WT.sessionState(x).id === 'ask'); if (t) activate(t);
    }
  } catch (e) { note('Ссылка: ' + e.message, 9000); }
}
async function initShell() {
  if (!hasShell()) return;
  desktop.shell.onAction((a) => { onShellAction(a); });
  desktop.shell.onPrefs((p) => { if (shellInfo) shellInfo.prefs = p; });
  desktop.shell.onPower((k) => {
    if (k === 'resume' && tabs.some((t) => t.kind === 'ssh' && t.alive)) note('Компьютер вышел из сна: SSH-сессии могли оборваться. Оборванную вкладку можно открыть заново.', 12000);
  });
  shellInfo = await desktop.shell.ready().catch(() => null);
  pushRecent(); updateAttention();
}
async function setShellPrefs(p) { shellInfo = await desktop.shell.setPrefs(p); return shellInfo; }
const prettyKey = (k) => String(k || '').replace(/CommandOrControl|CmdOrCtrl/g, isWin || !/mac/i.test(navigator.platform) ? 'Ctrl' : 'Cmd').replace(/\+/g, ' + ');
// Settings → «Система»: tray, closing to the tray, autostart, the global hotkey, keep-awake, links, secrets, crash reports.
async function systemSettings(pane) {
  shellInfo = await desktop.shell.status().catch(() => shellInfo);
  if (!shellInfo) { pane.appendChild(el('div', 'sub', 'Недоступно в этой версии.')); return; }
  const P = () => shellInfo.prefs;
  const box = el('div'); box.style.cssText = 'display:flex;flex-direction:column;gap:12px'; pane.appendChild(box);
  toggleRow(box, 'Значок в трее', 'Меню значка: новый Claude, терминал, последние хосты, запросы Claude. Красная точка, когда Claude ждёт ответа.', () => P().tray, (v) => setShellPrefs({ tray: v }).then(() => { pane.__reopen && pane.__reopen(); }));
  toggleRow(box, 'Закрывать в трей', 'Крестик прячет окно, терминалы и Claude продолжают работать. Выйти совсем: «Выйти из Ops Deck» в меню значка.', () => P().closeToTray, (v) => setShellPrefs({ closeToTray: v, tray: v ? true : P().tray }));
  toggleRow(box, 'Запускать при входе в систему', 'Ops Deck стартует свёрнутым в трей.', () => P().autostart, (v) => setShellPrefs({ autostart: v, tray: v ? true : P().tray }));
  toggleRow(box, 'Не давать компьютеру уснуть, пока работает Claude или Ansible', 'Экран может погаснуть, но система не уйдёт в сон посреди задачи.' + (shellInfo.keepAwakeNow ? ' Сейчас сон отложен.' : ''), () => P().keepAwake, (v) => setShellPrefs({ keepAwake: v }));
  // global hotkey: press the combination in the field
  const hk = el('div', 'set-item'); const ht = el('div', 't'); ht.appendChild(el('div', '', 'Вызвать окно из любой программы'));
  const hh = el('div', 'h', shellInfo.hotkey && shellInfo.hotkey.ok === false ? 'Сочетание ' + prettyKey(shellInfo.hotkey.wanted) + ' занято другой программой, выберите другое.' : 'Нажмите сочетание в поле. Пусто: выключено. Повторное нажатие прячет окно.'); ht.appendChild(hh);
  let key = P().hotkey || '';
  const inp = el('input'); inp.value = prettyKey(key); inp.readOnly = true; inp.placeholder = 'выключено'; inp.style.width = '200px'; inp.className = 'mono';
  inp.onkeydown = (e) => {
    e.preventDefault(); e.stopPropagation();
    if (e.key === 'Backspace' || e.key === 'Delete') { key = ''; inp.value = ''; return; }
    if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
    const k = /^Key[A-Z]$/.test(e.code) ? e.code.slice(3) : /^Digit\d$/.test(e.code) ? e.code.slice(5) : /^F\d{1,2}$/.test(e.key) ? e.key : e.code === 'Space' ? 'Space' : null; if (!k) return;
    const mods = []; if (e.ctrlKey) mods.push('CommandOrControl'); if (e.altKey) mods.push('Alt'); if (e.shiftKey) mods.push('Shift'); if (e.metaKey && !e.ctrlKey) mods.push('Super');
    if (!mods.length && !/^F\d/.test(k)) return;
    key = [...mods, k].join('+'); inp.value = prettyKey(key);
  };
  const hs = el('button', 'btn', 'Сохранить'); hs.onclick = async () => { await setShellPrefs({ hotkey: key }); const h = shellInfo.hotkey; note(!key ? 'Сочетание выключено.' : h.ok ? 'Сочетание ' + prettyKey(h.key) + ' работает.' : 'Сочетание ' + prettyKey(key) + ' занято другой программой.', 8000); pane.__reopen && pane.__reopen(); };
  const hr = el('div'); hr.style.cssText = 'display:flex;gap:8px;align-items:center'; hr.append(inp, hs);
  hk.append(ht, hr); box.appendChild(hk);
  // links, secrets, crash reports: state and one action each
  const info = (title, text, btn, f) => { const r = el('div', 'set-item'); const t = el('div', 't'); t.appendChild(el('div', '', title)); t.appendChild(el('div', 'h', text)); r.appendChild(t); if (btn) { const b = el('button', 'btn', btn); b.onclick = f; r.appendChild(b); } box.appendChild(r); };
  info('Ссылки opsdeck://', (shellInfo.protocol ? 'Работают. ' : 'Не зарегистрированы в системе (появятся после установки этой версии установщиком). ') + 'Пример: opsdeck://ssh/web-01 открывает SSH к хосту из «Хостов», opsdeck://claude?dir=… предлагает запустить Claude в папке. Ссылку на хост или сессию копирует их контекстное меню. Ссылки ничего не выполняют без вашего подтверждения.', 'Скопировать пример', () => copyLink({ type: 'terminal' }));
  const sec = shellInfo.secrets || {};
  info('Хранение токенов и паролей', isWin ? 'Шифруются DPAPI Windows: расшифровать может только ваша учётная запись на этом компьютере.' : sec.ok ? 'Шифруются хранилищем системы (' + (sec.backend === 'keychain' ? 'Связка ключей macOS' : sec.backend) + '). Старые незашифрованные файлы переводятся при первом чтении.' : 'Хранилище системы недоступно (нет gnome-keyring или KWallet): токены лежат в файлах с правами 600.');
  info('Отчёты о падениях', 'Если окно Ops Deck падает, отчёт сохраняется только на этом компьютере: ' + shellInfo.crashes + '. Никуда не отправляется; приложите его к сообщению об ошибке.', 'Открыть папку', () => desktop.shell.openCrashes().catch((e) => note(e.message)));
}
async function wizard() {
  const STEPS = ['Внешний вид', 'Консоль', 'Разделы', 'Подключения', 'Claude'];
  return modal((box, close) => {
    let step = 0;
    const body = el('div'); body.style.cssText = 'display:flex;flex-direction:column;gap:10px;min-height:340px';
    const dots = el('div'); dots.style.cssText = 'display:flex;gap:6px;align-items:center;color:var(--muted);font-size:var(--fs-s)';
    const foot = el('div', 'od-foot'); foot.style.justifyContent = 'space-between';
    const back = el('button', 'btn ghost', 'Назад'); const skip = el('button', 'btn ghost', 'Пропустить всё'); const next = el('button', 'btn primary', 'Дальше');
    const right = el('div'); right.style.cssText = 'display:flex;gap:8px'; right.append(skip, next); foot.append(back, right);
    box.append(el('div', 'od-title', 'Первый запуск'), dots, body, foot);
    const opts = (title, list, cur, pick) => { body.appendChild(el('div', 'od-title', title)); const g = el('div', 'opt-grid'); for (const [v, t, h] of list) { const b = el('button', 'opt' + (String(v) === String(cur) ? ' on' : '')); b.appendChild(el('span', '', t)); if (h) b.appendChild(el('span', 's', h)); b.onclick = () => { pick(v); draw(); }; g.appendChild(b); } body.appendChild(g); };
    const finish = () => { state.ui.wizardDone = true; save(); close(); };
    function draw() {
      dots.textContent = ''; STEPS.forEach((t, i) => { const d = el('span', '', (i + 1) + '. ' + t); d.style.cssText = 'padding:2px 8px;border-radius:999px;' + (i === step ? 'background:var(--raise);color:var(--text)' : ''); dots.appendChild(d); });
      body.textContent = ''; back.style.visibility = step ? 'visible' : 'hidden'; next.textContent = step === STEPS.length - 1 ? 'Готово' : 'Дальше';
      if (step === 0) {
        body.appendChild(el('div', 'od-sub', 'Всё меняется сразу, так что видно, как будет выглядеть. Позже это же и тонкая настройка цветов, кнопок и обоев лежат в «Настройки», раздел «Внешний вид».'));
        body.appendChild(el('div', 'od-title', 'Тема оформления'));
        const tg = el('div', 'theme-grid'); tg.style.maxHeight = '210px'; tg.style.overflow = 'auto';
        const curT = D().theme;
        const addWCard = (id, name, hint, colors) => {
          const b = el('button', 'theme-card' + (curT === id ? ' on' : ''));
          b.appendChild(el('span', 'tn', name));
          if (hint) b.appendChild(el('span', 'th', hint));
          const bar = el('span', 'theme-bar');
          for (const c of colors) { const i = el('i'); i.style.background = c; bar.appendChild(i); }
          b.appendChild(bar);
          b.onclick = () => { setD({ theme: id }); draw(); };
          tg.appendChild(b);
        };
        addWCard('auto', 'Как в системе', 'следует за системой', [DZ.THEMES.dark['--bg'], DZ.THEMES.dark['--accent'], DZ.THEMES.light['--bg'], DZ.THEMES.light['--accent']]);
        for (const tm of DZ.THEME_LIST) { const v = DZ.THEMES[tm.id]; addWCard(tm.id, tm.name, tm.hint, [v['--bg'], v['--panel'], v['--accent'], v['--ok']]); }
        body.appendChild(tg);
        opts('Масштаб интерфейса', DZ.SCALES.map((v) => [v, v + '%', v === DZ.suggestScale(display.width) ? 'предложено' : '']), curScale(), (v) => setScale(v));
        body.appendChild(el('div', 'od-sub', 'Экран: ' + display.width + ' на ' + display.height + ' логических пикселей. Если мелко, возьмите на ступень больше; масштаб запоминается отдельно для каждого монитора.'));
      } else if (step === 1) {
        opts('Шрифт консоли', Object.entries(DZ.MONO).map(([v, f]) => [v, f.name, '']), D().term.family, (v) => setD({ term: { ...D().term, family: v } }));
        opts('Размер', [11, 12, 13, 14, 16, 18].map((n) => [n, String(n), '']), D().term.size, (v) => setD({ term: { ...D().term, size: v } }));
        opts('Цвета', [['auto', 'Ops Deck', ''], ['dracula', 'Dracula', ''], ['solarized', 'Solarized', ''], ['contrast', 'Контрастная', '']], D().palette, (v) => setD({ palette: v }));
        const t = termTheme(); const smp = el('div', 'mono'); smp.style.cssText = 'background:' + t.background + ';color:' + t.foreground + ';border:1px solid var(--line2);border-radius:var(--r);padding:10px 12px;line-height:1.5;font-family:' + DZ.monoCss(D().term.family) + ';font-size:' + DZ.clampSize(D().term.size) + 'px'; smp.innerHTML = '<span style="color:' + t.green + '">user@host</span>:<span style="color:' + t.blue + '">~</span>$ ls -la<br><span style="color:' + t.red + '">error:</span> <span style="color:' + t.yellow + '">disk 91%</span>  0123456789 O0 l1I'; body.appendChild(smp);
      } else if (step === 2) {
        body.appendChild(el('div', 'od-sub', 'Хосты и Claude есть всегда. Включите то, чем пользуетесь: разделы появятся в переключателе и откроются на всю рабочую область.'));
        for (const m of DZ.MODES.filter((x) => !x.fixed)) toggleRow(body, m.title, { docker: 'Контейнеры, логи, нагрузка, compose', ansible: 'Плейбуки, check, запуск, история', repos: 'Просмотр и правка файлов репозитория', files: 'Компьютер и хост рядом', journal: 'Что запускали вы и Claude' }[m.id], () => DZ.enabledModes(D().modes).some((x) => x.id === m.id), (v) => { const c2 = new Set(D().modes); if (v) c2.add(m.id); else c2.delete(m.id); setD({ modes: [...c2] }); });
      } else if (step === 3) {
        body.appendChild(el('div', 'od-sub', 'Откуда взять хосты и куда подключаться. Всё необязательно и доступно позже в «Настройки».'));
        const tools = el('div'); tools.textContent = 'Проверяю установленные программы…'; tools.style.cssText = 'line-height:1.7'; body.appendChild(tools);
        toolChecks().then((list) => { tools.textContent = ''; for (const t of list) { const d = el('div'); d.innerHTML = IC.svg(t.ok ? 'check' : 'x', 14) + ' <b>' + esc(t.name) + '</b> ' + esc(t.ok ? t.text.slice(0, 50) : t.why); d.style.color = t.ok ? 'var(--ok)' : 'var(--muted)'; tools.appendChild(d); } });
        const row = el('div'); row.classList.add('bar'); const mk = (l, f) => { const b = el('button', 'btn', l); b.onclick = f; row.appendChild(b); };
        mk('Импорт из ~/.ssh/config', () => aside(box, importSsh)); mk('Папка с ansible inventory', () => aside(box, updateFromAnsible)); mk('Импорт SecureCRT', () => aside(box, importSecureCrt)); mk('Jira, GitLab, GitHub', () => aside(box, integrationsDialog)); mk('Подготовить VS Code', () => aside(box, prepareVSCode)); body.appendChild(row);
        {
          const r = el('div'); r.style.cssText = 'display:flex;flex-direction:column;gap:4px;margin-top:4px';
          r.appendChild(el('span', '', 'SSH-ключ по умолчанию (необязательно)'));
          const kr = el('div', 'bar'); kr.style.cssText = 'display:flex;gap:6px;align-items:center';
          const kp = el('input'); kp.style.cssText = 'flex:1'; kp.placeholder = 'пусто: используется ssh-agent / ~/.ssh'; kp.value = cfg().defaultSshKey || ''; kp.setAttribute('aria-label', 'SSH-ключ по умолчанию');
          kp.onchange = () => { const v = kp.value.trim(); if (v) cfg().defaultSshKey = v; else delete cfg().defaultSshKey; save(); };
          const kb = el('button', 'btn', '::files Выбрать…');
          kb.onclick = async () => { const home = String((await resolveHome()) || '').replace(/[\\/]+$/, ''); const f = await pickFile({ title: 'SSH-ключ по умолчанию', defaultPath: home ? home + (isWin ? '\\.ssh' : '/.ssh') : undefined }); if (!f) return; cfg().defaultSshKey = f; save(); kp.value = f; };
          const kc = el('button', 'btn', 'Сбросить');
          kc.onclick = () => { delete cfg().defaultSshKey; save(); kp.value = ''; };
          kr.append(kp, kb, kc); r.appendChild(kr);
          const kh = el('span', '', 'Будет подставляться для всех хостов, у которых не задан свой ключ или вход по паролю.'); kh.style.cssText = 'font-size:11.5px;color:var(--muted)'; r.appendChild(kh);
          body.appendChild(r);
        }
      } else {
        body.appendChild(el('div', 'od-sub', 'Провайдер и доступ Claude к хостам.'));
        const row = el('div'); row.classList.add('bar'); const mk = (l, f) => { const b = el('button', 'btn', l); b.onclick = f; row.appendChild(b); };
        mk('Провайдеры', () => aside(box, providersDialog)); mk('Доступ Claude к хостам', () => aside(box, () => grantDialog(''))); mk('Менеджер Claude', () => aside(box, () => claudeManager())); mk('Локальные модели', () => aside(box, localModelsDialog)); body.appendChild(row);
        toggleRow(body, 'Уведомления, когда Claude ждёт ответа или закончил', 'Только для сессий Claude.', () => cfg().notify !== false, (v) => { cfg().notify = v; });
        toggleRow(body, 'Проверять обновления раз в сутки', 'Только запрос к GitHub.', () => cfg().updateCheck, (v) => { cfg().updateCheck = v; });
      }
    }
    next.onclick = () => { if (step === STEPS.length - 1) finish(); else { step++; draw(); } };
    back.onclick = () => { if (step) { step--; draw(); } };
    skip.onclick = finish;
    draw();
  }, 760);
}

/* ---------- settings / permissions ---------- */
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
  const wrap = el('div'); wrap.style.cssText = 'position:fixed;inset:0;background:var(--scrim);display:flex;justify-content:center;padding-top:60px;z-index:' + (++zTop) + '';
  const box = el('div'); box.style.cssText = 'width:720px;max-width:94%;height:fit-content;max-height:80vh;overflow:auto;background:var(--box);border:1px solid var(--line3);border-radius:12px;padding:16px;display:flex;flex-direction:column;gap:10px';
  box.appendChild(el('div', 'od-title', 'Настройки · разрешения'));
  box.appendChild(el('div', '', 'Если стоят ✗ с EPERM, разрешение «full-access» не выдано. «Запросить» показывает системный запрос, «Управлять» открывает список разрешений приложения.')).style.color = 'var(--muted)';
  const pre = el('pre', 'mono', log.join('\n')); pre.style.cssText = 'background:var(--term);border:1px solid var(--line);border-radius:8px;padding:10px;font-size:12px;white-space:pre-wrap;user-select:text;margin:0';
  box.appendChild(pre);
  const row = el('div'); row.classList.add('od-foot');
  const again = el('button', 'btn primary', 'Запросить'); const close = el('button', 'btn', 'Закрыть'); const cp = el('button', 'btn', 'Копировать'); cp.onclick = async () => note((await copyText(pre.textContent)) ? 'Скопировано.' : 'Не удалось скопировать: выделите текст мышью.');
  again.onclick = () => { wrap.remove(); permissionsPanel('request'); }; close.onclick = () => wrap.remove();
  const mg = el('button', 'btn', 'Управлять'); mg.onclick = () => { wrap.remove(); permissionsPanel('manage'); };
  row.append(cp, close, mg, again); box.appendChild(row); wrap.appendChild(box); document.body.appendChild(wrap);
}

/* ---------- wiring ---------- */
function icon() {
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d');
  g.fillStyle = '#4cc9b0'; g.beginPath(); g.roundRect(16, 16, 224, 224, 52); g.fill();
  g.strokeStyle = '#0d0f13'; g.lineWidth = 22; g.lineCap = 'round'; g.lineJoin = 'round';
  g.beginPath(); g.moveTo(70, 92); g.lineTo(116, 128); g.lineTo(70, 164); g.moveTo(138, 176); g.lineTo(186, 176); g.stroke();
  return c.toDataURL('image/png');
}

/* ---------- design: theme, scale, density, fonts, sections, top bar ---------- */
const DEFAULTS_D = { theme: 'dark', accent: 'theme', shape: 'theme', bgfx: 'theme', bgImage: '', panelOpacity: 84, nav: 'top', density: 'auto', palette: 'auto', uiFont: 'inter', term: { family: 'jetbrains', size: 13 }, edit: { family: 'jetbrains', size: 13 }, modes: DZ.DEFAULT_MODES };
const D = () => { const d = (state.ui && state.ui.design) || {}; return { ...DEFAULTS_D, ...d, term: { ...DEFAULTS_D.term, ...(d.term || {}) }, edit: { ...DEFAULTS_D.edit, ...(d.edit || {}) } }; };
const setD = (patch) => { state.ui.design = { ...(state.ui.design || {}), ...patch }; save(); applyDesign(); };
let display = { id: 'main', width: 1920, height: 1080, factor: 1 };
const sysDark = () => { try { return window.matchMedia('(prefers-color-scheme: dark)').matches; } catch (e) { return true; } };
const themeId = () => DZ.resolveTheme(D().theme, sysDark());
const monacoTheme = () => (DZ.isThemeDark(themeId()) ? 'opsdeck' : 'opsdeck-light');
const curScale = () => { const by = (state.ui.design && state.ui.design.scaleBy) || {}; const v = by[display.id]; return DZ.nearestScale(v !== undefined ? v : DZ.suggestScale(display.width)); };
const setScale = (pct) => { const by = { ...((state.ui.design && state.ui.design.scaleBy) || {}) }; by[display.id] = DZ.nearestScale(pct); setD({ scaleBy: by }); };
const termPaletteId = () => { const d = D(); return d.palette === 'auto' ? DZ.themePaletteId(themeId()) : d.palette; };
const termTheme = () => DZ.paletteFor(termPaletteId(), DZ.isThemeDark(themeId())).theme;
let sessCount = 0;
function setSessCount(n) { if (n === sessCount) return; sessCount = n; chrome(); }
function chrome() {
  const set = (id, icon, label, extra) => { const b = $(id); if (!b) return; b.innerHTML = IC.svg(icon, 15) + (label ? '<span>' + esc(label) + '</span>' : '') + (extra || ''); };
  const defIsAgy = state && state.providers && PV.cliOf(providers()[defaultProviderId()]) === 'agy';
  set('b-claude', 'plus', defIsAgy ? 'Новый Antigravity' : 'Новый Claude'); $('b-claude').title = 'Запустить новую AI-сессию. Стрелка рядом: другой провайдер, проект или отдельный worktree'; $('b-dock').title = 'Показать или скрыть AI рядом с текущим разделом. Сессия остаётся запущенной (Ctrl+Shift+D)'; set('b-claude-more', 'down', ''); set('b-shell', 'terminal', 'Терминал'); $('b-shell').title = 'Новый терминал на этом компьютере';
  set('b-sessions', 'list', 'Сессии', sessCount ? '<span class="count">' + sessCount + '</span>' : '');
  set('b-dock', 'sparkle', 'Claude рядом'); set('b-scripts', 'scroll', 'Скрипты'); set('b-menu', 'dots', 'Меню'); set('b-k', 'search', 'Поиск', '<kbd>Ctrl K</kbd>');
  set('b-settings', 'gear', ''); set('b-shot', 'camera', ''); set('b-file', 'clip', '');
  $('st2').textContent = 'Ops Deck ' + APP_VERSION;
}
function applyDesign() {
  const d = D(); const th = themeId(); const root = document.documentElement;
  root.dataset.theme = th; document.body.dataset.theme = th; document.body.dataset.nav = d.nav;
  document.body.dataset.density = d.density === 'auto' ? DZ.densityFor(display.width) : d.density;
  if (d.shape && d.shape !== 'theme') document.body.dataset.shape = d.shape; else delete document.body.dataset.shape;
  if (d.bgfx && d.bgfx !== 'theme') document.body.dataset.bgfx = d.bgfx; else delete document.body.dataset.bgfx;
  const av = DZ.accentVars(d.accent, th);
  for (const k of ['--accent', '--accent2', '--ink', '--sel', '--selline', '--focus']) {
    if (av && av[k]) root.style.setProperty(k, av[k]); else root.style.removeProperty(k);
  }
  const wall = $('bg-wall');
  const bgPath = (d.bgImage || '').trim();
  const op = Math.max(55, Math.min(98, Number(d.panelOpacity ?? 84) || 84));
  root.style.setProperty('--panel-alpha', op + '%');
  root.style.setProperty('--term-alpha', Math.min(98, op + 6) + '%');
  if (wall) {
    if (bgPath) {
      const url = /^https?:|^data:|^file:/i.test(bgPath) ? bgPath : encodeURI('file:///' + bgPath.replace(/\\/g, '/').replace(/^\/+/, '')).replace(/#/g, '%23');
      wall.style.backgroundImage = 'url("' + url.replace(/"/g, '\\"') + '")';
      document.body.dataset.wall = 'on';
    } else {
      wall.style.backgroundImage = '';
      delete document.body.dataset.wall;
    }
  }
  root.style.setProperty('--ui-font', d.uiFont === 'system' ? "'Segoe UI', system-ui, -apple-system, sans-serif" : DZ.UI_FONT);
  root.style.setProperty('--mono-font', DZ.monoCss(d.term.family));
  const tt = termTheme(); root.style.setProperty('--term', tt.background);
  const sc = curScale() / 100;
  if (desktop && desktop.window && desktop.window.setZoom) desktop.window.setZoom(sc).then(() => setTimeout(() => { fitTab(activeTab); fitTab(dockTab); }, 60)).catch(() => {}); else root.style.zoom = String(sc);
  for (const t of tabs) { try { t.term.options.fontFamily = DZ.monoCss(d.term.family); t.term.options.fontSize = DZ.clampSize(d.term.size); t.term.options.theme = tt; fitTab(t); } catch (e) { /* hidden */ } }
  try { if (window.monaco) { monaco.editor.setTheme(monacoTheme()); for (const ed of monaco.editor.getEditors()) ed.updateOptions({ fontFamily: DZ.monoCss(d.edit.family), fontSize: DZ.clampSize(d.edit.size), fontLigatures: false }); } } catch (e) { /* editor not open */ }
  drawModes(); chrome();
}
function drawModes() {
  const d = D(); const modes = DZ.enabledModes(d.modes); const cur = state.ui.mode || 'hosts';
  const mk = (m, cls) => { const b = el('button', cls || ''); b.innerHTML = IC.svg(m.icon, 15) + '<span>' + esc(m.title) + '</span>'; b.classList.toggle('on', m.id === cur); b.title = m.title; b.onclick = () => setMode(m.id); return b; };
  const more = (list) => { const b = el('button'); b.innerHTML = IC.svg('more', 15) + '<span>Ещё</span>'; if (list.some((m) => m.id === cur)) b.classList.add('on'); b.onclick = () => desktop.Menu.popup(list.map((m) => ({ label: m.title, type: 'checkbox', checked: m.id === cur, click: () => setMode(m.id) }))).catch(() => {}); return b; };
  const bar = $('modebar'); bar.textContent = ''; $('rail').textContent = ''; $('sidemodes').textContent = '';
  if (d.nav === 'rail') {
    for (const m of modes) { const b = mk(m); b.querySelector('span').textContent = m.short; $('rail').appendChild(b); }
  } else if (d.nav === 'side') {
    const fixed = modes.filter((m) => m.fixed), rest = modes.filter((m) => !m.fixed);
    for (const m of fixed) $('sidemodes').appendChild(mk(m));
    if (rest.length) { const t = el('button'); t.innerHTML = IC.svg('layout', 15) + '<span>Инструменты</span>'; if (rest.some((m) => m.id === cur)) t.classList.add('on'); t.onclick = () => desktop.Menu.popup(rest.map((m) => ({ label: m.title, type: 'checkbox', checked: m.id === cur, click: () => setMode(m.id) }))).catch(() => {}); $('sidemodes').appendChild(t); }
  } else {
    const sp = DZ.splitModes(modes, Math.max(260, window.innerWidth - 940));
    for (const m of sp.shown) bar.appendChild(mk(m));
    if (sp.more.length) bar.appendChild(more(sp.more));
  }
}
let resizeT = null; window.addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(drawModes, 120); });
const zoomStep = (dir) => { const i = DZ.SCALES.indexOf(curScale()); setScale(dir === 'reset' ? DZ.suggestScale(display.width) : DZ.SCALES[Math.max(0, Math.min(DZ.SCALES.length - 1, i + (dir === 'in' ? 1 : -1)))]); note('Масштаб интерфейса: ' + curScale() + '%', 1800); };
async function initDesign() {
  try {
    if (desktop.window && desktop.window.display) { display = await desktop.window.display(); desktop.window.onDisplay((d) => { display = d; applyDesign(); }); desktop.window.onZoomKey(zoomStep); }
    else display = { id: 'page', width: window.screen.width, height: window.screen.height, factor: window.devicePixelRatio || 1 };
  } catch (e) { /* defaults */ }
  try { window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (D().theme === 'auto') applyDesign(); }); } catch (e) { /* old engine */ }
  applyDesign();
}

async function main() {
  desktop = await claude.use('desktop').catch(() => null);
  if (!desktop?.fs || !desktop?.pty) return gate();
  // Every menu of the app is drawn in the app's own style (the system menu looked foreign next to it).
  desktop = { ...desktop, Menu: { ...(desktop.Menu || {}), popup: (items, at) => htmlMenu(items, at) } };
  isWin = (await desktop.os.platform().catch(() => '')) === 'win32';
  desktop.app.dock.setIcon(icon()).catch(() => {});
  desktop.window.setOptions({ width: 1280, height: 800, minWidth: 900, minHeight: 560 }).catch(() => {});
  await load(); installDebugHooks(); await initDesign(); pruneLogs(); setInterval(pruneLogs, 3600e3); restoreSnippets().then(loadSources).catch(() => {});
  providers();
  render(); renderTabs(); setMode(['hosts', 'claude'].includes(state.ui.mode) ? state.ui.mode : (state.ui.baseMode || 'hosts'), true);
  if (!state.ui.wizardDone) setTimeout(wizard, 400);
  if (desktop.app && desktop.app.onCloseRequest) desktop.app.onCloseRequest(onCloseRequest);
  setInterval(() => refreshTabTitles().catch(() => {}), 15000); setTimeout(() => refreshTabTitles().catch(() => {}), 4000);
  if (state.ui.wizardDone) setTimeout(async () => { await showWhatsNew().catch((e) => note('Что нового: ' + e.message, 9000)); if (state.ui.lastSession) await offerRestore().catch((e) => note('Восстановление: ' + e.message, 9000)); }, 600);
  else { state.ui.lastSeenVersion = APP_VERSION; save(); }
  if (desktop.update && desktop.update.onEvent) desktop.update.onEvent(onUpdateEvent);
  initShell().catch((e) => note('Интеграция с системой: ' + e.message, 9000));
  if (cfg().updateCheck && UPD.shouldCheck(state.ui.lastUpdateCheck, Date.now())) setTimeout(() => checkUpdates(false), 3000);
  $('q').oninput = (e) => { filter.q = e.target.value; render(); };
  if (state.ui.brokerOn) { syncBrokerMcp(); publishGrants(); setInterval(pollBroker, 800); }
  window.addEventListener('ops-broker-on', () => setInterval(pollBroker, 800), { once: true });
  $('b-claude').onclick = () => openClaude(defaultProviderId());
  $('b-claude-more').onclick = claudeMoreMenu;
  if ($('b-model')) $('b-model').onclick = () => openModelMenu(activeTab);
  if ($('b-handoff')) $('b-handoff').onclick = () => handoffActiveTab(activeTab);
  $('b-sessions').onclick = () => sessionsOverview();
  setInterval(notifyTick, 1500);
  $('b-newhost').onclick = () => addHostDialog(null);
  $('b-hostmenu').onclick = () => desktop.Menu.popup([
    { label: 'Новый хост…', click: () => addHostDialog(null) },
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
  const claudeMenuItems = () => ([
    { label: 'Провайдеры…', icon: 'plug', click: providersDialog },
    { label: 'Менеджер Claude (MCP, skills, плагины, CLAUDE.md)…', icon: 'gear', click: () => claudeManager() },
    { label: 'Локальные модели (Ollama)…', icon: 'monitor', click: localModelsDialog },
    { label: 'Доступ Claude к хостам…', click: () => grantDialog('') },
    { type: 'separator' },
    { label: 'Очередь передачи…', icon: 'list', click: handoffQueueDialog },
    { label: 'Расход токенов…', icon: 'star', click: usageDialog },
  ]);
  // Menu by topic: SSH work, sections (tools), Claude, integrations. Saved commands and scripts have their own button.
  const sshMenuItems = () => ([
    { label: 'Новый хост…', icon: 'plus', click: () => addHostDialog(null) },
    { label: 'SSH-правила (knock, маски, конфиг)…', icon: 'gear', click: sshRules },
    { type: 'separator' },
    { label: 'Отправить команду во все SSH-вкладки…', icon: 'terminal', click: () => broadcastDialog() },
    { label: 'SSH-туннель (проброс порта)…', icon: 'link', click: tunnelDialog },
    { label: 'Копировать файлы (scp, rsync)…', icon: 'copy', click: copyFileDialog },
    { label: 'Сравнить два хоста…', icon: 'eye', click: () => compareHostsDialog() },
    { label: 'Журналы SSH-сессий…', icon: 'files', click: () => sessionLogsDialog() },
  ]);
  const toolMenuItems = () => ([
    { label: 'Файлы: компьютер и хосты', icon: 'files', click: () => openSection('files', () => fileBrowserDialog()) },
    { label: 'Репозитории: просмотр и правка', icon: 'branch', click: () => openSection('repos', workspacePick) },
    { label: 'Docker: контейнеры, логи, нагрузка', icon: 'box', click: () => openSection('docker', () => dockerDialog()) },
    { label: 'Ansible: плейбуки, проверка, запуск', icon: 'play', click: () => openSection('ansible', () => ansibleDialog()) },
    { type: 'separator' },
    { label: 'Журнал действий (вы и Claude)', icon: 'scroll', click: () => openSection('journal', () => actionJournal()) },
  ]);
  // Scripts: the commands that fit the active tab, grouped by folder; each opens «вставить / выполнить».
  const scriptMenuItems = () => {
    const list = allSnippets().filter((s) => SN.appliesTo(s, activeHostInfo())); const by = new Map();
    for (const s of list) { const f = s.folder || ''; if (!by.has(f)) by.set(f, []); by.get(f).push(s); }
    const item = (s) => ({ label: s.name, submenu: [{ label: 'Вставить в терминал', icon: 'copy', click: () => useSnippet(s, 'paste') }, { label: 'Выполнить', icon: 'play', click: () => useSnippet(s, 'run') }] });
    const out = [];
    if (list.length) { out.push({ type: 'header', label: activeHostInfo() ? 'Для этого хоста' : 'Для текущей вкладки' }); for (const [f, ss] of [...by].sort((a, b) => a[0].localeCompare(b[0]))) { if (!f) out.push(...ss.slice(0, 30).map(item)); else out.push({ label: f, icon: 'files', submenu: ss.slice(0, 40).map(item) }); } out.push({ type: 'separator' }); }
    else out.push({ label: 'Подходящих команд нет', enabled: false }, { type: 'separator' });
    out.push({ label: 'Все команды и скрипты…', icon: 'list', click: snippetsDialog }, { label: 'Папки со скриптами…', icon: 'files', click: sourcesDialog });
    return out;
  };
  const intMenuItems = () => ([
    { label: 'Подключения (Jira, GitLab, GitHub)…', click: integrationsDialog },
    { type: 'separator' },
    { label: 'GitLab: пайплайны, файлы, раннеры…', click: () => gitlabDialog() },
    { label: 'Сводка времени и ворклоги Jira…', click: () => worklogDialog() },
    { label: 'Динамика бэклога Jira…', click: backlogDialog },
  ]);
  $('b-menu').onclick = () => desktop.Menu.popup([{ label: 'Хосты и SSH', icon: 'server', submenu: sshMenuItems() }, { label: 'Инструменты', icon: 'layout', submenu: toolMenuItems() }, { label: 'Claude', icon: 'sparkle', submenu: claudeMenuItems() }, { label: 'Интеграции', icon: 'plug', submenu: intMenuItems() }, { type: 'separator' }, ...(desktop.debug && desktop.debug.on ? [{ label: 'Отладка: открыть папку с логами', icon: 'alert', click: () => desktop.debug.openFolder() }, { type: 'separator' }] : []), { label: 'Настройки…', icon: 'gear', click: () => settingsDialog() }]).catch(() => {});
  $('b-scripts').onclick = () => desktop.Menu.popup(scriptMenuItems()).catch(() => {});
  $('b-settings').onclick = () => settingsDialog();
  $('b-dock').onclick = toggleDock;
  $('b-shell').onclick = openShell;
  $('b-k').onclick = openPalette;
  $('b-file').onclick = pickFiles;
  $('b-shot').onclick = () => pasteScreenshot().then((ok) => { if (!ok) note('Картинку из буфера получить не удалось.' + shotErr + ' Win+Shift+S копирует в буфер; если уже копировали, пришлите этот текст.', 15000); });
  $('note').onclick = async () => { if (window.getSelection().toString()) return; if (await copyText($('note').textContent)) $('note').style.borderColor = 'var(--accent)'; };
  $('terms').addEventListener('dragover', (e) => { e.preventDefault(); });
  $('terms').addEventListener('drop', (e) => { e.preventDefault(); if (e.dataTransfer.files.length) attachFiles([...e.dataTransfer.files]); });
  $('sq').oninput = (e) => { sessionQ = e.target.value; renderSessions(); };
  $('b-proj').onclick = () => addProjectFrom('');
  $('b-rescan').onclick = scanSessions;
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); }
    else if (e.key === '/' && !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName) && !document.activeElement?.classList.contains('xterm-helper-textarea')) { e.preventDefault(); $('q').focus(); }
  });
  new ResizeObserver(() => { fitTab(activeTab); }).observe($('terms'));
  new ResizeObserver(() => { fitTab(dockTab); }).observe($('dockbody'));
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { fitTab(activeTab); fitTab(dockTab); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { fitTab(activeTab); fitTab(dockTab); } });
  if (!Object.keys(state.hosts).length) note('Начните с «Импорт ssh»: хосты возьмутся из вашего ~/.ssh/config.', 10000);
}
main().catch((e) => note('Ошибка запуска: ' + e.message, 15000));

// debug/screenshot hook for the desktop shell
window.__ops = { sessionLogsDialog, logSession, flushLog, listLogs, pruneLogs, logEnv: () => ({ cfg: cfg(), state, T, SL, save }), setMode, applyDesign, setD, D, drawModes, notifyTick, actionJournal, diagnoseHost, hostNotesDialog, compareHostsDialog, createWorktree, removeWorktree, sessionsOverview, openClaude, ansibleSecrets, ansibleForgetSecrets, readToken, workspaceDialog, editTextDialog, fileBrowserDialog, handleDockerRequest, handleAnsibleRequest, confirmCommand, dockerDialog, ansibleDialog, ansibleAddRepo: (n, p) => { acfg().repos.push({ name: n, path: p }); }, testSource: async (p) => { sources().push({ name: 'тест', path: p }); await loadSources(); }, sourcesDialog, openWebTab, setSnippets: (l) => { state.snippets = l; }, fillSnippet, editSnippet, snippetsDialog, broadcastDialog, settingsDialog, handoffQueueDialog, worklogDialog, backlogDialog, gitlabDialog, integrationsDialog, usageDialog, resetDialog, reviewDialog, deleteHostsDialog, wizard, providersDialog, claudeManager };
