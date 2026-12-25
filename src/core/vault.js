'use strict';
// Pure HashiCorp Vault REST API v1 request builders & response parsers:
// OIDC login, token lookup/renew, dynamic database creds (leases), SSH certificate signing & inspection, KV v1/v2.

const enc = encodeURIComponent;

function normalizeUrl(url) {
  const s = String(url || '').trim().replace(/\/+$/, '');
  if (!s) return '';
  const full = /^https?:\/\//i.test(s) ? s : 'https://' + s;
  return full.replace(/\/ui(?:\/.*)?$/i, '').replace(/\/v1$/i, '');
}

function cleanMount(m, def) {
  return String(m || def || '').trim().replace(/^\/+|\/+$/g, '') || def;
}

function encodeMount(m, def) {
  return cleanMount(m, def).split('/').map(enc).join('/');
}

function cleanPath(p) {
  return String(p || '').trim().replace(/^\/+|\/+$/g, '');
}

function apiUrl(cfg, relPath) {
  const base = normalizeUrl(cfg && cfg.url);
  if (!base) throw new Error('не задан URL сервера Vault');
  const p = String(relPath || '').startsWith('/') ? relPath : '/' + relPath;
  return base + '/v1' + p;
}

function headers(token, namespace) {
  const h = { Accept: 'application/json' };
  if (token) h['X-Vault-Token'] = String(token).trim();
  if (namespace) h['X-Vault-Namespace'] = String(namespace).trim();
  return h;
}

// ---- Auth: OIDC & Token ----
function oidcAuthUrlReq(opts) {
  const o = opts || {};
  const mount = encodeMount(o.mount, 'oidc');
  const redirectUri = String(o.redirectUri || ('http://localhost:' + (o.port || 8250) + '/oidc/callback'));
  const body = { redirect_uri: redirectUri };
  if (o.role) body.role = String(o.role).trim();
  if (o.clientNonce) body.client_nonce = String(o.clientNonce).trim();
  return { method: 'POST', path: '/auth/' + mount + '/oidc/auth_url', body };
}

function oidcCallbackReq(opts) {
  const o = opts || {};
  const mount = encodeMount(o.mount, 'oidc');
  const params = ['state=' + enc(o.state || ''), 'code=' + enc(o.code || '')];
  const cn = String(o.clientNonce || o.nonce || '').trim();
  if (cn) params.push('nonce=' + enc(cn));
  return { method: 'GET', path: '/auth/' + mount + '/oidc/callback?' + params.join('&') };
}

function lookupSelfReq() { return { method: 'GET', path: '/auth/token/lookup-self' }; }
function renewSelfReq(increment) { return { method: 'POST', path: '/auth/token/renew-self', body: increment ? { increment } : {} }; }
function revokeSelfReq() { return { method: 'POST', path: '/auth/token/revoke-self', body: {} }; }

function parseTokenInfo(json, now) {
  const d = (json && json.data) || {};
  const tNow = Number(now) || Date.now();
  const ttlSec = Number(d.ttl || 0);
  const expireTime = d.expire_time ? Date.parse(d.expire_time) : (ttlSec > 0 ? tNow + ttlSec * 1000 : 0);
  return {
    displayName: String(d.display_name || ''),
    policies: Array.isArray(d.policies) ? d.policies : [],
    ttlSec,
    expireTime: isNaN(expireTime) ? 0 : expireTime,
    renewable: !!d.renewable,
    orphan: !!d.orphan,
    accessor: String(d.accessor || ''),
  };
}

// ---- Dynamic DB credentials ----
function listDbRolesReq(mount) {
  return { method: 'LIST', path: '/' + cleanMount(mount, 'database') + '/roles' };
}

function getDbCredsReq(mount, role) {
  const r = cleanPath(role);
  if (!r) throw new Error('укажите роль БД');
  return { method: 'GET', path: '/' + cleanMount(mount, 'database') + '/creds/' + enc(r) };
}

function renewLeaseReq(leaseId, increment) {
  if (!leaseId) throw new Error('укажите lease_id');
  return { method: 'PUT', path: '/sys/leases/renew', body: Object.assign({ lease_id: String(leaseId) }, increment ? { increment } : {}) };
}

function revokeLeaseReq(leaseId) {
  if (!leaseId) throw new Error('укажите lease_id');
  return { method: 'PUT', path: '/sys/leases/revoke', body: { lease_id: String(leaseId) } };
}

function parseDbCreds(json, role, now) {
  const tNow = Number(now) || Date.now();
  const d = (json && json.data) || {};
  const ttlSec = Number((json && json.lease_duration) || 0);
  return {
    role: String(role || ''),
    username: String(d.username || ''),
    password: String(d.password || ''),
    leaseId: String((json && json.lease_id) || ''),
    leaseDurationSec: ttlSec,
    renewable: !!(json && json.renewable),
    issuedAt: tNow,
    expiresAt: ttlSec > 0 ? tNow + ttlSec * 1000 : 0,
  };
}

