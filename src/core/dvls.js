'use strict';
// Pure helpers for Corporate Devolutions Server (DVLS):
// SSO / OIDC (Authorization Code + PKCE via /.well-known/openid-configuration),
// plus optional Personal API Key (Bearer) and Application Identity (/api/v1/login).

const enc = encodeURIComponent;

function normalizeUrl(url) {
  const s = String(url || '').trim().replace(/\/+$/, '');
  if (!s) return '';
  const full = /^https?:\/\//i.test(s) ? s : 'https://' + s;
  return full.replace(/\/api\/v1$/i, '').replace(/\/ui(?:\/.*)?$/i, '');
}

function openidConfigUrl(cfg) {
  const base = normalizeUrl(cfg && cfg.url);
  if (!base) throw new Error('не задан URL Devolutions Server');
  return base + '/.well-known/openid-configuration';
}

function buildSsoAuthUrl(opts) {
  const o = opts || {};
  const ep = String(o.authorizationEndpoint || '').trim();
  if (!ep) throw new Error('сервер DVLS не вернул authorization_endpoint в openid-configuration');
  const params = new URLSearchParams({
    client_id: String(o.clientId || 'rdm').trim() || 'rdm',
    response_type: 'code',
    redirect_uri: String(o.redirectUri || ('http://localhost:' + (o.port || 8255) + '/oidc/callback')),
    scope: String(o.scope || 'openid profile email offline_access').trim(),
    state: String(o.state || ''),
  });
  if (o.codeChallenge) {
    params.set('code_challenge', String(o.codeChallenge));
    params.set('code_challenge_method', 'S256');
  }
  return ep + (ep.includes('?') ? '&' : '?') + params.toString();
}

function tokenExchangeBody(opts) {
  const o = opts || {};
  const params = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: String(o.clientId || 'rdm').trim() || 'rdm',
    code: String(o.code || ''),
    redirect_uri: String(o.redirectUri || ('http://localhost:' + (o.port || 8255) + '/oidc/callback')),
  });
  if (o.codeVerifier) params.set('code_verifier', String(o.codeVerifier));
  return params.toString();
}

function refreshTokenBody(opts) {
  const o = opts || {};
  return new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: String(o.clientId || 'rdm').trim() || 'rdm',
    refresh_token: String(o.refreshToken || ''),
  }).toString();
}

function parseOidcToken(json, now) {
  const tNow = Number(now) || Date.now();
  const token = String((json && (json.access_token || json.id_token || json.tokenId)) || '');
  const refreshToken = String((json && json.refresh_token) || '');
  const expSec = Number((json && json.expires_in) || 1800);
  return {
    token,
    refreshToken,
    expiresAt: token ? tNow + Math.max(60, expSec) * 1000 : 0,
  };
}

function apiUrl(cfg, relPath) {
  const base = normalizeUrl(cfg && cfg.url);
  if (!base) throw new Error('не задан URL Devolutions Server');
  const p = String(relPath || '').startsWith('/') ? relPath : '/' + relPath;
  return base + '/api/v1' + p;
}

