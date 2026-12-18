'use strict';
// Local & LAN inference models (Ollama + OpenAI-compatible: llama.cpp, LM Studio, vLLM, LiteLLM).
// Pure functions, no I/O, no secrets stored in config objects (only secretId references).

const DEFAULT_URL = 'http://localhost:11434';
const DEFAULT_OPENAI_URL = 'http://localhost:8080';

const KINDS = {
  ollama: { id: 'ollama', title: 'Ollama', defaultUrl: DEFAULT_URL, modelsPath: '/api/tags', chatPath: '/api/chat' },
  openai: { id: 'openai', title: 'OpenAI-совместимый (llama.cpp / LM Studio / vLLM / LiteLLM)', defaultUrl: DEFAULT_OPENAI_URL, modelsPath: '/v1/models', chatPath: '/v1/chat/completions' },
};

const PRESETS = [
  { id: 'ollama', name: 'Ollama (локально)', kind: 'ollama', baseUrl: 'http://localhost:11434', vramGuard: true },
  { id: 'llamacpp', name: 'llama.cpp (llama-server)', kind: 'openai', baseUrl: 'http://localhost:8080', vramGuard: true },
  { id: 'lmstudio', name: 'LM Studio', kind: 'openai', baseUrl: 'http://localhost:1234', vramGuard: true },
  { id: 'vllm', name: 'vLLM (LAN)', kind: 'openai', baseUrl: 'http://localhost:8000', vramGuard: false },
  { id: 'litellm', name: 'LiteLLM Proxy', kind: 'openai', baseUrl: 'http://localhost:4000', vramGuard: false },
];

