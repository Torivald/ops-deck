'use strict';
// Unified secrets & password managers registry, Secret Bindings (references only, never secret values),
// and cross-storage search ranking. Strictly for user & internal Ops Deck use; never exposed to AI agents.

const KINDS = {
  keepass: { id: 'keepass', title: 'KeePass (.kdbx)', badge: 'KeePass' },
  vault: { id: 'vault', title: 'HashiCorp Vault', badge: 'Vault' },
  passwork: { id: 'passwork', title: 'Passwork', badge: 'Passwork' },
  dvls: { id: 'dvls', title: 'Devolutions Server (DVLS)', badge: 'DVLS' },
};

const PURPOSES = {
  ansible_vault: 'Пароль Ansible Vault',
  ansible_become: 'Пароль sudo/become (Ansible)',
  ssh_key: 'SSH-ключ',
  ssh_password: 'Пароль SSH',
  host_sudo: 'Пароль sudo (хост)',
  vault_ssh_cert: 'SSH-сертификат Vault',
  snippet_var: 'Переменная сниппета',
  vault_db_role: 'Роль БД Vault',
};

const FORBIDDEN_SECRET_KEYS = ['value', 'password', 'secret', 'token', 'apiKey', 'masterPassword', 'privateKey', 'appSecret', 'raw'];

function makeId(prefix) {
  return (prefix || 'st') + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
}

function normUrl(u) {
  const s = String(u || '').trim().replace(/\/+$/, '');
  if (!s) return '';
  return /^https?:\/\//i.test(s) ? s : 'https://' + s;
}

function secretTokenId(storageId, suffix) {
  const clean = String(storageId || '').replace(/[^a-z0-9._-]/gi, '');
  const suf = suffix ? '-' + String(suffix).replace(/[^a-z0-9._-]/gi, '') : '';
  return 'sec-' + clean + suf;
}

function normalizeStorage(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const kind = KINDS[raw.kind] ? raw.kind : null;
  if (!kind) return null;
  const id = String(raw.id || makeId(kind)).replace(/[^a-z0-9._-]/gi, '').slice(0, 64);
  const name = String(raw.name || KINDS[kind].title).trim().slice(0, 80);
  const base = {
    id,
    kind,
    name: name || KINDS[kind].title,
    enabled: raw.enabled !== false,
    autoLockMin: Math.max(0, Math.min(240, Number(raw.autoLockMin ?? 15) || 0)),
  };
  if (kind === 'keepass') {
    return Object.assign(base, {
      filePath: String(raw.filePath || '').trim(),
      keyFilePath: String(raw.keyFilePath || '').trim(),
      engine: raw.engine === 'keepassxc-cli' ? 'keepassxc-cli' : 'kdbxweb',
    });
  }
  if (kind === 'vault') {
    return Object.assign(base, {
      url: normUrl(raw.url),
      namespace: String(raw.namespace || '').trim(),
      authMethod: raw.authMethod === 'token' ? 'token' : 'oidc',
      oidcMount: String(raw.oidcMount || 'oidc').trim().replace(/^\/+|\/+$/g, '') || 'oidc',
      oidcRole: String(raw.oidcRole || '').trim(),
      oidcPort: Math.max(1024, Math.min(65535, Number(raw.oidcPort) || 8250)),
      oidcViaCli: !!raw.oidcViaCli,
      sshMount: String(raw.sshMount || 'ssh-client-signer').trim().replace(/^\/+|\/+$/g, '') || 'ssh-client-signer',
      dbMount: String(raw.dbMount || 'database').trim().replace(/^\/+|\/+$/g, '') || 'database',
      kvMount: String(raw.kvMount || 'secret').trim().replace(/^\/+|\/+$/g, '') || 'secret',
      kvVersion: Number(raw.kvVersion) === 1 ? 1 : 2,
      certPem: String(raw.certPem || ''),
      certFp: String(raw.certFp || ''),
    });
  }
  if (kind === 'passwork') {
    return Object.assign(base, {
      url: normUrl(raw.url),
      clientEncryption: !!raw.clientEncryption,
      certPem: String(raw.certPem || ''),
      certFp: String(raw.certFp || ''),
    });
  }
  // dvls
  const dvlsMode = ['sso', 'pat', 'app'].includes(raw.authMode) ? raw.authMode : 'sso';
  return Object.assign(base, {
    url: normUrl(raw.url),
    authMode: dvlsMode,
    oidcClientId: String(raw.oidcClientId || 'rdm').trim() || 'rdm',
    oidcPort: Math.max(1024, Math.min(65535, Number(raw.oidcPort) || 8255)),
    oidcScope: String(raw.oidcScope || 'openid profile email offline_access').trim() || 'openid profile email offline_access',
    appId: String(raw.appId || '').trim(),
    certPem: String(raw.certPem || ''),
    certFp: String(raw.certFp || ''),
  });
}

function validateStorage(st) {
  if (!st || !KINDS[st.kind]) return 'неизвестный тип хранилища';
  if (!st.name) return 'укажите название';
  if (st.kind === 'keepass' && !st.filePath) return 'укажите путь к файлу .kdbx';
  if (st.kind !== 'keepass' && !st.url) return 'укажите URL сервера';
  if (st.kind === 'dvls' && st.authMode === 'app' && !st.appId) return 'укажите Application ID';
  return null;
}

function listStorages(state, kind) {
  const arr = (state && state.ui && Array.isArray(state.ui.secretStorages)) ? state.ui.secretStorages : [];
  return kind ? arr.filter((s) => s.kind === kind) : arr.slice();
}

