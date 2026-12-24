'use strict';
// Pure helpers for AI ui_control actions: fuzzy theme matching, sensitive path protection,
// audit/journal filtering, and app setting validation.

const THEME_ALIASES = {
  auto: 'auto',
  авто: 'auto',
  dark: 'dark',
  темная: 'dark',
  тёмная: 'dark',
  light: 'light',
  светлая: 'light',
  cyberpunk: 'cp2077',
  киберпанк: 'cp2077',
  glass: 'liquid-glass',
  стекло: 'liquid-glass',
  macos: 'liquid-glass',
  vscode: 'vscode',
  telegram: 'telegram',
  телеграм: 'telegram',
  discord: 'discord',
  дискорд: 'discord',
  dnd: 'dnd',
  matrix: 'matrix',
  матрица: 'matrix',
  amber: 'amber',
  янтарь: 'amber',
  catppuccin: 'catppuccin',
  nothing: 'nothing',
  oled: 'nothing',
  blueprint: 'blueprint',
  чертеж: 'blueprint',
  чертёж: 'blueprint',
  sakura: 'sakura',
  сакура: 'sakura',
  reze: 'reze-2',
  резе: 'reze-2',
  makima: 'makima-2',
  макима: 'makima-2',
  pukey: 'pukey-2',
  фам: 'pukey-2',
  пуки: 'pukey-2',
  echidna: 'echidna-3',
  ехидна: 'echidna-3',
  ram: 'ram-2',
  рам: 'ram-2',
  rem: 'rem-2',
  рем: 'rem-2',
};

function matchThemeQuery(query, themeList = [], characters = {}) {
  const raw = String(query || '').trim();
  if (!raw) return { ok: false, reason: 'Не указано название или id темы' };
  const q = raw.toLowerCase();
  if (q === 'auto' || q === 'авто') return { ok: true, id: 'auto', name: 'Авто (системная)' };

  const byId = themeList.find((t) => t.id.toLowerCase() === q);
  if (byId) return { ok: true, id: byId.id, name: byId.name, character: byId.character || '' };

  if (Object.hasOwn(THEME_ALIASES, q)) {
    const mapped = THEME_ALIASES[q];
    const found = themeList.find((t) => t.id === mapped);
    if (found) return { ok: true, id: found.id, name: found.name, character: found.character || '' };
  }

  // Exact match by character name + variant title or substring
  const scored = themeList.map((t) => {
    const ch = t.character ? String(characters[t.character] || t.character).toLowerCase() : '';
    const hay = [t.id, t.name, t.hint || '', ch].join(' ').toLowerCase();
    let score = 0;
    if (t.name.toLowerCase() === q) score = 100;
    else if (ch && ch === q) score = 90;
    else if (hay.includes(q)) score = 50;
    else {
      const words = q.split(/[\s._-]+/).filter(Boolean);
      if (words.length && words.every((w) => hay.includes(w))) score = 40;
    }
    return { t, score };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score);

  if (scored.length) {
    const best = scored[0].t;
    return { ok: true, id: best.id, name: best.name, character: best.character || '' };
  }
  return { ok: false, reason: 'Тема не найдена: ' + raw };
}

const BLOCKED_PATH_PATTERNS = [
  { re: /(?:^|\/)\.ssh(?:\/|$)/i, reason: 'доступ к папке ~/.ssh запрещён' },
  { re: /(?:^|\/)\.ops-deck\/secrets(?:\/|$)/i, reason: 'доступ к хранилищу секретов Ops Deck запрещён' },
  { re: /(?:^|\/)\.ops-deck\/broker(?:\/|$)/i, reason: 'изменение служебных файлов брокера Ops Deck запрещено' },
  { re: /(?:^|\/)\.ops-deck\/audit(?:\/|$)/i, reason: 'изменение файлов аудита Ops Deck запрещено' },
  { re: /(?:^|\/)\.aws(?:\/|$)/i, reason: 'доступ к ~/.aws запрещён' },
  { re: /(?:^|\/)\.gnupg(?:\/|$)/i, reason: 'доступ к ~/.gnupg запрещён' },
  { re: /(?:^|\/)\.kube\/config$/i, reason: 'доступ к kubeconfig запрещён' },
  { re: /(?:^|\/)\.git\/(?:config|hooks(?:\/|$))/i, reason: 'изменение .git/config и .git/hooks запрещено' },
  { re: /^\/etc\/(?:shadow|sudoers|passwd)(?:\/|$)/i, reason: 'системный файл защищён' },
  { re: /^[a-z]:\/windows\/system32(?:\/|$)/i, reason: 'системная папка Windows защищена' },
];

function isBlockedFilePath(fullPath) {
  const norm = String(fullPath || '').trim().replace(/\\/g, '/').replace(/\/+/g, '/');
  if (!norm) return { blocked: true, reason: 'пустой путь' };
  if (/(?:^|\/)\.\.(?:\/|$)/.test(norm)) return { blocked: true, reason: 'относительные переходы «..» не допускаются' };
  for (const p of BLOCKED_PATH_PATTERNS) {
    if (p.re.test(norm)) return { blocked: true, reason: p.reason };
  }
  return { blocked: false, reason: '' };
}

function filterAuditEntries(entries, opts = {}, maskFn = (s) => s) {
  const q = String(opts.query || '').trim().toLowerCase();
  const cat = String(opts.category || '').trim().toLowerCase();
  const target = String(opts.target || '').trim().toLowerCase();
  const status = String(opts.status || '').trim().toLowerCase();
  const limit = Math.max(1, Math.min(100, Number(opts.limit) || 30));

  const out = [];
  for (const e of (entries || [])) {
    if (cat && String(e.category || '').toLowerCase() !== cat) continue;
    if (target && !String(e.target || '').toLowerCase().includes(target)) continue;
    if (status && String(e.status || '').toLowerCase() !== status) continue;
    if (q) {
      const blob = [e.category, e.provider, e.target, e.action, e.command, e.detail, e.result, e.status].join(' ').toLowerCase();
      if (!blob.includes(q)) continue;
    }
    const rec = {
      time: e.ts ? new Date(e.ts).toISOString() : '',
      category: e.category || '',
      provider: e.provider || '',
      target: e.target || '',
      action: e.action || '',
      status: e.status || '',
      verdict: e.verdict || '',
    };
    if (e.command) rec.command = maskFn(String(e.command)).slice(0, 300);
    if (e.detail) rec.detail = maskFn(String(e.detail)).slice(0, 300);
    if (e.result) rec.result = maskFn(String(e.result)).slice(0, 400);
    out.push(rec);
    if (out.length >= limit) break;
  }
  return out;
}

const APP_SETTING_TYPES = {
  notify: 'boolean',
  notifyCompletion: 'boolean',
  secretsBlock: 'boolean',
  logMask: 'boolean',
  updateCheck: 'boolean',
  worktreeAlways: 'boolean',
  claudeLocalDocker: 'boolean',
  strictAnsible: 'boolean',
  trimOnSave: 'boolean',
  defaultProvider: 'string',
};

function validateSettingsPatch(raw) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const patch = {};
  const rejected = [];
  for (const [k, v] of Object.entries(input)) {
    const t = APP_SETTING_TYPES[k];
    if (!t) { rejected.push(k); continue; }
    if (t === 'boolean') patch[k] = !!v;
    else if (t === 'string') patch[k] = String(v || '').trim();
  }
  return { patch, rejected };
}

module.exports = {
  THEME_ALIASES,
  APP_SETTING_TYPES,
  matchThemeQuery,
  isBlockedFilePath,
  filterAuditEntries,
  validateSettingsPatch,
};