function dbConnectionString(creds, opts) {
  const c = creds || {};
  const o = opts || {};
  const dialect = String(o.dialect || 'psql').toLowerCase();
  const host = String(o.host || 'localhost').trim();
  const port = String(o.port || (dialect === 'mysql' ? '3306' : '5432')).trim();
  const db = String(o.database || 'postgres').trim();
  if (dialect === 'mysql') {
    return 'mysql -h ' + host + ' -P ' + port + ' -u ' + c.username + " -p'" + String(c.password || '').replace(/'/g, "'\\''") + "' " + db;
  }
  if (dialect === 'uri') {
    return 'postgresql://' + enc(c.username || '') + ':' + enc(c.password || '') + '@' + host + ':' + port + '/' + enc(db);
  }
  return "PGPASSWORD='" + String(c.password || '').replace(/'/g, "'\\''") + "' psql -h " + host + ' -p ' + port + ' -U ' + c.username + ' -d ' + db;
}

// ---- SSH Certificates ----
function listSshRolesReq(mount) {
  return { method: 'LIST', path: '/' + cleanMount(mount, 'ssh-client-signer') + '/roles' };
}

function signSshKeyReq(opts) {
  const o = opts || {};
  const mount = cleanMount(o.mount, 'ssh-client-signer');
  const role = cleanPath(o.role);
  const publicKey = String(o.publicKey || '').trim();
  if (!role) throw new Error('укажите SSH-роль Vault');
  if (!publicKey) throw new Error('укажите публичный SSH-ключ');
  const body = { public_key: publicKey };
  if (o.validPrincipals) body.valid_principals = String(o.validPrincipals).trim();
  if (o.ttl) body.ttl = String(o.ttl).trim();
  return { method: 'POST', path: '/' + mount + '/sign/' + enc(role), body };
}

function parseSshSignedCert(json) {
  const d = (json && json.data) || {};
  return {
    signedKey: String(d.signed_key || '').trim(),
    serialNumber: String(d.serial_number || ''),
  };
}

function certFileName(vaultId, role) {
  const v = String(vaultId || 'vault').replace(/[^a-z0-9._-]+/gi, '-').slice(0, 40);
  const r = String(role || 'default').replace(/[^a-z0-9._-]+/gi, '-').slice(0, 60);
  return v + '-' + r + '-cert.pub';
}

function parseSshKeygenLf(stdout, now) {
  const txt = String(stdout || '');
  if (!txt.trim()) return null;
  const tNow = Number(now) || Date.now();
  const typeM = /Type:\s*(.+)/i.exec(txt);
  const idM = /Key ID:\s*"([^"]*)"/i.exec(txt);
  const serM = /Serial:\s*(\S+)/i.exec(txt);
  const valM = /Valid:\s*from\s+(\S+)\s+to\s+(\S+)/i.exec(txt);
  const validForever = /Valid:\s*forever/i.test(txt);
  const principals = [];
  const pBlock = /Principals:\s*\r?\n([\s\S]*?)(?:\r?\n\s*(?:Critical Options|Extensions):|$)/i.exec(txt);
  if (pBlock) {
    for (const ln of pBlock[1].split(/\r?\n/)) {
      const p = ln.trim();
      if (p && p !== '(none)') principals.push(p);
    }
  }
  const validFrom = valM ? Date.parse(valM[1]) : 0;
  const validTo = valM ? Date.parse(valM[2]) : (validForever ? Infinity : 0);
  const remainingSec = validTo === Infinity ? Infinity : (validTo && !isNaN(validTo) ? Math.floor((validTo - tNow) / 1000) : 0);
  return {
    type: typeM ? typeM[1].trim() : '',
    keyId: idM ? idM[1] : '',
    serial: serM ? serM[1] : '',
    principals,
    validFrom: isNaN(validFrom) ? 0 : validFrom,
    validTo: isNaN(validTo) ? 0 : validTo,
    remainingSec,
    expired: validTo !== Infinity && remainingSec <= 0,
  };
}

function certNeedsRenewal(certInfo, marginSec, now) {
  if (!certInfo) return true;
  if (certInfo.validTo === Infinity) return false;
  const margin = Math.max(0, Number(marginSec ?? 300));
  const tNow = Number(now) || Date.now();
  if (!certInfo.validTo) return true;
  return (certInfo.validTo - tNow) / 1000 <= margin;
}

// ---- KV v1 / v2 ----
function kvListReq(opts) {
  const o = opts || {};
  const mount = cleanMount(o.mount, 'secret');
  const sub = cleanPath(o.path);
  const ver = Number(o.version) === 1 ? 1 : 2;
  const p = ver === 2 ? '/' + mount + '/metadata' + (sub ? '/' + sub : '') : '/' + mount + (sub ? '/' + sub : '');
  return { method: 'LIST', path: p };
}

function kvReadReq(opts) {
  const o = opts || {};
  const mount = cleanMount(o.mount, 'secret');
  const sub = cleanPath(o.path);
  if (!sub) throw new Error('укажите путь секрета');
  const ver = Number(o.version) === 1 ? 1 : 2;
  const p = ver === 2 ? '/' + mount + '/data/' + sub : '/' + mount + '/' + sub;
  return { method: 'GET', path: p };
}

function parseKvList(json) {
  const keys = (json && json.data && Array.isArray(json.data.keys)) ? json.data.keys : [];
  return keys.map((k) => ({ name: String(k), isFolder: String(k).endsWith('/') }));
}

function parseKvRead(json, version) {
  const ver = Number(version) === 1 ? 1 : 2;
  if (!json || !json.data) return { data: {}, metadata: {} };
  if (ver === 2 && json.data.data && typeof json.data.data === 'object') {
    return { data: json.data.data, metadata: json.data.metadata || {} };
  }
  return { data: json.data, metadata: {} };
}

module.exports = {
  normalizeUrl,
  cleanMount,
  cleanPath,
  apiUrl,
  headers,
  oidcAuthUrlReq,
  oidcCallbackReq,
  lookupSelfReq,
  renewSelfReq,
  revokeSelfReq,
  parseTokenInfo,
  listDbRolesReq,
  getDbCredsReq,
  renewLeaseReq,
  revokeLeaseReq,
  parseDbCreds,
  dbConnectionString,
  listSshRolesReq,
  signSshKeyReq,
  parseSshSignedCert,
  certFileName,
  parseSshKeygenLf,
  certNeedsRenewal,
  kvListReq,
  kvReadReq,
  parseKvList,
  parseKvRead,
};
