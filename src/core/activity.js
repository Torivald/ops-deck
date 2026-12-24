'use strict';
// Pure helpers: notifications about sessions, the action journal, and the pre-run check screen.
const WT = require('./worktree.js');

// Strip ANSI/OSC/DCS escape sequences and control chars to tell real terminal output from TUI cursor/title refreshes.
function isVisibleOutput(chunk) {
  const s = String(chunk || '')
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b[PX^_][\s\S]*?\x1b\\/g, '')
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b[@-Z\\-_]/g, '')
    .replace(/[\x00-\x1f\x7f]/g, '')
    .trim();
  return s.length > 0;
}
// Ignore automatic terminal query/focus replies (CPR, DA, focus in/out, OSC/DCS/APC reports, mouse events) when tracking user input.
function isUserInput(chunk) {
  const s = String(chunk || '')
    .replace(/\x1b\[\d+;\d+R/g, '')
    .replace(/\x1b\[[?>=]?[\d;]*c/g, '')
    .replace(/\x1b\[[IO]/g, '')
    .replace(/\x1b\[<\d+;\d+;\d+[Mm]/g, '')
    .replace(/\x1b\[M[\s\S]{3}/g, '')
    .replace(/\x1b\]1[01];[^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b[P_][\s\S]*?(?:\x07|\x1b\\)/g, '');
  return s.length > 0;
}

// ---- 1. notifications -------------------------------------------------------------------------
// prev: {id: {state, busySince, notifiedDone, notifiedAsk, notifiedInputAt}}, returns the events to notify about and the new memory.
// Only claude tabs notify: «ждёт вашего ответа» (needs a click) and «закончил» (was busy for a while, now idle).
// Native Claude notifications are keyed by submitted turns. Focus, typing,
// and switching to the overview must not make an old turn eligible again.
function transitions(prev, tabs, now) {
  const t = now || Date.now(); const next = {}; const events = [];
  for (const tab of tabs || []) {
    const st = WT.sessionState(tab, t).id; const old = (prev || {})[tab.id] || {};
    if (tab.claudeOverview) {
      next[tab.id] = { ...old, state: 'overview', busySince: 0 };
      continue;
    }
    const native = tab.cli === 'claude' || tab.claudeSubmitAt !== undefined;
    const inputAt = Number(native ? tab.claudeSubmitAt : tab.lastInput) || 0;
    const newTurn = old.notifiedInputAt !== undefined && inputAt > old.notifiedInputAt;
    let notifiedDone = newTurn ? false : !!old.notifiedDone;
    let notifiedAsk = newTurn ? false : !!old.notifiedAsk;
    let notifiedInputAt = newTurn ? undefined : old.notifiedInputAt;
    let doneSubmitAt = old.doneSubmitAt;
    let busySince = old.busySince || 0;
    if (st === 'busy') busySince = busySince || t; else if (st !== 'idle') busySince = 0;
    if (tab.kind === 'claude') {
      if (st === 'ask' && old.state !== 'ask' && !notifiedAsk) {
        events.push({ id: tab.id, title: tab.title, kind: 'ask', text: 'ждёт вашего ответа' });
        notifiedAsk = true;
        notifiedDone = true;
        notifiedInputAt = inputAt;
      } else if (st === 'idle' && old.state === 'busy' && old.busySince && t - old.busySince >= 8000 && !notifiedDone
        && (!native || (inputAt > (old.doneSubmitAt || 0) && (tab.lastOut || 0) > inputAt))) {
        events.push({ id: tab.id, title: tab.title, kind: 'done', text: 'закончил и ждёт ввода' });
        notifiedDone = true;
        notifiedInputAt = inputAt;
      } else if (st === 'done' && old.state && old.state !== 'done') {
        events.push({ id: tab.id, title: tab.title, kind: 'exit', text: 'сессия завершилась' });
      }
    }
    // Even a short or foreground completion consumes the turn. A later
    // repaint can look busy for >8s while still showing the same footer.
    if (native && (st === 'idle' || st === 'ask')) doneSubmitAt = Math.max(doneSubmitAt || 0, inputAt);
    if (st === 'idle' && old.state === 'busy') busySince = 0;
    next[tab.id] = { state: st, busySince, notifiedDone, notifiedAsk, notifiedInputAt, doneSubmitAt };
  }
  return { events, next };
}
// Keep the receipt for the lifetime of the terminal, even if a poll skips it.
// Consume events before focus/preferences filter them, never queue for blur.
function createTabNotifier() {
  const memory = new WeakMap();
  return (tabs, now) => {
    const events = [];
    for (const tab of tabs) {
      if (tab.kind !== 'claude') continue;
      const { next, events: pending } = transitions({ [tab.id]: memory.get(tab) }, [tab], now);
      memory.set(tab, next[tab.id]);
      events.push(...pending);
    }
    return events;
  };
}
// Window title badge: how many claude sessions wait for the user.
function badge(tabs, now) {
  const n = (tabs || []).filter((x) => x.kind === 'claude' && WT.sessionState(x, now).id === 'ask').length;
  return n ? '(' + n + ') ' : '';
}

// ---- 3. action journal ------------------------------------------------------------------------
const CLAUDE_KINDS = /^(RUN|DENY|USER-REFUSED|INT-RUN|INT-DENY|INT-USER-REFUSED|DOCKER|DOCKER-DENY|ANSIBLE|ANSIBLE-DENY|OPS-USER-REFUSED)$/;
function parseJournal(text) {
  const out = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = /^(\d{4}-\d\d-\d\dT[\d:.]+Z?)\s+([A-Z][A-Z-]*)\s*(.*)$/.exec(line);
    if (!m) continue;
    const kind = m[2]; let rest = m[3]; const at = Date.parse(m[1]);
    const by = CLAUDE_KINDS.test(kind) ? 'Claude' : /^USER-/.test(kind) && !/REFUSED/.test(kind) ? 'вы' : /REFUSED/.test(kind) ? 'Claude' : 'вы';
    const outcome = /DENY$/.test(kind) ? 'запрещено правилами' : /REFUSED/.test(kind) ? 'отклонено вами' : 'выполнено';
    let host = '';
    const h = /^([^\s:]+):\s*(.*)$/.exec(rest);
    if (/^(RUN|DENY|USER-REFUSED)$/.test(kind) && h) { host = h[1]; rest = h[2]; }
    else if (/^(DOCKER|USER-SSH|USER-DIAG|USER-COMPARE)$/.test(kind)) { const p = rest.split(/\s+/); host = p.shift() || ''; rest = p.join(' '); }
    out.push({ at, kind, by, outcome, host, text: rest });
  }
  return out;
}
function filterJournal(entries, f) {
  const q = String((f && f.q) || '').toLowerCase(); const since = (f && f.since) || 0;
  return (entries || []).filter((e) => (!since || e.at >= since) && (!f || !f.by || e.by === f.by) && (!f || !f.outcome || e.outcome === f.outcome) && (!q || (e.host + ' ' + e.text + ' ' + e.kind).toLowerCase().includes(q)));
}
function journalReport(entries) {
  const d = (ms) => { const x = new Date(ms); const p = (n) => String(n).padStart(2, '0'); return x.getFullYear() + '-' + p(x.getMonth() + 1) + '-' + p(x.getDate()) + ' ' + p(x.getHours()) + ':' + p(x.getMinutes()); };
  return (entries || []).map((e) => d(e.at) + '  ' + e.by.padEnd(6) + ' ' + e.outcome.padEnd(20) + ' ' + (e.host ? e.host + '  ' : '') + e.text).join('\n');
}

// ---- 2. check screen before a real run --------------------------------------------------------
// params: ansible params, hosts: [{name,tags,known}], pol: AN.runPolicy result, lastCheck: {ok, at, params}
// opts.inventoryRead === false: no inventory was read, so an empty host list means «unknown», not «all of inventory».
function preflight(p, hosts, pol, lastCheck, argvLine, now, opts) {
  const t = now || Date.now(); const hs = hosts || []; const prod = hs.filter((h) => (h.tags || []).includes('prod'));
  const L = []; let level = 'ok';
  L.push('Команда: ' + argvLine);
  L.push('Режим: ' + ({ run: 'реальный запуск', diff: 'запуск с --diff', check: 'check', checkdiff: 'check с --diff' }[p.mode] || p.mode));
  L.push('Хостов: ' + (hs.length || (opts && opts.inventoryRead === false ? 'неизвестно (inventory не прочитан, список определит ansible)' : 'все из inventory')) + (prod.length ? ', из них prod: ' + prod.length + ' (' + prod.slice(0, 8).map((h) => h.name).join(', ') + (prod.length > 8 ? ' …' : '') + ')' : ''));
  if (hs.length) L.push('Список: ' + hs.slice(0, 12).map((h) => h.name).join(', ') + (hs.length > 12 ? ' …' : ''));
  L.push('Область: ' + (p.limit ? '--limit ' + p.limit : 'БЕЗ --limit (все хосты inventory)'));
  if (!p.limit) level = 'warn';
  if (p.tags && p.tags.length) L.push('Теги: ' + p.tags.join(', ')); if (p.skipTags && p.skipTags.length) L.push('Пропуск тегов: ' + p.skipTags.join(', '));
  const keys = Object.keys(p.extraVars || {}); if (keys.length) L.push('Переменные -e: ' + keys.join(', ') + ' (значения не показываю)');
  if (p.serial) L.push('serial: ' + p.serial); if (p.become) L.push('С повышением прав (become)');
  const same = lastCheck && lastCheck.params && JSON.stringify(Object.assign({}, lastCheck.params, { mode: 0 })) === JSON.stringify(Object.assign({}, p, { mode: 0 }));
  if (lastCheck && lastCheck.ok && same) L.push('✓ Check с теми же параметрами прошёл ' + Math.max(1, Math.round((t - lastCheck.at) / 60000)) + ' мин назад');
  else { L.push(lastCheck && !lastCheck.ok ? '✗ Последний check закончился ошибкой или не завершился' : '· Check с этими параметрами не делался'); if (prod.length) level = 'danger'; else if (level === 'ok') level = 'warn'; }
  if (prod.length && level !== 'danger') level = 'warn';
  const unk = hs.filter((h) => !h.known).length; if (unk) L.push('⚠ Хостов не из вашего списка SSH: ' + unk);
  return { lines: L, level, prod: prod.map((h) => h.name), needsCheckWord: !!(pol && pol.needs && pol.needs.includes('check-or-type-prod')), noLimit: !!(pol && pol.needs && pol.needs.includes('nolimit')) };
}

// ---- 6. host notes and checklists --------------------------------------------------------------
// Stored in state.hosts[alias].notes = {text, items:[{t, done}]}. Never published to the broker.
function noteSummary(n) {
  if (!n) return { has: false, open: 0, total: 0 };
  const items = n.items || []; const open = items.filter((i) => !i.done).length;
  return { has: !!(String(n.text || '').trim() || items.length), open, total: items.length };
}
function cleanNotes(n) {
  const items = ((n && n.items) || []).map((i) => ({ t: String(i.t || '').trim().slice(0, 200), done: !!i.done })).filter((i) => i.t).slice(0, 60);
  return { text: String((n && n.text) || '').slice(0, 20000), items };
}
function searchNotes(hosts, q) {
  q = String(q || '').trim().toLowerCase(); if (!q) return [];
  return Object.entries(hosts || {}).filter(([, h]) => h.notes && (String(h.notes.text || '') + ' ' + (h.notes.items || []).map((i) => i.t).join(' ')).toLowerCase().includes(q)).map(([a]) => a);
}

module.exports = { transitions, createTabNotifier, badge, isVisibleOutput, isUserInput, parseJournal, filterJournal, journalReport, preflight, noteSummary, cleanNotes, searchNotes };
