'use strict';
// Pure helpers for Corporate Passwork REST API v4.

const enc = encodeURIComponent;

function normalizeUrl(url) {
  const s = String(url || '').trim().replace(/\/+$/, '');
  if (!s) return '';
  const full = /^https?:\/\//i.test(s) ? s : 'https://' + s;
  return full.replace(/\/api\/v4$/i, '');
}

function apiUrl(cfg, relPath) {
  const base = normalizeUrl(cfg && cfg.url);
  if (!base) throw new Error('не задан URL Passwork');
  const p = String(relPath || '').startsWith('/') ? relPath : '/' + relPath;
  return base + '/api/v4' + p;
}

function loginReq(apiKey) {
  const k = String(apiKey || '').trim();
  if (!k) throw new Error('не задан API-ключ Passwork');
  return { method: 'POST', path: '/auth/login/' + enc(k), body: {} };
}

function logoutReq() {
  return { method: 'POST', path: '/auth/logout', body: {} };
}

function headers(sessionToken, masterHash) {
  const h = { Accept: 'application/json' };
  if (sessionToken) h['Passwork-Auth'] = String(sessionToken).trim();
  if (masterHash) h['Passwork-MasterHash'] = String(masterHash).trim();
  return h;
}

function vaultsReq() { return { method: 'GET', path: '/vaults/list' }; }

function searchReq(opts) {
  const o = opts || {};
  const body = { query: String(o.query || '').trim() };
  if (Array.isArray(o.tags) && o.tags.length) body.tags = o.tags;
  if (o.vaultId) body.vaultId = String(o.vaultId);
  return { method: 'POST', path: '/passwords/search', body };
}

function itemReq(id) {
  if (!id) throw new Error('укажите id записи Passwork');
  return { method: 'GET', path: '/passwords/' + enc(id) };
}

function attachmentReq(itemId, attachmentId) {
  if (!itemId || !attachmentId) throw new Error('укажите id записи и вложения');
  return { method: 'GET', path: '/passwords/' + enc(itemId) + '/attachment/' + enc(attachmentId) };
}

function decodeBase64(b64) {
  const s = String(b64 || '').trim();
  if (!s) return '';
  try {
    if (typeof Buffer !== 'undefined') return Buffer.from(s, 'base64').toString('utf8');
    return decodeURIComponent(escape(atob(s)));
  } catch (e) {
    return s;
  }
}

function parseLogin(json) {
  const d = (json && json.data) || json || {};
  return {
    token: String(d.token || ''),
    tokenExpired: Number(d.tokenExpired || 0),
  };
}

function parseVaults(json) {
  const arr = Array.isArray(json && json.data) ? json.data : (Array.isArray(json) ? json : []);
  return arr.map((v) => ({ id: String(v.id || ''), name: String(v.name || ''), scope: String(v.scope || '') })).filter((v) => v.id);
}

function parseSearch(json) {
  const arr = Array.isArray(json && json.data) ? json.data : (Array.isArray(json) ? json : []);
  return arr.map((p) => ({
    id: String(p.id || ''),
    vaultId: String(p.vaultId || ''),
    title: String(p.name || ''),
    username: String(p.login || ''),
    url: String(p.url || ''),
    path: String(p.path || ''),
    tags: Array.isArray(p.tags) ? p.tags : [],
    hasAttachments: Array.isArray(p.attachments) && p.attachments.length > 0,
  })).filter((p) => p.id);
}

function parseItem(json, opts) {
  const d = (json && json.data) || json || {};
  const clientEnc = !!(opts && opts.clientEncryption);
  const rawPwd = String(d.cryptedPassword || d.password || '');
  const password = clientEnc ? '' : (d.cryptedPassword ? decodeBase64(d.cryptedPassword) : rawPwd);
  const custom = {};
  for (const cf of (Array.isArray(d.custom) ? d.custom : [])) {
    if (cf && cf.name) custom[String(cf.name)] = String(cf.value || '');
  }
  const attachments = (Array.isArray(d.attachments) ? d.attachments : []).map((a) => ({
    id: String(a.id || ''),
    name: String(a.name || a.id || ''),
  })).filter((a) => a.id);
  return {
    id: String(d.id || ''),
    vaultId: String(d.vaultId || ''),
    title: String(d.name || ''),
    username: String(d.login || ''),
    password,
    encryptedPassword: clientEnc ? rawPwd : '',
    encrypted: clientEnc && !!rawPwd,
    url: String(d.url || ''),
    description: String(d.description || ''),
    tags: Array.isArray(d.tags) ? d.tags : [],
    custom,
    attachments,
  };
}

module.exports = {
  normalizeUrl,
  apiUrl,
  loginReq,
  logoutReq,
  headers,
  vaultsReq,
  searchReq,
  itemReq,
  attachmentReq,
  decodeBase64,
  parseLogin,
  parseVaults,
  parseSearch,
  parseItem,
};