function addStorage(state, raw) {
  const st = normalizeStorage(raw);
  const err = validateStorage(st);
  if (err) return { error: err };
  state.ui = state.ui || {};
  state.ui.secretStorages = state.ui.secretStorages || [];
  if (state.ui.secretStorages.some((x) => x.name.toLowerCase() === st.name.toLowerCase())) {
    return { error: 'хранилище с таким именем уже есть' };
  }
  state.ui.secretStorages.push(st);
  return { id: st.id, storage: st };
}

function updateStorage(state, id, patch) {
  state.ui = state.ui || {};
  state.ui.secretStorages = state.ui.secretStorages || [];
  const idx = state.ui.secretStorages.findIndex((x) => x.id === id);
  if (idx < 0) return { error: 'хранилище не найдено' };
  const merged = normalizeStorage(Object.assign({}, state.ui.secretStorages[idx], patch, { id }));
  const err = validateStorage(merged);
  if (err) return { error: err };
  state.ui.secretStorages[idx] = merged;
  return { storage: merged };
}

function removeStorage(state, id) {
  if (!state || !state.ui) return;
  if (Array.isArray(state.ui.secretStorages)) {
    state.ui.secretStorages = state.ui.secretStorages.filter((x) => x.id !== id);
  }
  if (Array.isArray(state.ui.secretBindings)) {
    state.ui.secretBindings = state.ui.secretBindings.filter((b) => b.storageId !== id);
  }
}

// Secret Binding: strictly reference metadata, NEVER the secret value itself.
function normalizeBinding(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const storageId = String(raw.storageId || '').trim();
  const storageType = KINDS[raw.storageType] ? raw.storageType : '';
  const purpose = String(raw.purpose || '').trim();
  const targetId = String(raw.targetId || '').trim();
  if (!storageId || !storageType || !purpose || !targetId) return null;
  const out = {
    id: String(raw.id || (purpose + ':' + targetId)).slice(0, 160),
    storageId,
    storageType,
    storageName: String(raw.storageName || KINDS[storageType].badge).slice(0, 80),
    entryId: String(raw.entryId || '').slice(0, 200),
    path: String(raw.path || '').slice(0, 300),
    field: String(raw.field || 'password').slice(0, 80),
    label: String(raw.label || raw.path || raw.entryId || '').slice(0, 140),
    purpose,
    targetId,
    vaultId: String(raw.vaultId || '').slice(0, 120),
    attachment: String(raw.attachment || '').slice(0, 140),
    updatedAt: Number(raw.updatedAt) || Date.now(),
  };
  for (const k of FORBIDDEN_SECRET_KEYS) delete out[k];
  return out;
}

function listBindings(state, filter) {
  const arr = (state && state.ui && Array.isArray(state.ui.secretBindings)) ? state.ui.secretBindings : [];
  if (!filter) return arr.slice();
  return arr.filter((b) => (!filter.purpose || b.purpose === filter.purpose)
    && (!filter.targetId || b.targetId === filter.targetId)
    && (!filter.storageId || b.storageId === filter.storageId));
}

function findBinding(state, purpose, targetId) {
  const arr = listBindings(state);
  return arr.find((b) => b.purpose === purpose && b.targetId === targetId) || null;
}

function setBinding(state, raw) {
  const b = normalizeBinding(raw);
  if (!b) return { error: 'неполные параметры привязки секрета' };
  state.ui = state.ui || {};
  state.ui.secretBindings = (state.ui.secretBindings || []).filter((x) => !(x.purpose === b.purpose && x.targetId === b.targetId) && x.id !== b.id);
  state.ui.secretBindings.push(b);
  return { binding: b };
}

function removeBinding(state, idOrPurpose, targetId) {
  if (!state || !state.ui || !Array.isArray(state.ui.secretBindings)) return;
  if (targetId !== undefined) {
    state.ui.secretBindings = state.ui.secretBindings.filter((x) => !(x.purpose === idOrPurpose && x.targetId === targetId));
  } else {
    state.ui.secretBindings = state.ui.secretBindings.filter((x) => x.id !== idOrPurpose);
  }
}

function bindingSummary(b) {
  if (!b) return '';
  const src = b.storageName || (KINDS[b.storageType] && KINDS[b.storageType].badge) || b.storageType;
  const item = b.label || b.path || b.entryId || '';
  const fld = b.attachment ? ('вложение ' + b.attachment) : (b.field && b.field !== 'password' ? ('поле ' + b.field) : '');
  return 'из ' + src + ': ' + item + (fld ? ' (' + fld + ')' : '');
}

function rankSearchHits(hits, query) {
  const q = String(query || '').trim().toLowerCase();
  const scored = (hits || []).map((h) => {
    const title = String(h.title || '').toLowerCase();
    const path = String(h.path || '').toLowerCase();
    const user = String(h.username || '').toLowerCase();
    const url = String(h.url || '').toLowerCase();
    const tags = (h.tags || []).join(' ').toLowerCase();
    let score = 1;
    if (q) {
      if (title === q) score = 100;
      else if (title.startsWith(q)) score = 70;
      else if (title.includes(q)) score = 50;
      else if (user.includes(q) || url.includes(q)) score = 35;
      else if (path.includes(q) || tags.includes(q)) score = 20;
      else score = 0;
    }
    return { hit: h, score };
  }).filter((x) => !q || x.score > 0);
  scored.sort((a, b) => b.score - a.score || String(a.hit.title || '').localeCompare(String(b.hit.title || ''), 'ru'));
  return scored.map((x) => x.hit);
}

module.exports = {
  KINDS,
  PURPOSES,
  FORBIDDEN_SECRET_KEYS,
  normUrl,
  secretTokenId,
  normalizeStorage,
  validateStorage,
  listStorages,
  addStorage,
  updateStorage,
  removeStorage,
  normalizeBinding,
  listBindings,
  findBinding,
  setBinding,
  removeBinding,
  bindingSummary,
  rankSearchHits,
};