function slug(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9а-яё]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'local';
}
function secretId(profileId) {
  return 'local-' + String(profileId || 'default').replace(/[^a-z0-9._-]/gi, '_');
}
function clampNum(v, min, max, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function normalizeBaseUrl(url, kind) {
  const def = (KINDS[kind] || KINDS.ollama).defaultUrl;
  const raw = String(url || '').trim() || def;
  return raw.replace(/\/+$/, '');
}

function normalizeProfile(raw, fallbackId) {
  const r = raw || {};
  const kind = r.kind === 'openai' ? 'openai' : 'ollama';
  const id = String(r.id || fallbackId || slug(r.name) || kind).trim() || kind;
  const name = String(r.name || (kind === 'ollama' ? 'Ollama' : 'OpenAI-совместимый сервер')).trim();
  const manualModels = Array.isArray(r.manualModels)
    ? [...new Set(r.manualModels.map((x) => String(x || '').trim()).filter(Boolean))]
    : [];
  return {
    id,
    name,
    kind,
    baseUrl: normalizeBaseUrl(r.baseUrl, kind),
    manualModels,
    light: String(r.light || '').trim(),
    heavy: String(r.heavy || '').trim(),
    docs: String(r.docs || '').trim(),
    vramGuard: r.vramGuard !== undefined ? !!r.vramGuard : (r.minFreeMB === undefined ? kind === 'ollama' : Number(r.minFreeMB) > 0),
    minFreeMB: Math.round(clampNum(r.minFreeMB, 0, 262144, 6000)),
    temperature: Math.round(clampNum(r.temperature, 0, 2, 0.2) * 100) / 100,
    maxTokens: Math.round(clampNum(r.maxTokens, 64, 131072, 2048)),
    numCtx: Math.round(clampNum(r.numCtx, 512, 1048576, 8192)),
    timeoutSec: Math.round(clampNum(r.timeoutSec, 10, 1800, 180)),
  };
}

// Migrates legacy { baseUrl, light, heavy, minFreeMB } into multi-profile format without losing settings.
function normalizeConfig(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  let profiles = [];
  if (Array.isArray(r.profiles) && r.profiles.length) {
    const seen = new Set();
    for (const p of r.profiles) {
      const np = normalizeProfile(p);
      let id = np.id, n = 1;
      while (seen.has(id)) id = np.id + '-' + (++n);
      np.id = id; seen.add(id);
      profiles.push(np);
    }
  } else {
    profiles = [normalizeProfile({
      id: 'ollama',
      name: 'Ollama (локально)',
      kind: r.kind === 'openai' ? 'openai' : 'ollama',
      baseUrl: r.baseUrl || DEFAULT_URL,
      light: r.light || '',
      heavy: r.heavy || '',
      docs: r.docs || '',
      vramGuard: r.vramGuard !== undefined ? !!r.vramGuard : (r.minFreeMB === undefined ? true : Number(r.minFreeMB) > 0),
      minFreeMB: r.minFreeMB !== undefined ? r.minFreeMB : 6000,
      temperature: r.temperature,
      maxTokens: r.maxTokens,
      numCtx: r.numCtx,
      timeoutSec: r.timeoutSec,
      manualModels: r.manualModels,
    }, 'ollama')];
  }
  const activeId = profiles.some((p) => p.id === r.activeId) ? r.activeId : profiles[0].id;
  return { activeId, profiles };
}

function activeProfile(cfg) {
  const nc = normalizeConfig(cfg);
  return nc.profiles.find((p) => p.id === nc.activeId) || nc.profiles[0];
}

function validateProfile(p) {
  const errs = [];
  if (!String((p && p.name) || '').trim()) errs.push('Укажите название профиля');
  const u = String((p && p.baseUrl) || '').trim();
  if (!/^https?:\/\/[^\s/]+/i.test(u)) errs.push('Адрес должен начинаться с http:// или https://');
  return errs;
}

// Config JSON written to ~/.ops-deck/local/config.json (never includes API keys, only secretId).
function exportMcpConfig(cfg) {
  const nc = normalizeConfig(cfg);
  const a = activeProfile(nc);
  return {
    activeId: nc.activeId,
    profiles: nc.profiles.map((p) => ({ ...p, secretId: secretId(p.id) })),
    // Flat mirror of active profile for backwards compatibility with older MCP scripts / tools.
    kind: a.kind,
    baseUrl: a.baseUrl,
    secretId: secretId(a.id),
    light: a.light,
    heavy: a.heavy,
    docs: a.docs,
    vramGuard: a.vramGuard,
    minFreeMB: a.vramGuard ? a.minFreeMB : 0,
    temperature: a.temperature,
    maxTokens: a.maxTokens,
    numCtx: a.numCtx,
    timeoutSec: a.timeoutSec,
  };
}

function modelsUrl(p) {
  const kind = p && p.kind === 'openai' ? 'openai' : 'ollama';
  const base = normalizeBaseUrl(p && p.baseUrl, kind);
  if (kind === 'openai') {
    if (/\/v1$/i.test(base)) return base + '/models';
    return base + '/v1/models';
  }
  return base + '/api/tags';
}

function chatUrl(p) {
  const kind = p && p.kind === 'openai' ? 'openai' : 'ollama';
  const base = normalizeBaseUrl(p && p.baseUrl, kind);
  if (kind === 'openai') {
    if (/\/v1$/i.test(base)) return base + '/chat/completions';
    return base + '/v1/chat/completions';
  }
  return base + '/api/chat';
}

function parseTags(json) {
  const arr = (json && json.models) || [];
  return arr.map((m) => ({
    name: m.name || m.model,
    bytes: m.size || 0,
    gb: Math.round(((m.size || 0) / 1e9) * 10) / 10,
    params: (m.details && m.details.parameter_size) || '',
    quant: (m.details && m.details.quantization_level) || '',
  })).filter((m) => m.name).sort((a, b) => a.bytes - b.bytes);
}

function parseOpenAiModels(json) {
  const arr = Array.isArray(json && json.data) ? json.data : (Array.isArray(json && json.models) ? json.models : []);
  const seen = new Set();
  const out = [];
  for (const m of arr) {
    const name = String((m && (m.id || m.name)) || '').trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    out.push({ name, bytes: 0, gb: 0, params: '', quant: '', ownedBy: (m && m.owned_by) || '' });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

function parseModels(kind, json) {
  return kind === 'openai' ? parseOpenAiModels(json) : parseTags(json);
}

function mergeModels(fetched, manualModels) {
  const out = [];
  const seen = new Set();
  for (const m of fetched || []) {
    if (!m || !m.name || seen.has(m.name)) continue;
    seen.add(m.name);
    out.push({ ...m, manual: false });
  }
  for (const name of manualModels || []) {
    const n = String(name || '').trim();
    if (!n || seen.has(n)) continue;
    seen.add(n);
    out.push({ name: n, bytes: 0, gb: 0, params: '', quant: '', manual: true });
  }
  return out;
}

function buildChatRequest(profile, { model, prompt, system } = {}) {
  const p = normalizeProfile(profile);
  const messages = [
    ...(system ? [{ role: 'system', content: String(system) }] : []),
    { role: 'user', content: String(prompt || '') },
  ];
  if (p.kind === 'openai') {
    return {
      url: chatUrl(p),
      body: {
        model,
        stream: false,
        messages,
        temperature: p.temperature,
        max_tokens: p.maxTokens,
      },
    };
  }
  return {
    url: chatUrl(p),
    body: {
      model,
      stream: false,
      messages,
      options: {
        temperature: p.temperature,
        num_predict: p.maxTokens,
        num_ctx: p.numCtx,
      },
    },
  };
}

function parseChatReply(kind, json) {
  if (!json || typeof json !== 'object') return '';
  if (kind === 'openai') {
    const ch = Array.isArray(json.choices) ? json.choices[0] : null;
    if (ch && ch.message && typeof ch.message.content === 'string') return ch.message.content;
    if (ch && typeof ch.text === 'string') return ch.text;
    return '';
  }
  return (json.message && typeof json.message.content === 'string') ? json.message.content : '';
}

// nvidia-smi --query-gpu=name,memory.total,memory.used --format=csv,noheader,nounits
function parseNvidiaSmi(out) {
  const gpus = [];
  for (const ln of String(out || '').split(/\r?\n/)) {
    const p = ln.split(',').map((x) => x.trim());
    if (p.length >= 3 && /^\d+$/.test(p[1]) && /^\d+$/.test(p[2])) gpus.push({ name: p[0], totalMB: +p[1], usedMB: +p[2], freeMB: +p[1] - +p[2] });
  }
  return gpus;
}
const needMB = (bytes) => Math.round((bytes / 1048576) * 1.2 + 1024); // weights + context/overhead margin
// Can the model run on the GPU right now?
function gpuVerdict(model, gpus) {
  if (!model || !model.bytes) return { fits: true, mode: 'remote', text: 'Размер модели сервер не сообщил (удалённый сервер или OpenAI API).' };
  if (!gpus || !gpus.length) return { fits: false, mode: 'cpu', text: 'GPU не найден, модель будет работать на CPU (медленно).' };
  const g = gpus.slice().sort((a, b) => b.freeMB - a.freeMB)[0], need = needMB(model.bytes);
  if (g.freeMB >= need) return { fits: true, mode: 'gpu', text: 'Поместится в видеопамять: нужно ≈' + need + ' МБ, свободно ' + g.freeMB + ' МБ.' };
  return { fits: false, mode: 'cpu', text: 'Не хватает видеопамяти: нужно ≈' + need + ' МБ, свободно ' + g.freeMB + ' МБ (игра или другая программа занимает GPU). Запуск отложите или возьмите модель меньше.' };
}
// light: smallest model that fits (summaries, classification); heavy: largest model that fits; docs: middle/large model.
function pickModel(models, gpus, kind) {
  const fit = models.filter((m) => gpuVerdict(m, gpus).fits);
  const pool = fit.length ? fit : (gpus && gpus.length ? [] : models);
  if (!pool.length) return null;
  if (kind === 'heavy') return pool[pool.length - 1].name;
  if (kind === 'docs') return pool[Math.min(pool.length - 1, Math.floor(pool.length / 2))].name;
  return pool[0].name;
}

function route(task, cfg) {
  const t = String(task || '').trim();
  const c = cfg && Array.isArray(cfg.profiles) ? activeProfile(cfg) : (cfg || {});
  if (t === 'light') return c.light || c.heavy || c.docs || '';
  if (t === 'heavy') return c.heavy || c.light || c.docs || '';
  if (t === 'docs') return c.docs || c.heavy || c.light || '';
  return t || c.light || c.heavy || c.docs || '';
}

// Ollama speaks the Anthropic Messages API at its base URL, so it can be added as an endpoint provider.
function providerFromOllama(model, baseUrl = DEFAULT_URL) {
  return { name: 'Ollama · ' + model, kind: 'endpoint', baseUrl: normalizeBaseUrl(baseUrl, 'ollama'), authVar: 'ANTHROPIC_AUTH_TOKEN', model, small: model, opus: model, sonnet: model, haiku: model, extraEnv: { API_TIMEOUT_MS: '3000000' } };
}

// Any local/LAN backend (Ollama, llama.cpp, LM Studio, vLLM, LiteLLM) as an OpenCode provider (OpenAI-compatible /v1).
function providerFromLocalOpenCode(profile, model, { useApiKey = false } = {}) {
  const p = normalizeProfile(profile);
  const base = p.baseUrl;
  const openAiBase = /\/v1$/i.test(base) ? base : base + '/v1';
  const m = String(model || p.heavy || p.light || '').trim();
  const providerKey = p.kind === 'ollama' ? 'ollama' : ('local-' + slug(p.id || p.name));
  return {
    name: 'OpenCode · ' + (p.name || 'Local') + (m ? ' (' + m + ')' : ''),
    kind: 'opencode',
    baseUrl: openAiBase,
    providerKey,
    model: m,
    extraModels: (p.manualModels || []).filter((x) => x && x !== m),
    useApiKey: !!useApiKey,
    extraEnv: {},
  };
}

module.exports = {
  DEFAULT_URL, DEFAULT_OPENAI_URL, KINDS, PRESETS,
  slug, secretId, normalizeBaseUrl, normalizeProfile, normalizeConfig, activeProfile, validateProfile, exportMcpConfig,
  modelsUrl, chatUrl, parseTags, parseOpenAiModels, parseModels, mergeModels,
  buildChatRequest, parseChatReply, parseNvidiaSmi, needMB, gpuVerdict, pickModel, route, providerFromOllama, providerFromLocalOpenCode,
};
