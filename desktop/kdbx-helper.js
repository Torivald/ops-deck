'use strict';
// Main-process secrets helper:
// 1) In-memory KeePass (.kdbx) engine via kdbxweb + pure-JS @noble/hashes Argon2d/Argon2id (KDBX4),
//    with per-database auto-lock timers so master passwords never stay on disk or in renderer state.
// 2) Short-lived 127.0.0.1 OIDC callback HTTP listener for HashiCorp Vault native OIDC login.
const fs = require('fs');
const http = require('http');
const path = require('path');
const { expand } = require('./api');

let kdbxReady = null;
function loadKdbx() {
  if (kdbxReady) return kdbxReady;
  const kdbxweb = require('kdbxweb');
  const a2 = require('@noble/hashes/argon2.js');
  kdbxweb.CryptoEngine.setArgon2Impl((password, salt, memory, iterations, length, parallelism, type, version) => {
    const fn = type === 2 ? a2.argon2id : a2.argon2d;
    const out = fn(new Uint8Array(password), new Uint8Array(salt), {
      t: iterations,
      m: memory,
      p: parallelism,
      dkLen: length,
      version,
    });
    return Promise.resolve(out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength));
  });
  kdbxReady = kdbxweb;
  return kdbxweb;
}

const unlocked = new Map(); // id -> { db, filePath, unlockedAt, autoLockMin, timer }

function toArrayBuffer(buf) {
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}

function fieldText(val) {
  if (val == null) return '';
  if (typeof val === 'string') return val;
  if (typeof val.getText === 'function') return val.getText();
  return String(val);
}

function resetTimer(id) {
  const rec = unlocked.get(id);
  if (!rec) return;
  if (rec.timer) { clearTimeout(rec.timer); rec.timer = null; }
  if (rec.autoLockMin > 0) {
    rec.timer = setTimeout(() => { lock(id); }, rec.autoLockMin * 60000);
    if (rec.timer.unref) rec.timer.unref();
  }
}

function lock(id) {
  const rec = unlocked.get(id);
  if (rec) {
    if (rec.timer) clearTimeout(rec.timer);
    rec.db = null;
    unlocked.delete(id);
  }
  return { ok: true };
}

function lockAll() {
  for (const id of [...unlocked.keys()]) lock(id);
  return { ok: true };
}

function status() {
  const list = [];
  for (const [id, rec] of unlocked.entries()) {
    list.push({ id, filePath: rec.filePath, unlockedAt: rec.unlockedAt, autoLockMin: rec.autoLockMin });
  }
  return { unlockedIds: list.map((x) => x.id), items: list };
}

function walkEntries(group, prefix, out) {
  const gName = group.name || '';
  const curPath = prefix ? prefix + '/' + gName : gName;
  if (group.name && /recycle bin|корзина/i.test(group.name)) return;
  for (const e of (group.entries || [])) {
    const title = fieldText(e.fields.get('Title'));
    const username = fieldText(e.fields.get('UserName'));
    const url = fieldText(e.fields.get('URL'));
    const notes = fieldText(e.fields.get('Notes'));
    const customKeys = [];
    for (const k of e.fields.keys()) {
      if (!['Title', 'UserName', 'Password', 'URL', 'Notes'].includes(k)) customKeys.push(k);
    }
    const attachments = [...e.binaries.keys()];
    out.push({
      uuid: e.uuid.id,
      title: title || '(без названия)',
      username,
      url,
      group: curPath,
      path: curPath ? curPath + '/' + title : title,
      tags: Array.isArray(e.tags) ? e.tags : [],
      hasPassword: !!fieldText(e.fields.get('Password')),
      customKeys,
      attachments,
      notesPreview: notes.slice(0, 120),
      entry: e,
    });
  }
  for (const sub of (group.groups || [])) walkEntries(sub, curPath, out);
}

async function makeCreds(kdbxweb, password, keyFilePath) {
  const pw = password ? kdbxweb.ProtectedValue.fromString(String(password)) : null;
  let keyBuf = null;
  if (keyFilePath) {
    const raw = await fs.promises.readFile(expand(keyFilePath));
    keyBuf = toArrayBuffer(raw);
  }
  return new kdbxweb.Credentials(pw, keyBuf);
}

