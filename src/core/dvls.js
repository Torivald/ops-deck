'use strict';
// Pure helpers for Corporate Devolutions Server (DVLS) REST API /api/v1:
// Personal API Key (Bearer) and Application Identity (App ID + App Secret -> /api/v1/login).

const enc = encodeURIComponent;

function normalizeUrl(url) {
  const s = String(url || '').trim().replace(/\/+$/, '');
  if (!s) return '';
  const full = /^https?:\/\//i.test(s) ? s : 'https://' + s;
  return full.replace(/\/api\/v1$/i, '');
}

function apiUrl(cfg, relPath) {
  const base = normalizeUrl(cfg && cfg.url);
  if (!base) throw new Error('не задан URL Devolutions Server');
  const p = String(relPath || '').startsWith('/') ? relPath : '/' + relPath;
  return base + '/api/v1' + p;
}

function loginReq(appId, appSecret) {
  const id = String(appId || '').trim();
  const sec = String(appSecret || '').trim();
  if (!id || !sec) throw new Error('укажите App ID и App Secret');
  return { method: 'POST', path: '/login', body: { appKey: id, appSecret: sec } };
}

function parseLogin(json, now) {
  const tNow = Number(now) || Date.now();
  const token = String((json && (json.tokenId || json.token || (json.data && json.data.tokenId))) || '');
  const expSec = Number((json && (json.expiresIn || json.expiration)) || 1800);
  return {
    token,
    expiresAt: token ? tNow + Math.max(60, expSec) * 1000 : 0,
  };
}

function headers(token) {
  const h = { Accept: 'application/json' };
  if (token) h.Authorization = 'Bearer ' + String(token).trim();
  return h;
}

function vaultsReq() {
  return { method: 'GET', path: '/vault' };
}

function entriesReq(vaultId, query) {
  if (!vaultId) throw new Error('укажите vaultId');
  const q = String(query || '').trim();
  return { method: 'GET', path: '/vault/' + enc(vaultId) + '/entry' + (q ? '?name=' + enc(q) : '') };
}

function entryReq(vaultId, entryId) {
  if (!vaultId || !entryId) throw new Error('укажите vaultId и entryId');
  return { method: 'GET', path: '/vault/' + enc(vaultId) + '/entry/' + enc(entryId) };
}

function parseVaults(json) {
  const arr = Array.isArray(json && json.data) ? json.data : (Array.isArray(json) ? json : []);
  return arr.map((v) => ({
    id: String(v.id || v.vaultId || ''),
    name: String(v.name || v.title || ''),
  })).filter((v) => v.id);
}

function parseEntries(json, vaultId) {
  const arr = Array.isArray(json && json.data) ? json.data : (Array.isArray(json) ? json : []);
  return arr.map((e) => ({
    id: String(e.id || ''),
    vaultId: String(e.vaultId || vaultId || ''),
    title: String(e.name || e.title || ''),
    path: String(e.path || e.group || ''),
    username: String(e.username || (e.data && e.data.username) || ''),
    url: String(e.url || (e.data && (e.data.host || e.data.url)) || ''),
    type: String(e.type || e.subType || ''),
    tags: Array.isArray(e.tags) ? e.tags : [],
  })).filter((e) => e.id);
}

function parseEntry(json) {
  const raw = (json && json.data && !Array.isArray(json.data) && json.data.id) ? json.data : (json || {});
  const d = (raw.data && typeof raw.data === 'object') ? raw.data : raw;
  const custom = {};
  if (Array.isArray(d.customFields)) {
    for (const f of d.customFields) if (f && f.name) custom[String(f.name)] = String(f.value || '');
  }
  return {
    id: String(raw.id || ''),
    vaultId: String(raw.vaultId || ''),
    title: String(raw.name || raw.title || ''),
    path: String(raw.path || raw.group || ''),
    username: String(d.username || raw.username || ''),
    password: String(d.password || raw.password || ''),
    privateKey: String(d.privateKeyData || d.privateKey || raw.privateKey || ''),
    passphrase: String(d.passphrase || ''),
    url: String(d.url || d.host || raw.url || ''),
    notes: String(raw.description || d.notes || ''),
    custom,
  };
}

module.exports = {
  normalizeUrl,
  apiUrl,
  loginReq,
  parseLogin,
  headers,
  vaultsReq,
  entriesReq,
  entryReq,
  parseVaults,
  parseEntries,
  parseEntry,
};