function webUrl(cfg, relPath) {
  const base = normalizeUrl(cfg && cfg.url);
  if (!base) throw new Error('не задан URL Devolutions Server');
  const p = String(relPath || '').startsWith('/') ? relPath : '/' + relPath;
  return base + p;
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

function headers(tokenOrSess, mode) {
  const h = { Accept: 'application/json' };
  if (tokenOrSess && typeof tokenOrSess === 'object') {
    const s = tokenOrSess;
    if (s.cookieHeader) h.Cookie = String(s.cookieHeader).trim();
    if (s.csrfToken) h['X-CSRF-TOKEN'] = String(s.csrfToken).trim();
    const t = String(s.token || '').trim();
    if (t) {
      if (mode === 'web' || mode === 'tokenId' || s.apiStyle === 'web') h.tokenId = t;
      else h.Authorization = 'Bearer ' + t;
    }
    return h;
  }
  const t = String(tokenOrSess || '').trim();
  if (!t) return h;
  if (mode === 'web' || mode === 'tokenId') h.tokenId = t;
  else h.Authorization = 'Bearer ' + t;
  return h;
}

function encodeSsoBundle(info) {
  const o = info || {};
  return JSON.stringify({
    _dvlsSso: 1,
    token: String(o.token || ''),
    cookieHeader: String(o.cookieHeader || ''),
    csrfToken: String(o.csrfToken || ''),
    sessionKey: String(o.sessionKey || ''),
    apiStyle: String(o.apiStyle || 'web'),
    userName: String(o.userName || ''),
    repositories: Array.isArray(o.repositories) ? o.repositories : [],
  });
}

function decodeSsoBundle(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  if (s.startsWith('{')) {
    try {
      const j = JSON.parse(s);
      if (j && j._dvlsSso && (j.token || j.cookieHeader)) {
        return {
          token: String(j.token || ''),
          cookieHeader: String(j.cookieHeader || ''),
          csrfToken: String(j.csrfToken || ''),
          sessionKey: String(j.sessionKey || ''),
          apiStyle: String(j.apiStyle || 'web'),
          userName: String(j.userName || ''),
          repositories: Array.isArray(j.repositories) ? j.repositories : [],
        };
      }
    } catch (e) { /* plain token fallback */ }
  }
  return { token: s, cookieHeader: '', csrfToken: '', sessionKey: '', apiStyle: 'v1', userName: '', repositories: [] };
}

function webVaultsReq() {
  return { method: 'GET', path: '/api/v3/vaults' };
}

function webReposReq() {
  return { method: 'GET', path: '/api/security/current-user-repositories' };
}

function webTreeReq(vaultId) {
  if (!vaultId) throw new Error('укажите vaultId');
  return { method: 'GET', path: '/api/connections/partial/tree/' + enc(vaultId) };
}

function webEntryReq(entryId) {
  if (!entryId) throw new Error('укажите entryId');
  return { method: 'GET', path: '/api/connections/partial/' + enc(entryId) };
}

function webSensitiveReq(entryId) {
  if (!entryId) throw new Error('укажите entryId');
  return { method: 'POST', path: '/api/connections/partial/' + enc(entryId) + '/sensitive-data', body: null };
}

function parseWebVaults(json) {
  const arr = Array.isArray(json && json.data)
    ? json.data
    : Array.isArray(json && json.data && json.data.repositories)
      ? json.data.repositories
      : Array.isArray(json) ? json : [];
  return arr.map((v) => ({
    id: String(v.id || v.idString || v.repositoryId || v.vaultId || v.ID || ''),
    name: String(v.name || v.title || v.Name || (v.idString === '00000000-0000-0000-0000-000000000000' ? 'Default' : '')),
  })).filter((v) => v.id);
}

function flattenTreeEntries(json, vaultId, query) {
  const root = (json && json.data) !== undefined ? json.data : json;
  const q = String(query || '').trim().toLowerCase();
  const out = [];
  const seen = new Set();
  const walk = (node, folderPath) => {
    if (!node) return;
    if (Array.isArray(node)) {
      for (const it of node) walk(it, folderPath);
      return;
    }
    if (typeof node !== 'object') return;
    const list = node.connections || node.entries || node.items || node.nodes;
    if (Array.isArray(list)) walk(list, folderPath);
    const id = String(node.id || node.connectionId || node.ID || '');
    const title = String(node.name || node.title || node.Name || '');
    const cType = node.connectionType !== undefined ? Number(node.connectionType) : -1;
    const isRoot = cType === 92 || title === '[Root]';
    const isGroup = isRoot || cType === 25 || node.isGroup === true || String(node.type || '').toLowerCase() === 'group';
    const nextFolder = (!isRoot && isGroup && title) ? (folderPath ? folderPath + '/' + title : title) : folderPath;
    if (id && title && !isGroup && !seen.has(id)) {
      seen.add(id);
      const d = (node.data && typeof node.data === 'object') ? node.data : {};
      const item = {
        id,
        vaultId: String(node.repositoryId || node.vaultId || vaultId || ''),
        title,
        path: String(node.group || node.path || folderPath || ''),
        username: String(node.username || node.userName || d.username || d.userName || ''),
        url: String(node.url || node.host || d.url || d.host || ''),
        type: String(node.connectionSubType || node.connectionTypeName || node.type || (cType >= 0 ? cType : '')),
        tags: Array.isArray(node.tags) ? node.tags : [],
      };
      if (!q || [item.title, item.path, item.username, item.url, ...(item.tags || [])].join(' ').toLowerCase().includes(q)) {
        out.push(item);
      }
    }
    for (const childKey of ['partialConnections', 'children', 'subConnections', 'subEntries']) {
      if (Array.isArray(node[childKey])) walk(node[childKey], nextFolder);
    }
  };
  walk(root, '');
  return out;
}

function hexToBytes(hex) {
  const clean = String(hex || '').replace(/\s+/g, '');
  if (!clean || clean.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(clean)) return null;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

async function decryptSessionHex(hexCipher, hexKey, subtleOverride) {
  const cStr = String(hexCipher || '').trim();
  const kBytes = hexToBytes(hexKey);
  if (!cStr || !kBytes || cStr.length <= 32) return '';
  const iv = hexToBytes(cStr.slice(0, 32));
  const body = hexToBytes(cStr.slice(32));
  if (!iv || !body || !body.length) return '';
  const subtle = subtleOverride || (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.subtle);
  if (!subtle) throw new Error('WebCrypto недоступен для расшифровки DVLS');
  const key = await subtle.importKey('raw', kBytes, { name: 'AES-CBC' }, false, ['decrypt']);
  const plainBuf = await subtle.decrypt({ name: 'AES-CBC', iv }, key, body);
  const txt = new TextDecoder('utf-8').decode(new Uint8Array(plainBuf));
  return txt === 'ca0efe6a-91e7-471d-b2eb-6017db289644' ? '' : txt;
}

function unwrapSensitive(v) {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'object') {
    if (typeof v.sensitiveData === 'string') return v.sensitiveData;
    if (typeof v.value === 'string') return v.value;
    if (typeof v.password === 'string') return v.password;
  }
  return '';
}

function parseSensitivePayload(raw, fallbackMeta, entryJson) {
  let obj = raw;
  if (typeof raw === 'string') {
    const s = raw.trim();
    if (s.startsWith('{') || s.startsWith('[')) {
      try { obj = JSON.parse(s); } catch (e) { obj = { password: s }; }
    } else if (s) {
      obj = { password: s };
    } else {
      obj = {};
    }
  }
  const sens = (obj && typeof obj === 'object') ? (obj.data && typeof obj.data === 'object' ? obj.data : obj) : {};
  const eraw = (entryJson && typeof entryJson === 'object') ? ((entryJson.data && typeof entryJson.data === 'object') ? entryJson.data : entryJson) : {};
  const edata = (eraw.data && typeof eraw.data === 'object') ? eraw.data : {};
  const d = Object.assign({}, eraw, edata, sens);
  const cred = (d.credentials && typeof d.credentials === 'object') ? d.credentials : ((d.credential && typeof d.credential === 'object') ? d.credential : {});
  const meta = fallbackMeta || {};
  const custom = {};
  if (Array.isArray(d.customFields)) {
    for (const f of d.customFields) if (f && f.name) custom[String(f.name)] = unwrapSensitive(f.value) || String(f.value || '');
  }
  const pick = (...vals) => {
    for (const v of vals) {
      const s = unwrapSensitive(v);
      if (s) return s;
    }
    return '';
  };
  const domain = pick(d.domain, cred.domain);
  const rawUser = pick(d.username, d.userName, d.safeUsername, d.login, d.email, d.apiId, d.clientId, cred.username, cred.userName, meta.username);
  const username = (domain && rawUser && !rawUser.includes('\\') && !rawUser.includes('@')) ? (domain + '\\' + rawUser) : rawUser;
  const password = pick(
    d.passwordItem, d.password, d.safePassword,
    cred.passwordItem, cred.password, cred.safePassword,
    d.apiKey, d.clientSecret, d.secret, d.secretItem,
    d.connectionString, d.connectionStringItem,
    d.note, d.notes, d.text, d.secureNote, d.pin
  );
  const privateKey = pick(d.privateKeyDataItem, d.privateKeyData, d.privateKey, cred.privateKeyDataItem, cred.privateKeyData);
  const passphrase = pick(d.privateKeyPassPhraseItem, d.privateKeyPassPhrase, d.passphrase);
  return {
    id: String(d.id || meta.entryId || ''),
    vaultId: String(d.repositoryId || d.vaultId || meta.vaultId || ''),
    title: String(d.name || d.title || meta.title || meta.label || ''),
    path: String(d.group || d.path || meta.path || ''),
    username,
    password,
    privateKey,
    passphrase,
    url: pick(d.url, d.host, d.webUrl, meta.url),
    notes: pick(d.description, d.notes, d.note),
    custom,
  };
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
  openidConfigUrl,
  buildSsoAuthUrl,
  tokenExchangeBody,
  refreshTokenBody,
  parseOidcToken,
  apiUrl,
  webUrl,
  loginReq,
  parseLogin,
  headers,
  encodeSsoBundle,
  decodeSsoBundle,
  webVaultsReq,
  webReposReq,
  webTreeReq,
  webEntryReq,
  webSensitiveReq,
  parseWebVaults,
  flattenTreeEntries,
  hexToBytes,
  decryptSessionHex,
  parseSensitivePayload,
  vaultsReq,
  entriesReq,
  entryReq,
  parseVaults,
  parseEntries,
  parseEntry,
};