async function unlock(opts) {
  const o = opts || {};
  const id = String(o.id || '').trim();
  const fp = expand(o.filePath || '');
  if (!id || !fp) throw new Error('укажите id и путь к файлу .kdbx');
  const kdbxweb = loadKdbx();
  const raw = await fs.promises.readFile(fp);
  const cred = await makeCreds(kdbxweb, o.password || '', o.keyFilePath || '');
  const db = await kdbxweb.Kdbx.load(toArrayBuffer(raw), cred);
  lock(id);
  const autoLockMin = Math.max(0, Math.min(240, Number(o.autoLockMin ?? 15) || 0));
  unlocked.set(id, { db, filePath: fp, unlockedAt: Date.now(), autoLockMin, timer: null });
  resetTimer(id);
  const all = [];
  walkEntries(db.getDefaultGroup(), '', all);
  return { ok: true, entryCount: all.length, name: db.meta && db.meta.name ? db.meta.name : path.basename(fp) };
}

async function createDb(opts) {
  const o = opts || {};
  const id = String(o.id || '').trim();
  const fp = expand(o.filePath || '');
  if (!id || !fp || !o.password) throw new Error('укажите id, путь файла .kdbx и мастер-пароль');
  const kdbxweb = loadKdbx();
  const cred = await makeCreds(kdbxweb, o.password, o.keyFilePath || '');
  const db = kdbxweb.Kdbx.create(cred, String(o.name || 'Ops Deck'));
  await fs.promises.mkdir(path.dirname(fp), { recursive: true });
  const saved = await db.save();
  await fs.promises.writeFile(fp, Buffer.from(saved));
  if (process.platform !== 'win32') await fs.promises.chmod(fp, 0o600).catch(() => {});
  lock(id);
  const autoLockMin = Math.max(0, Math.min(240, Number(o.autoLockMin ?? 15) || 0));
  unlocked.set(id, { db, filePath: fp, unlockedAt: Date.now(), autoLockMin, timer: null });
  resetTimer(id);
  return { ok: true, filePath: fp };
}

function search(opts) {
  const o = opts || {};
  const rec = unlocked.get(String(o.id || ''));
  if (!rec || !rec.db) throw new Error('база KeePass заблокирована');
  resetTimer(String(o.id));
  const all = [];
  walkEntries(rec.db.getDefaultGroup(), '', all);
  const q = String(o.query || '').trim().toLowerCase();
  const matched = q ? all.filter((e) => {
    const hay = [e.title, e.username, e.url, e.group, e.notesPreview, ...e.tags, ...e.attachments, ...e.customKeys].join(' ').toLowerCase();
    return hay.includes(q);
  }) : all;
  return matched.slice(0, 200).map(({ entry, ...meta }) => meta);
}

function getEntry(opts) {
  const o = opts || {};
  const id = String(o.id || '');
  const rec = unlocked.get(id);
  if (!rec || !rec.db) throw new Error('база KeePass заблокирована');
  resetTimer(id);
  const all = [];
  walkEntries(rec.db.getDefaultGroup(), '', all);
  const hit = all.find((x) => x.uuid === o.uuid || (o.path && x.path === o.path) || (o.title && x.title === o.title));
  if (!hit) throw new Error('запись не найдена в базе KeePass');
  const e = hit.entry;
  if (o.attachment) {
    const bin = e.binaries.get(o.attachment);
    if (!bin) throw new Error('вложение «' + o.attachment + '» не найдено');
    const raw = bin.value ? bin.value : bin;
    const buf = raw instanceof ArrayBuffer ? Buffer.from(raw) : Buffer.from(raw.getBinary ? raw.getBinary() : raw);
    return { uuid: hit.uuid, title: hit.title, attachment: o.attachment, base64: buf.toString('base64'), text: buf.toString('utf8') };
  }
  const custom = {};
  for (const [k, v] of e.fields.entries()) {
    if (!['Title', 'UserName', 'Password', 'URL', 'Notes'].includes(k)) custom[k] = fieldText(v);
  }
  const field = String(o.field || '');
  if (field) {
    const val = field === 'password' ? fieldText(e.fields.get('Password'))
      : field === 'username' ? fieldText(e.fields.get('UserName'))
      : field === 'url' ? fieldText(e.fields.get('URL'))
      : field === 'notes' ? fieldText(e.fields.get('Notes'))
      : fieldText(e.fields.get(field));
    return { uuid: hit.uuid, title: hit.title, field, value: val };
  }
  return {
    uuid: hit.uuid,
    title: hit.title,
    username: hit.username,
    password: fieldText(e.fields.get('Password')),
    url: hit.url,
    notes: fieldText(e.fields.get('Notes')),
    tags: hit.tags,
    group: hit.group,
    path: hit.path,
    custom,
    attachments: hit.attachments,
  };
}

