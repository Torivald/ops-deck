'use strict';
// Pure helpers for KeePass (.kdbx) entries search/filtering and keepassxc-cli argument building & output parsing.

function buildCliArgs(action, opts) {
  const o = opts || {};
  const db = String(o.dbPath || '').trim();
  if (!db) throw new Error('укажите путь к базе .kdbx');
  const keyArgs = o.keyFile ? ['-k', String(o.keyFile).trim()] : [];
  if (action === 'search') {
    const q = String(o.query || '').trim() || '*';
    return ['search', '-q', ...keyArgs, db, q];
  }
  if (action === 'ls') {
    return ['ls', '-q', '-R', '-f', ...keyArgs, db];
  }
  if (action === 'show') {
    if (!o.entryPath) throw new Error('укажите путь записи');
    return ['show', '-q', '-s', '--show-attachments', ...keyArgs, db, String(o.entryPath)];
  }
  if (action === 'show-attr') {
    if (!o.entryPath || !o.attr) throw new Error('укажите запись и поле');
    return ['show', '-q', '-s', '-a', String(o.attr), ...keyArgs, db, String(o.entryPath)];
  }
  if (action === 'attachment-export') {
    if (!o.entryPath || !o.attachmentName || !o.outFile) throw new Error('укажите запись, имя вложения и путь');
    return ['attachment-export', '-q', ...keyArgs, db, String(o.entryPath), String(o.attachmentName), String(o.outFile)];
  }
  if (action === 'add') {
    if (!o.entryPath) throw new Error('укажите путь новой записи');
    const args = ['add', '-q', '-p', ...keyArgs];
    if (o.username) args.push('-u', String(o.username));
    if (o.url) args.push('--url', String(o.url));
    args.push(db, String(o.entryPath));
    return args;
  }
  throw new Error('неизвестная операция keepassxc-cli: ' + action);
}

function parseCliSearch(stdout) {
  return String(stdout || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.endsWith('/') && !/^Enter password/i.test(l));
}

function parseCliShow(stdout) {
  const out = { title: '', username: '', password: '', url: '', notes: '', tags: [], attachments: [], custom: {} };
  let mode = '';
  for (const raw of String(stdout || '').split(/\r?\n/)) {
    if (/^Attachments:\s*$/i.test(raw.trim())) { mode = 'att'; continue; }
    if (mode === 'att') {
      const am = /^\s*(?:-\s*)?(.+?)(?:\s+\(\d+.*\))?$/.exec(raw);
      if (am && am[1].trim() && !/^[A-Za-z]+:/.test(raw)) { out.attachments.push(am[1].trim()); continue; }
      mode = '';
    }
    const m = /^([A-Za-z0-9 _-]+):\s*(.*)$/.exec(raw);
    if (!m) {
      if (mode === 'notes') out.notes += (out.notes ? '\n' : '') + raw;
      continue;
    }
    const k = m[1].trim().toLowerCase();
    const v = m[2];
    mode = '';
    if (k === 'title') out.title = v;
    else if (k === 'username') out.username = v;
    else if (k === 'password') out.password = v;
    else if (k === 'url') out.url = v;
    else if (k === 'tags') out.tags = v.split(/[;,]+/).map((x) => x.trim()).filter(Boolean);
    else if (k === 'notes') { out.notes = v; mode = 'notes'; }
    else if (k !== 'uuid') out.custom[m[1].trim()] = v;
  }
  return out;
}

function filterEntries(entries, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return (entries || []).slice();
  return (entries || []).filter((e) => {
    const hay = [
      e.title, e.username, e.url, e.group, e.path, e.notes,
      ...(e.tags || []),
      ...(e.attachments || []),
      ...(e.customKeys || []),
    ].join(' ').toLowerCase();
    return hay.includes(q);
  });
}

module.exports = {
  buildCliArgs,
  parseCliSearch,
  parseCliShow,
  filterEntries,
};