async function createEntry(opts) {
  const o = opts || {};
  const id = String(o.id || '');
  const rec = unlocked.get(id);
  if (!rec || !rec.db) throw new Error('база KeePass заблокирована');
  resetTimer(id);
  const kdbxweb = loadKdbx();
  let grp = rec.db.getDefaultGroup();
  if (o.group) {
    const gName = String(o.group).trim();
    const existing = (grp.groups || []).find((g) => g.name === gName);
    grp = existing || rec.db.createGroup(grp, gName);
  }
  const e = rec.db.createEntry(grp);
  e.fields.set('Title', String(o.title || 'Новая запись'));
  if (o.username) e.fields.set('UserName', String(o.username));
  if (o.password) e.fields.set('Password', kdbxweb.ProtectedValue.fromString(String(o.password)));
  if (o.url) e.fields.set('URL', String(o.url));
  if (o.notes) e.fields.set('Notes', String(o.notes));
  if (Array.isArray(o.tags) && o.tags.length) e.tags = o.tags.map(String);
  if (o.custom && typeof o.custom === 'object') {
    for (const [k, v] of Object.entries(o.custom)) {
      if (k) e.fields.set(String(k), kdbxweb.ProtectedValue.fromString(String(v)));
    }
  }
  if (o.attachmentName && o.attachmentBase64) {
    const buf = Buffer.from(String(o.attachmentBase64), 'base64');
    const ref = await rec.db.createBinary(toArrayBuffer(buf));
    e.binaries.set(String(o.attachmentName), ref);
  }
  const saved = await rec.db.save();
  const tmp = rec.filePath + '.tmp.' + Date.now();
  await fs.promises.writeFile(tmp, Buffer.from(saved));
  if (process.platform !== 'win32') await fs.promises.chmod(tmp, 0o600).catch(() => {});
  await fs.promises.rename(tmp, rec.filePath);
  return { ok: true, uuid: e.uuid.id };
}

function oidcWait(opts) {
  const o = opts || {};
  const port = Math.max(1024, Math.min(65535, Number(o.port) || 8250));
  const cbPath = String(o.callbackPath || '/oidc/callback');
  const title = String(o.title || 'Vault');
  const timeoutMs = Math.max(10000, Math.min(300000, Number(o.timeoutMs) || 120000));
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;
    const servers = [];
    const closeAll = () => {
      for (const s of servers) { try { s.close(); } catch (e) { /* ignore */ } }
    };
    const handler = (req, res) => {
      try {
        const u = new URL(req.url || '/', 'http://localhost:' + port);
        if (u.pathname !== cbPath) {
          res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
          res.end('Not found');
          return;
        }
        const code = u.searchParams.get('code') || '';
        const state = u.searchParams.get('state') || '';
        const err = u.searchParams.get('error') || '';
        const errDesc = u.searchParams.get('error_description') || '';
        const errText = err ? (err + (errDesc ? ': ' + errDesc : '')) : '';
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end('<!doctype html><meta charset="utf-8"><body style="font-family:system-ui,sans-serif;padding:32px;background:#111;color:#eee"><h3>' + (err ? ('Ошибка авторизации ' + title) : ('Авторизация ' + title + ' завершена')) + '</h3><p>Эту вкладку браузера можно закрыть и вернуться в Ops Deck.</p></body>');
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          closeAll();
          if (err) reject(new Error('OIDC: ' + errText));
          else resolve({ code, state });
        }
      } catch (e) {
        if (!settled) { settled = true; clearTimeout(timer); closeAll(); reject(e); }
      }
    };
    const srv4 = http.createServer(handler);
    servers.push(srv4);
    srv4.on('error', (e) => {
      if (!settled) { settled = true; clearTimeout(timer); closeAll(); reject(e); }
    });
    srv4.listen(port, '127.0.0.1', () => {
      // Also bind IPv6 loopback ::1 on the same port (Windows/macOS browsers often resolve localhost to ::1 first).
      const srv6 = http.createServer(handler);
      srv6.on('error', () => { /* IPv6 loopback optional */ });
      try {
        srv6.listen({ port, host: '::1', ipv6Only: true }, () => { servers.push(srv6); });
      } catch (e) { /* ignore */ }
      timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          closeAll();
          reject(new Error('Таймаут ожидания ответа OIDC (проверьте браузер и порт ' + port + ')'));
        }
      }, timeoutMs);
      if (typeof o.onReady === 'function') {
        try { o.onReady(port); } catch (e) { /* ignore */ }
      }
    });
  });
}

module.exports = {
  unlock,
  createDb,
  lock,
  lockAll,
  status,
  search,
  getEntry,
  createEntry,
  oidcWait,
};
